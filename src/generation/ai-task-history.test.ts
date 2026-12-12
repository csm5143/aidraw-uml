import { expect, it } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import type { AiAttempt } from '../../server/ai-telemetry'
import { emptyDiagram, makeEdge, makeNode } from '../core/model'
import type { AiTurn } from '../persistence/ai-history'
import { collectTaskHistory } from './ai-chat-context'

const target = 'target'
const oldLabel = '待整理'
const oldName = '待人工整理'
const newName = '待人工复核'
const recallRequest = '按之前确认的规则改这张图'
const explainRequest = '请解释当前状态图从初始到终止的路径，说明每个触发事件与守卫条件。不要修改图纸。'
const outdatedAnalysis = '这是前一次分析，有三条建议，建议的节点名都还没有确认。'
const correction = '之前的命名规则撤销，名称以后统一用「' + newName + '」。'
const config = { baseUrl: 'https://model.example', apiKey: 'test', model: 'test' }
const rule = (id: number, scopeId: string, name: string): AiTurn => ({
  id,
  scopeId,
  role: 'user',
  text: '确认规则：以后我说「' + recallRequest + '」时，请只把「' + oldLabel + '」改名为「' + name +
    '」。这条规则仅适用于当前图。请先记住，暂时不要修改图纸。',
})
const userTurn = (id: number, text: string, scopeId = target): AiTurn => ({ id, role: 'user', text, scopeId })
const assistantTurn = (id: number, text: string, question?: boolean): AiTurn => ({
  id,
  role: 'assistant',
  text,
  scopeId: target,
  ...(question && { question: true }),
})
const document = {
  ...emptyDiagram('state'), id: target,
  nodes: [
    { ...makeNode('stateInitial', { x: 100, y: 30 }), id: 'start' },
    { ...makeNode('state', { x: 100, y: 150 }), id: 'chosen', label: oldLabel },
    { ...makeNode('state', { x: 100, y: 310 }), id: 'checked', label: '已验收' },
    { ...makeNode('stateFinal', { x: 100, y: 480 }), id: 'end' },
  ],
  edges: [
    { ...makeEdge('start', 'chosen', 'transition'), id: 'entry' },
    { ...makeEdge('chosen', 'checked', 'transition'), id: 'accepted', trigger: '验收确认', guard: '清单齐全' },
    { ...makeEdge('checked', 'end', 'transition'), id: 'closed', trigger: '归档' },
  ],
}
const history = [
  { id: 10, role: 'assistant', text: outdatedAnalysis },
  { id: 11, role: 'user', text: '现在我只想复习整张图。' },
  { id: 12, role: 'assistant', text: '收到。' },
  { id: 13, role: 'user', text: '了解了。' },
  { id: 14, role: 'assistant', text: '可以继续。' },
]
const answer = { action: 'reply', message: '验收确认且清单齐全时进入已验收，归档后结束。' }

function fixture(response = answer as object, taskHistoryEnabled = true) {
  const attempts: AiAttempt[] = []
  const payloads: Array<{ system: string; body: { current?: { canvas: {
    nodes: { id: string }[]
    edges: { id: string, trigger?: string, guard?: string }[]
  } }; history: { role: string; text: string }[] } }> = []
  const run = (prompt: string, extra = {}) => generateWithAi({
    mode: 'chat', prompt, history, attachments: [],
    current: { title: document.title, kind: 'state', canvas: { document, selected: ['chosen'] } },
    memoryContext: { scopeId: target },
    taskHistory: {},
    ...extra,
  }, { ...config, taskHistory: taskHistoryEnabled }, new AbortController().signal, async (_url, options) => {
    const { messages: [{ content: system }, { content: user }] } = JSON.parse(String(options?.body))
    payloads.push({ system, body: JSON.parse(user) })
    return Response.json({ choices: [{ message: { content: JSON.stringify(response) } }] })
  }, (attempt) => attempts.push(attempt))
  return { run, payloads, attempts }
}

it('selects same-drawing evidence from the restored transcript beyond the ordinary history window', () => {
  const original = rule(1, target, oldName)
  const correctionTurn = userTurn(2, correction)
  const sibling = rule(3, 'other', '待归还')
  const restored: AiTurn[] = JSON.parse(JSON.stringify([
    original, correctionTurn, sibling,
    ...Array.from({ length: 15 }, (_, i) => assistantTurn(i + 4, '例行讨论片段 ' + i)),
  ]))
  const sources = collectTaskHistory(restored, target).sources ?? []
  expect(sources).toContainEqual(expect.objectContaining({ id: correctionTurn.id, scopeId: target, text: correction }))
  expect(sources.some(({ scopeId }) => scopeId === 'other')).toBe(false)
})

