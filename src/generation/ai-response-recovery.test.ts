import { expect, it } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import type { AiAttempt } from '../../server/ai-telemetry'
import { emptyDiagram, makeEdge, makeNode } from '../core/model'
import { collectTaskHistory } from './ai-chat-context'
import { buildLocalEdit } from './ai-local-edit'

const config = { baseUrl: 'https://api.deepseek.com', apiKey: 'test', model: 'deepseek-flash' }
const explain = '接着你刚才的分析，请解释当前图的异常分支和补录回环。不要修改图纸。'
const priorAnalysis = '补录后回到待整理，仍要重新检查材料。'
const editPrompt = '按之前确认的规则改这张图'
const corrected = '待人工复核'
const retired = '待重新整理'
const graph = {
  ...emptyDiagram('state'), id: 'graph',
  nodes: [
    { ...makeNode('stateInitial', { x: 20, y: 20 }), id: 'initial' },
    { ...makeNode('state', { x: 230, y: 20 }), id: 'review', label: '待整理' },
    { ...makeNode('state', { x: 450, y: 20 }), id: 'supplement', label: '待补录' },
    { ...makeNode('state', { x: 230, y: 220 }), id: 'approved', label: '已验收' },
    { ...makeNode('stateFinal', { x: 230, y: 400 }), id: 'final' },
  ],
  edges: [
    { ...makeEdge('initial', 'review', 'transition'), id: 'entry' },
    { ...makeEdge('review', 'supplement', 'transition'), id: 'exception', trigger: '整理完成', guard: '材料缺失' },
    { ...makeEdge('supplement', 'review', 'transition'), id: 'return', trigger: '补录完成' },
    { ...makeEdge('review', 'approved', 'transition'), id: 'approval', trigger: '整理完成', guard: '材料齐全' },
    { ...makeEdge('approved', 'final', 'transition'), id: 'close', trigger: '归档' },
  ],
}
const readReply = { action: 'reply', message: '材料缺失时进入待补录，补录完成后回到待整理重新检查。' }
const editReply = { action: 'edit', operations: [{ type: 'rename', id: 'review', name: corrected }] }
const history = [
  { id: 10, role: 'user' as const, text: '为什么还有补录这一步？' },
  { id: 11, role: 'assistant' as const, text: priorAnalysis },
  { id: 12, role: 'user' as const, text: '我们继续说归档。' },
]
const rule = (id: number, name: string, scopeId = graph.id) => ({
  id, role: 'user' as const, scopeId,
  text: (id === 2 ? '已纠正规则：' : '确认规则：') +
    '以后我说「' + editPrompt + '」时，请只把「待整理」改名为「' + name +
    '」。这条规则仅适用于当前图。请先记住，暂时不要修改图纸。',
})
const retiredRule = rule(1, retired)
const currentRule = rule(2, corrected)
const siblingRule = rule(3, '待批量复核', 'other')
const badResponse = '{"action":"reply","message":"说明还没有写完}'

type ModelCall = {
  messages: Array<{ role: string; content: string }>
  thinking?: { type: 'enabled' | 'disabled' }
}

function setup(replies: unknown[], responseRecovery = true) {
  const attempts: AiAttempt[] = []
  const calls: ModelCall[] = []
  const run = (prompt: string, extra = {}) => generateWithAi({
    mode: 'chat', prompt, history, attachments: [],
    current: { title: graph.title, kind: 'state', canvas: { document: graph, selected: [] } },
    taskHistory: {},
    ...extra,
  }, { ...config, responseRecovery }, new AbortController().signal, async (_url, options) => {
    calls.push(JSON.parse(String(options?.body)))
    if (!replies.length) throw Error('Unexpected model invocation')
    const reply = replies.shift()
    return Response.json({
      choices: [{ message: { content: typeof reply === 'string' ? reply : JSON.stringify(reply) }, finish_reason: 'stop' }],
    })
  }, (attempt) => attempts.push(attempt))
  return { run, calls, attempts }
}

const recalledEdit = {
  current: { title: graph.title, kind: 'state', canvas: { document: graph, selected: ['review'] } },
  memoryContext: { scopeId: graph.id, recalled: [retiredRule, currentRule, siblingRule] },
  retiredRules: [{ retired: retiredRule.text, scopeId: graph.id, sourceTurnId: retiredRule.id }],
  taskHistory: { sources: [currentRule] },
}

