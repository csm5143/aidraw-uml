import { describe, expect, it, vi } from 'vitest'
import { EditorEngine } from '../core/editor'
import { bankSample } from '../core/samples'
import { emptyDiagram, makeEdge, makeNode } from '../core/model'
import { contentSize, nodeParts } from '../core/notation'
import { compileAiDraft } from './ai-draft'
import {
  applyLocalEdit,
  assertLocalSelection,
  buildLocalEdit,
  describeLocalCanvas,
  resolveComponentInterfaceReconnect,
  resolveChenAttributeRemoval,
} from './ai-local-edit'
import { reconcileCourseworkRequirements } from './coursework-coverage'
import { activitySamples } from './activity-samples'
import { classSample } from './class-sample'
import { sequenceSample } from './sequence-sample'
import { stateSample } from './state-sample'
import { generateWithAi } from '../../server/diagram-ai'
import { inspectAiRoutes, measureAiRoutes, routeEntersEndpoint, routePoints } from './ai-route-checks'
import { crossesNode } from '../core/checks'
import { renderSvg } from '../export/export'
import { routeLabelConflicts } from './ai-local-routing'
import { END } from './activity-spec'
import { relationVisual } from '../core/uml'
import { labelOverflows, fitDiamondLabel } from '../core/text'
import { activityLaneHeaders, activityRouteHitsHeader } from './activity-layout'

describe('precise local Chen editing', () => {
  function warehouse() {
    const doc = emptyDiagram('er')
    doc.nodes = [
      { ...makeNode('erEntity', { x: 80, y: 180 }), id: 'intake', label: '入库单' },
      { ...makeNode('erRelationship', { x: 330, y: 173 }), id: 'batch', label: '分批入库' },
      { ...makeNode('erEntity', { x: 650, y: 180 }), id: 'purchase', label: '采购单' },
      { ...makeNode('erRelationship', { x: 330, y: 340 }), id: 'move', label: '入库流转' },
      { ...makeNode('erEntity', { x: 650, y: 347 }), id: 'movement', label: '货品流转记录' },
    ]
    doc.edges = [
      { ...makeEdge('batch', 'intake', 'erParticipation'), id: 'many' },
      { ...makeEdge('purchase', 'batch', 'erParticipation'), id: 'one', sourceMultiplicity: '1' },
      { ...makeEdge('intake', 'move', 'erParticipation'), id: 'movement-route' },
      { ...makeEdge('movement', 'move', 'erParticipation'), id: 'movement-record' },
    ]
    return doc
  }

  async function chat(document: ReturnType<typeof warehouse>, prompt: string, selected: string[]) {
    const provider = vi.fn<typeof fetch>()
    const result = await generateWithAi({
      mode: 'chat', prompt, attachments: [], history: [],
      current: { kind: 'er', title: document.title, canvas: { document, selected } },
    }, {}, new AbortController().signal, provider)
    expect(provider).not.toHaveBeenCalled()
    return result
  }

  function applyAndUndo(base: ReturnType<typeof warehouse>, operations: unknown, ids: string[]) {
    const engine = new EditorEngine(base)
    const prior = engine.getSnapshot().document
    engine.commit('手动移动图形', (doc) => { doc.nodes.find(({ id }) => id === 'movement')!.x += 12 })
    const before = engine.getSnapshot().document
    const preview = buildLocalEdit(before, operations)
    expect(preview.changes.map(({ id }) => id)).toEqual(ids)
    expect(preview.document.nodes.map(({ id, x, y }) => [id, x, y])).toEqual(
      before.nodes.map(({ id, x, y }) => [id, x, y]),
    )
    expect(applyLocalEdit(engine, before, preview)).toBe(true)
    engine.undo()
    expect(engine.getSnapshot().document.nodes).toEqual(before.nodes)
    expect(engine.getSnapshot().document.edges).toEqual(before.edges)
    expect(engine.getSnapshot().canUndo).toBe(true)
    engine.undo()
    expect(engine.getSnapshot().document.nodes).toEqual(prior.nodes)
    return preview.document
  }

  it('fills only the missing entity end and respects reversed storage direction', async () => {
    const base = warehouse()
    const result = await chat(base, '给这条联系补上文档明确写出的 1:N 基数。', ['many'])
    expect(result).toMatchObject({ action: 'edit', operations: [
      { type: 'editRelation', id: 'many', fields: { targetMultiplicity: 'N' } },
    ] })
    if (!('operations' in result)) throw Error('Expected a cardinality edit')
    const document = applyAndUndo(base, result.operations, ['many'])
    expect(document.edges[0]).toMatchObject({ source: 'batch', target: 'intake', targetMultiplicity: 'N' })
    expect(document.edges.slice(1)).toEqual(base.edges.slice(1))
    expect(await chat(document, '给这条联系补上文档明确写出的 1:N 基数。', ['many'])).toMatchObject({ action: 'reply' })
  })

  it('asks for the sides of an ambiguous ratio and accepts the explicitly named order', async () => {
    const base = warehouse()
    delete base.edges[1].sourceMultiplicity
    expect(await chat(base, '给这条联系补上 1:N 基数。', ['batch'])).toMatchObject({
      action: 'question', message: expect.stringMatching(/入库单.*采购单/u),
    })
    const result = await chat(base, '把「采购单」与「入库单」之间的联系基数改为１：ｎ。', [])
    expect(result).toMatchObject({ action: 'edit' })
    if (!('operations' in result)) throw Error('Expected an ordered cardinality edit')
    const document = applyAndUndo(base, result.operations, ['many', 'one'])
    expect(document.edges[0].targetMultiplicity).toBe('N')
    expect(document.edges[1].sourceMultiplicity).toBe('1')
  })

  it('renames one selected entity using the connection-preserving wording', async () => {
    const base = warehouse()
    const result = await chat(base, '把这个实体改名为「采购订单」，并沿用它现有的连接。', ['purchase'])
    expect(result).toMatchObject({ action: 'edit' })
    if (!('operations' in result)) throw Error('Expected an entity rename')
    const document = applyAndUndo(base, result.operations, ['purchase'])
    expect(document.nodes.find(({ id }) => id === 'purchase')?.label).toBe('采购订单')
    expect(document.edges).toEqual(base.edges)
  })

  it('separates a line from a cardinality while keeping the other connector intact', async () => {
    const base = warehouse()
    const route = base.edges.find(({ id }) => id === 'movement-route')!
    Object.assign(base.edges[0], { source: 'intake', target: 'batch', sourceMultiplicity: 'N' })
    const layout = (drawing: typeof base) => renderSvg(drawing, {}, { collectLayout: true }).layout!
    const cardinality = layout(base).texts.find(({ cell }) => cell === 'many')!
    const x = cardinality.box.x + cardinality.box.width / 2
    const y = cardinality.box.y + cardinality.box.height / 2
    route.routing = 'manual'
    route.vertices = [{ x, y }, { x, y: 305 }]
    expect(inspectAiRoutes(base)).toEqual([])
    expect([...routeLabelConflicts(layout(base), route.id)].map((key) => JSON.parse(key))).toEqual([
      [route.id, 'many', 'N'],
    ])
    const result = await chat(base, '把这条线移开一点，避免压到文字。', [route.id])
    expect(result).toMatchObject({ action: 'edit' })
    if (!('operations' in result)) throw Error('Expected a path edit')
    const document = applyAndUndo(base, result.operations, [route.id])
    expect(routeLabelConflicts(layout(document), route.id).size).toBe(0)
    expect(inspectAiRoutes(document)).toEqual([])
    expect(document.edges.filter(({ id }) => id !== route.id)).toEqual(base.edges.filter(({ id }) => id !== route.id))
  })
})

