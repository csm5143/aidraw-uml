import { expect, it, vi } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import { aiChatAnswerSchema } from './ai-chat'
import { compileAiDraft } from './ai-draft'
import {
  collectionDeliveryStatus,
  collectionGenerationTargets,
  readCollectionPlan,
  type AiCollectionTask,
} from './ai-collection'
import { collectionTaskPrompt, generateCollectionTask } from './ai-delivery'
import { inspectCollectionScene } from './collection-scene'

const prompt = '画两张活动图，分别覆盖借出和归还，另画一张普通流程图。'
const source = {
  type: 'text' as const,
  name: '实验室设备交接任务书.txt',
  text: [
    '借出活动图：必经步骤「登记借出」「发放设备」。',
    '归还活动图：必经步骤「登记入库」「转维修」。',
    '「归还验收」的「损坏」分支通往「转维修」。',
    '报废流程图：必经步骤「回收设备」「登记报废」。',
  ].join('\n'),
}
const planned = {
  action: 'planCollection',
  title: '设备交接图纸',
  facts: '',
  tasks: [
    {
      kind: 'activity',
      title: '归还活动图',
      requirements: '归还时检验设备并办理后续手续。',
      sceneChecks: [
        { kind: 'node', label: '发放设备', evidence: '必经步骤「登记借出」「发放设备」' },
        { kind: 'node', label: '处以罚款', evidence: '归还环节需处以罚款' },
      ],
    },
    { kind: 'flowchart', title: '报废流程图', requirements: '回收设备后登记报废。' },
    { kind: 'activity', title: '借出活动图', requirements: '办理借出手续。' },
  ],
}
const loan = {
  specVersion: 1,
  title: '借出活动图',
  mode: 'plain',
  roles: [],
  steps: [
    { id: 'register', kind: 'action', label: '登记借出', next: 'release' },
    { id: 'release', kind: 'action', label: '发放设备', next: '$end' },
  ],
}
const returned = {
  specVersion: 1,
  title: '归还活动图',
  mode: 'plain',
  roles: [],
  steps: [
    {
      id: 'inspect',
      kind: 'decision',
      label: '归还验收',
      branches: [
        { guard: '完好', target: 'stock' },
        { guard: '损坏', target: 'repair' },
      ],
    },
    { id: 'stock', kind: 'action', label: '登记入库', next: '$end' },
    { id: 'repair', kind: 'action', label: '转维修', next: '$end' },
  ],
}
const disposal = {
  title: '报废流程图',
  nodes: [
    { id: 'start', kind: 'flowStart', name: '开始' },
    { id: 'collect', kind: 'rectangle', name: '回收设备' },
    { id: 'register', kind: 'rectangle', name: '登记报废' },
    { id: 'end', kind: 'flowEnd', name: '结束' },
  ],
  links: [
    { source: 'start', target: 'collect' },
    { source: 'collect', target: 'register' },
    { source: 'register', target: 'end' },
  ],
}
const providerSettings = { baseUrl: 'https://model.example', apiKey: 'fixture', model: 'fixture' }

it('binds same-kind tasks to the ordered user scenes and rejects invented or sibling evidence', () => {
  const plan = readCollectionPlan(planned, prompt, [source.text])
  expect(plan.tasks.map(({ title }) => title)).toEqual(['借出活动图', '归还活动图', '报废流程图'])
  expect(plan.tasks.map(({ sceneChecks }) => sceneChecks?.length)).toEqual([2, 3, 2])
  expect(plan.tasks[1].sceneChecks).toContainEqual({
    kind: 'branch',
    decision: '归还验收',
    condition: '损坏',
    target: '转维修',
    evidence: '「归还验收」的「损坏」分支通往「转维修」',
  })
  expect(JSON.stringify(plan.tasks[1].sceneChecks)).not.toMatch(/发放设备|罚款/u)
})

it('checks branch direction in the draft even when all expected names and the title are present', () => {
  const task = readCollectionPlan(planned, prompt, [source.text]).tasks[1]
  const wrong = {
    ...returned,
    steps: [
      {
        ...returned.steps[0],
        branches: [
          { guard: '损坏', target: 'stock' },
          { guard: '完好', target: 'repair' },
        ],
      },
      ...returned.steps.slice(1),
    ],
  }
  expect(inspectCollectionScene(compileAiDraft('activity', wrong).document, task.sceneChecks)).toMatchObject([
    { kind: 'branch', target: '转维修' },
  ])
})

