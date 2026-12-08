import { describe, expect, it } from 'vitest'
import { campusSample, bankSample } from '../core/samples'
import { aiChatRequestSchema, crossDiagramIntent, type CrossDiagramAnswer } from './ai-chat'
import {
  automaticDeliveryFindings,
  collectionRuleChange,
  compileCrossDiagramReview,
  inspectAiPreview,
  inspectDelivery,
} from './ai-cross-review'
import { emptyDiagram, makeEdge, makeNode, type Diagram } from '../core/model'
import { crossesNode } from '../core/checks'
import { compileState } from './state-compile'
import { compileAiDraft } from './ai-draft'

describe('cross-diagram review', () => {
  it('inserts the missing timeout branch into the original coursework flow without crossing or moving its existing cells', () => {
    const base = compileAiDraft('activity', {
      specVersion: 1, title: '借用审批活动图', mode: 'lanes',
      roles: [{ id: 'b', name: '借用人' }, { id: 't', name: '指导教师' }, { id: 's', name: '系统' }],
      steps: [
        { id: 'submit', roleId: 'b', kind: 'action', label: '提交申请', next: 'pending' },
        { id: 'pending', roleId: 's', kind: 'action', label: '进入待审批', next: 'check' },
        { id: 'check', roleId: 't', kind: 'decision', label: '检查资料', branches: [
          { guard: '资料齐全', target: 'approve' }, { guard: '资料不全', target: 'return' },
        ] },
        { id: 'approve', roleId: 't', kind: 'action', label: '批准', next: '$end' },
        { id: 'return', roleId: 't', kind: 'action', label: '退回', next: 'supplement' },
        { id: 'supplement', roleId: 'b', kind: 'action', label: '补正', next: 'submit' },
      ],
    }, { repairLayout: true }).document
    const pending = base.nodes.find(node => node.label === '进入待审批')!
    const edge = base.edges.find(edge => edge.source === pending.id)!
    const end = base.nodes.find(node => node.kind === 'activityFinal')!
    const branch = { type: 'insertActivityBranch', edge: edge.id, decision: '是否满48小时仍未审批',
      guard: '满48小时仍未审批', otherwise: '未满48小时', action: '系统自动撤销', target: end.id, lane: pending.laneId }
    const check = (operation: typeof branch) => compileCrossDiagramReview({
      intent: 'edit', purpose: 'delivery', canvases: [{ document: base, selected: [] }],
    }, { action: 'crossReview', message: '已核对', drawings: [
      { diagram: 'd1', status: 'change', reason: '缺少超时路径', operations: [operation] },
    ] })[0]
    const doc = check(branch).candidate!.document
    expect(doc.nodes.slice(0, base.nodes.length)).toEqual(base.nodes)
    expect(doc.edges.filter(e => base.edges.some(old => old.id === e.id) && e.id !== edge.id))
      .toEqual(base.edges.filter(e => e.id !== edge.id))
    const [decision, action] = doc.nodes.slice(base.nodes.length)
    expect([decision.laneId, action.laneId]).toEqual([pending.laneId, pending.laneId])
    expect(doc.edges.find(e => e.id === edge.id)?.target).toBe(decision.id)
    expect(doc.edges.slice(-3)).toMatchObject([
      { source: decision.id, target: edge.target, guard: branch.otherwise },
      { source: decision.id, target: action.id, guard: branch.guard },
      { source: action.id, target: end.id },
    ])
    expect(inspectDelivery(doc)).toEqual([])
    expect(check({ ...branch, target: 'unknown' }).candidate).toBeUndefined()
    expect(check({ ...branch, lane: 'unknown' }).candidate).toBeUndefined()
  })

  it('recognizes read-only and edit requests without intercepting a single target', () => {
    expect(crossDiagramIntent('跨图检查，只检查不要修改')).toBe('check')
    expect(crossDiagramIntent('跨图检查后同步修改不一致的内容')).toBe('edit')
    expect(crossDiagramIntent('核对活动图和时序图里的计费规则')).toBe('check')
    expect(crossDiagramIntent('把用例图里的名称改成登记到达')).toBeUndefined()
    expect(crossDiagramIntent('生成一整套图')).toBeUndefined()
  })

  it('applies only valid operations to their own diagram snapshots', () => {
    const first = campusSample()
    const second = bankSample()
    const node = first.nodes.find((item) => item.kind === 'usecase')!
    const answer: CrossDiagramAnswer = {
      action: 'crossReview',
      message: '修改第一张图',
      drawings: [
        { diagram: 'd2', status: 'keep', reason: '无需修改' },
        {
          diagram: 'd1',
          status: 'change',
          reason: '编号命中',
          operations: [{ type: 'rename', id: node.id, name: '登记' }],
        },
      ],
    }
    const canvases = [first, second].map((document) => ({ document, selected: [] }))
    const [updated, kept] = compileCrossDiagramReview({ canvases, intent: 'edit' }, answer)
    expect(updated.candidate?.document.nodes.find((item) => item.id === node.id)?.label).toBe('登记')
    expect(first.nodes.find((item) => item.id === node.id)?.label).toBe(node.label)
    expect(kept.candidate).toBeUndefined()
    const layout = {
      ...answer,
      drawings: [
        { ...answer.drawings[1], operations: [{ type: 'nudgeNodes', ids: [node.id], dx: 1, dy: 0 }] },
        answer.drawings[0],
      ],
    }
    expect(() =>
      compileCrossDiagramReview({ canvases, intent: 'edit' }, layout, '跨图修改，只更新计费文字。'),
    ).toThrow('删除布局操作')
    expect(() => compileCrossDiagramReview({ canvases, intent: 'check' }, answer)).toThrow('局部操作')
    expect(() =>
      compileCrossDiagramReview(
        { canvases, intent: 'edit' },
        {
          ...answer,
          drawings: [answer.drawings[0], answer.drawings[0]],
        },
      ),
    ).toThrow('恰好')
    expect(() =>
      compileCrossDiagramReview(
        { canvases, intent: 'edit' },
        {
          ...answer,
          drawings: [
            { ...answer.drawings[1], diagram: 'd2' },
            { ...answer.drawings[0], diagram: 'd1' },
          ],
        },
      ),
    ).toThrow('找不到')
  })

  it('reviews the whole eight-sheet collection and isolates invalid edits and unknown locator IDs', () => {
    const canvases = Array.from({ length: 8 }, () => ({ document: bankSample(), selected: [] }))
    canvases.forEach(({ document }, index) => {
      document.id = 'sheet-' + index
    })
    const request = { intent: 'edit', purpose: 'delivery', canvases } as const
    expect(
      aiChatRequestSchema.safeParse({
        mode: 'chat',
        prompt: '检查整套图',
        history: [],
        attachments: [],
        crossDiagram: request,
      }).success,
    ).toBe(true)
    const node = canvases[1].document.nodes.find(({ kind }) => kind === 'usecase')!
    const rows = compileCrossDiagramReview(request, {
      action: 'crossReview',
      message: '检查完成',
      drawings: canvases.map((_, index) => ({
        diagram: 'd' + (index + 1),
        reason: '题面要求保留退回分支',
        evidence: '审批资料不全应退回',
        status: index < 2 ? ('change' as const) : ('keep' as const),
        cells: index === 1 ? [node.id, 'ghost'] : [],
        ...(index < 2 && {
          operations: [{ type: 'rename', id: index === 1 ? node.id : 'ghost', name: '退回借用人' }],
        }),
      })),
    })
    expect(rows).toHaveLength(8)
    expect(rows[0]).toMatchObject({ status: 'review', reason: expect.stringContaining('未通过校验') })
    expect(rows[1]).toMatchObject({ status: 'change', cells: [node.id], evidence: '审批资料不全应退回' })
    expect(rows[1].candidate?.document.nodes.find(({ id }) => id === node.id)?.label).toBe('退回借用人')
    const automatic = automaticDeliveryFindings(rows, ['审批资料不全应退回，由申请人补齐。'])
    expect(automatic).toHaveLength(2)
    expect(automatic[1].candidate).toBe(rows[1].candidate)
    expect(automaticDeliveryFindings(rows, ['资料不全应提示管理员。'])[1]).toMatchObject({
      status: 'review',
      candidate: undefined,
      evidence: undefined,
    })
    expect(collectionRuleChange('把审批超时改成自动退回')).toBe(true)
    expect(collectionRuleChange('把这根线改成虚线')).toBe(false)
  })

  it('reports new warnings in a preview and omits existing issues outside the edit', () => {
    const base = campusSample()
    const isolated = makeNode('usecase', { x: 0, y: 0 })
    base.nodes.push({ ...isolated, label: '已有未连接用例' })
    const newNode = { ...makeNode('usecase', { x: 0, y: 100 }), label: '本次新增未连接用例' }
    const document = { ...base, nodes: [...base.nodes, newNode] }
    const findings = inspectAiPreview(document, base)
    expect(findings.map(({ id }) => id)).toContain(newNode.id)
    expect(findings.map(({ id }) => id)).not.toContain(isolated.id)
  })

  it('distinguishes guarded branches and checks the visible ellipse contour', () => {
    const flow = emptyDiagram('activity')
    const decision = { ...makeNode('decision', { x: 0, y: 0 }), label: '审批结果' }
    const state = { ...makeNode('action', { x: 280, y: 0 }), label: '处理结果' }
    const returned = { ...makeEdge(decision.id, state.id, 'controlFlow'), guard: '退回' }
    flow.nodes = [decision, state]
    flow.edges = [returned, { ...makeEdge(decision.id, state.id, 'controlFlow'), guard: '超时' }]
    expect(inspectDelivery(flow).filter(({ title }) => title.includes('重复'))).toHaveLength(0)
    flow.edges.push({ ...returned, id: 'duplicate' })
    expect(inspectDelivery(flow)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ title: expect.stringContaining('重复'), cells: ['duplicate'] }),
      ]),
    )

    const left = { ...makeNode('rectangle', { x: 0, y: 20 }), width: 20, height: 20 }
    const right = { ...makeNode('rectangle', { x: 170, y: 20 }), width: 20, height: 20 }
    const ellipse = { ...makeNode('ellipse', { x: 145, y: 30 }), width: 100, height: 100 }
    const edge = makeEdge(left.id, right.id, 'association')
    const drawing: Diagram = { ...emptyDiagram('free'), nodes: [left, right, ellipse], edges: [edge] }
    expect(crossesNode(drawing, edge)).toBe(false)
    ellipse.y = -25
    expect(crossesNode(drawing, edge)).toBe(true)
  })

  it('does not prepare a patch that reroutes a relation through an unrelated shape', () => {
    const document = emptyDiagram('usecase')
    const actor = makeNode('actor', { x: 30, y: 20 })
    const start = makeNode('usecase', { x: 300, y: 260 })
    const obstacle = makeNode('usecase', { x: 220, y: 40 })
    const end = makeNode('usecase', { x: 480, y: 40 })
    const edge = makeEdge(actor.id, start.id, 'association')
    document.nodes = [actor, start, obstacle, end]
    document.edges = [edge]
    expect(crossesNode(document, edge)).toBe(false)
    const [row] = compileCrossDiagramReview(
      { intent: 'edit', purpose: 'delivery', canvases: [{ document, selected: [] }] },
      {
        action: 'crossReview',
        message: '改接',
        drawings: [
          {
            diagram: 'd1',
            reason: '需要改接目标用例',
            status: 'change',
            operations: [{ type: 'reconnect', id: edge.id, target: end.id }],
          },
        ],
      },
    )
    expect(row.candidate).toBeUndefined()
    expect(row.repairHint).toContain('新路径穿过')
  })

  it('requires a rule change to update the state transition action and remove stranded old processing', () => {
    const { document } = compileState({
      specVersion: 1,
      diagramType: 'state',
      title: '申请状态',
      states: [
        { id: 'initial', kind: 'stateInitial' },
        { id: 'waiting', kind: 'state', name: '待审批' },
        { id: 'manual', kind: 'state', name: '待人工处理' },
        { id: 'revise', kind: 'state', name: '待修改' },
      ],
      transitions: [
        { source: 'initial', target: 'waiting' },
        { source: 'waiting', target: 'manual', guard: '满48小时未审批', effect: '系统转为待人工处理' },
        { source: 'manual', target: 'revise', trigger: '管理员退回' },
      ],
    })
    const draft = {
      canvases: [{ document, selected: [] }],
      intent: 'edit' as const,
      purpose: 'ruleChange' as const,
    }
    const [initial, waiting, manual, revise] = document.nodes
    const [, timeout, manualReturn] = document.edges
    const assess = (operations: unknown) =>
      compileCrossDiagramReview(draft, {
        action: 'crossReview',
        message: '超时处理变更',
        drawings: [{ diagram: 'd1', status: 'change', reason: '超时自动退回借用人', operations }],
      })[0]
    const reconnect = { type: 'reconnect', id: timeout.id, target: revise.id }
    const removeReturn = { type: 'removeRelation', id: manualReturn.id }
    const removeManual = { type: 'removeNode', id: manual.id }
    const refreshEffect = { type: 'editRelation', id: timeout.id, fields: { effect: '系统自动退回借用人' } }
    expect(assess([reconnect]).repairHint).toContain('不可达')
    expect(assess([reconnect, removeReturn, removeManual]).repairHint).toContain('effect')
    const { candidate, status } = assess([reconnect, refreshEffect, removeReturn, removeManual])
    expect(status).toBe('change')
    expect(candidate?.changes).toContainEqual({
      id: manual.id,
      action: '删除',
      kind: '图形',
      label: '待人工处理',
    })
    expect(candidate?.document.nodes.map(({ id }) => id)).toEqual([initial.id, waiting.id, revise.id])
    expect(candidate?.document.edges.at(-1)).toMatchObject({ target: revise.id, guard: '满48小时未审批' })
  })
})
