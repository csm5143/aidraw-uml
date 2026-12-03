import { describe, expect, it, vi } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import { compileState } from './state-compile'
import { stateSample } from './state-sample'
import { asksForCritique, validateCritique, wantsSelectionCritique } from './ai-critique'
import { shouldResolveChatScope, targetChoiceIndex } from './ai-chat-target'
import { compileDfd } from './dfd-draft'

const config = { baseUrl: 'https://model.example', apiKey: 'fixture-key', model: 'fixture-model' }
const response = (value: unknown) =>
  Response.json({ choices: [{ message: { content: JSON.stringify(value) } }] })
const signal = () => new AbortController().signal
const chat = (prompt: string) => ({ mode: 'chat', prompt, history: [], attachments: [] })

describe('single-drawing critique and ambiguous targets', () => {
  it('recognizes ordinary review language without swallowing ordinary edit commands', () => {
    for (const text of [
      '这个流程看着怪怪的，帮我挑挑毛病',
      '看下这张图有没有问题，先别改',
      '帮我核对这个分支对不对',
      '帮我看看这条线',
      '只检查，不要改',
    ])
      expect(asksForCritique(text)).toBe(true)
    expect(asksForCritique('帮我看下这张图，把失败这条线接回待派工')).toBe(false)
    expect(asksForCritique('你解释一下这张图怎么读')).toBe(false)
    expect(wantsSelectionCritique('检查所选节点')).toBe(true)
    expect(wantsSelectionCritique('检查整个状态图')).toBe(false)
  })

  it('accepts conversational choices and keeps an unavailable ordinal distinct from a new command', () => {
    expect(targetChoiceIndex('那就选第２张吧。')).toBe(1)
    expect(targetChoiceIndex('第二个')).toBe(1)
    expect(targetChoiceIndex('第九张')).toBe(8)
    expect(targetChoiceIndex('改第二张的连线')).toBeUndefined()
  })

  it('keeps a grounded and scoped suggestion while withholding unrelated operations', async () => {
    const document = compileState(stateSample).document
    const returnEdge = document.edges.find((edge) => edge.guard === '不合格')!
    const unrelated = document.edges.find((edge) => edge.guard === '合格')!
    const review = {
      action: 'critique',
      message: '验收失败的处理动作需要核对。',
      findings: [
        {
          title: '改为通知维修员',
          detail: '退回流程保留，补充通知。',
          severity: 'warning',
          cells: [returnEdge.id],
          evidence: '验收不合格时通知维修员',
          operations: [{ type: 'editRelation', id: returnEdge.id, fields: { effect: '通知维修员' } }],
        },
        {
          title: '无关修改',
          detail: '超出范围。',
          severity: 'info',
          cells: [returnEdge.id, unrelated.id],
          evidence: '验收不合格时通知维修员',
          operations: [{ type: 'editRelation', id: unrelated.id, fields: { effect: '不归档' } }],
        },
        { title: '未知对象', detail: '不应出现。', severity: 'info', cells: ['unknown'] },
        {
          title: '无证据修改',
          detail: '待确认。',
          severity: 'info',
          cells: [returnEdge.id],
          evidence: '要求删除全部记录',
          operations: [{ type: 'editRelation', id: returnEdge.id, fields: { effect: '删除全部记录' } }],
        },
      ],
    }
    const snapshot = structuredClone(document)
    const call: typeof fetch = async () => response(review)
    const answer = await generateWithAi(
      {
        ...chat('检查选中的这条线，验收不合格时通知维修员。先别改。'),
        critique: 'selection',
        current: { title: document.title, kind: 'state', canvas: { document, selected: [returnEdge.id] } },
      },
      config,
      signal(),
      call,
    )
    expect(answer).toMatchObject({
      action: 'critique',
      findings: expect.arrayContaining([
        expect.objectContaining({ title: '改为通知维修员', operations: review.findings[0].operations }),
      ]),
    })
    if (!('findings' in answer)) throw Error('expected critique')
    expect(answer.findings.find(({ title }) => title === '未知对象')).toBeUndefined()
    expect(answer.findings.find(({ title }) => title === '无关修改')?.operations).toBeUndefined()
    expect(answer.findings.find(({ title }) => title === '无证据修改')?.evidence).toBeUndefined()
    expect(document).toEqual(snapshot)
    const findingsOnly = await generateWithAi({
      ...chat('检查选中的这条线，验收不合格时通知维修员。只说问题，不用给修改建议。'),
      critique: 'selection',
      current: { title: document.title, kind: 'state', canvas: { document, selected: [returnEdge.id] } },
    }, config, signal(), call)
    expect(findingsOnly).toMatchObject({ action: 'critique' })
    if (!('findings' in findingsOnly)) throw Error('expected critique')
    expect(findingsOnly.findings.find(({ title }) => title === '改为通知维修员')).toBeDefined()
    expect(findingsOnly.findings.some(({ operations }) => operations !== undefined)).toBe(false)
  })

  it('cannot use a review request to change the canvas, even if a model twice returns an edit', async () => {
    const document = compileState(stateSample).document
    const call = vi.fn<typeof fetch>(async () =>
      response({
        action: 'edit',
        operations: [{ type: 'rename', id: document.nodes[1].id, name: '新名字' }],
      }),
    )
    await expect(
      generateWithAi(
        {
          ...chat('帮我看看这张状态图，先别改。'),
          critique: 'drawing',
          current: { title: document.title, kind: 'state', canvas: { document, selected: [] } },
        },
        config,
        signal(),
        call,
      ),
    ).resolves.toMatchObject({ action: 'critique', message: expect.stringContaining('只完成了图形检查') })
    expect(call).toHaveBeenCalledTimes(2)
  })

  it('does not propose renaming every copy of a DFD external entity when reviewing only one copy', () => {
    const document = compileDfd({
      title: '退款数据流图', level: 'level1',
      nodes: [
        { id: 'customer', kind: 'external', name: '顾客' },
        { id: 'recipient', kind: 'external', name: '退款收件人' },
        { id: 'verify', kind: 'process', name: '审核退款' },
        { id: 'pay', kind: 'process', name: '办理退款' },
      ],
      flows: [
        { source: 'customer', target: 'verify', name: '退款申请' },
        { source: 'verify', target: 'pay', name: '已审核退款资料' },
        { source: 'pay', target: 'recipient', name: '退款结果' },
      ],
    }).document
    const customers = document.nodes.filter(({ kind }) => kind === 'dfdExternal')
    expect(customers).toHaveLength(2)
    for (const customer of customers) {
      customer.label = '顾客'
      customer.dfdEntityId = customers[0].id
    }
    const evidence = '顾客统一叫购买者'
    const cells = customers.map(({ id }) => id)
    const operations = [{ type: 'rename', id: cells[0], name: '购买者' }]
    const review = { action: 'critique' as const, message: '发现术语差异。', findings: [
      { title: '统一称呼', detail: '两处是同一外部实体。', severity: 'info' as const, cells, evidence, operations },
    ] }
    expect(validateCritique(document, review, [evidence], cells.slice(0, 1)).findings.find(({ title }) => title === '统一称呼')?.operations).toBeUndefined()
    expect(validateCritique(document, review, [evidence], cells).findings.find(({ title }) => title === '统一称呼')?.operations).toEqual(operations)
  })

  it('keeps a DFD hypothesis as a question and suppresses an unsupported claim about an existing flow', async () => {
    const document = compileDfd({
      title: '退款数据流图', level: 'context',
      nodes: [
        { id: 'customer', kind: 'external', name: '顾客' },
        { id: 'refund', kind: 'process', name: '办理退款' },
      ],
      flows: [
        { source: 'customer', target: 'refund', name: '退款申请' },
        { source: 'refund', target: 'customer', name: '退款结果' },
      ],
    }).document
    const process = document.nodes.find(({ kind }) => kind === 'dfdProcess')!
    const body = {
      ...chat('帮我看看这个退款流程，数据有没有走错地方？只看这张。'), critique: 'drawing',
      current: { title: document.title, kind: 'dfd', canvas: { document, selected: [] } },
    }
    const answer = await generateWithAi(body, config, signal(), async () => response({
      action: 'critique', message: '加工缺少输出，必须建立退款台账。', findings: [
        { title: '加工缺少输出', detail: '顾客没有收到数据。', severity: 'warning', cells: [process.id] },
        { title: '退款结果是否需要留档？', detail: '当前图漏掉了必须的台账。', severity: 'warning', cells: [process.id], evidence: body.prompt },
      ],
    }))
    expect(JSON.stringify(answer)).not.toMatch(/缺少输出|必须的台账/u)
    if (!('findings' in answer)) throw Error('expected critique')
    expect(answer.findings.find(({ title }) => title === '退款结果是否需要留档？')?.evidence).toBeUndefined()
    expect(answer).toMatchObject({ findings: expect.arrayContaining([
      expect.objectContaining({ title: '退款结果是否需要留档？', severity: 'info' }),
    ]) })
  })

  it('uses a bounded model routing step for conversational comparisons and rejects invented IDs', async () => {
    const diagrams = [
      { id: 'a', kind: 'state', title: '报修状态' },
      { id: 'b', kind: 'dfd', title: '报修数据' },
    ] as const
    const prompt = '报修状态和报修数据这两份，帮我看看能不能对得上？'
    expect(shouldResolveChatScope(prompt, [...diagrams])).toBe(true)
    const call = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(async () =>
        response({ action: 'route', intent: 'checkMultiple', ids: ['a', 'missing'] }),
      )
      .mockImplementationOnce(async () =>
        response({ action: 'route', intent: 'checkMultiple', ids: ['a', 'b'] }),
      )
    await expect(
      generateWithAi({ ...chat(prompt), routing: { activeId: 'a', diagrams } }, config, signal(), call),
    ).resolves.toEqual({ action: 'route', intent: 'checkMultiple', ids: ['a', 'b'] })
    expect(call).toHaveBeenCalledTimes(2)
  })
})