it('removes every Chen attribute and relayouts the same entities and relations in one undo', async () => {
  const attrs = (owner: string) => Array.from({ length: 5 }, (_, i) => ({ name: owner + '字段' + (i + 1) }))
  const base = compileAiDraft('er', {
    scope: 'system', notation: 'chen', title: '教学 E-R 总图',
    entities: [
      { id: 'student', name: '学生', attributes: attrs('学生') },
      { id: 'course', name: '课程', attributes: attrs('课程') },
      { id: 'teacher', name: '教师', attributes: attrs('教师') },
    ],
    relationships: [
      { name: '选修', attributes: [{ name: '成绩' }, { name: '选修日期' }], participants: [
        { entity: 'student', cardinality: 'M' }, { entity: 'course', cardinality: 'N' },
      ] },
      { name: '讲授', participants: [{ entity: 'teacher', cardinality: '1' }, { entity: 'course', cardinality: 'N' }] },
    ],
  }).document
  const line = base.edges.find(({ kind }) => kind === 'erParticipation')!
  ;[line.target, line.source] = [line.source, line.target]
  ;[line.targetMultiplicity, line.sourceMultiplicity] = [line.sourceMultiplicity, line.targetMultiplicity]
  const original = structuredClone(base)
  const call = vi.fn<typeof fetch>()
  const prompt = '请把这张E-R总图的属性全部删除，然后重新排好布局。'
  const answer = await generateWithAi({
    mode: 'chat', prompt, history: [], attachments: [{ type: 'text', name: '题面', text: '原始教学需求' }],
    newAttachmentCount: 0,
    current: { kind: 'er', title: base.title, canvas: { document: base, selected: [] }, unpublished: true, pending: true },
  }, {}, new AbortController().signal, call)
  expect(answer).toMatchObject({ action: 'edit', operations: [{ type: 'removeChenAttributes', reflow: true }] })
  expect(call).not.toHaveBeenCalled()
  if (!('operations' in answer)) throw Error('Expected a local edit')
  const preview = buildLocalEdit(base, answer.operations)
  const retained = base.nodes.filter(({ kind }) => kind !== 'erAttribute')
  expect(base).toEqual(original)
  expect(preview.document.nodes.map(({ id, label }) => [id, label])).toEqual(retained.map(({ id, label }) => [id, label]))
  expect(preview.document.nodes.map(({ x, y }) => [x, y])).not.toEqual(retained.map(({ x, y }) => [x, y]))
  const links = (doc: typeof base) => doc.edges.filter(({ kind }) => kind === 'erParticipation')
    .map(({ id, source, target, sourceMultiplicity, targetMultiplicity }) => [id, source, target, sourceMultiplicity, targetMultiplicity])
  expect(links(preview.document)).toEqual(links(base))
  expect(preview.document.edges).toHaveLength(4)
  expect(reconcileCourseworkRequirements([
    { kind: 'attribute', owner: '选修', ownerKind: 'relationship', name: '成绩' },
    { kind: 'cardinality', relationship: '选修', entity: '学生', value: 'M' },
  ], [], prompt, base, preview.document)).toEqual([
    { kind: 'cardinality', relationship: '选修', entity: '学生', value: 'M' },
  ])
  const engine = new EditorEngine(base)
  expect(applyLocalEdit(engine, engine.getSnapshot().document, preview)).toBe(true)
  expect(engine.getSnapshot().document.nodes).toHaveLength(5)
  engine.undo()
  expect(engine.getSnapshot().document.nodes).toEqual(original.nodes)
  expect(engine.getSnapshot().document.edges).toEqual(original.edges)
  expect(resolveChenAttributeRemoval('只删除学生的属性，重新排版', { document: base, selected: [] })).toBeUndefined()
  expect(resolveChenAttributeRemoval('不要删除属性，只重新排版', { document: base, selected: [] })).toBeUndefined()
  expect(resolveChenAttributeRemoval('属性都去掉，图重新排一下', { document: base, selected: [] })).toMatchObject({ action: 'edit' })
  expect(resolveChenAttributeRemoval('删除属性，保持原布局', { document: base, selected: [] })).toMatchObject({
    action: 'edit', operations: [{ type: 'removeChenAttributes', reflow: false }],
  })
})

it('locates a repeated edge label from selection, preserving the other edge and every node', async () => {
  const base = emptyDiagram('usecase')
  base.nodes = [
    { ...makeNode('actor', { x: 0, y: 0 }), label: '读者' },
    { ...makeNode('usecase', { x: 200, y: 0 }), label: '申请' },
    { ...makeNode('usecase', { x: 200, y: 120 }), label: '归还' },
  ]
  const [actor, loan, refund] = base.nodes
  base.edges = [
    { ...makeEdge(actor.id, loan.id, 'association'), label: '办理' },
    { ...makeEdge(actor.id, refund.id, 'association'), label: '办理' },
  ]
  const call = vi.fn<typeof fetch>()
  const request = {
    mode: 'chat', prompt: '把用例图中的「办理」的标签改成「受理」', history: [], attachments: [],
    current: { kind: base.diagramType, title: base.title, canvas: { document: base, selected: [] as string[] } },
  }
  const run = () => generateWithAi(request, {}, new AbortController().signal, call)
  await expect(run()).resolves.toMatchObject({ action: 'question', message: expect.stringContaining('有多个图元') })
  request.current.canvas.selected = [base.edges[1].id]
  const result = await run()
  expect(result).toMatchObject({ action: 'edit' })
  if (!('operations' in result)) throw Error('Expected a local edit')
  const after = buildLocalEdit(base, result.operations as Parameters<typeof buildLocalEdit>[1]).document
  expect(after.nodes).toEqual(base.nodes)
  expect(after.edges).toEqual([base.edges[0], { ...base.edges[1], label: '受理' }])
  expect(call).not.toHaveBeenCalled()
})

it('keeps explicitly named edges and their endpoints in a partial canvas', () => {
  const document = emptyDiagram('free')
  document.nodes = Array.from({ length: 94 }, (_, index) => ({
    ...makeNode('rectangle', { x: index * 200, y: 0 }), label: `图形${index}`,
  }))
  document.edges = document.nodes.slice(1).map((node, index) => ({
    ...makeEdge(document.nodes[index].id, node.id), label: `路线${index}`,
  }))
  const target = document.edges.at(-1)!
  const context = describeLocalCanvas({ document, selected: [] }, false, `调整「${target.label}」的终点`)
  expect(context.partial).toBe(true)
  expect(context.edges[0].id).toBe(target.id)
  expect(context.nodes.slice(0, 2).map(({ id }) => id)).toEqual([target.source, target.target])
  expect(context.nodes[0]).not.toHaveProperty('x')
})