it('uses the short read-only instruction while keeping cited analysis and the complete graph', async () => {
  const { run, calls, attempts } = setup([readReply])
  expect(await run(explain, {
    taskHistory: { sources: [{ id: 9, role: 'assistant', text: '之前的完整图分析。', scopeId: graph.id }] },
  })).toEqual(readReply)
  expect(calls).toHaveLength(1)
  const [system, input] = calls[0].messages
  expect(system.content).toContain('只读对话助手')
  expect(system.content).not.toContain('对应 spec')
  const { current, history } = JSON.parse(input.content)
  expect(history.map(({ text }: { text: string }) => text)).toEqual(expect.arrayContaining([priorAnalysis, '之前的完整图分析。']))
  expect(current.canvas.nodes.map(({ id }: { id: string }) => id).sort()).toEqual(graph.nodes.map(({ id }) => id).sort())
  expect(current.canvas.edges).toEqual(expect.arrayContaining([
    expect.objectContaining({ id: 'exception', target: 'supplement', guard: '材料缺失' }),
    expect.objectContaining({ id: 'return', target: 'review', trigger: '补录完成' }),
  ]))
  expect(attempts[0]).toMatchObject({ responseMode: 'explain', historyScope: 'full' })
})

it('keeps the previous explanation outside the recent window when cited with 上次', async () => {
  const oldQuestion = { id: 1, role: 'user' as const, text: '补录回环的目的是什么？', scopeId: graph.id }
  const oldAnswer = {
    id: 2, role: 'assistant' as const, scopeId: graph.id,
    text: '上次的业务说明是待整理必须重新核查补录的材料，只有确认齐全才可以进入验收。',
  }
  const transcript = [
    oldQuestion, oldAnswer,
    ...Array.from({ length: 9 }, (_, index) => ({
      id: index + 3, role: 'assistant' as const, text: '收到。', scopeId: graph.id,
    })),
    {
      id: 12, role: 'assistant' as const, scopeId: 'another-drawing',
      text: '这是另一张图的异常处理说明，不能当作当前图纸的业务条件或者补录分支。',
    },
  ]
  const prompt = '根据上次的说明，请解释当前图的补录回环。'
  const taskHistory = collectTaskHistory(transcript, graph.id, prompt)
  expect(taskHistory.sources).toEqual([oldQuestion, oldAnswer])
  expect(collectTaskHistory(transcript, graph.id, '根据之前的说明，请解释当前图的补录回环。').sources)
    .toBeUndefined()
  const { run, calls, attempts } = setup([readReply])
  expect(await run(prompt, { taskHistory })).toEqual(readReply)
  expect(calls).toHaveLength(1)
  expect(JSON.parse(calls[0].messages[1].content).history).toEqual(expect.arrayContaining([
    { role: 'user', text: oldQuestion.text }, { role: 'assistant', text: oldAnswer.text },
  ]))
  expect(attempts[0]).toMatchObject({ responseMode: 'explain', historyScope: 'full' })
})

it('keeps a citation followed by a drawing change on the editing path', async () => {
  const { run, calls, attempts } = setup([editReply])
  const prompt = '接着你刚才的分析，请解释当前图的异常分支，然后把「待整理」改成「待人工复核」。'
  expect(await run(prompt)).toMatchObject(editReply)
  expect(calls).toHaveLength(1)
  expect(calls[0].messages[0].content).not.toContain('只读对话助手')
  expect(attempts[0].responseMode).toBeUndefined()
})

it.each([
  '把「待整理」标红。',
  '请把「待整理」标红。',
  '麻烦帮我将「待整理」高亮。',
])('keeps an additional styling command on the general drawing path (%s)', async (command) => {
  const { run, calls, attempts } = setup([readReply])
  await run('接着你刚才的分析，请解释当前图的异常分支。' + command)
  expect(calls).toHaveLength(1)
  expect(calls[0].messages[0].content).not.toContain('只读对话助手')
  expect(attempts[0].responseMode).toBeUndefined()
})

it.each([
  '请解释当前图的注释「材料不足。把待整理标红。」这句话。',
  '请解释当前图的异常分支。把待整理标红后会怎样？',
])('treats quotes and questions about styling as read-only (%s)', async (question) => {
  const { run, attempts } = setup([readReply])
  expect(await run('接着你刚才的分析，' + question)).toEqual(readReply)
  expect(attempts[0].responseMode).toBe('explain')
})

