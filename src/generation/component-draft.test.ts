import { expect, it, vi } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import { EditorEngine } from '../core/editor'
import { crossesNode } from '../core/checks'
import { emptyDiagram, validateDiagram, worldPosition } from '../core/model'
import { canConnect, edgeCaption } from '../core/uml'
import { renderSvg } from '../export/export'
import { chatTarget } from './ai-chat-target'
import { compileAiDraft } from './ai-draft'
import { applyLocalEdit, buildLocalEdit, resolveSelectedReconnect } from './ai-local-edit'
import { measureAiRoutes, routePoints } from './ai-route-checks'
import { validateComponentDraft } from './component-draft'

const marketplace = {
  title: '校园二手交易平台组件图',
  nodes: [
    { id: 'web', kind: 'component', name: '交易前端' },
    { id: 'order', kind: 'component', name: '订单模块' },
    { id: 'admin', kind: 'component', name: '管理端' },
    { id: 'query', kind: 'interface', name: '订单查询接口' },
  ],
  relations: [
    { kind: 'dependency', source: 'web', target: 'order' },
    { kind: 'realization', source: 'order', target: 'query' },
    { kind: 'usage', source: 'admin', target: 'query' },
  ],
}
const library = {
  title: '图书续借组件图',
  nodes: [
    { id: 'portal', kind: 'component', name: '读者门户' },
    { id: 'desk', kind: 'component', name: '馆员工作台' },
    { id: 'renew', kind: 'component', name: '续借服务' },
    { id: 'booking', kind: 'component', name: '外部预约系统' },
    { id: 'request', kind: 'interface', name: '续借申请接口' },
    { id: 'reserved', kind: 'interface', name: '预约查询接口' },
  ],
  relations: [
    { kind: 'usage', source: 'portal', target: 'request' },
    { kind: 'usage', source: 'desk', target: 'request' },
    { kind: 'realization', source: 'renew', target: 'request' },
    { kind: 'usage', source: 'renew', target: 'reserved' },
    { kind: 'realization', source: 'booking', target: 'reserved' },
  ],
}

it('preserves class interfaces and checks real component endpoints on a free canvas', () => {
  const engine = new EditorEngine(emptyDiagram('free'))
  for (const [kind, x] of [
    ['component', 0],
    ['interface', 320],
    ['class', 650],
  ] as const)
    engine.addNode(kind, { x, y: 20 }, kind === 'component' ? 'component' : 'class')
  const [a, b, c] = engine.getSnapshot().document.nodes
  engine.connect(a.id, b.id, 'usage')
  engine.connect(a.id, b.id, 'realization')
  engine.connect(c.id, b.id, 'realization')
  expect(() => engine.connect(b.id, a.id, 'usage')).toThrow()
  expect(() => engine.connect(a.id, c.id, 'dependency')).toThrow()
  expect(canConnect('class', 'class', 'interface', 'usage')).toBe(false)
  const persisted = JSON.parse(JSON.stringify(engine.getSnapshot().document))
  expect(new EditorEngine(persisted).getSnapshot().document.edges).toHaveLength(3)
})

it('rejects missing and reversed endpoints before layout, and removes duplicate draft edges', () => {
  expect(() =>
    validateComponentDraft({
      ...marketplace,
      relations: [{ kind: 'usage', source: 'query', target: 'order' }],
    }),
  ).toThrow('方向或类型无效')
  expect(() =>
    validateComponentDraft({
      ...marketplace,
      relations: [{ kind: 'dependency', source: 'web', target: 'missing' }],
    }),
  ).toThrow('不存在的端点')
  const draft = validateComponentDraft({
    ...marketplace,
    relations: [...marketplace.relations, marketplace.relations[2]],
  })
  expect(draft.relations).toHaveLength(3)
})

it('uses one focused image request and keeps modelled groups editable and exportable', async () => {
  const { title: _, ...spec } = marketplace
  const grouped = {
    ...spec,
    groups: [{ id: 'clients', name: '访问层' }],
    nodes: spec.nodes.map((node) =>
      node.id === 'web' || node.id === 'admin' ? { ...node, parent: 'clients' } : node,
    ),
  }
  const call = vi.fn<typeof fetch>().mockImplementation(async (_url, request) => {
    const { messages } = JSON.parse(String(request?.body))
    expect(messages[0].content).toContain('分组不是组件')
    expect(messages[0].content).not.toContain('活动图 {')
    expect(messages[1].content[1]).toMatchObject({ type: 'image_url' })
    return Response.json({
      choices: [{ message: { content: JSON.stringify({ type: 'component', version: '1.0', ...grouped }) } }],
    })
  })
  const result = await generateWithAi(
    {
      mode: 'chat',
      prompt: '请根据附件重绘一张组件图',
      history: [],
      attachments: [{ type: 'image', name: '组件图.png', mime: 'image/png', data: 'AA==' }],
    },
    { baseUrl: 'https://example.test/v1', model: 'mock', apiKey: 'fake' },
    AbortSignal.timeout(2000),
    call,
  )
  expect(call).toHaveBeenCalledOnce()
  if (!('action' in result) || result.action !== 'generate') throw Error('没有生成图纸')
  const { document } = compileAiDraft('component', result.spec)
  expect(document.title).toBe('组件图')
  const group = document.nodes.find((node) => node.kind === 'groupFrame')!
  const child = document.nodes.find((node) => node.label === '交易前端')!
  expect(child.parentId).toBe(group.id)
  expect(document.edges).toHaveLength(grouped.relations.length)
  const { svg } = renderSvg(document)
  expect(svg.split(`id="${group.id}"`).length - 1).toBe(1)
  const engine = new EditorEngine(JSON.parse(JSON.stringify(document)))
  engine.setSelection([group.id])
  const position = worldPosition(child, document.nodes)
  engine.moveSelection(24, 32)
  const changed = engine.getSnapshot().document
  expect(worldPosition(changed.nodes.find((node) => node.id === child.id)!, changed.nodes)).toEqual({
    x: position.x + 24,
    y: position.y + 32,
  })
  expect(changed.edges.map(({ id, source, target }) => [id, source, target])).toEqual(
    document.edges.map(({ id, source, target }) => [id, source, target]),
  )
  expect(() =>
    validateComponentDraft({
      ...grouped,
      title: '组件图',
      relations: [{ kind: 'dependency', source: 'clients', target: 'order' }],
    }),
  ).toThrow('不存在的端点')
})