it('drops irrelevant assistant history for an independent explanation and retains the complete graph', async () => {
  const { run, payloads, attempts } = fixture()
  const required = userTurn(2, '务必保留审批不通过的业务条件。')
  expect(await run(explainRequest, { taskHistory: { sources: [required] } })).toEqual(answer)
  expect(payloads).toHaveLength(1)
  const canvas = payloads[0].body.current?.canvas
  expect(canvas?.nodes.map(({ id }) => id).sort()).toEqual(['checked', 'chosen', 'end', 'start'])
  expect(canvas?.edges).toHaveLength(3)
  expect(canvas?.edges).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: 'entry' }),
    expect.objectContaining({ id: 'accepted', trigger: '验收确认', guard: '清单齐全' }),
    expect.objectContaining({ id: 'closed', trigger: '归档' }),
  ]))
  expect(JSON.stringify(payloads[0].body)).toContain(required.text)
  expect(JSON.stringify(payloads[0].body)).not.toContain(outdatedAnalysis)
  expect(attempts[0]).toMatchObject({ historyScope: 'task', responseMode: 'explain' })
})

it.each([
  ['请解释这张状态图的转移，参考刚才的分析。', {}, true],
  [explainRequest, { awaitingAnswer: true }, true],
  [explainRequest, { taskHistory: { blocked: true } }, true],
  [explainRequest, {}, false],
])('preserves the full history for an unresolved dependency or disabled comparison %s', async (prompt, extra, enabled) => {
  const { run, payloads } = fixture(answer, enabled)
  expect(await run(prompt, extra)).toEqual(answer)
  expect(payloads).toHaveLength(1)
  expect(payloads[0].body.history).toContainEqual({ role: 'assistant', text: outdatedAnalysis })
})

it('shows the later correction alongside full history without locking the selected edit to an older rule', async () => {
  const old = rule(1, target, oldName)
  const newer = userTurn(2, correction)
  const sibling = rule(3, 'other', '归还中')
  const safeQuestion = { action: 'question', message: '请确认待整理应改为待人工复核。' }
  const { run, payloads, attempts } = fixture(safeQuestion)
  expect(await run(recallRequest, {
    memoryContext: { scopeId: target, recalled: [old] },
    taskHistory: { sources: [newer, sibling] },
  })).toEqual(safeQuestion)
  expect(payloads).toHaveLength(1)
  const payload = JSON.stringify(payloads[0].body)
  expect(payload).toContain(correction)
  expect(payload).toContain(outdatedAnalysis)
  expect(payload).not.toContain('归还中')
  expect(attempts[0].contextScope).toBe('full')
})

it('retains an unresolved turn and the question across scope changes and refresh', () => {
  const original = userTurn(2, '我需要更新当前的验收分支。')
  const asked = assistantTurn(3, '清单不全时是退回整理，还是直接结束？', true)
  const otherTurn = userTurn(4, '按现有分支整理。', 'other')
  const restored: AiTurn[] = JSON.parse(JSON.stringify([original, asked, otherTurn]))
  expect(collectTaskHistory(restored, target)).toMatchObject({
    blocked: true,
    sources: [
      { id: original.id, text: original.text },
      { id: asked.id, text: asked.text, role: 'assistant', question: true },
    ],
  })
})

it('does not stage a stale rename returned by the provider after the protected correction', async () => {
  const old = rule(1, target, oldName)
  const stale = { action: 'edit', operations: [{ type: 'rename', id: 'chosen', name: oldName }] }
  const { run, attempts, payloads } = fixture(stale)
  expect(await run(recallRequest, {
    memoryContext: { scopeId: target, recalled: [old] },
    taskHistory: { sources: [userTurn(2, correction)] },
  })).toMatchObject({ action: 'question' })
  expect(payloads).toHaveLength(1)
  expect(attempts[0]).toMatchObject({ historyScope: 'full', contextScope: 'full', outcome: 'question' })
})

