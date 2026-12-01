import { describe, expect, it, vi } from 'vitest'
import { EditorEngine } from '../core/editor'
import { bankSample } from '../core/samples'
import { emptyDiagram, makeEdge, makeNode } from '../core/model'
import { compileAiDraft } from './ai-draft'
import { applyLocalEdit, assertLocalSelection, buildLocalEdit, describeLocalCanvas } from './ai-local-edit'
import { activitySamples } from './activity-samples'
import { classSample } from './class-sample'
import { sequenceSample } from './sequence-sample'
import { stateSample } from './state-sample'
import { generateWithAi } from '../../server/diagram-ai'
import { measureAiRoutes } from './ai-route-checks'
import { crossesNode } from '../core/checks'

describe('AI local edits', () => {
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