it.each([marketplace, library])('routes and exports $title as editable UML', (spec) => {
  const { document } = compileAiDraft('component', spec)
  expect(document.diagramType).toBe('component')
  expect(document.nodes).toHaveLength(spec.nodes.length)
  expect(document.edges).toHaveLength(spec.relations.length)
  expect(document.edges.some((edge) => crossesNode(document, edge))).toBe(false)
  expect(measureAiRoutes(document)).toMatchObject({ overlap: 0, crossings: 0 })
  expect(validateDiagram(JSON.parse(JSON.stringify(document)))).toEqual(document)
  const { svg, width, height } = renderSvg(document)
  expect(width * height).toBeGreaterThan(0)
  expect(svg).toContain('«use»')
  expect(svg).toContain('stroke-dasharray="5 4"')
  expect(svg).toMatch(/marker-end="url\(#.*generalization/)
})

it('recognizes both diagram names and recompiles a model draft from a text attachment', async () => {
  const call = vi.fn<typeof fetch>().mockImplementation(async (_url, request) => {
    const raw = String(request?.body)
    expect(raw).toContain('续借申请接口')
    expect(raw).toContain('外部预约系统')
    return Response.json({ choices: [{ message: { content: JSON.stringify(library) } }] })
  })
  const answer = await generateWithAi(
    {
      mode: 'chat',
      prompt: '根据附件画构件图',
      history: [],
      attachments: [
        {
          type: 'text',
          name: '图书续借课设.txt',
          text: '读者门户和馆员工作台使用续借申请接口，由续借服务实现；续借服务使用外部预约系统实现的预约查询接口。',
        },
      ],
    },
    { baseUrl: 'https://example.test/v1', model: 'mock', apiKey: 'fake' },
    new AbortController().signal,
    call,
  )
  expect(answer).toMatchObject({ action: 'generate', diagramType: 'component' })
  expect('spec' in answer && compileAiDraft('component', answer.spec).document.nodes).toHaveLength(6)
  expect(call).toHaveBeenCalledOnce()
  expect(
    chatTarget('把构件图里的订单服务改名', [{ kind: 'component', title: '交易架构', id: 'a' }]),
  ).toMatchObject({ action: 'target', diagram: { id: 'a' } })
})

it('adds an interface and reconnects the selected usage without moving unrelated elements, then undoes', () => {
  const { document } = compileAiDraft('component', marketplace)
  const usage = document.edges.find((edge) => edge.kind === 'usage')!
  const added = buildLocalEdit(document, [
    { type: 'addNode', id: 'audit', kind: 'interface', name: '审核查询接口' },
    {
      type: 'addRelation',
      id: 'provides-audit',
      kind: 'realization',
      source: document.nodes.find((node) => node.label === '订单模块')!.id,
      target: 'audit',
    },
  ])
  const engine = new EditorEngine(added.document)
  const base = engine.getSnapshot().document
  const resolved = resolveSelectedReconnect('把这根线的终点改接到审核查询接口', {
    document: base,
    selected: [usage.id],
  })
  expect(resolved).toMatchObject({
    action: 'edit',
    operations: [{ type: 'reconnect', id: usage.id, target: 'audit' }],
  })
  if (resolved?.action !== 'edit') throw Error('没有解析出对指定关系的改接')
  const candidate = buildLocalEdit(base, resolved.operations)
  expect(candidate.document.nodes).toEqual(base.nodes)
  expect(candidate.document.edges.filter((edge) => edge.id !== usage.id)).toEqual(
    base.edges.filter((edge) => edge.id !== usage.id),
  )
  expect(candidate.document.edges.find((edge) => edge.id === usage.id)).toMatchObject({ target: 'audit' })
  const moved = candidate.document.edges.find((edge) => edge.id === usage.id)!
  expect(edgeCaption(moved)).toBe('«use»')
  const other = routePoints(
    candidate.document,
    candidate.document.edges.find((edge) => edge.id === 'provides-audit')!,
  ).at(-1)!
  const next = routePoints(candidate.document, moved).at(-1)!
  expect(Math.hypot(other.x - next.x, other.y - next.y)).toBeGreaterThanOrEqual(18)
  applyLocalEdit(engine, base, candidate)
  engine.undo()
  expect(engine.getSnapshot().document.edges).toEqual(base.edges)
})
