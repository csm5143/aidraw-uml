import { expect, it, vi } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import { crossesNode } from '../core/checks'
import { EditorEngine } from '../core/editor'
import { emptyDiagram, makeEdge, makeNode, validateDiagram, worldPosition } from '../core/model'
import { renderSvg } from '../export/export'
import { selectionDocument } from '../export/selection'
import { compileAiDraft } from './ai-draft'
import { applyLocalEdit, buildLocalEdit, resolveSelectedContainment } from './ai-local-edit'
import { validateDeploymentDraft } from './deployment-draft'
import { measureAiRoutes, routePoints } from './ai-route-checks'

const coursework = {
  title: '校园二手交易平台部署图',
  nodes: [
    { id: 'client', kind: 'device', name: '客户端' },
    { id: 'server', kind: 'device', name: '应用服务器' },
    { id: 'runtime', kind: 'executionEnvironment', name: '正式运行环境', parent: 'server' },
    { id: 'app', kind: 'artifact', name: '交易服务包', parent: 'runtime' },
    { id: 'staging', kind: 'executionEnvironment', name: '预发布环境' },
    { id: 'assets', kind: 'artifact', name: '静态资源包' },
  ],
  relations: [
    { kind: 'communicationPath', source: 'client', target: 'runtime', label: 'HTTPS' },
    { kind: 'deploy', source: 'assets', target: 'server' },
  ],
}
const library = {
  title: '图书续借部署图',
  nodes: [
    { id: 'desk', kind: 'device', name: '馆员终端' },
    { id: 'application', kind: 'deploymentNode', name: '图书馆应用节点' },
    { id: 'runtime', kind: 'executionEnvironment', name: '应用运行环境', parent: 'application' },
    { id: 'renewal', kind: 'artifact', name: '续借服务安装包', parent: 'runtime' },
    { id: 'external', kind: 'deploymentNode', name: '预约系统节点' },
  ],
  relations: [
    { kind: 'communicationPath', source: 'desk', target: 'application' },
    { kind: 'communicationPath', source: 'application', target: 'external' },
  ],
}

it('keeps the shared server central and all six communication lines separate', () => {
  const leaves = Array.from({ length: 6 }, (_, i) => ({
    id: `terminal${i}`,
    kind: 'device',
    name: `终端 ${i + 1}`,
  }))
  const { document } = compileAiDraft('deployment', {
    title: '多终端部署',
    nodes: [...leaves, { id: 'db', kind: 'device', name: '数据库服务器' }],
    relations: leaves.map(({ id }) => ({ kind: 'communicationPath', source: id, target: 'db' })),
  })
  const server = document.nodes.find((node) => node.label === '数据库服务器')!
  const terminals = document.nodes.filter((node) => node.id !== server.id)
  expect(terminals.filter((node) => node.x < server.x)).toHaveLength(3)
  expect(terminals.filter((node) => node.x > server.x)).toHaveLength(3)
  expect(document.edges.every((edge) => edge.target === server.id && !crossesNode(document, edge))).toBe(true)
  expect(measureAiRoutes(document)).toEqual({ crossings: 0, overlap: 0, closeParallel: 0 })
})

it('validates references, hierarchy and deployment direction; keeps only one representation per deployment', () => {
  expect(() =>
    validateDeploymentDraft({
      ...coursework,
      nodes: [
        { id: 'one', kind: 'executionEnvironment', name: '一', parent: 'two' },
        { id: 'two', kind: 'executionEnvironment', name: '二', parent: 'one' },
      ],
      relations: [],
    }),
  ).toThrow('循环')
  expect(() =>
    validateDeploymentDraft({
      ...coursework,
      relations: [{ kind: 'deploy', source: 'server', target: 'app' }],
    }),
  ).toThrow('产物指向部署目标')
  const spec = validateDeploymentDraft({
    ...coursework,
    relations: [
      ...coursework.relations,
      { kind: 'deploy', source: 'app', target: 'runtime' },
      { kind: 'communicationPath', source: 'runtime', target: 'client', label: 'HTTPS' },
    ],
  })
  expect(spec.relations).toEqual(coursework.relations)
})

it.each([coursework, library])('lays out $title with nested artifacts and editable paths', (input) => {
  const { document, warnings } = compileAiDraft('deployment', input)
  expect(document.diagramType).toBe('deployment')
  expect(document.nodes.filter((n) => n.parentId)).toHaveLength(2)
  expect(document.edges.some((edge) => crossesNode(document, edge))).toBe(false)
  expect(measureAiRoutes(document)).toMatchObject({ crossings: 0, overlap: 0 })
  expect(warnings).toEqual([])
  expect(validateDiagram(JSON.parse(JSON.stringify(document)))).toEqual(document)
  const { svg } = renderSvg(document)
  const root = document.nodes.find((n) => n.label === input.nodes[1].name)!
  const artifact = document.nodes.find((n) => n.label === input.nodes[3].name)!
  expect(svg.indexOf(root.id)).toBeLessThan(svg.indexOf(artifact.id))
  expect(svg).toContain('«executionEnvironment»')
  expect(svg).toContain('«artifact»')
  expect(svg.includes('«deploy»')).toBe(input === coursework)
  const selection = selectionDocument(document, [root.id])
  expect(selection.nodes.map((n) => n.id)).toContain(artifact.id)
})

