import { expect, it } from 'vitest'
import { compileAiDraft } from './ai-draft'
import { compileCrossDiagramReview } from './ai-cross-review'
import { backgroundDeliveryScope, finishBackgroundDelivery, groundBackgroundDelivery, prepareFirstDraft } from './ai-delivery'
import { localCanvasSchema } from './ai-local-edit'
import { aiChatRequestSchema, type AiAttachment } from './ai-chat'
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

function reviewFixture() {
  const { batch, candidate, rows } = sample()
  const title = '图2.1 仪器申请状态图'
  const [task] = batch.tasks
  const target = { ...task, title, requirements: '只画仪器申请的审批状态。' }
  const otherCandidate = sample().candidate
  const sibling = { ...task, title: '维修申请状态图', coverageRequirements: [], candidate: otherCandidate }
  const rule = '资料齐全则批准，进入「已批准」。'
  const local = '2.1 仪器申请设计\n' + '这一节描述独立的仪器申请状态和审批规则。'.repeat(15) + '\n' + title
  const file: AiAttachment = { type: 'text', name: '任务书.docx', text: local + '\n2.2 补充\n' + rule +
    '\n2.3 其他设计\n' + '无关模块说明。'.repeat(900) }
  const withEvidence = { ...target, sceneChecks: [{ kind: 'node' as const, label: '已批准', evidence: rule }] }
  const collection = { ...batch, tasks: [withEvidence, sibling], source: { brief: '分别生成仪器申请和维修申请两张图。', attachments: [file] } }
  return { collection, target: withEvidence, file, rule, rows, candidate, sibling }
}

it('sends only the flagged graph and the matching chapter, while preserving quoted evidence and supplements', () => {
  const { collection, target, file, rule, rows, sibling } = reviewFixture()
  const supplement = { files: [], replies: [{ question: '补充条件？', answer: '本流程检查仪器资料。' }] }
  collection.tasks[0] = { ...target, supplement }
  const scope = backgroundDeliveryScope(collection, [file], [])
  expect(scope.focused).toBe(true)
  expect(scope.tasks).toEqual([collection.tasks[0]])
  expect(scope.tasks[0].supplement).toBe(supplement)
  expect(scope.files[0]).toMatchObject({ name: file.name })
  const excerpt = scope.files[0]
  if (excerpt.type !== 'text') throw Error('Expected a text excerpt')
  expect(excerpt.text).toContain(rule)
  expect(excerpt.text).not.toContain('无关模块说明')
  expect(excerpt.text.length).toBeLessThan(file.text.length)
  expect(aiChatRequestSchema.safeParse({ mode: 'chat', prompt: '核对可疑图纸', history: [], attachments: scope.files,
    crossDiagram: { intent:'edit', purpose:'delivery', canvases:scope.tasks.map(task => ({document:task.candidate!.document,selected:[]})) },
  }).success).toBe(true)
  const published = finishBackgroundDelivery(collection, rows)
  expect(published.tasks[0].candidate?.document.edges.some(edge => edge.guard === '资料齐全')).toBe(true)
  expect(published.tasks[1].candidate).toBe(sibling.candidate)
  expect(published.tasks[1].preparingPreview).toBeUndefined()
})