it('generates a mixed set through the chat API and retries only the swapped scene', async () => {
  const modelCalls: string[] = []
  const provider = vi.fn<typeof fetch>(async (_url, init) => {
    const { messages } = JSON.parse(String(init?.body))
    const context = JSON.parse(messages[1].content)
    const text = context.latestMessage
    let draft: unknown
    if (text === prompt) {
      modelCalls.push('plan')
      draft = planned
    } else if (text.includes('画「借出活动图」')) {
      modelCalls.push('loan')
      draft = loan
    } else if (text.includes('画「归还活动图」')) {
      modelCalls.push('return')
      draft = text.includes('请按这一张图的范围重新起稿') ? returned : { ...loan, title: returned.title }
      expect(text).not.toContain('发放设备')
    } else {
      expect(text).toContain('画「报废流程图」')
      modelCalls.push('disposal')
      draft = disposal
    }
    return Response.json({ choices: [{ message: { content: JSON.stringify(draft) } }] })
  })
  const signal = new AbortController().signal
  const plan = aiChatAnswerSchema.parse(
    await generateWithAi(
      {
        mode: 'chat',
        collectionMode: 'plan',
        prompt,
        history: [],
        attachments: [source],
      },
      providerSettings,
      signal,
      provider,
    ),
  )
  if (plan.action !== 'planCollection') throw Error('Expected a plan')
  const tasks: AiCollectionTask[] = [...plan.tasks]
  for (const index of collectionGenerationTargets(tasks)) {
    const task = tasks[index]
    tasks[index] = await generateCollectionTask(
      task,
      (feedback) =>
        generateWithAi(
          {
            mode: 'chat',
            collectionMode: task.kind,
            prompt: collectionTaskPrompt(task, feedback),
            history: [],
            attachments: [],
            collectionSources: [source],
          },
          providerSettings,
          signal,
          provider,
        ).then((answer) => aiChatAnswerSchema.parse(answer)),
      signal,
    )
  }
  expect(modelCalls).toEqual(['plan', 'loan', 'return', 'return', 'disposal'])
  expect(tasks.map(({ candidate }) => candidate?.document.title)).toEqual([
    '借出活动图',
    '归还活动图',
    '报废流程图',
  ])
  expect(collectionGenerationTargets(tasks)).toEqual([])
  expect(collectionDeliveryStatus(tasks)).toBe('checked')
})

it('stops after one automatic retry and leaves a failure eligible for existing single-diagram retry', async () => {
  const tasks = readCollectionPlan(planned, prompt, [source.text]).tasks
  const wrong = vi.fn(async () => ({
    action: 'generate' as const,
    diagramType: 'activity' as const,
    spec: loan,
  }))
  await expect(generateCollectionTask(tasks[1], wrong, new AbortController().signal)).rejects.toThrow(
    '归还活动图',
  )
  expect(wrong).toHaveBeenCalledTimes(2)
  const retained = [
    { ...tasks[0], diagramId: 'saved-loan' },
    { ...tasks[1], error: '场景验收未通过' },
    { ...tasks[2], candidate: compileAiDraft('flowchart', disposal) },
  ]
  expect(collectionGenerationTargets(retained)).toEqual([])
  expect(collectionGenerationTargets(retained, 1)).toEqual([1])
})

it('recovers flow order, named branches and the inner loop from plain source prose', async () => {
  const title = '图 4-7 清单检索流程图'
  const text = `## ${title}
打开应用后，程序读取清单，列出批次。
逐个读取各批次的记录目录，比较记录属性，汇集符合条件的结果。
比较记录属性：是则汇集符合条件的结果，否返回当前批次还有记录。`
  const [task] = readCollectionPlan(
    {
      action: 'planCollection',
      title: '清单',
      facts: '',
      tasks: [{ kind: 'flowchart', title, requirements: '检索分批记录。' }],
    },
    '按附件整套生成设计图',
    [text],
  ).tasks
  expect(task.sceneChecks?.map(({ kind }) => kind)).toEqual(['sequence', 'loop', 'branch', 'branch'])
  const spec = {
    title,
    nodes: [
      ['start', 'flowStart', '打开应用'],
      ['read', 'rectangle', '读取清单'],
      ['list', 'rectangle', '列出批次'],
      ['outer', 'flowDiamond', '还有批次'],
      ['batch', 'rectangle', '读取各批次的记录目录'],
      ['more', 'flowDiamond', '当前批次还有记录'],
      ['check', 'flowDiamond', '比较记录属性'],
      ['keep', 'rectangle', '汇集符合条件的结果'],
      ['end', 'flowEnd', '结束'],
    ].map(([id, kind, name]) => ({ id, kind, name })),
    links: [
      ['start', 'read'],
      ['read', 'list'],
      ['list', 'outer'],
      ['outer', 'batch', '是'],
      ['outer', 'end', '否'],
      ['batch', 'more'],
      ['more', 'check', '是'],
      ['more', 'outer', '否'],
      ['check', 'keep', '是'],
      ['keep', 'more'],
      ['check', 'more', '否'],
    ].map(([source, target, label]) => ({ source, target, label })),
  }
  expect(inspectCollectionScene(compileAiDraft('flowchart', spec).document, task.sceneChecks)).toEqual([])
  const wrong = {
    ...spec,
    links: spec.links.map((link) =>
      link.source === 'check' && link.label === '否' ? { ...link, target: 'batch' } : link,
    ),
  }
  expect(inspectCollectionScene(compileAiDraft('flowchart', wrong).document, task.sceneChecks)).toMatchObject(
    [
      { kind: 'loop', boundary: '读取各批次的记录目录' },
      { kind: 'branch', condition: '否', target: '当前批次还有记录' },
    ],
  )
  const outOfOrder = {
    ...spec,
    links: spec.links.map((link) => ({
      ...link,
      source: link.source === 'read' ? 'list' : link.source === 'list' ? 'read' : link.source,
      target: link.target === 'read' ? 'list' : link.target === 'list' ? 'read' : link.target,
    })),
  }
  expect(
    inspectCollectionScene(compileAiDraft('flowchart', outOfOrder).document, task.sceneChecks),
  ).toMatchObject([{ kind: 'sequence', steps: ['打开应用', '读取清单', '列出批次'] }])
  const request = vi.fn(async (feedback?: string) => ({
    action: 'generate' as const,
    diagramType: 'flowchart' as const,
    spec: feedback ? spec : wrong,
  }))
  await expect(generateCollectionTask(task, request, new AbortController().signal)).resolves.toHaveProperty(
    'candidate',
  )
  expect(request.mock.calls.map(([feedback]) => (feedback ? '补跑' : '起稿'))).toEqual(['起稿', '补跑'])
  expect(request.mock.calls[1][0]).toContain('汇集后和不匹配都接到同一个')
})


