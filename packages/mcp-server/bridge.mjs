import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'

const commandTimeout = 30_000
const pollTimeout = 20_000
const maxBytes = 4 * 1024 * 1024
const maxSessions = 16
const idleLifetime = 2 * 60 * 60 * 1000
const clientIdPattern = /^[a-zA-Z0-9_-]{1,100}$/

class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function send(response, status, body) {
  if (response.destroyed || response.writableEnded) return
  if (body === undefined) {
    response.writeHead(status).end()
    return
  }
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  response.end(JSON.stringify(body))
}

async function readObject(request) {
  if (request.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    throw new HttpError(415, 'Expected application/json')
  }
  if (Number(request.headers['content-length']) > maxBytes) throw new HttpError(413, 'Payload too large')
  let size = 0
  const chunks = []
  for await (const chunk of request) {
    size += chunk.length
    if (size > maxBytes) throw new HttpError(413, 'Payload too large')
    chunks.push(chunk)
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (body && typeof body === 'object' && !Array.isArray(body)) return body
  } catch {
    /* Report malformed and non-object JSON consistently. */
  }
  throw new HttpError(400, 'Expected a JSON object')
}

function isAuthorized(header, token) {
  const actual = Buffer.from(header ?? '')
  const expected = Buffer.from('Bearer ' + token)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

function deliver(session) {
  const command = session.command
  if (!command || !session.poll || command.delivered) return
  command.delivered = true
  session.poll(200, command.message)
}

export function createBridge(workbenchUrl) {
  const app = new URL(workbenchUrl)
  if (
    !['http:', 'https:'].includes(app.protocol) ||
    !['127.0.0.1', '[::1]', 'localhost'].includes(app.hostname) ||
    app.username ||
    app.password ||
    app.hash
  ) {
    throw new Error('AIDRAW_URL must be a local http(s) workbench URL without credentials or a fragment')
  }

  const sessions = new Map()
  let closed = false
  const server = createServer((req, res) => {
    void handle(req, res).catch((error) => {
      send(res, error.status || 500, { error: error.status ? error.message : 'Bridge request failed' })
    })
  })
  let listening
  function listen() {
    listening ??= new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        server.off('error', reject)
        resolve()
      })
    })
    return listening
  }

  function remove(session, reason) {
    sessions.delete(session.id)
    session.poll?.(410)
    session.command?.fail(reason)
  }

  async function handle(req, res) {
    res.setHeader('Cache-Control', 'no-store')
    if (req.headers.host !== '127.0.0.1:' + server.address()?.port || req.headers.origin !== app.origin) {
      throw new HttpError(403, 'Invalid bridge host or workbench origin')
    }
    res.setHeader('Access-Control-Allow-Origin', app.origin)
    res.setHeader('Vary', 'Origin')
    const match = /^\/sessions\/([a-z\d-]+)\/(next|result|disconnect)$/.exec(req.url ?? '')
    if (!match) throw new HttpError(404, 'Unknown endpoint')
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'POST')
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type')
      res.setHeader('Access-Control-Max-Age', '300')
      if (req.headers['access-control-request-private-network'] === 'true') {
        res.setHeader('Access-Control-Allow-Private-Network', 'true')
      }
      return send(res, 204)
    }
    if (req.method !== 'POST') throw new HttpError(405, 'Expected POST')
    const session = sessions.get(match[1])
    if (!session) throw new HttpError(404, 'Session is closed')
    if (!isAuthorized(req.headers.authorization, session.token))
      throw new HttpError(403, 'Invalid session token')
    const body = await readObject(req)
    if (sessions.get(session.id) !== session) throw new HttpError(410, 'Session is closed')
    if (typeof body.clientId !== 'string' || !clientIdPattern.test(body.clientId))
      throw new HttpError(400, 'Invalid clientId')
    if (session.clientId && session.clientId !== body.clientId)
      throw new HttpError(409, 'Session is already paired to another browser tab')
    session.lastSeen = Date.now()
    const action = match[2]
    if (action === 'disconnect') {
      remove(session, 'Workbench disconnected. Start a new session to continue.')
      return send(res, 204)
    }
    if (action === 'next') {
      session.clientId = body.clientId
      // A reload can reconnect before the old HTTP connection reports its close.
      session.poll?.(204)
      const finish = (status, message) => {
        clearTimeout(timer)
        if (session.poll === finish) session.poll = undefined
        send(res, status, message)
      }
      const timer = setTimeout(() => finish(204), pollTimeout)
      res.once('close', () => {
        clearTimeout(timer)
        if (session.poll === finish) session.poll = undefined
      })
      session.poll = finish
      deliver(session)
      return
    }
    if (session.acknowledged.includes(body.id)) return send(res, 204)
    const command = session.command
    if (!command?.delivered || command.message.id !== body.id)
      throw new HttpError(410, 'Command is no longer pending')
    if (typeof body.error === 'string') {
      command.fail(body.error.slice(0, 2000))
    } else {
      if (!body.result || typeof body.result !== 'object' || Array.isArray(body.result)) {
        throw new HttpError(400, 'Expected a result object or an error message')
      }
      command.succeed(body.result)
    }
    session.acknowledged.push(body.id)
    if (session.acknowledged.length > 32) session.acknowledged.shift()
    send(res, 204)
  }

  return {
    async start(id) {
      if (closed) throw new Error('MCP server stopped')
      await listen()
      if (closed) throw new Error('MCP server stopped')
      let session = id && sessions.get(id)
      if (id && !session) throw new Error('Unknown sessionId. Start a new session without an ID.')
      if (!session) {
        for (const old of sessions.values()) {
          if (!old.command && Date.now() - old.lastSeen > idleLifetime) remove(old, 'Session expired')
        }
        if (sessions.size >= maxSessions)
          throw new Error('Too many active sessions. Disconnect an unused session in AIdraw.')
        session = {
          id: randomUUID(),
          token: randomBytes(32).toString('base64url'),
          lastSeen: Date.now(),
          acknowledged: [],
        }
        sessions.set(session.id, session)
      }
      const url = new URL(app)
      url.hash = new URLSearchParams({
        aidraw_mcp_bridge: 'http://127.0.0.1:' + server.address().port,
        aidraw_mcp_session: session.id,
        aidraw_mcp_token: session.token,
      }).toString()
      return { sessionId: session.id, url: url.href }
    },

    async call(id, tool, args, signal) {
      const session = sessions.get(id)
      if (!session) throw new Error('Unknown sessionId. Use start_session first.')
      if (session.command)
        throw new Error('A tool call is already pending in this session. Wait for its result.')
      if (signal?.aborted) throw new Error('Tool call was cancelled')
      if (Buffer.byteLength(JSON.stringify(args)) > maxBytes) throw new Error('Tool arguments exceed 4 MiB')
      return new Promise((resolve, reject) => {
        const finish = (callback, value) => {
          clearTimeout(timer)
          signal?.removeEventListener('abort', cancel)
          session.command = undefined
          callback(value)
        }
        const fail = (message) => finish(reject, new Error(message))
        const cancel = () => fail('Tool call cancelled. Read the diagram before retrying a delivered edit.')
        const timer = setTimeout(
          () =>
            fail(
              session.command?.delivered
                ? 'Workbench did not acknowledge the command. Read the diagram before retrying a change.'
                : 'Workbench has not received the command. Open the start_session URL, connect the workbench, then retry.',
            ),
          commandTimeout,
        )
        signal?.addEventListener('abort', cancel, { once: true })
        session.command = {
          message: { id: randomUUID(), tool, args, expiresAt: Date.now() + commandTimeout },
          delivered: false,
          fail,
          succeed: (value) => finish(resolve, value),
        }
        deliver(session)
      })
    },

    close() {
      if (closed) return
      closed = true
      for (const session of sessions.values()) remove(session, 'MCP server stopped')
      server.close()
      server.closeAllConnections()
    },
  }
}
