#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'
import { createBridge } from './bridge.mjs'
import specExamples from './spec-examples.json' with { type: 'json' }

const diagramType = z.enum(Object.keys(specExamples))
const sessionId = z.string().uuid().describe('Session ID returned by start_session.')

function openWorkbench(url) {
  const [program, args] =
    process.platform === 'win32'
      ? ['rundll32.exe', ['url.dll,FileProtocolHandler', url]]
      : process.platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]]
  const browser = spawn(program, args, { shell: false, detached: true, windowsHide: true, stdio: 'ignore' })
  browser.on('error', () =>
    process.stderr.write('Open the URL returned by start_session to connect the workbench.\n'),
  )
  browser.unref()
}

function respond(result) {
  return { structuredContent: result, content: [{ type: 'text', text: JSON.stringify(result) }] }
}

export async function runMcpServer({ ensureWorkbench = async () => {} } = {}) {
  const bridge = createBridge(process.env.AIDRAW_URL ?? 'http://127.0.0.1:5173/')
  const server = new McpServer(
    { name: 'aidraw-local', version: '0.1.0' },
    {
      instructions:
        'Pair with the local AIdraw workbench using start_session. Pass diagramType to start_session for its spec guide. Create a diagram once. Read again after user changes, then use targeted edit_diagram operations with the returned diagramId and revision. Keep the private pairing URL local.',
    },
  )
  const register = (name, description, input, readOnly, handler) => {
    server.registerTool(
      name,
      {
        description,
        inputSchema: z.object(input).strict(),
        annotations: { readOnlyHint: readOnly, openWorldHint: false },
      },
      async (args, context) => {
        try {
          return respond(await handler(args, context.signal))
        } catch (error) {
          return {
            isError: true,
            content: [{ type: 'text', text: error instanceof Error ? error.message : 'Tool call failed' }],
          }
        }
      },
    )
  }
  register(
    'start_session',
    'Open and pair a local workbench. Returns sessionId and a private URL for the local browser. Supply an existing sessionId to reuse its URL, and optional diagramType for creation guidance.',
    {
      sessionId: sessionId.optional(),
      diagramType: diagramType.optional(),
    },
    false,
    async (args) => {
      await ensureWorkbench()
      const pairing = await bridge.start(args.sessionId)
      if (!args.sessionId && process.env.AIDRAW_MCP_OPEN_BROWSER !== '0') openWorkbench(pairing.url)
      return args.diagramType ? { ...pairing, specExample: specExamples[args.diagramType] } : pairing
    },
  )
  const forward =
    (name) =>
    ({ sessionId: id, ...args }, signal) =>
      bridge.call(id, name, args, signal)
  register(
    'create_diagram',
    'Create a new editable drawing from a semantic spec. Use start_session with diagramType for its field guide. For E-R use {title,notation:"crow"|"chen",entities:[{id,name}],relationships:[]}. Endpoints in the spec use its local IDs. Use read_diagram for the editor-assigned IDs before a patch.',
    {
      sessionId,
      diagramType,
      spec: z.record(z.unknown()).describe('Structured fields specific to diagramType.'),
    },
    false,
    forward('create_diagram'),
  )
  register(
    'read_diagram',
    'Read the paired drawing, including diagramId, revision, current node/edge IDs and geometry. Read again after manual edits and before retrying a conflict.',
    {
      sessionId,
    },
    true,
    forward('read_diagram'),
  )
  register(
    'edit_diagram',
    'Apply an atomic set of local operations as one Undo step. Pass the exact diagramId, baseRevision and element IDs from read_diagram. For one crow E-R link use only {type:"addRelation",id:"new_link",kind:"erForeignKey",source:"<member node id>",target:"<menu node id>",fields:{sourceMultiplicity:"0..*",targetMultiplicity:"1",label:"属于"}}. Other common operations include {type:"rename",id,name}, {type:"editRelation",id,fields}, {type:"removeRelation",id}. On conflict read again.',
    {
      sessionId,
      diagramId: z.string().min(1).max(100),
      baseRevision: z.number().int().nonnegative(),
      operations: z
        .array(z.object({ type: z.string().min(1) }).passthrough())
        .min(1)
        .max(16),
    },
    false,
    forward('edit_diagram'),
  )

  await server.connect(new StdioServerTransport())
  const close = () => bridge.close()
  // StdioServerTransport may stop reading without closing an open HTTP listener.
  process.stdin.once('end', close)
  const previousClose = server.server.onclose
  server.server.onclose = () => {
    process.stdin.off('end', close)
    close()
    previousClose?.()
  }
  return server
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runMcpServer()
}
