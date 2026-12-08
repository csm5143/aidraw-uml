import { expect, it, vi } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import { aiChatRequestSchema } from './ai-chat'
import { findDraftOmissions } from './ai-draft-coverage'

import {
  collectionPlanSchema,
  collectionDeliveryStatus,
  collectionReplyTarget,
  readCollectionPlan,
  wantsCollection,
  withCollectionReply,
  type AiCollectionBatch,
} from './ai-collection'
import { activitySamples } from './activity-samples'
import { compileAiDraft } from './ai-draft'

it('recognizes a numeric timeout in the transition that already enforces it', () => {
  const sources = ['待补正期间不计审批时限，不触发超时撤销。']
  const review = (trigger: string) => findDraftOmissions('state', {
    states: [{ name: '已撤销' }], transitions: [{ trigger }],
  }, { latest: '画状态图', sources })
  expect(review('满48小时未审批')).toEqual([])
  expect(review('超48小时未审批')).toEqual([])
  expect(review('提交申请').join('')).toContain('超时或逾期')
})

const batch: AiCollectionBatch = {
  id: 'batch',
  turnId: 1,
  title: '借还系统',
  facts: '设备需要验收。',
  tasks: [
    { kind: 'activity', title: '设备借还活动图', requirements: '归还必须验收。', diagramId: 'saved' },
    { kind: 'deployment', title: '借还系统部署图', requirements: '', needsInfo: '运行在哪些主机？' },
    { kind: 'deployment', title: '备份部署图', requirements: '', needsInfo: '备份存放在哪里？' },
  ],
}

it('treats model placeholders as ready and keeps concrete clarification questions', () => {
  const ready = ['无', '无需补充。', null, 'N/A'].map((needsInfo, index) => ({
    kind: 'usecase',
    title: '业务用例 ' + index,
    requirements: '办理申请。',
    needsInfo,
  }))
  const { tasks } = collectionPlanSchema.parse({
    action: 'planCollection',
    title: batch.title,
    facts: batch.facts,
    tasks: [...ready, batch.tasks[1]],
  })
  expect(tasks.map(({ needsInfo }) => needsInfo)).toEqual([
    undefined,
    undefined,
    undefined,
    undefined,
    '运行在哪些主机？',
  ])
  expect(
    collectionPlanSchema.safeParse({
      action: 'planCollection',
      title: batch.title,
      facts: '',
      tasks: [{ ...ready[0], requirements: '' }],
    }).success,
  ).toBe(false)
})

it('keeps the requested list and order even if the model adds other drawings', () => {
  const input = {
    action: 'planCollection',
    title: batch.title,
    facts: batch.facts,
    tasks: [
      batch.tasks[0],
      batch.tasks[1],
      batch.tasks[2],
      {
        kind: 'class',
        title: '额外类图',
        requirements: '记录归还时间。',
        needsInfo: '部署图需要主机信息，请补充。',
      },
    ].map(({ kind, title, requirements, needsInfo }) => ({ kind, title, requirements, needsInfo })),
  }
  const plan = readCollectionPlan(input, '按附件生成一整套图，只要部署图和活动图。')
  expect(plan.tasks.map(({ title }) => title)).toEqual(['借还系统部署图', '设备借还活动图'])
  expect(() => readCollectionPlan(input, '生成一套图：活动图、时序图。')).toThrow('清单缺少用户指定')
  const scoped = readCollectionPlan(input, '生成一套图：归还验收活动图、设备记录类图。')
  expect(scoped.tasks.map(({ title }) => title)).toEqual(['归还验收活动图', '设备记录类图'])
  expect(scoped.tasks[1].needsInfo).toBeUndefined()
  const presentational = readCollectionPlan(
    { ...input, tasks: [{ ...input.tasks[0], needsInfo: '结果是合并为一次输出还是分两次输出？' }] },
    '按附件画一套图',
  )
  expect(presentational.tasks[0].needsInfo).toBeUndefined()
})

it('does not diagnose a missing generic failure merely from an exception heading', () => {
  const spec = { steps: [{ label: '是否在场内', branches: [{ guard: '不在场内' }, { guard: '在场内' }] }] }
  expect(
    findDraftOmissions('activity', spec, {
      latest: '画离场流程',
      sources: ['异常：目标车辆不在场内时不受理该离场事件。'],
    }),
  ).toEqual([])
  expect(
    findDraftOmissions('activity', spec, {
      latest: '画离场流程',
      sources: ['计费失败时，需要人工处理。'],
    }),
  ).toContainEqual(expect.stringContaining('失败或异常'))
})

