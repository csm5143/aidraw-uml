#!/usr/bin/env node
import { fileURLToPath } from 'node:url'
import { runMcpServer } from '../packages/mcp-server/index.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const configured = process.env.AIDRAW_URL
const url = configured ?? 'http://127.0.0.1:5173/'
const marker = /<meta\s+name=["']aidraw-mcp["']\s+content=["']1["']\s*\/?>/i
let ownedWorkbench
let starting
let server
let stopping = false

async function probe() {
  let response
  try {
    response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(3000) })
  } catch (error) {
    if (error.cause?.code === 'ECONNREFUSED') return false
    throw Error(`无法连接本机工作台 ${url}，请检查 AIDRAW_URL 和运行状态。`)
  }
  if (response.ok && response.headers.get('content-type')?.includes('text/html') && response.body) {
    let head = ''
    for await (const chunk of response.body) {
      head += Buffer.from(chunk).toString('utf8')
      if (marker.test(head)) return true
      if (head.includes('</head>') || head.length > 65536) break
    }
  } else {
    await response.body?.cancel()
  }
  throw Error(`${url} 已被占用，返回的页面不支持 AIdraw 本地 MCP。请设置 AIDRAW_URL 指向已运行的新版工作台。`)
}

async function prepareWorkbench() {
  if (await probe()) return
  if (configured !== undefined) throw Error(`请先启动 AIDRAW_URL 指定的工作台：${url}`)
  const { createServer } = await import('vite')
  const vite = await createServer({
    root,
    logLevel: 'silent',
    clearScreen: false,
    server: { host: '127.0.0.1', port: 5173, strictPort: true, open: false },
  })
  try {
    await vite.listen()
    if (!(await probe())) throw Error(`无法启动本机工作台 ${url}`)
    ownedWorkbench = vite
  } catch (error) {
    await vite.close()
    // Another local client can win the listen race. Only reuse it after checking the workbench marker.
    if (await probe()) return
    throw error
  }
}

function ensureWorkbench() {
  if (stopping) throw Error('MCP 连接正在关闭。')
  starting ??= prepareWorkbench().finally(() => {
    starting = undefined
  })
  return starting
}

async function close() {
  if (stopping) return
  stopping = true
  await Promise.allSettled([server?.close(), starting])
  await ownedWorkbench?.close()
}

process.chdir(root)
process.stdin.once('end', close)
process.once('SIGINT', close)
process.once('SIGTERM', close)
try {
  server = await runMcpServer({ ensureWorkbench })
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : error}\n`)
  process.exitCode = 1
  await close()
}
