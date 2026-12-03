import { appendFile, mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import { readAiMetrics, recordAiMetric, summarizeAiMetrics, type AiAttempt } from '../../server/ai-telemetry'
import { stateSample } from './state-sample'

const config = { baseUrl: 'https://model.example', apiKey: 'fixture-key', model: 'fixture-model' }
const signal = () => new AbortController().signal
const response = (value: unknown, finish_reason = 'stop') =>
  Response.json({
    choices: [
      { message: { content: typeof value === 'string' ? value : JSON.stringify(value) }, finish_reason },
    ],
    usage: { prompt_tokens: 123, completion_tokens: 45 },
  })
const chat = (prompt: string) => ({ mode: 'chat', prompt, history: [], attachments: [] })
const provider = (...responses: Response[]) => vi.fn<typeof fetch>(async () => responses.shift()!)
const requestBody = (call: ReturnType<typeof provider>, i: number) =>
  JSON.parse(String(call.mock.calls[i][1]?.body))

const dfd = {
  specVersion: 1,
  diagramType: 'dfd',
  title: '电商退款数据流图',
  level: 'level1',
  nodes: [
    { id: 'customer', kind: 'external', name: '顾客' },
    { id: 'verify', kind: 'process', name: '核对退款订单' },
    { id: 'refund', kind: 'process', name: '办理退款' },
  ],
  flows: [
    { source: 'customer', target: 'verify', name: '退款申请' },
    { source: 'verify', target: 'refund', name: '待办理退款资料' },
    { source: 'refund', target: 'customer', name: '退款结果' },
  ],
  assumptions: [],
}

describe('AI draft recovery', () => {
  it.each([
    ['api.deepseek.com', 'reasoned-repair'],
    ['model.example', 'final-repair'],
  ])('continues from accepted fixes with provider %s when repair needs only the remaining field', async (host, phase) => {
    const source = structuredClone(dfd)
    source.flows[0].source = 'missing-customer'
    source.flows[0].target = 'missing-process'
    const call = provider(
      response(source),
      response({ fixes: [{ issue: 1, value: dfd.flows[0].source }] }),
      response({ fixes: [{ issue: 1, value: dfd.flows[0].target }] }),
    )
    const attempts: AiAttempt[] = []
    await expect(generateWithAi(chat('画退款数据流图'), { ...config, baseUrl: `https://${host}` }, signal(), call, (attempt) => attempts.push(attempt)))
      .resolves.toMatchObject({ spec: dfd })
    expect(attempts.at(-1)).toMatchObject({ phase, outcome: 'valid', repairMode: 'patch' })
    const next = JSON.parse(requestBody(call, 2).messages.at(-1).content.split('\n')[0])
    expect(next.draft.flows[0].source).toBe('customer')
    expect(next.issues).toMatchObject([{ issue: 1, path: ['flows', 0, 'target'] }])
  })

  it('repairs a broken state reference by diagnostic number and preserves the other transitions', async () => {
    const source = structuredClone(stateSample)
    const i = 1
    source.transitions[i].target = 'typo'
    const call = provider(
      response(source),
      response({ fixes: [{ issue: 1, value: stateSample.transitions[i].target }] }),
    )
    const stats = vi.fn()
    const result = await generateWithAi(
      chat('画宿舍报修状态图，按原有派单、维修和重新验收的步骤来。'),
      config,
      signal(),
      call,
      stats,
    )
    expect(result).toMatchObject({ action: 'generate', diagramType: 'state', spec: stateSample })
    expect(call).toHaveBeenCalledTimes(2)
    expect(JSON.parse(requestBody(call, 1).messages.at(-1).content)).toMatchObject({
      draftRepair: 'state',
      issues: [
        {
          issue: 1,
          code: 'state.unknown-endpoint',
          path: ['transitions', i, 'target'],
          expected: '已定义的目标状态 ID',
          actual: 'typo',
        },
      ],
    })
    expect(stats).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ errorCodes: ['state.unknown-endpoint'] }),
    )
    expect(stats).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ repairMode: 'patch', outcome: 'valid', outputTokens: 45 }),
    )
  })

  it('repairs a missing DFD field in a general chat generation response', async () => {
    const [first, ...flows] = dfd.flows
    const broken = { ...dfd, flows: [{ source: first.source, name: first.name }, ...flows] }
    const call = provider(
      response({ action: 'generate', diagramType: 'dfd', spec: broken }),
      response({ fixes: [{ issue: 1, value: first.target }] }),
    )
    const result = await generateWithAi(
      chat('订单退款这块，我想看看数据怎么走，做成数据流图吧。'),
      config,
      signal(),
      call,
    )
    expect(result).toMatchObject({ action: 'generate', diagramType: 'dfd', spec: dfd })
    expect(JSON.parse(requestBody(call, 1).messages.at(-1).content).issues[0]).toMatchObject({
      code: 'shape.missing-field',
      path: ['flows', 0, 'target'],
      expected: 'string',
      actual: '缺失',
    })
  })

  it('preserves array positions when state deduplication precedes reference checking', async () => {
    const [start, second, ...rest] = stateSample.transitions
    const source = { ...stateSample, transitions: [start, start, { ...second, target: 'typo' }, ...rest] }
    const call = provider(response(source), response({ fixes: [{ issue: 1, value: second.target }] }))
    await expect(generateWithAi(chat('画一张状态图'), config, signal(), call)).resolves.toMatchObject({
      spec: stateSample,
    })
    expect(JSON.parse(requestBody(call, 1).messages.at(-1).content).issues[0].path).toEqual([
      'transitions',
      2,
      'target',
    ])
  })

  it('rejects a full replacement during a patch round and returns recoverable issue details', async () => {
    const source = { ...dfd, flows: [{ ...dfd.flows[0], target: 'ghost' }, ...dfd.flows.slice(1)] }
    const call = provider(response(source), response({ ...dfd, title: '另一个项目' }))
    await expect(generateWithAi(chat('画退款数据流图'), config, signal(), call)).rejects.toMatchObject({
      status: 422,
      failure: {
        code: 'repair.out-of-scope',
        retryable: true,
        issues: [
          expect.objectContaining({ code: 'repair.out-of-scope' }),
          expect.objectContaining({ code: 'dfd.unknown-endpoint', path: ['flows', 0, 'target'] }),
        ],
      },
    })
  })

  it('requests a fresh response for truncated output and suggests splitting a known over-limit draft', async () => {
    const call = provider(response('{"states": [', 'length'), response(stateSample))
    await expect(generateWithAi(chat('画宿舍报修状态图'), config, signal(), call)).resolves.toMatchObject({
      spec: stateSample,
    })
    expect(requestBody(call, 1).messages.at(-1).content).toContain('output.truncated')
    const over = provider(response({ ...dfd, flows: Array(61).fill(dfd.flows[0]) }))
    await expect(generateWithAi(chat('画退款数据流图'), config, signal(), over)).rejects.toMatchObject({
      failure: {
        code: 'shape.capacity',
        retryable: false,
        nextStep: expect.stringContaining('缩小本轮范围'),
      },
    })
    expect(over).toHaveBeenCalledTimes(1)
  })

  it('persists only local metric fields and computes first-pass and repair recovery rates', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'aidraw-metrics-'))
    const metric = {
      intent: 'generate',
      diagram: 'state',
      status: 200,
      outcome: 'success',
      ms: 584,
      attempts: [
        {
          phase: 'initial',
          outcome: 'invalid-draft',
          ms: 400,
          inputTokens: 44,
          outputTokens: 88,
          errorCodes: ['state.unknown-endpoint'],
        },
        {
          phase: 'repair',
          outcome: 'valid',
          repairMode: 'patch',
          ms: 150,
          inputTokens: 54,
          outputTokens: 12,
        },
      ],
    } as const
    const withExtra = {
      ...metric,
      attempts: [...metric.attempts].map((attempt) => ({
        ...attempt,
        errorCodes: 'errorCodes' in attempt ? [...attempt.errorCodes] : undefined,
      })),
      prompt: 'private fixture',
      apiKey: 'fixture-key',
    }
    await recordAiMetric(dir, withExtra)
    const path = join(dir, new Date().toISOString().slice(0, 10) + '.jsonl')
    const data = await readFile(path, 'utf8')
    expect(data).not.toMatch(/private fixture|fixture-key|prompt|apiKey/)
    const failedRepair = { ...withExtra.attempts[1], outcome: 'invalid-draft' as const }
    const clarification = { ...withExtra.attempts[1], outcome: 'question' as const }
    await recordAiMetric(dir, { ...withExtra, intent: 'critique', attempts: [failedRepair] })
    await recordAiMetric(dir, { ...withExtra, outcome: 'question', attempts: [clarification] })
    await appendFile(path, '{"version":1,"attempts":[null]}\n{"version":1')
    expect(summarizeAiMetrics(await readAiMetrics(dir))).toMatchObject({
      requests: 3,
      firstPass: { passed: 0, total: 1 },
      repairRecovery: { passed: 1, total: 3 },
      patchValidation: { passed: 1, total: 3 },
      attemptOutcomes: { question: 1, 'invalid-draft': 2, valid: 1 },
      attemptErrors: { 'state.unknown-endpoint': 1 },
    })
  })
})
