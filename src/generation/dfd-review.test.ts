import { describe, expect, it, vi } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import { compileDfd } from './dfd-draft'
import { confirmDfdFlowReview, shouldReviewDfdNarrative, verifyDfdFlowReview } from './dfd-review'
import { chatTarget } from './ai-chat-target'
import { readDfdProcessContext } from '../core/dfd'

const prompt =
  '请先整理数据流清单并绘制订单 0 层数据流图。顾客发来订单资料，登记订单将应付金额交给处理支付。处理支付向支付平台发出支付请求，支付平台返还失败回执。处理支付向顾客返回付款状态。退款回执由谁发送尚未明确。'
const sources = [{ name: '对话中的需求', text: prompt }]
const proposal = {
  title: '订单数据流图',
  level: 'level1',
  nodes: [
    { id: 'user', kind: 'external', name: '顾客' },
    { id: 'order', kind: 'process', name: '登记订单' },
    { id: 'pay', kind: 'process', name: '处理支付' },
    { id: 'bank', kind: 'external', name: '支付平台' },
  ],
  flows: [
    { source: 'user', target: 'order', name: '订单资料', evidence: { source: 0, quote: '顾客发来订单资料' } },
    {
      source: 'order',
      target: 'pay',
      name: '应付金额',
      evidence: { source: 0, quote: '登记订单将应付金额交给处理支付' },
    },
    {
      source: 'pay',
      target: 'bank',
      name: '支付请求',
      evidence: { source: 0, quote: '处理支付向支付平台发出支付请求' },
    },
    {
      source: 'bank',
      target: 'pay',
      name: '失败回执',
      evidence: { source: 0, quote: '支付平台返还失败回执' },
    },
    {
      source: 'pay',
      target: 'user',
      name: '付款状态',
      evidence: { source: 0, quote: '处理支付向顾客返回付款状态' },
    },
  ],
  questions: [
    {
      text: '退款回执由谁发送？',
      evidence: { source: 0, quote: '退款回执由谁发送尚未明确' },
    },
  ],
}

describe('DFD requirement review', () => {
  it('uses a review for long prose and explicit review requests, and keeps direct and structured input working', () => {
    expect(chatTarget(prompt, [])?.action).toBe('new')
    expect(shouldReviewDfdNarrative(prompt, sources)).toBe(true)
    expect(shouldReviewDfdNarrative('画数据流图', [{ name: '题面', text: prompt.repeat(4) }])).toBe(true)
    expect(shouldReviewDfdNarrative('直接画数据流图', sources)).toBe(false)
    const list = '画数据流图\n顾客→处理：申请\n处理→顾客：结果'
    expect(shouldReviewDfdNarrative(list, [{ name: '题面', text: list + '\n' + '说明'.repeat(120) }])).toBe(
      false,
    )
  })

  it('uses quotes only from the supplied text file or prompt', () => {
    const wrong = {
      ...proposal,
      flows: [{ ...proposal.flows[0], evidence: { source: 0, quote: '顾客从未提供这段话' } }],
    }
    expect(() => verifyDfdFlowReview(wrong, sources, prompt)).toThrow('引用找不到原句')
    const draft = verifyDfdFlowReview(proposal, sources, prompt)
    expect(draft.flows[3].evidence).toMatchObject({ name: '对话中的需求', quote: '支付平台返还失败回执' })
    expect(() =>
      verifyDfdFlowReview(
        {
          ...proposal,
          questions: [
            {
              text: '需要增加重试吗？',
              evidence: { source: 0, quote: '用户要求增加重试' },
            },
          ],
        },
        sources,
        prompt,
      ),
    ).toThrow('引用找不到原句')
  })

  it('blocks unresolved questions and compiles exactly the edited list, including its process boundary', () => {
    const review = verifyDfdFlowReview(proposal, sources, prompt)
    expect(() => confirmDfdFlowReview(review)).toThrow('第 1 个待确认问题')
    review.questions[0].answer = '支付平台向处理支付返回退款失败回执。'
    review.flows[4] = { ...review.flows[4], name: '订单付款状态', edited: true }
    review.flows.push({ source: 'bank', target: 'pay', name: '退款失败回执', edited: true })
    const spec = confirmDfdFlowReview(review)
    expect(spec.flows).toHaveLength(6)
    const { document } = compileDfd(spec)
    const names = new Map(document.nodes.map(({ id, label }) => [id, label]))
    const result = document.edges.map(({ source, target, label }) => [
      names.get(source),
      names.get(target),
      label,
    ])
    expect(result).toContainEqual(['支付平台', '处理支付', '退款失败回执'])
    expect(result).toContainEqual(['处理支付', '顾客', '订单付款状态'])
    expect(readDfdProcessContext(document, '处理支付').flows).toContainEqual({
      entity: '支付平台',
      direction: 'in',
      name: '退款失败回执',
    })
  })

  it('retries a fabricated quote and returns a review action before drawing', async () => {
    const wrong = {
      ...proposal,
      flows: proposal.flows.map((flow) => ({
        ...flow,
        evidence: { source: 0, quote: '未经核对的用户原句' },
      })),
    }
    const mock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: JSON.stringify(wrong) } }] }))
      .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: JSON.stringify(proposal) } }] }))
    const result = await generateWithAi(
      {
        mode: 'chat',
        prompt,
        history: [],
        attachments: [],
      },
      { baseUrl: 'https://model.example', model: 'test', apiKey: 'test' },
      new AbortController().signal,
      mock,
    )
    expect(result).toMatchObject({
      action: 'dfdReview',
      review: { questions: [{ text: proposal.questions[0].text, answer: '' }] },
    })
    expect(mock).toHaveBeenCalledTimes(2)
    expect(JSON.parse(mock.mock.calls[1][1].body).messages.at(-1).content).toContain('引用找不到原句')
  })
})