it('moves a nested subtree and its internal bends together, then preserves contents when deleting the parent', () => {
  const doc = emptyDiagram('deployment')
  const host = { ...makeNode('device', { x: 20, y: 25 }), width: 710, height: 430 }
  const runA = { ...makeNode('executionEnvironment', { x: 22, y: 100 }), parentId: host.id }
  const runB = { ...makeNode('executionEnvironment', { x: 360, y: 100 }), parentId: host.id }
  const artifact = { ...makeNode('artifact', { x: 22, y: 90 }), parentId: runA.id }
  const edge = {
    ...makeEdge(runA.id, runB.id, 'communicationPath'),
    routing: 'manual' as const,
    vertices: [{ x: 325, y: 225 }],
  }
  doc.nodes = [host, runA, runB, artifact]
  doc.edges = [edge]
  const engine = new EditorEngine(doc)
  const start = worldPosition(artifact, doc.nodes)
  engine.setSelection([host.id])
  engine.moveSelection(70, 30)
  const moved = engine.getSnapshot().document
  expect(worldPosition(moved.nodes[3], moved.nodes)).toEqual({ x: start.x + 70, y: start.y + 30 })
  expect(moved.edges[0].vertices).toEqual([{ x: 395, y: 255 }])
  engine.removeSelection()
  const after = engine.getSnapshot().document
  expect(after.nodes.find((n) => n.id === runA.id)?.parentId).toBeUndefined()
  expect(after.nodes.find((n) => n.id === artifact.id)?.parentId).toBe(runA.id)
  expect(after.edges).toEqual(moved.edges)
})

it('attaches a manual drop on a free canvas and resolves only the selected deployment change', () => {
  const engine = new EditorEngine(emptyDiagram('free'))
  engine.addNode('device', { x: 100, y: 40 })
  engine.addNode('artifact', { x: 128, y: 129 })
  engine.addNode('executionEnvironment', { x: 600, y: 40 })
  const [host, file, run] = engine.getSnapshot().document.nodes
  expect(file.parentId).toBe(host.id)
  engine.updateNode(run.id, { label: '预发布环境' })
  const doc = engine.getSnapshot().document
  const result = resolveSelectedContainment('把选中的产物移到「预发布环境」里', {
    document: doc,
    selected: [file.id],
  })
  expect(result?.action).toBe('edit')
  if (result?.action !== 'edit') throw Error('局部部署操作没有解析')
  const candidate = buildLocalEdit(doc, result.operations)
  expect(candidate.changes.map(({ id }) => id)).toEqual([file.id])
  expect(candidate.changes[0].label).toContain('部署归属：预发布环境')
  applyLocalEdit(engine, doc, candidate)
  expect(engine.getSnapshot().document.nodes.find((n) => n.id === file.id)?.parentId).toBe(run.id)
  engine.undo()
  expect(engine.getSnapshot().document.nodes.find((n) => n.id === file.id)?.parentId).toBe(host.id)
})

it('keeps a deployment arrow on the outside of its target after the target moves', () => {
  const { document } = compileAiDraft('deployment', coursework)
  const engine = new EditorEngine(document)
  const host = document.nodes.find((n) => n.label === '应用服务器')!
  engine.setSelection([host.id])
  engine.moveSelection(54, 54)
  const moved = engine.getSnapshot().document
  for (const edge of moved.edges) {
    const route = routePoints(moved, edge)
    expect(
      route.slice(1).every((p, i) => Math.abs(p.x - route[i].x) < 0.01 || Math.abs(p.y - route[i].y) < 0.01),
    ).toBe(true)
    expect(crossesNode(moved, edge)).toBe(false)
  }
})

it('compiles an attachment and retains component names in a continuing course chat', async () => {
  const call = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
    const raw = String(init?.body)
    expect(raw).toContain('交易服务包')
    expect(raw).toContain('校园二手交易平台组件图')
    return Response.json({ choices: [{ message: { content: JSON.stringify(coursework) } }] })
  })
  const result = await generateWithAi(
    {
      mode: 'chat',
      prompt: '根据附件画部署图',
      history: [],
      coursework: {
        brief: '校园二手交易',
        rules: [],
        drawings: [{ title: '校园二手交易平台组件图', kind: 'component' }],
      },
      attachments: [
        { type: 'text', name: '部署说明.txt', text: '交易服务包运行在应用服务器的正式运行环境。' },
      ],
    },
    { baseUrl: 'https://example.test/v1', apiKey: 'fixture', model: 'fixture' },
    new AbortController().signal,
    call,
  )
  expect(result).toMatchObject({ action: 'generate', diagramType: 'deployment' })
  expect(call).toHaveBeenCalledOnce()
})