it('uses drafted roles, scene terminators and optional branches when planning omitted all checks', async () => {
  const complete = { kind: 'activity' as const, title: '图3-12 完成任务活动图', requirements: '提交后进入待审核。' }
  const audit = { kind: 'sequence' as const, title: '图5-9 审核任务功能类调用时序图', requirements: '处理审核结果。' }
  const source = '## 图 3.12 完成任务活动图\n标注员负责提交结果。提交后等待发布员审核。\n' +
    '## 图 5.9 审核任务功能类调用时序图\n审核不通过可以选择重新发布。'
  const [first, second] = readCollectionPlan({ action: 'planCollection', title: '任务管理', facts: '',
    tasks: [complete, audit] }, '按附件生成整套图。', [source]).tasks
  expect(first.sceneChecks?.map(({ kind }) => kind)).toEqual(['role', 'boundary'])
  expect(second.sceneChecks?.map(({ kind }) => kind)).toEqual(['optional'])
  const submit = { id: 'send', kind: 'action', label: '提交结果', roleId: 'annotator', next: '$end' }
  const roles = [{ id: 'annotator', name: '标注员' }, { id: 'publisher', name: '发布员' }]
  const activity = { specVersion: 1, title: first.title, mode: 'lanes' }
  const wrong = { action: 'generate' as const, diagramType: 'activity' as const, spec: {
    ...activity, roles, steps: [{ ...submit, next: 'review' },
      { id: 'review', kind: 'action', roleId: 'publisher', label: '审核成果', next: '$end' }],
  } }
  expect(inspectCollectionScene(compileAiDraft('activity', wrong.spec).document, first.sceneChecks))
    .toMatchObject([{ kind: 'boundary', excluded: '审核' }])
  const correct = { ...wrong, spec: { ...activity, roles: roles.slice(0, 1), steps: [submit] } }
  const exposed = vi.fn(async (feedback?: string) => feedback ? correct : wrong)
  await expect(generateCollectionTask(first, exposed, new AbortController().signal)).resolves.toHaveProperty('candidate')
  expect(exposed.mock.calls).toEqual([[undefined], [expect.stringContaining('本图「提交」后')]])
  const msg = { type: 'message', kind: 'sync', source: 'publisher', target: 'app', label: '重新发布任务' }
  const seq = { specVersion: 1, diagramType: 'sequence', title: second.title,
    lifelines: [{ id: 'publisher', name: '发布员' }, { id: 'app', name: '平台' }] }
  const unconditional = compileAiDraft('sequence', { ...seq, steps: [msg] }).document
  expect(inspectCollectionScene(unconditional, second.sceneChecks)).toHaveLength(1)
  for (const guard of ['审核通过且选择重新发布', '审核不通过且选择重新发布']) {
    const drawn = compileAiDraft('sequence', { ...seq, steps: [{ type: 'fragment', operator: 'opt',
      operands: [{ guard, messages: [msg] }] }] }).document
    expect(inspectCollectionScene(drawn, second.sceneChecks)).toHaveLength(guard.includes('不通过') ? 0 : 1)
  }
})