it('applies a replacement rule to just the chosen node and keeps the recalled original once', async () => {
  const old = rule(1, target, oldName)
  const successor = { ...rule(2, target, newName), text: rule(2, target, newName).text.replace('确认规则：', '已纠正规则：') }
  const sibling = rule(3, 'other', '归还中')
  const revisedEdit = { action: 'edit', operations: [{ type: 'rename', id: 'chosen', name: newName }] }
  const { run, payloads, attempts } = fixture(revisedEdit)
  expect(await run(recallRequest, {
    retiredRules: [{ scopeId: target, retired: old.text, sourceTurnId: old.id }],
    memoryContext: { scopeId: target, recalled: [old, successor, sibling] },
    taskHistory: { sources: [successor] },
  })).toMatchObject(revisedEdit)
  expect(payloads).toHaveLength(1)
  const payload = JSON.stringify(payloads[0].body)
  expect(payload.split(newName)).toHaveLength(2)
  expect(payload).not.toContain('归还中')
  expect(payload).not.toContain(outdatedAnalysis)
  expect(attempts[0]).toMatchObject({ historyScope: 'task', contextScope: 'selection' })
})

it('asks before applying incompatible confirmed names when neither rule was retired', async () => {
  const old = rule(1, target, oldName)
  const conflict = rule(2, target, newName)
  const stale = { action: 'edit', operations: [{ type: 'rename', id: 'chosen', name: oldName }] }
  const { run } = fixture(stale)
  expect(await run(recallRequest, {
    memoryContext: { scopeId: target, recalled: [old, conflict] },
    taskHistory: { sources: [old, conflict] },
  })).toMatchObject({ action: 'question' })
})


it('includes the explicitly quoted older analysis with its original question', () => {
  const original = assistantTurn(2, '待补录只说明资料不齐，补录后还要重新检查齐全条件。')
  const turns = [
    userTurn(1, '为什么不能把补录看成办理成功？'), original,
    ...Array.from({ length: 14 }, (_, index) => assistantTurn(index + 3, '新一轮常规解释。')),
    { ...assistantTurn(30, '被引用的待补录只说明资料不齐，在邻图里另有含义。'), scopeId: 'other' },
  ]
  const task = collectTaskHistory(turns, target, '请接着前面的分析，解释「待补录只说明资料不齐」的含义。')
  expect(task.sources?.map(({ id }) => id)).toEqual([1, 2])
})

it('drops old read-only boilerplate and keeps an explicitly continuing restriction', () => {
  const task = collectTaskHistory([
    userTurn(1, '请解释这张图，不要修改图纸。'),
    userTurn(2, '请解释这张图，后续不要修改图纸。'),
  ], target)
  expect(task.sources?.map(({ id }) => id)).toEqual([2])
})


it('grounds an incoming-edge question in unique graph IDs', async () => {
  const { run, payloads } = fixture()
  await run('请解释当前图有哪些边进入「待整理」，分别写出起点及事件。不要修改图纸。')
  expect(payloads[0].body).toHaveProperty('incomingEdges', { target: 'chosen', count: 1, ids: ['entry'] })
  expect(payloads[0].body.current?.canvas.edges).toHaveLength(3)
})

it('keeps a selected edit focused after unrelated earlier read-only questions about its node', async () => {
  const source = rule(1, target, newName)
  const oldReading = userTurn(3, '请解释当前图有哪些边进入「待整理」。不要修改图纸。')
  const newEdit = { action: 'edit', operations: [{ type: 'rename', id: 'chosen', name: newName }] }
  const { run, payloads, attempts } = fixture(newEdit)
  expect(await run(recallRequest, {
    memoryContext: { scopeId: target, recalled: [source, oldReading] },
    taskHistory: { sources: [source] },
  })).toMatchObject(newEdit)
  expect(attempts[0]).toMatchObject({ contextScope: 'selection', historyScope: 'task' })
  expect(JSON.stringify(payloads[0].body)).not.toContain(oldReading.text)
})

it('preserves original adjacency across retirements and sends the matched paragraph in a long quoted analysis', () => {
  const unrelated = userTurn(4, '这是另一件独立的事。')
  const old = userTurn(2, '用旧名称。')
  const quote = '待补录的原文必经规则'
  const original = assistantTurn(5, '段落内容。'.repeat(400) + quote + '。')
  const task = collectTaskHistory([
    assistantTurn(1, '采用哪个名称？', true), old, unrelated, original,
  ], target, '请接着前面的分析，解释「' + quote + '」。', [
    { sourceTurnId: old.id, scopeId: target, retired: old.text },
  ])
  expect(task.sources?.map(({ id }) => id)).not.toContain(1)
  expect(task.sources?.find(({ id }) => id === 5)).toMatchObject({ excerpt: true, text: expect.stringContaining(quote) })
})
