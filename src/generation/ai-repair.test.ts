import { appendFile, mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import { readAiMetrics, recordAiMetric, summarizeAiMetrics, type AiAttempt } from '../../server/ai-telemetry'
import { stateSample } from './state-sample'
import { campusSample, bankSample } from '../core/samples'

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
  it('repairs source-backed E-R links and omits a partial attribute set in one model call', async () => {
    const call = provider(response({
      diagramType: 'er', title: '仓储 E-R 总图', scope: 'system', notation: 'chen',
      entities: [
        { id: 'goods', name: '货品', attributes: [{ name: '货品ID', key: 'pk', dataType: 'int' }] },
        { id: 'project', name: '项目' },
        { id: 'order', name: '采购单', attributes: [{ name: 'purchase_id', key: 'pk' }] },
        { id: 'inbound', name: '入库单' },
      ],
      relationships: [{ name: '分批入库', participants: [{ entity: 'order' }, { entity: 'inbound' }] }],
    }))
    const answer = await generateWithAi({
      ...chat('画仓储 E-R 总图。货品与项目明确多对多。一张采购单的货品可以分多张入库单。采购单主键为 purchase_id。'),
      collectionMode: 'er',
    }, config, signal(), call)
    expect(call).toHaveBeenCalledTimes(1)
    expect(answer).toMatchObject({
      action: 'generate',
      spec: {
        entities: [
          { id: 'goods', attributes: [] },
          { id: 'project' },
          { id: 'order', attributes: [] },
          { id: 'inbound' },
        ],
        relationships: [
          { name: '分批入库', participants: [{ entity: 'order', cardinality: '1' }, { entity: 'inbound', cardinality: 'N' }] },
          { participants: [{ entity: 'goods', cardinality: 'M' }, { entity: 'project', cardinality: 'N' }] },
        ],
      },
    })
  })

  it('restores every named entity and relationship attribute on a complete overview', async () => {
    const draft = {
      diagramType: 'er', title: '学生选课 E-R 总图', scope: 'system', notation: 'chen',
      entities: [
        { id: 'student', name: '学生', attributes: [{ name: '学号' }] },
        { id: 'course', name: '课程' },
      ],
      relationships: [{ name: '选修', participants: [{ entity: 'student' }, { entity: 'course' }] }],
    }
    const run = (prompt: string) => generateWithAi({
      ...chat(prompt), collectionMode: 'er',
    }, config, signal(), provider(response(draft)))
    const evidence = '学生的属性有学号（主键）、姓名；课程的属性有课程号，课程名；选修联系的属性有成绩。'
    const auto = await run('画学生选课 E-R 总图。' + evidence)
    expect(auto).toMatchObject({
      action: 'generate',
      spec: {
        entities: [
          { id: 'student', attributes: expect.arrayContaining([{ name: '学号', key: 'pk' }, { name: '姓名' }]) },
          { id: 'course', attributes: [{ name: '课程号' }, { name: '课程名' }] },
        ],
        relationships: [{ name: '选修', attributes: [{ name: '成绩' }] }],
      },
    })
    const hidden = await run('画学生选课 E-R 总图。' + evidence + '请省略全部属性。')
    expect(hidden).toMatchObject({
      spec: { entities: [{ attributes: [] }, { attributes: [] }], relationships: [{ attributes: [] }] },
    })
    const missing = await run('画学生选课 E-R 总图，显示所有实体的属性。学生的属性有学号、姓名。选修联系的属性有成绩。')
    expect(missing).toMatchObject({
      coverageWarnings: [expect.stringContaining('课程')],
      spec: { entities: [{ attributes: [] }, { attributes: [] }], relationships: [{ attributes: [] }] },
    })
  })

  it('corrects an explicit activity branch locally and flags a missing branch with no guessed route', async () => {
    const draft = {
      specVersion: 1, title: '采购入库', mode: 'plain', roles: [],
      steps: [
        { id: 'validate', kind: 'decision', label: '字段格式类型长度与精度是否均校验通过？', branches: [
          { guard: '校验失败', target: 'save' }, { guard: '校验通过', target: 'approve' },
        ] },
        { id: 'approve', kind: 'action', label: '审核', next: 'save' },
        { id: 'save', kind: 'action', label: '入库', next: '$end' },
      ],
    }
    const call = provider(response(draft))
    const answer = await generateWithAi({
      ...chat('画采购入库活动图。任一校验失败便结束。若审核驳回，则返回「修改申请」。'),
      collectionMode: 'activity',
    }, config, signal(), call)
    expect(call).toHaveBeenCalledTimes(1)
    expect(answer).toMatchObject({
      action: 'generate',
      spec: { steps: [
        { id: 'validate', branches: [
          { guard: '校验失败', target: '$end' }, { guard: '校验通过', target: 'approve' },
        ] },
        { id: 'approve' },
        { id: 'save' },
      ] },
      coverageWarnings: expect.arrayContaining([expect.stringMatching(/审核驳回.*修改申请/u)]),
    })
  })

  it('fills only the failed delivery row when the first answer explains a change but omits operations', async () => {
    const first = campusSample(), second = bankSample()
    const target = second.nodes.find(n => n.kind === 'usecase')!
    const evidence = '将该用例命名为「确认借用」。'
    const call = provider(response({
      type: 'json_object', action: 'crossReview', message: '第二张图名称不一致。',
      drawings: [{ diagram: 'd1', status: 'keep' },
        { diagram: 'd2', status: 'change', reason: '用例名称需要修正。', evidence, cells: [target.id] }],
    }), response({ drawings: [{ diagram: 'd2', operations: [{ type: 'rename', id: target.id, name: '确认借用' }] }] }))
    const attempts: AiAttempt[] = []
    const answer = await generateWithAi({
      ...chat('按原题做交付检查'), attachments: [{ type: 'text', name: '课设.txt', text: evidence }],
      crossDiagram: { intent: 'edit', purpose: 'delivery', canvases: [first, second].map(document => ({ document, selected: [] })) },
    }, config, signal(), call, attempt => attempts.push(attempt))
    expect(call).toHaveBeenCalledTimes(2)
    const retry = requestBody(call, 1).messages
    const context = JSON.parse(retry[1].content)
    expect(retry).toHaveLength(2)
    expect(context.drawings).toMatchObject([{ diagram: 'd2', evidence, issue: expect.stringContaining('operations') }])
    expect(retry[1].content).not.toContain(first.nodes[0].id)
    expect(retry[1].content).not.toContain('课设.txt')
    expect(attempts[1]).toMatchObject({ phase: 'repair', repairMode: 'patch', outcome: 'valid' })
    expect(answer).toMatchObject({ drawings: [{ diagram: 'd1', status: 'keep' },
      { diagram: 'd2', status: 'change', evidence, operations: [{ type: 'rename', id: target.id, name: '确认借用' }] }] })
  })

  const approval = {
    title: '借用审批', mode: 'lanes', roles: [{ id: 'teacher', name: '指导教师' }],
    steps: [
      { id: 'check', kind: 'decision', label: '资料齐全？', branches: [
        { guard: '齐全', target: 'yes' }, { guard: '不全', target: 'no' },
      ] },
      { id: 'yes', kind: 'action', roleId: 'teacher', label: '批准', next: '$end' },
      { id: 'no', kind: 'action', roleId: 'teacher', label: '退回', next: '$end' },
    ],
  }
  it('repairs a missing decision lane without regenerating the graph', async () => {
    const call = provider(response(approval), response({ fixes: [{ issue: 1, value: 'teacher' }] }))
    const result = await generateWithAi(chat('画一张借用审批活动图'), config, signal(), call)
    expect(result).toMatchObject({ action: 'generate', spec: { steps: [
      { ...approval.steps[0], roleId: 'teacher' }, ...approval.steps.slice(1),
    ] } })
    expect(JSON.parse(requestBody(call, 1).messages.at(-1).content)).toMatchObject({
      draftRepair: 'activity', issues: [{ path: ['steps', 0, 'roleId'] }],
    })
  })

  it('uses the source to correct an explicitly automated action assigned to a human lane', async () => {
    const steps = [
      { id: 'check', kind: 'action', label: '检查资料', roleId: 'teacher', next: 'expire' },
      { id: 'expire', kind: 'action', label: '系统自动撤销', roleId: 'teacher', next: '$end' },
    ]
    const draft = { ...approval, steps }
    const call = provider(response(draft))
    const result = await generateWithAi(chat('画借用审批活动图。超时后，系统自动撤销。'), config, signal(), call)
    expect(result).toMatchObject({ spec: {
      roles: [...approval.roles, { id: 'system', name: '系统' }],
      steps: [steps[0], { ...steps[1], roleId: 'system' }],
    } })
    expect(call).toHaveBeenCalledTimes(1)
    await expect(generateWithAi(chat('画借用审批活动图，只设指导教师泳道。超时后，系统自动撤销。'), config, signal(), provider(response(draft))))
      .resolves.toMatchObject({ spec: { roles: approval.roles, steps } })
  })

  it('reports a long label and a disconnected timeout together in the first repair', async () => {
    const broken = { ...approval, steps: [
      { ...approval.steps[0], roleId: 'teacher' }, ...approval.steps.slice(1),
      { ...approval.steps[0], id: 'timeout', label: '自每次提交完整材料并通过格式检查起满四十八小时仍未完成主管审批？', roleId: 'teacher' },
    ] }
    const fixed = { ...approval, steps: [{ ...approval.steps[0], roleId: 'teacher' }, ...approval.steps.slice(1)] }
    const call = provider(response(broken), response(fixed))
    await generateWithAi(chat('画借用审批活动图'), config, signal(), call)
    const feedback = requestBody(call, 1).messages.at(-1).content
    expect(feedback).toContain('最多 24 个字符')
    expect(feedback).toContain('从流程开始无法到达这一步')
  })

  it('stops when a full activity repair repeats the same invalid lane and dangling target', async () => {
    const broken = { ...approval, steps: [approval.steps[0], { ...approval.steps[1], next: 'm1' }, approval.steps[2]] }
    const call = provider(response(broken), response(broken))
    await expect(generateWithAi(chat('画一张借用审批活动图'), { ...config, baseUrl: 'https://api.deepseek.com' }, signal(), call))
      .rejects.toMatchObject({ status: 422, failure: { issues: [
        { code: 'activity.invalid-role', path: ['steps', 0, 'roleId'] },
        { code: 'activity.invalid-target', path: ['steps', 1, 'next'] },
      ] } })
    expect(call).toHaveBeenCalledTimes(2)
  })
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

  it('stops after a DeepSeek patch repeats the same invalid endpoint', async () => {
    const broken = { ...dfd, flows: [{ ...dfd.flows[0], target: 'ghost' }, ...dfd.flows.slice(1)] }
    const call = provider(response(broken), response({ fixes: [{ issue: 1, value: 'ghost' }] }))
    await expect(generateWithAi(chat('画退款数据流图'), { ...config, baseUrl: 'https://api.deepseek.com' }, signal(), call))
      .rejects.toMatchObject({ status: 422, failure: { issues: expect.arrayContaining([
        expect.objectContaining({ code: 'dfd.unknown-endpoint' }),
      ]) } })
    expect(call).toHaveBeenCalledTimes(2)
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
