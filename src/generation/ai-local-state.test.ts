import { describe, expect, it } from 'vitest'
import { EditorEngine } from '../core/editor'
import { type Diagram } from '../core/model'
import { stateCaptionConflicts } from '../core/orthogonal-layout'
import type { AiSinglePreview } from '../persistence/ai-history'
import { applyLocalEdit, buildLocalEdit, localEditBaseError } from './ai-local-edit'
import { inspectAiRoutes, measureAiRoutes } from './ai-route-checks'
import { compileState } from './state-compile'

function fixture() {
  return compileState({
    specVersion: 1,
    diagramType: 'state',
    title: '设备归还状态',
    states: [
      { id: 'initial', kind: 'stateInitial' },
      { id: 'loan', kind: 'state', name: '借用中' },
      { id: 'review', kind: 'state', name: '待验收' },
      { id: 'closed', kind: 'state', name: '已归还' },
      { id: 'final', kind: 'stateFinal' },
    ],
    transitions: [
      { source: 'initial', target: 'loan' },
      { source: 'loan', target: 'review', trigger: '归还设备' },
      { source: 'review', target: 'closed', trigger: '验收', guard: '设备完好', effect: '登记归还' },
      { source: 'closed', target: 'final' },
    ],
  }).document
}

const nodeId = (doc: Diagram, name: string) => doc.nodes.find(({ label }) => label === name)!.id
const stateAddition = (doc: Diagram) => [
  { type: 'addNode', kind: 'state', id: 'repair', name: '待维修', near: nodeId(doc, '待验收') },
  {
    type: 'addRelation',
    kind: 'transition',
    id: 'failed',
    source: nodeId(doc, '待验收'),
    target: 'repair',
    fields: { trigger: '验收', guard: '设备损坏', effect: '登记维修单' },
  },
  {
    type: 'addRelation',
    kind: 'transition',
    id: 'retry',
    source: 'repair',
    target: nodeId(doc, '借用中'),
    fields: { trigger: '重新派工' },
  },
]

