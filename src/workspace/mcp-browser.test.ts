import { afterEach, expect, it, vi } from 'vitest'
import { connectLocalMcp, validPairing } from './mcp-browser'
import { createMcpDiagramExecutor } from './mcp-diagrams'
import type { WorkspaceSession } from './session'

vi.mock('./mcp-diagrams', () => ({ createMcpDiagramExecutor: vi.fn() }))
const pairing = {
  bridge: 'http://127.0.0.1:51001',
  sessionId: crypto.randomUUID(),
  clientId: crypto.randomUUID(),
  token: 'X'.repeat(43),
}
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it('accepts pairing secrets only for an explicit IPv4 loopback port', () => {
  expect(validPairing(pairing)).toBe(true)
  for (const bridge of [
    'https://example.com',
    'http://127.0.0.1:70000',
    'http://127.0.0.1:80@other.test',
    'http://127.0.0.1:80/path',
  ]) {
    expect(validPairing({ ...pairing, bridge })).toBe(false)
  }
})

it('hands a new tab’s pairing to the writable editor and retries a lost receipt without applying the patch twice', async () => {
  vi.stubGlobal('location', new URL('http://127.0.0.1:5173/'))
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() })
  const execute = vi.fn().mockResolvedValue({ diagramId: 'existing-drawing' })
  vi.mocked(createMcpDiagramExecutor).mockReturnValue(execute)
  const calls: string[] = []
  const replies: string[] = []
  const send = vi.fn(async (url: string, request: RequestInit) => {
    const route = new URL(url).pathname.split('/').pop()!
    calls.push(route)
    if (route === 'next' && calls.length === 1)
      return Response.json({
        id: 'edit',
        tool: 'edit_diagram',
        args: { operations: [] },
        expiresAt: Date.now() + 30_000,
      })
    if (route === 'next')
      return new Promise<Response>((_, reject) => {
        request.signal?.addEventListener('abort', () => reject(Error('aborted')), { once: true })
      })
    if (route === 'result') {
      replies.push(String(request.body))
      if (replies.length === 1) throw TypeError('lost response')
    }
    return new Response(null, { status: 204 })
  })
  vi.stubGlobal('fetch', send)
  const peer = new BroadcastChannel('aidraw.local-mcp.v1')
  const connection = connectLocalMcp({ writable: true } as WorkspaceSession, vi.fn())!
  try {
    const ack = new Promise((resolve) => {
      peer.onmessage = (event) => resolve(event.data)
    })
    peer.postMessage({ kind: 'pair', pairing })
    expect(await ack).toEqual({ kind: 'reply', sessionId: pairing.sessionId, ok: true })
    await vi.waitFor(() => expect(replies).toHaveLength(2))
    expect(replies[0]).toBe(replies[1])
    expect(execute.mock.calls).toEqual([
      ['start_session', {}],
      ['edit_diagram', { operations: [] }],
    ])
    connection.disconnect()
    expect(calls.at(-1)).toBe('disconnect')
  } finally {
    connection.stop()
    peer.close()
  }
})