it('passes the original source once and keeps delivery checks scoped to the task', async () => {
  const source = { type: 'text', name: '任务书.txt', text: '送修登记。另一张出库图需要处理盘点失败。' }
  const spec = activitySamples[0]
  const config = { baseUrl: 'https://model.example', apiKey: 'fixture', model: 'fixture' }
  const call = vi.fn<typeof fetch>(async (_url, init) => {
    const { messages } = JSON.parse(String(init?.body))
    const context = JSON.parse(messages[1].content)
    expect(context.files).toEqual([{ ...source, original: true }])
    expect(context.coursework.brief).toBeUndefined()
    expect(context.coursework.rules).toEqual(['保留送修编号'])
    expect(messages[1].content.split(source.text)).toHaveLength(2)
    return Response.json({ choices: [{ message: { content: JSON.stringify(spec) } }] })
  })
  const answer = await generateWithAi({
    mode: 'chat', collectionMode: 'activity', prompt: '画「送修登记活动图」。',
    history: [{ role: 'user', text: source.text }, { role: 'user', text: '补充课设规则：保留送修编号' }],
    attachments: [], collectionSources: [source],
    coursework: { brief: source.text, rules: ['保留送修编号', '保留送修编号'], drawings: [] },
  }, config, new AbortController().signal, call)
  expect(answer).not.toHaveProperty('coverageWarnings')
  expect(call).toHaveBeenCalledOnce()
  const candidate = compileAiDraft('activity', spec)
  const task = { kind: 'activity' as const, title: '送修登记活动图', requirements: '', candidate }
  expect(collectionDeliveryStatus([task, batch.tasks[0]])).toBe('checked')
  expect(collectionDeliveryStatus([{ ...task, coverageWarnings: ['可能遗漏异常分支'] }, batch.tasks[0]])).toBe('pending')
  expect(collectionDeliveryStatus([task, batch.tasks[1]])).toBeUndefined()
})

it('routes explicit supplements to precisely one waiting task and recognizes newer kinds in batch requests', () => {
  expect(collectionReplyTarget(batch, '补充：在一台服务器上')).toEqual({ error: expect.any(String) })
  expect(collectionReplyTarget(batch, '补充部署图：在一台服务器上')).toEqual({ error: expect.any(String) })
  expect(collectionReplyTarget(batch, '补充「借还系统部署图」：在一台服务器上')).toEqual({
    index: 1,
    answer: '在一台服务器上',
  })
  expect(collectionReplyTarget(batch, '补充课设规则：在一台服务器上')).toBeUndefined()
  expect(collectionReplyTarget(batch, '把设备借还活动图改成一张简图')).toBeUndefined()
  expect(wantsCollection('生成组件图和组合结构图，并给一张轮廓图。')).toBe(true)
  expect(wantsCollection('画一张轮廓图（Profile Diagram）')).toBe(false)
})

it('preserves scoped data across another clarification and supplies it in one generation request', async () => {
  const original = batch.tasks[1]
  const host = { type: 'text' as const, name: '节点.txt', text: '一台名为借还服务器的主机' }
  const responded = withCollectionReply(original, '', [host])
  expect(responded.needsInfo).toBeUndefined()
  expect(original.needsInfo).toBe('运行在哪些主机？')
  const replay = structuredClone(responded)
  const clarified = withCollectionReply(
    { ...replay, needsInfo: '数据库放在哪里？' },
    '数据库也在借还服务器上',
    [],
  )
  const request = {
    mode: 'chat',
    collectionMode: 'deployment',
    prompt: '画「借还系统部署图」。',
    history: [],
    attachments: clarified.supplement.files,
    collectionReplies: clarified.supplement.replies,
  }
  expect(aiChatRequestSchema.safeParse({ ...request, collectionMode: 'plan' }).success).toBe(false)
  const provider = vi.fn<typeof fetch>(async (_url, init) => {
    const { messages } = JSON.parse(String(init?.body))
    const context = JSON.parse(messages[1].content)
    expect(context.collectionReplies).toEqual([
      { question: '运行在哪些主机？', answer: '' },
      { question: '数据库放在哪里？', answer: '数据库也在借还服务器上' },
    ])
    expect(context.files).toEqual([host])
    expect(messages[0].content).toContain('只问剩下的缺口')
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                title: '借还系统部署图',
                nodes: [{ id: 'server', kind: 'device', name: '借还服务器' }],
                relations: [],
              }),
            },
          },
        ],
      }),
    )
  })
  const result = await generateWithAi(
    request,
    { baseUrl: 'https://example.test/v1', model: 'test', apiKey: 'test' },
    new AbortController().signal,
    provider,
  )
  expect(result).toMatchObject({ action: 'generate', diagramType: 'deployment' })
  expect(provider).toHaveBeenCalledTimes(1)
})

it('repairs an orphaned use case once without changing the valid actor association', async () => {
  const actors = [{ id: 'reader', name: '读者' }]
  const relations = [{ kind: 'association', source: 'reader', target: 'borrow' }]
  const main = { id: 'borrow', name: '借阅图书' }
  let calls = 0
  const provider = vi.fn<typeof fetch>(async (_url, init) => {
    const { messages } = JSON.parse(String(init?.body))
    const usecases = [main]
    if (++calls === 1) usecases.push({ id: 'internal', name: '计算库存' })
    else expect(messages.at(-1).content).toContain('计算库存')
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                title: '图书借阅',
                actors,
                usecases,
                relations,
                assumptions: [],
              }),
            },
          },
        ],
      }),
    )
  })
  const result = await generateWithAi(
    {
      mode: 'chat',
      collectionMode: 'usecase',
      prompt: '画图书借阅用例图。',
      history: [],
      attachments: [],
    },
    { baseUrl: 'https://example.test/v1', model: 'test', apiKey: 'test' },
    new AbortController().signal,
    provider,
  )
  expect(result).toMatchObject({ action: 'generate', spec: { actors, relations, usecases: [main] } })
  expect(calls).toBe(2)
})