it('preserves literal paragraph breaks in a read-only reply without an extra call', async () => {
  const reply = { action: 'reply', message: '材料缺失时进入待补录。\n\n补录完成后回到待整理重新检查。' }
  const providerResponse = JSON.stringify(reply).replace('\\n\\n', '\n\n')
  const { run, calls, attempts } = setup([providerResponse])
  expect(await run(explain)).toEqual(reply)
  expect(calls).toHaveLength(1)
  expect(attempts[0]).toMatchObject({
    phase: 'initial', outcome: 'valid', responseRecovery: 'control-characters',
  })
})

it('recovers a complete JSON object with an allowed wrapper without an extra call', async () => {
  const { run, calls, attempts } = setup(['以下是 JSON：\n' + JSON.stringify(readReply)])
  expect(await run(explain)).toEqual(readReply)
  expect(calls).toHaveLength(1)
  expect(attempts[0]).toMatchObject({ phase: 'initial', outcome: 'valid', responseRecovery: 'envelope' })
})

it('validates recovered edits and keeps out-of-scope targets out of the drawing', async () => {
  const unsafe = { action: 'edit', operations: [{ type: 'rename', id: 'approved', name: corrected }] }
  const { run, calls, attempts } = setup(['以下是 JSON：\n' + JSON.stringify(unsafe), editReply])
  expect(await run(editPrompt, recalledEdit)).toMatchObject(editReply)
  expect(calls).toHaveLength(2)
  expect(attempts[0]).toMatchObject({
    phase: 'initial', outcome: 'invalid-draft', responseRecovery: 'envelope', contextScope: 'selection',
  })
  expect(attempts[1]).toMatchObject({ phase: 'repair', contextScope: 'selection' })
  expect(attempts[1].retryCause).toBeUndefined()
})

it('attempts unresolved format failure once and stops if the second output is invalid', async () => {
  const { run, calls, attempts } = setup([badResponse, badResponse])
  await expect(run(explain)).rejects.toThrow()
  expect(calls).toHaveLength(2)
  expect(calls.map(({ thinking }) => thinking?.type)).toEqual(['disabled', 'disabled'])
  expect(attempts).toMatchObject([
    { phase: 'initial', errorCodes: ['output.invalid-json'] },
    { phase: 'repair', retryCause: 'format', errorCodes: ['output.invalid-json'] },
  ])
})

it('retries malformed selected edits on the same narrow graph and validates the corrected name', async () => {
  const { run, calls, attempts } = setup(['{"action":"edit","operations":[', editReply])
  const result = await run(editPrompt, recalledEdit)
  expect(result).toMatchObject(editReply)
  expect(calls).toHaveLength(2)
  const [first, second] = calls.map(({ messages }) => JSON.parse(messages[1].content))
  expect(second.current.canvas).toEqual(first.current.canvas)
  expect(first.current.canvas.nodes).toHaveLength(graph.nodes.length - 1)
  expect(JSON.stringify(second)).toContain(corrected)
  expect(JSON.stringify(second)).not.toContain(siblingRule.text)
  expect(attempts[1]).toMatchObject({ retryCause: 'format', contextScope: 'selection' })
  const preview = buildLocalEdit(graph, 'operations' in result ? result.operations : [])
  expect(preview.changes.map(({ id }) => id)).toEqual(['review'])
  expect(preview.document.edges).toEqual(graph.edges)
})

it('expands a genuine context request once and still rejects other targets', async () => {
  const unsafe = { action: 'edit', operations: [{ type: 'rename', id: 'approved', name: corrected }] }
  const { run, calls, attempts } = setup([{ action: 'needContext' }, unsafe])
  await expect(run(editPrompt, recalledEdit)).rejects.toThrow()
  expect(calls).toHaveLength(2)
  const expanded = JSON.parse(calls[1].messages[1].content).current.canvas
  expect(expanded.nodes).toHaveLength(graph.nodes.length)
  expect(expanded.edges).toHaveLength(graph.edges.length)
  expect(attempts[1]).toMatchObject({ retryCause: 'context', contextScope: 'expanded' })
})

it('uses the previous strict format path when the comparison switch is off', async () => {
  const { run, calls, attempts } = setup(['以下是 JSON：\n' + JSON.stringify(readReply), readReply], false)
  expect(await run(explain)).toEqual(readReply)
  expect(calls).toHaveLength(2)
  expect(attempts[0]).toMatchObject({ phase: 'initial', errorCodes: ['output.invalid-json'] })
  expect(attempts[0].responseMode).toBeUndefined()
})
