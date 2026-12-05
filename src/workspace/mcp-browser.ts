import { createMcpDiagramExecutor } from './mcp-diagrams'
import type { WorkspaceSession } from './session'

interface Pairing {
  bridge: string
  sessionId: string
  token: string
  clientId: string
  diagramId?: string
}

const storageKey = 'aidraw.local-mcp.v1'
const fields = ['aidraw_mcp_bridge', 'aidraw_mcp_session', 'aidraw_mcp_token'] as const
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i
export function validPairing(value: unknown): value is Pairing {
  if (!value || typeof value !== 'object') return false
  const p = value as Partial<Pairing>
  if (typeof p.bridge !== 'string' || !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(p.bridge)) return false
  return (
    Number(p.bridge.split(':')[2]) <= 65535 &&
    typeof p.sessionId === 'string' &&
    uuid.test(p.sessionId) &&
    typeof p.clientId === 'string' &&
    uuid.test(p.clientId) &&
    typeof p.token === 'string' &&
    /^[\w-]{43}$/.test(p.token) &&
    (p.diagramId === undefined || typeof p.diagramId === 'string')
  )
}

function stored(): Pairing | undefined {
  try {
    const data: unknown = JSON.parse(sessionStorage.getItem(storageKey) || 'null')
    if (validPairing(data)) return data
  } catch {
    /* Pairing still works when per-tab storage is disabled. */
  }
}

function remember(p?: Pairing) {
  try {
    if (p) sessionStorage.setItem(storageKey, JSON.stringify(p))
    else sessionStorage.removeItem(storageKey)
  } catch {
    /* Reload will require the original pairing URL. */
  }
}

function pairingFromUrl() {
  const url = new URL(location.href)
  const params = new URLSearchParams(url.hash.slice(1))
  if (!fields.some((key) => params.has(key))) return
  const [bridge, sessionId, token] = fields.map((key) => params.get(key))
  fields.forEach((key) => params.delete(key))
  url.hash = params.toString()
  history.replaceState(history.state, '', url)
  const known = stored()
  const pairing =
    known && known.sessionId === sessionId && known.token === token && known.bridge === bridge
      ? known
      : { bridge, sessionId, token, clientId: crypto.randomUUID() }
  if (!validPairing(pairing)) throw Error('本地 MCP 连接地址无效。请重新打开 start_session 返回的地址。')
  return pairing
}

function post(p: Pairing, path: string, body: Record<string, unknown>, signal?: AbortSignal) {
  return fetch(p.bridge + '/sessions/' + p.sessionId + '/' + path, {
    method: 'POST',
    mode: 'cors',
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
    headers: { Authorization: 'Bearer ' + p.token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, clientId: p.clientId }),
    signal,
  })
}

async function request(p: Pairing, path: string, body: Record<string, unknown>, signal: AbortSignal) {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted()
    try {
      const response = await post(p, path, body, signal)
      if (response.status < 500 || attempt === 2) return response
    } catch (error) {
      if (signal.aborted || attempt === 2) throw error
    }
    await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)))
  }
}

async function serve(workspace: WorkspaceSession, p: Pairing, signal: AbortSignal) {
  const execute = createMcpDiagramExecutor(workspace, p.diagramId)
  const binding = await execute('start_session', {})
  if (signal.aborted) return
  if (binding.diagramId) p.diagramId = binding.diagramId
  remember(p)
  while (!signal.aborted) {
    const response = await request(p, 'next', {}, signal)
    if (response.status === 204) continue
    if (!response.ok) throw Error('MCP 会话已关闭或已在其他窗口连接。请重新建立会话。')
    const { id, tool, args, expiresAt } = await response.json()
    if (signal.aborted) return
    if (typeof id !== 'string' || !Number.isFinite(expiresAt)) throw Error('MCP 指令格式无效。')
    let reply: Record<string, unknown>
    try {
      if (Date.now() >= expiresAt) throw Error('操作已过期，请重新读取图纸。')
      if (tool !== 'read_diagram' && tool !== 'create_diagram' && tool !== 'edit_diagram')
        throw Error('未知 MCP 工具。')
      const result = await execute(tool, args)
      if (signal.aborted) return
      if (tool === 'create_diagram' && result.diagramId) {
        p.diagramId = result.diagramId
        remember(p)
      }
      reply = { id, result }
    } catch (error) {
      reply = { id, error: error instanceof Error ? error.message : '图纸操作失败。' }
    }
    // Retry the receipt only. A lost acknowledgement must never replay an edit.
    const ack = await request(p, 'result', reply, signal)
    if (!ack.ok && ack.status !== 410) throw Error('无法确认 MCP 指令结果，请重新连接后读取图纸。')
  }
}

export interface McpStatus {
  connected: boolean
  message: string
}

export function connectLocalMcp(workspace: WorkspaceSession, update: (status: McpStatus) => void) {
  if (!['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) return
  let active: { pairing: Pairing; controller: AbortController } | undefined
  let forwarded: string | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(storageKey) : undefined
  const notify = (message: string) => update({ connected: !!active, message })
  function attach(p: Pairing) {
    if (active) return active.pairing.sessionId === p.sessionId && active.pairing.token === p.token
    const controller = new AbortController()
    active = { pairing: p, controller }
    notify('')
    void serve(workspace, p, controller.signal).catch((error) => {
      if (controller.signal.aborted) return
      active = undefined
      remember()
      notify(error instanceof TypeError ? '本地 MCP 服务已断开。' : error.message)
    })
    return true
  }
  function pair(p: Pairing) {
    if (workspace.writable) {
      if (!attach(p)) notify('请先断开当前 MCP 会话，再打开新的连接地址。')
      return
    }
    // Only the original editor owns the IndexedDB write lease. Keep its live undo history.
    forwarded = p.sessionId
    clearTimeout(timer)
    remember(p)
    channel?.postMessage({ kind: 'pair', pairing: p })
    timer = setTimeout(() => notify('请在已有的可编辑 AIdraw 窗口打开 start_session 返回的连接地址。'), 2500)
  }
  if (channel)
    channel.onmessage = ({ data }) => {
      if (workspace.writable && data?.kind === 'pair' && validPairing(data.pairing)) {
        channel.postMessage({ kind: 'reply', sessionId: data.pairing.sessionId, ok: attach(data.pairing) })
      } else if (forwarded && data?.kind === 'reply' && data.sessionId === forwarded) {
        clearTimeout(timer)
        forwarded = undefined
        remember()
        notify(
          data.ok
            ? 'MCP 已连接到原来的 AIdraw 窗口，请在那里编辑图纸。'
            : '原窗口已有 MCP 会话，请先在那里断开连接。',
        )
      }
    }
  function open(resume = false) {
    try {
      const p = pairingFromUrl() ?? (resume ? stored() : undefined)
      if (p) pair(p)
    } catch (error) {
      notify(error instanceof Error ? error.message : '无法连接本地 MCP。')
    }
  }
  const hashChange = () => open()
  open(true)
  window.addEventListener('hashchange', hashChange)
  const stop = () => {
    active?.controller.abort()
    clearTimeout(timer)
    channel?.close()
    window.removeEventListener('hashchange', hashChange)
    window.removeEventListener('pagehide', stop)
  }
  window.addEventListener('pagehide', stop, { once: true })
  return {
    stop,
    disconnect() {
      if (!active) return
      const { pairing, controller } = active
      controller.abort()
      active = undefined
      remember()
      notify('')
      void post(pairing, 'disconnect', {}).catch(() => {})
    },
  }
}
