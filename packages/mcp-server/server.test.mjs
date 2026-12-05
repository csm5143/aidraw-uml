import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { createBridge } from './bridge.mjs'

const origin = 'http://127.0.0.1:5173'
const clientId = 'editor-tab-1'

function browser(url) {
  const params = new URLSearchParams(new URL(url).hash.slice(1))
  const base = params.get('aidraw_mcp_bridge') + '/sessions/' + params.get('aidraw_mcp_session')
  return async (action, body = {}, headers = {}, signal) =>
    fetch(base + '/' + action, {
      method: 'POST',
      signal,
      headers: {
        origin,
        authorization: 'Bearer ' + params.get('aidraw_mcp_token'),
        'content-type': 'application/json',
        ...headers,
      },
      body: JSON.stringify({ clientId, ...body }),
    })
}

test('SDK stdio client discovers all four tools and exchanges commands with a paired editor', async (t) => {
  const client = new Client({ name: 'aidraw-integration-test', version: '1' })
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL('./index.mjs', import.meta.url))],
      env: { AIDRAW_URL: origin, AIDRAW_MCP_OPEN_BROWSER: '0' },
    }),
  )
  t.after(() => client.close())
  const { tools } = await client.listTools()
  assert.deepEqual(tools.map(({ name }) => name).sort(), [
    'create_diagram',
    'edit_diagram',
    'read_diagram',
    'start_session',
  ])
  const call = (name, args) => client.callTool({ name, arguments: args })
  const session = (await call('start_session', { diagramType: 'er' })).structuredContent
  assert.equal(session.specExample.notation, 'crow')
  assert.ok(Array.isArray(session.specExample.relationships))
  assert.equal(
    (await call('start_session', { sessionId: session.sessionId })).structuredContent.url,
    session.url,
  )
  const post = browser(session.url)
  const request = { sessionId: session.sessionId }
  for (const [name, args] of [
    [
      'create_diagram',
      {
        diagramType: 'er',
        spec: { title: '菜单', entities: [{ id: 'menu', name: '菜单' }], relationships: [] },
      },
    ],
    ['read_diagram', {}],
    [
      'edit_diagram',
      { diagramId: 'diagram', baseRevision: 4, operations: [{ type: 'rename', id: 'menu', name: '菜单' }] },
    ],
  ]) {
    const result = call(name, { ...request, ...args })
    const command = await (await post('next')).json()
    assert.equal(command.tool, name)
    assert.deepEqual(command.args, args)
    assert.ok(command.expiresAt > Date.now())
    const response =
      name === 'edit_diagram' ? { error: 'diagram revision conflict' } : { result: { revision: 5 } }
    const acknowledgement = { id: command.id, ...response }
    assert.equal((await post('result', acknowledgement)).status, 204)
    assert.equal((await post('result', acknowledgement)).status, 204)
    const reply = await result
    if ('error' in response) {
      assert.equal(reply.isError, true)
      assert.equal(reply.content[0].text, response.error)
    } else {
      assert.deepEqual(reply.structuredContent, response.result)
      assert.deepEqual(JSON.parse(reply.content[0].text), response.result)
    }
  }
  assert.equal((await post('disconnect')).status, 204)
  assert.equal((await call('read_diagram', request)).isError, true)
})

test('bridge enforces local host, origin, token, and a single paired tab', async (t) => {
  assert.throws(() => createBridge('https://example.com'), /local/)
  const bridge = createBridge(origin)
  t.after(() => bridge.close())
  const { url, sessionId } = await bridge.start()
  const post = browser(url)
  for (const headers of [{ origin: 'https://example.com' }, { authorization: 'Bearer wrong' }]) {
    assert.equal((await post('next', {}, headers)).status, 403)
  }
  const pending = bridge.call(sessionId, 'read_diagram', {})
  const { id } = await (await post('next')).json()
  assert.equal((await post('next', { clientId: 'another-tab' })).status, 409)
  await assert.rejects(bridge.call(sessionId, 'edit_diagram', {}), /already pending/)
  assert.equal((await post('result', { id: 'unknown', result: {} })).status, 410)
  const rejected = assert.rejects(pending, /disconnected/)
  assert.equal((await post('disconnect')).status, 204)
  await rejected
  assert.equal((await post('result', { id, result: {} })).status, 404)
})

test('cancelled commands cannot be picked up and a delivered edit is not replayed after reconnect', async (t) => {
  const bridge = createBridge(origin)
  t.after(() => bridge.close())
  const { url, sessionId } = await bridge.start()
  const post = browser(url)
  const controller = new AbortController()
  const pending = bridge.call(sessionId, 'create_diagram', {}, controller.signal)
  const cancelled = assert.rejects(pending, /cancelled/)
  controller.abort()
  await cancelled
  const applying = bridge.call(sessionId, 'edit_diagram', {})
  const edit = await (await post('next')).json()
  assert.equal(edit.tool, 'edit_diagram')
  const poll = post('next')
  assert.equal((await post('result', { id: edit.id, result: {} })).status, 204)
  assert.deepEqual(await applying, {})
  const reading = bridge.call(sessionId, 'read_diagram', {})
  const read = await (await poll).json()
  assert.equal(read.tool, 'read_diagram')
  assert.notEqual(read.id, edit.id)
  assert.equal((await post('result', { id: read.id, result: { revision: 7 } })).status, 204)
  assert.deepEqual(await reading, { revision: 7 })
})
