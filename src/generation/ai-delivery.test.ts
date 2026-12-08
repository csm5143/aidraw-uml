import { expect, it } from 'vitest'
import { compileAiDraft } from './ai-draft'
import { compileCrossDiagramReview } from './ai-cross-review'
import { finishBackgroundDelivery, prepareFirstDraft } from './ai-delivery'
import { localCanvasSchema } from './ai-local-edit'
import type { AiCollectionBatch } from './ai-collection'
import type { CourseworkRequirements } from './coursework-coverage'

const requirements: CourseworkRequirements = [
  { kind: 'transitionGuard', target: '已批准', event: '批准', condition: '资料齐全' },
]
function sample() {
  const candidate = compileAiDraft('state', {
    specVersion: 1,
    diagramType: 'state',
    title: '申请状态',
    states: [
      { kind: 'stateInitial', id: 'initial' },
      { kind: 'state', id: 'waiting', name: '待审批' },
      { kind: 'state', id: 'approved', name: '已批准' },
      { kind: 'stateFinal', id: 'final' },
    ],
    transitions: [
      { source: 'initial', target: 'waiting' },
      { source: 'waiting', target: 'approved', trigger: '批准' },
      { source: 'approved', target: 'final' },
    ],
  })
  const edge = candidate.document.edges.find((e) => e.trigger === '批准')!
  const rows = compileCrossDiagramReview(
    {
      intent: 'edit',
      purpose: 'delivery',
      canvases: [localCanvasSchema.parse({ document: candidate.document, selected: [] })],
    },
    {
      action: 'crossReview',
      message: '已检查',
      drawings: [
        {
          diagram: 'd1',
          status: 'change',
          reason: '批准时应校验资料。',
          evidence: '资料齐全才可批准',
          operations: [{ type: 'editRelation', id: edge.id, fields: { guard: '资料齐全' } }],
        },
      ],
    },
  )
  const batch: AiCollectionBatch = {
    id: 'batch',
    turnId: 1,
    title: '申请',
    facts: '',
    tasks: [
      {
        title: '申请状态',
        kind: 'state',
        requirements: '资料齐全才可批准',
        coverageRequirements: requirements,
        candidate,
        preparingPreview: true,
      },
    ],
  }
  return { candidate, edge, rows, batch }
}

it('repairs a verifiable omission before first display and preserves the original graph', () => {
  const { candidate, edge, rows, batch } = sample()
  const local = prepareFirstDraft(candidate, requirements)
  const published = finishBackgroundDelivery(batch, rows)
  for (const result of [local, published.tasks[0].candidate!]) {
    expect(result.document.edges.find((e) => e.id === edge.id)?.guard).toBe('资料齐全')
    expect(result.document.nodes).toEqual(candidate.document.nodes)
    expect(result.document.edges.filter((e) => e.id !== edge.id)).toEqual(
      candidate.document.edges.filter((e) => e.id !== edge.id),
    )
  }
  expect(edge.guard).toBeFalsy()
  expect(published.decisions).toEqual([])
  expect(published.tasks[0].preparingPreview).toBeFalsy()
})

it('keeps a published draft, a saved diagram, and a draft edited during review intact', () => {
  const { candidate, rows, batch } = sample()
  const original = batch.tasks[0]
  for (const task of [
    { ...original, preparingPreview: undefined },
    { ...original, candidate: undefined, diagramId: candidate.document.id },
  ]) {
    const result = finishBackgroundDelivery({ ...batch, tasks: [task] }, rows)
    expect(result.decisions?.[0].proposal?.candidate).toBe(rows[0].candidate)
    expect(result.tasks[0].candidate).toBe(task.candidate)
  }
  const changed = { ...candidate, document: { ...candidate.document, title: '用户改名' } }
  const result = finishBackgroundDelivery({ ...batch, tasks: [{ ...original, candidate: changed }] }, rows)
  expect(result.decisions).toEqual([])
  expect(result.tasks[0].candidate).toBe(changed)
})

it('keeps unproven or unavailable findings quiet and releases the preview', () => {
  const { candidate, rows, batch } = sample()
  const noRule = { ...batch, tasks: [{ ...batch.tasks[0], coverageRequirements: [] }] }
  const result = finishBackgroundDelivery(noRule, rows)
  expect(result.tasks[0].candidate).toBe(candidate)
  expect(result.tasks[0].deliveryNote).toBe(rows[0].reason)
  expect(result.decisions).toEqual([])
  expect(finishBackgroundDelivery(batch).tasks[0].preparingPreview).toBeFalsy()
})