it('repairs an off-selection edit while keeping the valid operation', async () => {
  const document = compileAiDraft('class', classSample).document
  const [selected, unrelated] = document.nodes
  const patch = { type: 'rename', id: selected.id, name: '新名称' }
  const edits = [[patch, { type: 'removeNode', id: unrelated.id }], [patch]]
  const call = vi.fn<typeof fetch>(async () => Response.json({ choices: [{
    message: { content: JSON.stringify({ action: 'edit', operations: edits.shift() }) },
  }] }))
  const result = await generateWithAi({
    mode: 'chat', prompt: '只修改选中的类，把名称换成「新名称」', history: [], attachments: [],
    current: { kind: document.diagramType, title: document.title, canvas: { document, selected: [selected.id] } },
  }, { baseUrl: 'https://model.example', apiKey: 'fixture', model: 'fixture' }, new AbortController().signal, call)
  expect(result).toMatchObject({ action: 'edit', operations: [patch] })
  expect(call).toHaveBeenCalledTimes(2)
  const { messages } = JSON.parse(String(call.mock.calls[1][1]?.body))
  expect(messages[0].content).toMatch(/JSON/iu)
  expect(messages[0].content).not.toContain('对应 spec：')
  expect(messages.at(-1).content).toContain('只修正未通过校验的局部操作')
  expect(messages.at(-2)).toMatchObject({ role: 'assistant', content: expect.stringContaining(unrelated.id) })
})

function menuLaneDiagram() {
  return compileAiDraft('activity', {
    specVersion: 1,
    title: '菜单规划与饮食记录系统',
    mode: 'lanes',
    roles: [
      { id: 'family', name: '家庭成员' },
      { id: 'system', name: '系统' },
    ],
    steps: [
      { id: 'create', kind: 'action', label: '创建本周菜单', roleId: 'family', next: 'choose' },
      { id: 'choose', kind: 'action', label: '选择菜品', roleId: 'family', next: 'done' },
      {
        id: 'done',
        kind: 'decision',
        label: '菜品是否已选完',
        roleId: 'family',
        branches: [
          { guard: '还有菜品待选', target: 'choose' },
          { guard: '选菜完成', target: 'list' },
        ],
      },
      { id: 'list', kind: 'action', label: '生成备菜清单', roleId: 'system', next: 'view' },
      { id: 'view', kind: 'action', label: '查看备菜清单并按单备菜', roleId: 'family', next: END },
    ],
  }).document
}

