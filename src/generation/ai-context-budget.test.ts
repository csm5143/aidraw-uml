import { expect, it } from 'vitest'
import { activeContextTokens, maxActiveInput } from '../../server/ai-context-budget'
import { generateWithAi } from '../../server/diagram-ai'
import type { AiAttempt } from '../../server/ai-telemetry'

const config = { baseUrl: 'https://model.example', apiKey: 'fake', model: 'test' }
const complete = (content: object) =>
  Response.json({ choices: [{ message: { content: JSON.stringify(content) } }] })
const reply = { action: 'reply', message: '已核对流程。' }

it('measures the model input and ignores encoded image length', () => {
  const withImage = (payload: string) => [{ content: [
    { type: 'text' as const, text: '参考图中的流程' },
    { type: 'image_url' as const, image_url: { url: payload } },
  ] }]
  expect(activeContextTokens(withImage('a'.repeat(5_000)))).toBe(activeContextTokens(withImage('a'.repeat(100_000))))
  expect(activeContextTokens([{ content: '确认条件'.repeat(100) }])).toBeGreaterThan(400)
})

it('uses the pressure batch only when it can shrink the serialized history', async () => {
  const candidate = { id: 2, role: 'user' as const, text: '流程包含多个可选步骤。'.repeat(40) }
  const request = {
    mode: 'chat',
    prompt: '请核对这些现有业务规则。' + '每次记录变更后应保留现行确认依据。'.repeat(32),
    history: [candidate],
    attachments: [],
    memoryContext: { pressureBatch: [candidate] },
  }
  let estimate = 0
  let inputHistory: unknown
  const attempts: AiAttempt[] = []
  const call: typeof fetch = async (_url, options) => {
    const { messages } = JSON.parse(String(options?.body))
    const context = JSON.parse(messages[1].content)
    if (context.turns) return complete({ changes: [] })
    estimate = activeContextTokens(messages)
    inputHistory = context.history
    return complete(reply)
  }
  const run = (data: unknown, contextWindow?: number) =>
    generateWithAi(data, { ...config, contextWindow }, new AbortController().signal, call, (attempt) => attempts.push(attempt))

  const outsideVisibleHistory = { ...candidate, id: 1 }
  const staticPressure = { ...request, memoryContext: { pressureBatch: [outsideVisibleHistory] } }
  expect(await run(staticPressure)).toEqual(reply)
  expect(attempts.map(({ phase }) => phase)).toEqual(['initial'])
  const contextWindow = estimate + 100 + (8192 - maxActiveInput(8192))
  const fullEstimate = estimate
  attempts.length = 0
  expect(await run(request, contextWindow)).toEqual({ ...reply, memoryCheckpoint: { through: 2, entries: [] } })
  expect(attempts.map(({ phase }) => phase)).toEqual(['compact', 'initial'])
  expect(attempts[0]).toMatchObject({
    compactTrigger: 'token-budget', outcome: 'valid', estimatedInputTokens: fullEstimate,
  })
  expect(inputHistory).toEqual([])

  attempts.length = 0
  expect(await run(staticPressure, contextWindow)).toEqual(reply)
  expect(attempts.map(({ phase }) => phase)).toEqual(['initial'])
  expect(inputHistory).toEqual([{ role: 'user', text: candidate.text }])
})

it('sends scoped original question and answer together without repeating visible history', async () => {
  const question = { id: 1, role: 'assistant' as const, text: '先由谁核对？', scopeId: 'active', question: true }
  const userAnswer = { id: 2, role: 'user' as const, text: '值班人。', scopeId: 'active' }
  const retired = { id: 3, role: 'user' as const, text: '只在中午执行。', scopeId: 'active' }
  const other = { id: 4, role: 'user' as const, text: '审计员只看结果。', scopeId: 'other' }
  const result = await generateWithAi({
    mode: 'chat',
    prompt: '按之前确认的规则改这张图',
    history: [{ id: 2, role: 'user', text: userAnswer.text }],
    attachments: [],
    retiredRules: [{ retired: retired.text, scopeId: 'active', sourceTurnId: 3 }],
    memoryContext: { scopeId: 'active', recalled: [question, userAnswer, retired, other] },
  }, config, new AbortController().signal, async (_url, options) => {
    const { messages } = JSON.parse(String(options?.body))
    const context = JSON.parse(messages[1].content)
    expect(context.recalledUserEvidence).toEqual([
      { role: 'assistant', text: question.text }, { role: 'user', text: userAnswer.text },
    ])
    expect(context.history).toEqual([])
    expect(messages[1].content).not.toContain(other.text)
    return complete(reply)
  })
  expect(result).toEqual(reply)
})