describe('local state edits', () => {
  it('adds a return branch and reconnects its retry without changing the original flow', () => {
    const base = fixture()
    const first = buildLocalEdit(base, stateAddition(base)).document
    expect(first.nodes.slice(0, base.nodes.length)).toEqual(base.nodes)
    expect(first.edges.slice(0, base.edges.length)).toEqual(base.edges)
    const retry = buildLocalEdit(first, [
      { type: 'reconnect', id: 'retry', target: nodeId(base, '待验收') },
      { type: 'editRelation', id: 'retry', fields: { trigger: '维修完成', effect: '申请复验' } },
    ])
    expect(retry.document.edges.find(({ id }) => id === 'retry')).toMatchObject({
      source: 'repair',
      target: nodeId(base, '待验收'),
      trigger: '维修完成',
      effect: '申请复验',
    })
    expect(retry.changes.find(({ id }) => id === 'retry')?.label).toContain('维修完成 / 申请复验')
    for (const document of [first, retry.document]) {
      expect(measureAiRoutes(document)).toMatchObject({ crossings: 0, overlap: 0 })
      expect(inspectAiRoutes(document)).toEqual([])
      expect(stateCaptionConflicts(document)).toEqual([])
    }
  })

  it('keeps a long edited transition caption clear of adjacent states on a tight layout', () => {
    const original = fixture()
    const base = buildLocalEdit(original, stateAddition(original)).document
    const result = buildLocalEdit(base, [
      {
        type: 'editRelation',
        id: 'failed',
        fields: { effect: '确认登记相关设备损坏细节并提交维修部门审核' },
      },
    ])
    expect(result.document.edges.find(({ id }) => id === 'failed')?.effect).toContain('维修部门')
    expect(stateCaptionConflicts(result.document)).toEqual([])
    const scoped = buildLocalEdit(base, [
      { type: 'editRelation', id: 'failed', fields: { effect: '确认登记相关设备损坏细节并提交维修部门审核' } },
    ], base, { prompt: '只更新效果，保留原有动作、端点和布局。' })
    expect(scoped.document.nodes).toEqual(base.nodes)
    expect(scoped.document.edges).toEqual(base.edges.map((edge) => edge.id === 'failed'
      ? { ...edge, effect: '确认登记相关设备损坏细节并提交维修部门审核' } : edge))
  })

  it('rejects missing endpoints, outgoing final transitions and duplicate guards on ordinary states', () => {
    const doc = fixture()
    const review = nodeId(doc, '待验收')
    const final = doc.nodes.find(({ kind }) => kind === 'stateFinal')!.id
    const relation = { type: 'addRelation', kind: 'transition', id: 'extra', source: review, target: final }
    expect(() => buildLocalEdit(doc, [{ ...relation, target: 'missing' }])).toThrow('终点')
    expect(() => buildLocalEdit(doc, [{ ...relation, source: final, target: review }])).toThrow('最终状态')
    expect(() =>
      buildLocalEdit(doc, [{ ...relation, fields: { trigger: '再次验收', guard: ' ［设备完好］ ' } }]),
    ).toThrow('相同的出线守卫')
  })

  it('checks reachability and dead ends after the complete operation batch', () => {
    const doc = fixture()
    const [state, failed, retry] = stateAddition(doc)
    expect(() => buildLocalEdit(doc, [state])).toThrow('不可达')
    expect(() => buildLocalEdit(doc, [state, failed])).toThrow('死路')
    expect(() => buildLocalEdit(doc, [state, failed, { ...retry, target: 'repair' }])).toThrow('死路')
    const open = {
      ...doc,
      nodes: doc.nodes.filter(({ kind }) => kind !== 'stateFinal'),
      edges: doc.edges.slice(0, -1),
    }
    expect(() => buildLocalEdit(open, [state, failed])).toThrow('死路')
    expect(() => buildLocalEdit(open, [state, failed, retry])).not.toThrow()
  })

  it('applies a restored current preview as one history entry and blocks a restored stale preview', () => {
    const base = fixture()
    const candidate = buildLocalEdit(base, stateAddition(base))
    const persisted = JSON.parse(JSON.stringify({ mode: 'edit', turnId: 5, base, candidate })) as Extract<
      AiSinglePreview,
      { mode: 'edit' }
    >
    const content = ({ nodes, edges }: Diagram) => ({ nodes, edges })
    const unchanged = new EditorEngine(base)
    expect(localEditBaseError(unchanged.getSnapshot().document, persisted.base)).toBeUndefined()
    expect(applyLocalEdit(unchanged, persisted.base, persisted.candidate)).toBe(true)
    expect(content(unchanged.getSnapshot().document)).toEqual(content(candidate.document))
    unchanged.undo()
    expect(content(unchanged.getSnapshot().document)).toEqual(content(base))
    expect(unchanged.getSnapshot().canUndo).toBe(false)
    expect(localEditBaseError(unchanged.getSnapshot().document, persisted.base)).toContain('已更新')
    unchanged.redo()
    expect(content(unchanged.getSnapshot().document)).toEqual(content(candidate.document))

    const manual = new EditorEngine(base)
    manual.updateNode(nodeId(base, '待验收'), { label: '验收待办' })
    const restoredCanvas = new EditorEngine(JSON.parse(JSON.stringify(manual.getSnapshot().document)))
    expect(localEditBaseError(restoredCanvas.getSnapshot().document, persisted.base)).toContain('已更新')
    expect(() => applyLocalEdit(restoredCanvas, persisted.base, persisted.candidate)).toThrow('已更新')
    expect(restoredCanvas.getSnapshot().document).toEqual(manual.getSnapshot().document)
    expect(restoredCanvas.getSnapshot().canUndo).toBe(false)
  })
})