it('retains the full review for shared rules, uncertain text, and when every drawing has a warning', () => {
  const { collection, target, file, sibling } = reviewFixture()
  expect(backgroundDeliveryScope(collection,[file],['所有图采用相同审批时限。']).tasks).toBe(collection.tasks)
  const linked = { ...collection, source: { ...collection.source, brief: '请核对整套图的审批规则是否一致。' } }
  expect(backgroundDeliveryScope(linked,[file],[]).tasks).toBe(linked.tasks)
  const english = { ...linked, source: { ...collection.source, brief: 'Keep the approval rule consistent across these diagrams.' } }
  expect(backgroundDeliveryScope(english,[file],[]).tasks).toBe(english.tasks)
  const inherited = { ...collection, source: undefined }
  expect(backgroundDeliveryScope(inherited,[file],[]).tasks).toBe(inherited.tasks)
  const both = { ...collection, tasks: [target, { ...sibling, coverageWarnings: ['漏画维修确认。'] }] }
  expect(backgroundDeliveryScope(both,[file],[]).tasks).toBe(both.tasks)
  const unstructured = { type: 'text' as const, name: '补充材料', text: '无法定位章节，全文作为依据。' }
  expect(backgroundDeliveryScope(collection,[unstructured],[]).files[0]).toBe(unstructured)
  const withoutEvidence = { ...collection, tasks: [{ ...target, sceneChecks: undefined }, sibling] }
  expect(backgroundDeliveryScope(withoutEvidence,[file],[]).files[0]).toBe(file)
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


it('keeps two independently flagged figures and their own evidence in one review', () => {
  const { collection, target, file, sibling, rule } = reviewFixture()
  const missing = '凭据核验通过则完成归还，进入「已归还」。'
  const thirdTitle = '图2.4 归还状态图'
  sibling.title = '图2.3 封存状态图'
  const third = {
    ...sibling, title: thirdTitle, candidate: sample().candidate,
    requirements: '只核对归还状态。',
    coverageWarnings: ['漏画依据明确的归还状态。'],
    sceneChecks: [{ kind: 'node' as const, label: '已归还', evidence: missing }],
  }
  const attachment = { ...file,
    text: file.text.replace('2.3 其他设计\n', '2.3 其他设计\n' + sibling.title + '\n') +
      '\n2.4 归还状态设计\n' + missing + '\n' + thirdTitle + '\n' + '此节描述独立归还与凭据核验。'.repeat(15),
  }
  const brief = [
    '使用黑白风格。', '1. 「' + target.title + '」核对申请条件。',
    '2. 「' + sibling.title + '」仅呈现年度盘点。', '3. 「' + third.title + '」核对归还凭据。',
    '', '只有明确的转移条件才写入守卫。',
  ].join('\n')
  const batch = { ...collection, tasks: [target, sibling, third], source: { brief, attachments: [attachment] } }
  const scope = backgroundDeliveryScope(batch, [attachment], [])
  expect(scope.focused).toBe(true)
  expect(scope.tasks).toEqual([target, third])
  expect(scope.brief).toContain('使用黑白风格。')
  expect(scope.brief).toContain('只有明确的转移条件才写入守卫。')
  expect(scope.brief).not.toContain('仅呈现年度盘点')
  expect(scope.files[0]).toMatchObject({ type: 'text', text: expect.stringContaining(rule) })
  expect(scope.files[0]).toMatchObject({ type: 'text', text: expect.stringContaining(missing) })
  expect(scope.files[0]).toMatchObject({ type: 'text', text: expect.not.stringContaining('无关模块说明') })

  const [row] = reviewFixture().rows
  const document = target.candidate!.document
  const id = document.id
  const cross = groundBackgroundDelivery([{ ...row, base: document, evidence: missing }],
    [attachment.text], { [third.candidate.document.id]: missing }, scope.rowEvidence)
  expect(cross[0]).toMatchObject({ status: 'review', candidate: undefined })
  const sourced = { ...row, base: document, evidence: rule }
  expect(groundBackgroundDelivery([sourced], [], {}, scope.rowEvidence)[0].status).toBe('change')
  const foreignSupplement = '由仓库管理员代领'
  expect(groundBackgroundDelivery([{ ...sourced, evidence: foreignSupplement }], [],
    { [third.candidate.document.id]: foreignSupplement })[0].status).toBe('review')
  expect(groundBackgroundDelivery([{ ...sourced, evidence: foreignSupplement }], [],
    { [id]: foreignSupplement })[0].status).toBe('change')

  const wrapped = brief.replace('3. 「' + third.title, '年度盘点需要复核，因此继续列出责任人。\n3. 「' + third.title)
  expect(backgroundDeliveryScope({ ...batch, source: { ...batch.source, brief: wrapped } }, [attachment], []).brief)
    .toContain('仅呈现年度盘点')
  const shared = { ...batch, facts: '整套图共用协作权限并应一致。' }
  expect(backgroundDeliveryScope(shared, [attachment], []).tasks).toBe(shared.tasks)
})

it('does not treat a condition replacing the existing state event as fulfilling the source', () => {
  const { batch, edge, rows, candidate } = sample()
  const [row] = rows
  if (row.status !== 'change') throw Error('Expected an applicable change')
  const edited = row.candidate
  const wrong = {
    ...edited, document: { ...edited.document, edges: edited.document.edges.map((item) =>
      item.id === edge.id ? { ...item, trigger: '资料齐全', guard: undefined } : item) },
  }
  const result = finishBackgroundDelivery(batch, [{ ...row, candidate: wrong }])
  expect(result.tasks[0].candidate).toBe(candidate)
  expect(result.decisions).toEqual([])
})