describe('AI local edits', () => {
  it('places an inserted menu action in flow order without hugging the lane divider', () => {
    const base = menuLaneDiagram()
    const { nodes, edges } = base
    const group = nodes.find((node) => node.lanes)!
    const list = nodes.find((node) => node.label === '生成备菜清单')!
    const completed = edges.find((edge) => edge.guard === '选菜完成')!
    const decision = nodes.find((node) => node.id === completed.source)!
    const preview = buildLocalEdit(base, [
      { type: 'addNode', id: 'summarize', kind: 'action', name: '按食材汇总用量', near: list.id },
      { type: 'reconnect', id: completed.id, target: 'summarize' },
      { type: 'addRelation', id: 'next', kind: 'controlFlow', source: 'summarize', target: list.id },
    ])
    const result = preview.document
    const inserted = result.nodes.find((node) => node.id === 'summarize')!
    const guarded = result.edges.find((edge) => edge.id === completed.id)!
    const next = result.edges.find((edge) => edge.id === 'next')!
    const divider = group.x + group.lanes![0].width
    expect(inserted).toMatchObject({ parentId: group.id, laneId: list.laneId })
    expect(inserted.y + inserted.height / 2).toBeGreaterThanOrEqual(decision.y + decision.height / 2)
    expect(inserted.y + inserted.height).toBeLessThan(list.y)
    expect(routePoints(result, next)).toHaveLength(2)
    expect(guarded).toMatchObject({ source: decision.id, target: inserted.id, guard: '选菜完成' })
    const path = routePoints(result, guarded)
    expect(
      path.slice(1).every((point, i) => point.x !== path[i].x || Math.abs(point.x - divider) >= 20),
    ).toBe(true)
    expect(crossesNode(result, guarded)).toBe(false)
    expect(result.nodes.filter((node) => node.id !== inserted.id)).toEqual(nodes)
    expect(result.edges.filter((edge) => edge !== guarded && edge !== next)).toEqual(
      edges.filter((edge) => edge !== completed),
    )

    const engine = new EditorEngine(base)
    const snapshot = engine.getSnapshot().document
    expect(applyLocalEdit(engine, snapshot, preview)).toBe(true)
    engine.undo()
    expect(engine.getSnapshot().document.nodes).toEqual(nodes)
    expect(engine.getSnapshot().document.edges).toEqual(edges)
    engine.redo()
    expect(engine.getSnapshot().document.nodes).toEqual(result.nodes)
    expect(engine.getSnapshot().document.edges).toEqual(result.edges)
  })

  it.each([
    'near the review step',
    'without a placement hint',
    'reconnecting the terminal edge at its source',
  ])('places a new menu confirmation below the list when the model responds %s', (variant) => {
    const before = menuLaneDiagram()
    const completed = before.edges.find(({ guard }) => guard === '选菜完成')!
    const base = buildLocalEdit(before, [
      { type: 'addNode', id: 'summarize', kind: 'action', name: '按食材汇总用量', near: completed.target },
      { type: 'reconnect', id: completed.id, target: 'summarize' },
      { type: 'addRelation', id: 'next', kind: 'controlFlow', source: 'summarize', target: completed.target },
    ]).document
    const final = base.nodes.find(({ kind }) => kind === 'activityFinal')!
    const view = base.nodes.find(({ label }) => label === '查看备菜清单并按单备菜')!
    const choose = base.nodes.find(({ label }) => label === '选择菜品')!
    const originalRetry = base.edges.find(({ guard }) => guard === '还有菜品待选')!
    const finish = base.edges.find(({ target }) => target === final.id)!
    const fromEnd = variant === 'reconnecting the terminal edge at its source'
    const enter = {
      type: 'addRelation',
      id: 'enter',
      kind: 'controlFlow',
      source: view.id,
      target: 'confirmation',
    }
    const confirm = {
      type: 'addRelation',
      id: 'confirmed',
      kind: 'controlFlow',
      source: 'confirmation',
      target: final.id,
      fields: { guard: '清单没问题' },
    }
    const preview = buildLocalEdit(base, [
      {
        type: 'addNode',
        id: 'confirmation',
        kind: 'decision',
        name: '清单是否有漏选菜品？',
        ...(variant === 'without a placement hint' ? {} : { near: fromEnd ? completed.target : view.id }),
      },
      ...(fromEnd
        ? [
            { type: 'reconnect', id: finish.id, source: 'confirmation' },
            { type: 'editRelation', id: finish.id, fields: confirm.fields },
            enter,
          ]
        : [{ type: 'reconnect', id: finish.id, target: 'confirmation' }, confirm]),
      {
        type: 'addRelation',
        id: 'retry',
        kind: 'controlFlow',
        source: 'confirmation',
        target: choose.id,
        fields: { guard: '有菜漏选，补选' },
      },
    ])
    const { document } = preview
    const confirmation = document.nodes.find(({ id }) => id === 'confirmation')!
    expect(confirmation.y).toBeGreaterThan(view.y + view.height)
    expect(confirmation.laneId).toBe(view.laneId)
    expect(labelOverflows(confirmation)).toBe(false)
    expect(fitDiamondLabel(confirmation).fontSize).toBe(confirmation.style.fontSize)
    expect(document.nodes.find(({ id }) => id === final.id)!.y).toBeGreaterThan(
      confirmation.y + confirmation.height,
    )
    expect(document.edges.find(({ id }) => id === 'retry')).toMatchObject({
      source: confirmation.id,
      target: originalRetry.target,
      guard: '有菜漏选，补选',
    })
    expect(document.edges.find(({ id }) => id === (fromEnd ? finish.id : 'confirmed'))).toMatchObject({
      source: confirmation.id,
      target: final.id,
      guard: '清单没问题',
    })
    expect(inspectAiRoutes(document)).toEqual([])
    expect(preview.warnings).toEqual([])
    const retry = document.edges.find(({ id }) => id === 'retry')!
    const leftmost = (edge: typeof retry) => Math.min(...routePoints(document, edge).map(({ x }) => x))
    expect(leftmost(originalRetry) - leftmost(retry)).toBeGreaterThanOrEqual(20)
    const headers = activityLaneHeaders(document.nodes)
    for (const edge of document.edges.filter(
      ({ source, target }) => source === confirmation.id || target === confirmation.id,
    )) {
      const path = routePoints(document, edge)
      expect(activityRouteHitsHeader(path, headers)).toBe(false)
      expect(path.slice(1).every((p, i) => p.x === path[i].x || p.y === path[i].y)).toBe(true)
    }
    expect(document.edges.some((edge) => crossesNode(document, edge))).toBe(false)
    expect(
      document.nodes.filter(
        ({ id, kind }) => id !== confirmation.id && id !== final.id && kind !== 'swimlaneGroup',
      ),
    ).toEqual(base.nodes.filter(({ id, kind }) => id !== final.id && kind !== 'swimlaneGroup'))
    expect(
      document.edges.filter(({ id }) => ![finish.id, 'confirmed', 'enter', 'retry'].includes(id)),
    ).toEqual(base.edges.filter(({ id }) => id !== finish.id))

    const engine = new EditorEngine(base)
    expect(applyLocalEdit(engine, engine.getSnapshot().document, preview)).toBe(true)
    engine.undo()
    expect(engine.getSnapshot().document.nodes).toEqual(base.nodes)
    expect(engine.getSnapshot().document.edges).toEqual(base.edges)
    engine.redo()
    expect(engine.getSnapshot().document.nodes).toEqual(document.nodes)
    expect(engine.getSnapshot().document.edges).toEqual(document.edges)
  })

  it('renders the complete Chinese question inside a legacy 64-pixel decision', () => {
    const decision = { ...makeNode('decision', { x: 0, y: 0 }), label: '清单是否有漏选菜品？' }
    const rows = nodeParts(decision).filter(({ tag }) => tag === 'text')
    expect(rows.map(({ text }) => text).join('')).toBe(decision.label)
    for (const { attrs, text } of rows) {
      const size = Number(attrs.fontSize)
      const halfInk = ([...text!].length * size) / 2
      const edge = Math.abs(Number(attrs.y) - decision.height / 2) + size * 0.62
      expect(halfInk / (decision.width / 2) + edge / (decision.height / 2)).toBeLessThan(1)
    }
  })

  it('removes old cross-lane bends when the end of an equipment return flow changes lanes', () => {
    const drawing = compileAiDraft('activity', {
      specVersion: 1,
      title: '实验室设备借还',
      mode: 'lanes',
      roles: [
        { id: 'student', name: '学生' },
        { id: 'admin', name: '管理员' },
        { id: 'assets', name: '资产系统' },
      ],
      steps: [
        { id: 'return', kind: 'action', label: '归还设备', roleId: 'student', next: 'check' },
        {
          id: 'check',
          kind: 'decision',
          label: '设备是否完好？',
          roleId: 'admin',
          branches: [
            { guard: '完好', target: 'stock' },
            { guard: '损坏', target: 'repair' },
          ],
        },
        { id: 'stock', kind: 'action', label: '更新库存', roleId: 'assets', next: 'close' },
        { id: 'repair', kind: 'action', label: '创建维修单', roleId: 'assets', next: 'close' },
        { id: 'close', kind: 'action', label: '关闭借用单', roleId: 'admin', next: END },
      ],
    }).document
    const engine = new EditorEngine(drawing)
    const base = engine.getSnapshot().document
    const group = base.nodes.find((node) => node.lanes)!
    const [student, admin, assets] = group.lanes!
    const moved = base.nodes.filter(
      (node) => node.label === '关闭借用单' || node.kind === 'merge' || node.kind === 'activityFinal',
    )
    const repair = base.nodes.find((node) => node.label === '创建维修单')!
    const pathBefore = base.edges.find((edge) => edge.source === repair.id)!
    const laneLeft = group.x + student.width + admin.width
    expect(routePoints(base, pathBefore).some(({ x }) => x < laneLeft)).toBe(true)
    const preview = buildLocalEdit(
      base,
      moved.map(({ id }) => ({ type: 'moveToLane', id, group: group.id, lane: assets.id })),
    )
    const updatedPath = preview.document.edges.find((edge) => edge.id === pathBefore.id)!
    expect(routePoints(preview.document, updatedPath).every(({ x }) => x > laneLeft)).toBe(true)
    for (const [index, edge] of base.edges.entries()) {
      const next = preview.document.edges[index]
      expect(next).toMatchObject({ id: edge.id, source: edge.source, target: edge.target })
      expect(next.guard).toBe(edge.guard)
      if (!moved.some(({ id }) => id === edge.source || id === edge.target)) expect(next).toEqual(edge)
    }
    expect(preview.changes.some(({ id, label }) => id === pathBefore.id && label.includes('路径'))).toBe(true)
    expect(applyLocalEdit(engine, base, preview)).toBe(true)
    engine.undo()
    expect(engine.getSnapshot().document.edges).toEqual(base.edges)
    expect(engine.getSnapshot().document.nodes).toEqual(base.nodes)
  })

  it('clears a stale detour on a reconnected activity edge even when it does not cross another line', () => {
    const drawing = emptyDiagram('activity')
    const start = makeNode('initial', { x: 120, y: 40 })
    const oldEnd = makeNode('activityFinal', { x: 400, y: 230 })
    const target = makeNode('activityFinal', { x: 120, y: 230 })
    target.x += (start.width - target.width) / 2
    drawing.nodes = [start, oldEnd, target]
    const edge = {
      ...makeEdge(start.id, oldEnd.id, 'controlFlow'),
      routing: 'manual' as const,
      vertices: [{ x: 1100, y: 120 }],
    }
    drawing.edges = [edge]
    const candidate = buildLocalEdit(drawing, [{ type: 'reconnect', id: edge.id, target: target.id }])
    const updated = candidate.document.edges.find(({ id }) => id === edge.id)!
    expect(updated.vertices).toEqual([])
    expect(updated).toMatchObject({ source: edge.source, target: target.id })
  })

  it('reports the control flows involved in a crossing so the preview can locate both', () => {
    const drawing = emptyDiagram('activity')
    const a = { ...makeNode('action', { x: 20, y: 20 }), label: '受理申请' }
    const b = { ...makeNode('action', { x: 420, y: 290 }), label: '登记完成' }
    const c = { ...makeNode('action', { x: 420, y: 20 }), label: '发回补件' }
    const d = { ...makeNode('action', { x: 20, y: 290 }), label: '收到材料' }
    drawing.nodes = [a, b, c, d]
    const first = makeEdge(a.id, b.id, 'controlFlow')
    const second = makeEdge(c.id, d.id, 'controlFlow')
    drawing.edges = [first, second]
    expect(inspectAiRoutes(drawing)).toEqual([
      {
        kind: '连线交叉',
        ids: [second.id, first.id],
        lines: ['发回补件 → 收到材料', '受理申请 → 登记完成'],
      },
    ])
  })

  it('reconnects a use-case edge in place and applies/undoes only one transaction', () => {
    const engine = new EditorEngine(bankSample())
    const base = engine.getSnapshot().document
    const edge = base.edges.find((e) => e.id === 'user-login')!
    const preview = buildLocalEdit(base, [{ type: 'reconnect', id: edge.id, target: 'password' }])
    expect(preview.changes.map((c) => c.id)).toEqual([edge.id])
    expect(
      buildLocalEdit(bankSample(), [{ type: 'reconnect', id: edge.id, target: 'password' }]).changes.map(
        (c) => c.id,
      ),
    ).toEqual([edge.id])
    expect(preview.document.nodes).toEqual(base.nodes)
    expect(preview.document.edges.find((e) => e.id === edge.id)).toEqual({ ...edge, target: 'password' })
    expect(engine.getSnapshot().document).toBe(base)
    expect(applyLocalEdit(engine, base, preview)).toBe(true)
    expect(() => applyLocalEdit(engine, base, preview)).toThrow('图纸已更新')
    engine.undo()
    expect(engine.getSnapshot().document.edges).toEqual(base.edges)
    expect(engine.getSnapshot().canUndo).toBe(false)
  })

  it('changes a branch condition and its owning lanes without rebuilding an activity diagram', () => {
    const base = compileAiDraft('activity', activitySamples[1]).document
    const group = base.nodes.find((n) => n.lanes)!
    const edge = base.edges.find((e) => e.guard)!
    const preview = buildLocalEdit(base, [
      { type: 'renameLane', id: group.id, lane: group.lanes![0].id, name: '提交人' },
      { type: 'editRelation', id: edge.id, fields: { guard: '报修信息需要补充' } },
    ])
    expect(preview.document.edges.find((e) => e.id === edge.id)).toMatchObject({
      guard: '报修信息需要补充',
      vertices: edge.vertices,
      source: edge.source,
      target: edge.target,
    })
    const other = base.nodes.filter((n) => n.id !== group.id)
    expect(preview.document.nodes.filter((n) => n.id !== group.id)).toEqual(other)
  })

  it('rejects a new cancellation branch that stops at an ordinary activity', () => {
    const base = emptyDiagram('activity')
    base.nodes = [
      { ...makeNode('initial', { x: 30, y: 30 }), id: 'start' },
      { ...makeNode('decision', { x: 30, y: 140 }), id: 'decision' },
      { ...makeNode('action', { x: 500, y: 140 }), id: 'cancel', label: '登记取消' },
      { ...makeNode('activityFinal', { x: 30, y: 300 }), id: 'final' },
    ]
    base.edges = [makeEdge('start', 'decision', 'controlFlow'), makeEdge('decision', 'final', 'controlFlow')]
    const branch = {
      type: 'addRelation',
      id: 'cancelFlow',
      kind: 'controlFlow',
      source: 'decision',
      target: 'cancel',
      fields: { guard: '取消' },
    }
    expect(() => buildLocalEdit(base, [branch])).toThrow('从「登记取消」无法到达终止符')
    expect(
      buildLocalEdit(base, [
        branch,
        { type: 'addRelation', id: 'finish', kind: 'controlFlow', source: 'cancel', target: 'final' },
      ]).document.edges,
    ).toHaveLength(4)
  })

  it('edits a class member by ID and preserves unrelated layouts and operations', () => {
    const base = compileAiDraft('class', classSample).document
    const node = base.nodes.find((n) => n.label === '文档')!
    const [member] = node.classifier!.attributes
    const preview = buildLocalEdit(base, [
      { type: 'editMember', id: node.id, section: 'attributes', member: member.id, fields: { type: 'Text' } },
    ])
    expect(preview.changes[0].label).toContain('String')
    expect(preview.changes[0].label).toContain('Text')
    expect(preview.document.edges).toEqual(base.edges)
    expect(preview.document.nodes.find((n) => n.id === node.id)).toMatchObject({
      x: node.x,
      y: node.y,
      classifier: { attributes: [{ ...member, type: 'Text' }] },
    })
    const relation = base.edges.find((e) => e.kind === 'composition')!
    expect(() =>
      buildLocalEdit(base, [
        { type: 'editRelation', id: relation.id, fields: { targetMultiplicity: '0..*' } },
      ]),
    ).toThrow('整体端多重性')
  })

  it('routes around a growing classifier and retains business ends and unrelated manual paths', () => {
    const base = emptyDiagram('class')
    const node = (id: string, label: string, x: number, y: number) => ({
      ...makeNode('class', { x, y }),
      id,
      label,
    })
    const from = node('request', '借用申请', 40, 240)
    const to = node('equipment', '设备', 720, 240)
    const record = node('record', '借还记录', 360, 0)
    record.height = contentSize(record).height
    record.y = from.y + from.height / 2 - record.height - 8
    const otherA = node('department', '学院', 40, 620)
    const otherB = node('location', '实验室', 720, 620)
    const crossing = {
      ...makeEdge(from.id, to.id),
      id: 'request-link',
      sourceMultiplicity: '0..*',
      targetMultiplicity: '1',
    }
    const kept = {
      ...makeEdge(otherA.id, otherB.id, 'composition'),
      id: 'manual',
      wholeEnd: 'source' as const,
      sourceMultiplicity: '1',
      targetMultiplicity: '0..*',
      routing: 'manual' as const,
      vertices: [
        { x: 480, y: 580 },
        { x: 620, y: 580 },
      ],
    }
    base.nodes = [from, to, record, otherA, otherB]
    base.edges = [crossing, kept]
    expect(crossesNode(base, crossing)).toBe(false)
    const engine = new EditorEngine(base)
    const source = engine.getSnapshot().document
    const proposal = buildLocalEdit(source, [
      {
        type: 'addMember',
        id: record.id,
        section: 'attributes',
        member: 'returned',
        fields: { name: '归还时间', type: 'DateTime' },
      },
    ])
    const [routed, untouched] = proposal.document.edges
    expect(proposal.document.nodes.find((n) => n.id === record.id)!.height).toBeGreaterThan(record.height)
    expect(crossesNode(proposal.document, crossing)).toBe(true)
    expect(crossesNode(proposal.document, routed)).toBe(false)
    expect(routed).toMatchObject({
      id: crossing.id,
      source: from.id,
      target: to.id,
      sourceMultiplicity: '0..*',
      targetMultiplicity: '1',
    })
    expect(untouched).toEqual(source.edges[1])
    expect(proposal.changes.map(({ id }) => id)).toEqual([record.id, crossing.id])
    expect(applyLocalEdit(engine, source, proposal)).toBe(true)
    engine.undo()
    expect(engine.getSnapshot().document.edges).toEqual(source.edges)
  })

  it('validates class hierarchy cycles, composition ownership and crowded member growth before apply', () => {
    const base = emptyDiagram('class')
    const a = makeNode('class', { x: 80, y: 40 })
    a.height = contentSize(a).height
    const b = makeNode('class', { x: 80, y: a.y + a.height + 3 })
    base.nodes = [a, b]
    base.edges = [makeEdge(a.id, b.id, 'generalization')]
    expect(() =>
      buildLocalEdit(base, [
        { type: 'addRelation', id: 'reverse', source: b.id, target: a.id, kind: 'generalization' },
      ]),
    ).toThrow(/继承.*循环/u)
    expect(() =>
      buildLocalEdit(base, [
        { type: 'addRelation', id: 'has', source: a.id, target: b.id, kind: 'composition' },
      ]),
    ).toThrow('指定整体端')
    expect(() =>
      buildLocalEdit(base, [
        {
          type: 'addMember',
          section: 'attributes',
          id: a.id,
          member: 'returned',
          fields: { name: '归还时间' },
        },
      ]),
    ).toThrow('留出空间')
  })

  it('keeps the UML diamond at the specified class endpoint and spells out counts in the preview', () => {
    const base = emptyDiagram('class')
    const record = { ...makeNode('class', { x: 60, y: 50 }), label: '借还记录' }
    const item = { ...makeNode('class', { x: 530, y: 50 }), label: '验收项' }
    base.nodes = [record, item]
    const preview = buildLocalEdit(base, [
      {
        type: 'addRelation',
        id: 'checks',
        source: item.id,
        target: record.id,
        kind: 'composition',
        fields: { wholeEnd: 'target', sourceMultiplicity: '1..*', targetMultiplicity: '1' },
      },
    ])
    expect(relationVisual(preview.document.edges[0])).toMatchObject({
      diamond: true,
      filled: true,
      whole: 'target',
    })
    expect(preview.changes[0].label).toContain('起点「验收项」多重性 1..*')
    expect(preview.changes[0].label).toContain('终点「借还记录」多重性 1')
    expect(preview.changes[0].label).toContain('整体端「借还记录」')
  })

  it('replaces an old elbow that now leads back into its own enlarged class box', () => {
    const base = emptyDiagram('class')
    const record = makeNode('class', { x: 75, y: 30 })
    const equipment = makeNode('class', { x: 500, y: 470 })
    record.height = contentSize(record).height
    const y = record.y + record.height + 6
    const link = {
      ...makeEdge(record.id, equipment.id),
      routing: 'manual' as const,
      sourceAnchor: { mode: 'fixed' as const, x: 0.5, y: 1 },
      vertices: [
        { x: record.x + record.width / 2, y },
        { x: equipment.x + equipment.width / 2, y },
      ],
    }
    base.nodes = [record, equipment]
    base.edges = [link]
    const updated = buildLocalEdit(base, [
      {
        type: 'addMember',
        id: record.id,
        section: 'attributes',
        member: 'returned',
        fields: { name: '归还时间' },
      },
    ]).document
    expect(routeEntersEndpoint(updated, link)).toBe(true)
    expect(routeEntersEndpoint(updated, updated.edges[0])).toBe(false)
    expect(updated.edges[0]).toMatchObject({ id: link.id, source: record.id, target: equipment.id })
  })

  it('resolves same-name component interfaces by their providers and keeps provider links intact', async () => {
    const base = emptyDiagram('component')
    const node = (kind: 'component' | 'interface', id: string, label: string, x: number, y: number) => ({
      ...makeNode(kind, { x, y }),
      id,
      label,
    })
    const consumer = node('component', 'loan', '借还组件', 40, 280)
    const old = node('component', 'legacy', '旧库存服务', 560, 40)
    const current = node('component', 'assets', '资产服务', 560, 490)
    const oldApi = node('interface', 'old-api', '库存接口', 560, 250)
    const newApi = node('interface', 'inventory', '库存接口', 560, 730)
    base.nodes = [consumer, old, current, oldApi, newApi]
    const usage = {
      ...makeEdge(consumer.id, oldApi.id, 'usage'),
      id: 'uses',
      routing: 'manual' as const,
      vertices: [{ x: 1600, y: 320 }],
    }
    base.edges = [
      usage,
      makeEdge(old.id, oldApi.id, 'realization'),
      makeEdge(current.id, newApi.id, 'realization'),
    ]
    const prompt = '把「借还组件」依赖的「库存接口」改接到「资产服务」提供的「库存接口」。'
    const expected = {
      action: 'edit',
      operations: [{ type: 'reconnect', id: usage.id, target: newApi.id, provider: current.id }],
    }
    expect(resolveComponentInterfaceReconnect(prompt, { document: base, selected: [] })).toEqual(expected)
    expect(
      resolveComponentInterfaceReconnect('把这条线的终点改接到「资产服务」提供的「库存接口」。', {
        document: base,
        selected: [usage.id],
      }),
    ).toEqual(expected)
    const call = vi.fn<typeof fetch>()
    await expect(
      generateWithAi(
        {
          mode: 'chat',
          prompt,
          history: [],
          attachments: [],
          current: { kind: 'component', title: base.title, canvas: { document: base, selected: [] } },
        },
        { baseUrl: 'https://model.example', apiKey: 'fake', model: 'test' },
        new AbortController().signal,
        call,
      ),
    ).resolves.toEqual(expected)
    expect(call).not.toHaveBeenCalled()
    const candidate = buildLocalEdit(base, expected.operations)
    const [route] = candidate.document.edges
    expect(route).toMatchObject({ id: usage.id, source: consumer.id, target: newApi.id, kind: 'usage' })
    expect(routePoints(candidate.document, route).every(({ x }) => x < 1100)).toBe(true)
    expect(candidate.document.edges.slice(1)).toEqual(base.edges.slice(1))
    expect(candidate.changes[0].label).toContain('库存接口（旧库存服务提供）')
    expect(candidate.changes[0].label).toContain('库存接口（资产服务提供）')
    expect(() =>
      buildLocalEdit(base, [{ type: 'reconnect', id: usage.id, target: oldApi.id, provider: current.id }]),
    ).toThrow('提供该目标接口')
    expect(() => buildLocalEdit(base, [{ type: 'reconnect', id: usage.id, target: current.id }])).toThrow(
      '从组件指向独立接口',
    )
    base.edges.pop()
    expect(resolveComponentInterfaceReconnect(prompt, { document: base, selected: [] })).toMatchObject({
      action: 'question',
    })
  })

  it('uses separate channels for the new inventory and audit links in the coursework layout', () => {
    const base = emptyDiagram('component')
    const node = (id: string, kind: 'component' | 'interface', x: number, y: number) => ({
      ...makeNode(kind, { x, y }),
      id,
      width: 172,
      height: kind === 'component' ? 76 : 126,
    })
    const loan = node('loan', 'component', 100, 100)
    const old = node('old', 'component', 464, 100)
    const assets = node('assets', 'component', 828, 100)
    const previousApi = node('inventory-v1', 'interface', 100, 390)
    const currentApi = node('inventory-v2', 'interface', 464, 390)
    base.nodes = [loan, old, assets, previousApi, currentApi]
    const provider = (source: string, target: string, x: number, y: number, yAnchor: number) => ({
      ...makeEdge(source, target, 'realization'),
      routing: 'manual' as const,
      sourceAnchor: { mode: 'fixed' as const, x: 0, y: 0.5 },
      targetAnchor: { mode: 'fixed' as const, x: 1, y: yAnchor },
      vertices: [
        { x, y: 138 },
        { x, y },
      ],
    })
    const oldProvider = provider(old.id, previousApi.id, 434, 413.94, 0.19)
    const newProvider = provider(assets.id, currentApi.id, 798, 453, 0.5)
    const uses = makeEdge(loan.id, previousApi.id, 'usage')
    base.edges = [oldProvider, newProvider, uses]
    const first = buildLocalEdit(base, [
      { type: 'reconnect', id: uses.id, target: currentApi.id, provider: assets.id },
    ]).document
    expect(measureAiRoutes(first)).toMatchObject({ crossings: 0, overlap: 0 })
    expect(first.edges.slice(0, 2)).toEqual(base.edges.slice(0, 2))
    const second = buildLocalEdit(first, [
      { type: 'addNode', id: 'audit', kind: 'interface', name: '审计接口', near: assets.id },
      { type: 'addRelation', id: 'provides-audit', kind: 'realization', source: assets.id, target: 'audit' },
      { type: 'addRelation', id: 'uses-audit', kind: 'usage', source: loan.id, target: 'audit' },
    ]).document
    expect(measureAiRoutes(second)).toMatchObject({ crossings: 0, overlap: 0 })
    expect(inspectAiRoutes(second)).toEqual([])
    expect(second.edges.slice(0, 3)).toEqual(first.edges)
  })

  it('validates a state transition and accumulates changes against the original preview', () => {
    const base = compileAiDraft('state', stateSample).document
    const edge = base.edges.find((e) => e.guard === '不合格')!
    const state = base.nodes.find((n) => n.label === '维修中')!
    const first = buildLocalEdit(base, [
      { type: 'editRelation', id: edge.id, fields: { effect: '提交复检申请' } },
    ])
    const second = buildLocalEdit(
      first.document,
      [{ type: 'stateBehavior', id: state.id, fields: { exit: '保存维修记录' } }],
      base,
    )
    expect(second.changes.map((c) => c.id)).toEqual([state.id, edge.id])
    expect(second.document.edges.find((e) => e.id === edge.id)).toMatchObject({
      guard: '不合格',
      effect: '提交复检申请',
    })
    const initial = base.edges.find(
      (e) => base.nodes.find((n) => n.id === e.source)?.kind === 'stateInitial',
    )!
    expect(() =>
      buildLocalEdit(base, [{ type: 'editRelation', id: initial.id, fields: { trigger: '启动' } }]),
    ).toThrow('初始状态')
  })

  it('reconnects a sequence message without changing its row, and blocks fragment-crossing reorder', () => {
    const base = compileAiDraft('sequence', sequenceSample).document
    const edge = base.edges.find((e) => e.label === '请求预览内容')!
    const reader = base.nodes.find((n) => n.label === '读者')!
    const inside = base.edges.find((e) => e.label === '显示文档')!
    const preview = buildLocalEdit(base, [{ type: 'reconnect', id: edge.id, target: reader.id }])
    expect(preview.document.edges.find((e) => e.id === edge.id)).toMatchObject({
      messageY: edge.messageY,
      target: reader.id,
    })
    expect(preview.document.nodes).toEqual(base.nodes)
    expect(() =>
      buildLocalEdit(base, [{ type: 'moveMessage', id: edge.id, reference: inside.id, side: 'before' }]),
    ).toThrow()
  })

  it('moves a message into an available gap without shifting any other row', () => {
    const base = compileAiDraft('sequence', sequenceSample).document
    base.nodes = base.nodes.filter((n) => n.kind === 'lifeline')
    const [first, second, third] = base.edges
    base.edges = [
      { ...first, messageY: 150 },
      { ...second, messageY: 220 },
      { ...third, messageY: 330 },
    ]
    const preview = buildLocalEdit(base, [
      { type: 'moveMessage', id: third.id, reference: second.id, side: 'before' },
    ])
    expect(preview.document.edges.slice(0, 2)).toEqual(base.edges.slice(0, 2))
    expect(preview.document.edges[2].messageY).toBeGreaterThan(150)
    expect(preview.document.edges[2].messageY).toBeLessThan(220)
  })

  it('separates a selected overlapping line and preserves its relationship and other routes', () => {
    const base = emptyDiagram('class')
    const a = { ...makeNode('class', { x: 60, y: 40 }), id: 'a' }
    const b = { ...makeNode('class', { x: 430, y: 40 }), id: 'b' }
    base.nodes = [a, b]
    base.edges = [
      { ...makeEdge(a.id, b.id), id: 'kept', label: '原关系' },
      { ...makeEdge(a.id, b.id), id: 'split', label: '需要分开' },
    ]
    const preview = buildLocalEdit(base, [{ type: 'separateLines', ids: ['split'] }])
    expect(preview.changes.map(({ id }) => id)).toEqual(['split'])
    expect(preview.document.edges[0]).toEqual(base.edges[0])
    expect(preview.document.edges[1]).toMatchObject({
      id: 'split',
      source: 'a',
      target: 'b',
      routing: 'manual',
    })
    expect(measureAiRoutes(preview.document).overlap).toBeLessThan(measureAiRoutes(base).overlap)
  })

  it('locates cramped parallel lines and widens a selected channel through the layout command', () => {
    const base = emptyDiagram('class')
    const a = { ...makeNode('class', { x: 60, y: 40 }), id: 'a' }
    const b = { ...makeNode('class', { x: 530, y: 40 }), id: 'b' }
    base.nodes = [a, b]
    const lane = (id: string, offset: number) => ({
      ...makeEdge(a.id, b.id), id, label: id,
      sourceAnchor: { mode: 'fixed' as const, x: 1, y: offset },
      targetAnchor: { mode: 'fixed' as const, x: 0, y: offset },
    })
    base.edges = [lane('original', 0.5), lane('selected', 0.55)]
    expect(inspectAiRoutes(base)).toContainEqual(expect.objectContaining({ kind: '平行线间距较窄' }))
    const preview = buildLocalEdit(base, [{ type: 'separateLines', ids: ['selected'] }])
    expect(preview.document.edges[0]).toEqual(base.edges[0])
    expect(preview.document.edges[1]).toMatchObject({ source: 'a', target: 'b', label: 'selected' })
    expect(measureAiRoutes(preview.document)).toMatchObject({ crossings: 0, overlap: 0, closeParallel: 0 })
  })

  it('sends selected IDs and semantic fields to the model and retries an unresolvable edit', async () => {
    const document = compileAiDraft('class', classSample).document
    const node = document.nodes.find((n) => n.label === '文档')!
    const wrongNode = document.nodes.find((n) => n.id !== node.id)!
    const expected = { action: 'edit', operations: [{ type: 'rename', id: node.id, name: '资料' }] }
    const attempts = [
      { action: 'edit', operations: [{ type: 'rename', id: wrongNode.id, name: '资料' }] },
      expected,
    ]
    const bodies: { messages: { content: string }[] }[] = []
    const call: typeof fetch = async (_url, options) => {
      bodies.push(JSON.parse(String(options?.body)))
      return Response.json({ choices: [{ message: { content: JSON.stringify(attempts.shift()) } }] })
    }
    await expect(
      generateWithAi(
        {
          mode: 'chat',
          prompt: '把选中的类改成资料',
          history: [],
          attachments: [],
          current: { kind: 'class', title: document.title, canvas: { document, selected: [node.id] } },
        },
        { baseUrl: 'https://model.example', apiKey: 'fake', model: 'test' },
        new AbortController().signal,
        call,
      ),
    ).resolves.toEqual(expected)
    expect(bodies).toHaveLength(2)
    const context = JSON.parse(bodies[0].messages[1].content).current.canvas
    expect(context.selected).toEqual([node.id])
    expect(context.nodes[0]).toMatchObject({ id: node.id, classifier: node.classifier })
    expect(context.nodes[0]).not.toHaveProperty('style')
    expect(context.nodes[0]).not.toHaveProperty('x')
    expect(context).toEqual(describeLocalCanvas({ document, selected: [node.id] }, false))
  })

  it('repairs a model response that tried to redraw an unpublished preview instead of patching it', async () => {
    const document = compileAiDraft('class', classSample).document
    const id = document.nodes.find(({ label }) => label === '文档')!.id
    const patch = { action: 'edit', operations: [{ type: 'rename', id, name: '课程资料' }] }
    const attempts = [{ action: 'generate', diagramType: 'class', spec: classSample }, patch]
    const call = vi.fn<typeof fetch>(async () =>
      Response.json({ choices: [{ message: { content: JSON.stringify(attempts.shift()) } }] }),
    )
    await expect(
      generateWithAi(
        {
          mode: 'chat',
          prompt: '把文档类改名为课程资料，其余保留',
          history: [],
          attachments: [],
          current: {
            kind: 'class',
            title: document.title,
            canvas: { document, selected: [] },
            pending: true,
            unpublished: true,
          },
        },
        { baseUrl: 'https://model.example', apiKey: 'fake', model: 'test' },
        new AbortController().signal,
        call,
      ),
    ).resolves.toEqual(patch)
    expect(call).toHaveBeenCalledTimes(2)
  })

  it('renames one selected node locally with inherited references and asks for disambiguation', async () => {
    const document = bankSample()
    const node = document.nodes.find((item) => item.kind === 'usecase')!
    const call = vi.fn<typeof fetch>(() => {
      throw Error('unexpected provider call')
    })
    const resolve = (selected: string[]) =>
      generateWithAi(
        {
          mode: 'chat',
          prompt: '把选中的用例改名为「更新个人信息」',
          history: [],
          newAttachmentCount: 0,
          attachments: [{ type: 'text', name: '原需求.txt', text: '用户可以维护身份信息。' }],
          current: { kind: 'usecase', title: document.title, canvas: { document, selected } },
        },
        {},
        new AbortController().signal,
        call,
      )
    await expect(resolve([node.id])).resolves.toMatchObject({
      action: 'edit',
      operations: [{ type: 'rename', id: node.id, name: '更新个人信息' }],
    })
    await expect(
      resolve([node.id, document.nodes.find((item) => item.id !== node.id)!.id]),
    ).resolves.toMatchObject({ action: 'question' })
    expect(call).not.toHaveBeenCalled()
  })

  it('resolves exact selected-edge requests without guessing endpoints or calling the model', async () => {
    const document = bankSample()
    const call: typeof fetch = async () => {
      throw Error('Exact selected-edge requests should not need the model.')
    }
    const request = (prompt: string, selected: string[]) =>
      generateWithAi(
        {
          mode: 'chat',
          prompt,
          history: [],
          attachments: [],
          current: { kind: 'usecase', title: document.title, canvas: { document, selected } },
        },
        {},
        new AbortController().signal,
        call,
      )
    await expect(request('把这根线的终点改接到验证密码，其他不动', ['user-login'])).resolves.toEqual({
      action: 'edit',
      operations: [{ type: 'reconnect', id: 'user-login', target: 'password' }],
    })
    await expect(request('把这根线改接到验证密码', ['user-login'])).resolves.toMatchObject({
      action: 'question',
      message: expect.stringContaining('起点还是终点'),
    })
    await expect(
      request('把这根线的终点改接到验证密码', [document.edges[0].id, document.edges[1].id]),
    ).resolves.toMatchObject({ action: 'question', message: expect.stringContaining('只选中') })
  })

  it('previews selected alignment through chat without touching other nodes or their history', async () => {
    const base = emptyDiagram('free')
    base.nodes = [
      { ...makeNode('class', { x: 30, y: 30 }), id: 'first' },
      { ...makeNode('class', { x: 72, y: 220 }), id: 'second' },
      { ...makeNode('class', { x: 440, y: 220 }), id: 'other', locked: true },
    ]
    const engine = new EditorEngine(base)
    const document = engine.getSnapshot().document
    const selected = ['first', 'second']
    const result = await generateWithAi(
      {
        mode: 'chat',
        prompt: '把选中的图形左对齐',
        history: [],
        attachments: [],
        current: { kind: 'free', title: document.title, canvas: { document, selected } },
      },
      {},
      new AbortController().signal,
      async () => {
        throw Error('exact alignment should not call the model')
      },
    )
    expect(result).toMatchObject({
      action: 'edit',
      operations: [{ type: 'alignNodes', ids: selected, mode: 'left' }],
    })
    const proposal = buildLocalEdit(document, [{ type: 'alignNodes', ids: selected, mode: 'left' }])
    expect(proposal.document.nodes.map(({ x }) => x)).toEqual([30, 30, 440])
    expect(proposal.changes.map(({ id }) => id)).toEqual(['second'])
    expect(engine.getSnapshot().document).toBe(document)
    applyLocalEdit(engine, document, proposal)
    engine.undo()
    expect(engine.getSnapshot().document.nodes).toEqual(document.nodes)
    expect(() =>
      assertLocalSelection('把选中的类左对齐', selected, [
        { type: 'alignNodes', ids: ['first', 'other'], mode: 'left' },
      ]),
    ).toThrow('选中的目标')
    expect(() => buildLocalEdit(document, [{ type: 'nudgeNodes', ids: ['other'], dx: 24, dy: 0 }])).toThrow(
      '锁定',
    )
  })

  it('routes an overlapping automatic edge around an obstacle without modifying its neighbor', () => {
    const base = emptyDiagram('class')
    const a = { ...makeNode('class', { x: 0, y: 0 }), id: 'a' }
    const b = { ...makeNode('class', { x: 640, y: 0 }), id: 'b' }
    const c = { ...makeNode('class', { x: 320, y: 0 }), id: 'c' }
    base.nodes = [a, b, c]
    base.edges = [
      { ...makeEdge(a.id, b.id), id: 'other-path' },
      { ...makeEdge(a.id, b.id, 'dependency'), id: 'auto', routing: 'orthogonal', label: '目标' },
    ]
    const proposal = buildLocalEdit(base, [{ type: 'separateLines', ids: ['auto'] }])
    expect(proposal.changes.map(({ id }) => id)).toEqual(['auto'])
    expect(proposal.document.edges[0]).toEqual(base.edges[0])
    expect(crossesNode(proposal.document, proposal.document.edges[1])).toBe(false)
    expect(proposal.document.edges[1]).toMatchObject({
      source: a.id,
      target: b.id,
      kind: 'dependency',
      routing: 'manual',
    })
    expect(measureAiRoutes(proposal.document).overlap).toBeLessThan(measureAiRoutes(base).overlap)
  })

  it('inserts sequence space without relabeling or reordering messages', () => {
    const base = compileAiDraft('sequence', sequenceSample).document
    const first = base.edges[0]
    const proposal = buildLocalEdit(base, [{ type: 'insertMessageGap', id: first.id, pixels: 36 }])
    expect(proposal.document.edges[0]).toEqual(first)
    expect(proposal.document.edges[1]).toEqual({ ...base.edges[1], messageY: base.edges[1].messageY! + 36 })
    expect(proposal.document.edges.map(({ id }) => id)).toEqual(base.edges.map(({ id }) => id))
    expect(proposal.document.nodes.filter((n) => n.fragment).map((n) => n.y)).toEqual(
      base.nodes.filter((n) => n.fragment).map((n) => n.y + 36),
    )
  })
})
