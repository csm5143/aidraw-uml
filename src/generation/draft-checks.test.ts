import { expect, it } from 'vitest'
import { collectionDeliveryStatus, readCollectionPlan } from './ai-collection'
import { compileAiDraft } from './ai-draft'
import {
  bindFlowEffects,
  completeErLinks,
  completeFlowChecks,
  figureSource,
  modelChecksSchema,
  savedDraftCheckWarnings,
  sourceErLinks,
  sourceFlowChecks,
  sourcedDraftChecks,
  type DraftChecks,
} from './draft-checks'
import { validateErDraft } from './er-draft'
import type { ActivityStep } from './activity-spec'

const flow: DraftChecks = [
  {
    kind: 'retry',
    evidence: '传输失败时缓存申请，连通后重试。',
    attempt: '发送申请',
    failed: '传输失败',
    pending: '缓存申请',
    resumed: '连通',
  },
  {
    kind: 'gate',
    evidence: '已吊销的许可证不得放行。',
    decision: '查验吊销记录',
    block: '已吊销',
    effect: '放行',
  },
]
const relationships: DraftChecks = [
  {
    kind: 'bridge',
    evidence: '作者通过署名记录参与书册编写。',
    record: '署名记录',
    first: '作者',
    second: '书册',
  },
  {
    kind: 'link',
    evidence: '检验单合格后可产生一张合格证。',
    left: '检验单',
    right: '合格证',
    name: '出具',
    leftCount: '1',
    rightCount: '0..1',
  },
]
const action = (id: string, label: string, next: string): ActivityStep => ({
  id,
  kind: 'action',
  label,
  next,
})
const test = (id: string, label: string, yes: [string, string], no: [string, string]): ActivityStep => ({
  id,
  kind: 'decision',
  label,
  branches: [
    { guard: yes[0], target: yes[1] },
    { guard: no[0], target: no[1] },
  ],
})
const steps = [
  action('send', '发送申请', 'network'),
  test('network', '传输结果', ['传输失败', 'queue'], ['成功', 'gate']),
  action('queue', '缓存申请', 'wait'),
  test('wait', '恢复通讯？', ['连通', 'send'], ['离线', '$end']),
  test('gate', '查验吊销记录', ['已吊销', '$end'], ['有效', 'release']),
  action('release', '放行', '$end'),
]
const compile = (steps: ActivityStep[]) =>
  compileAiDraft('activity', { specVersion: 1, title: '通行流程', mode: 'plain', roles: [], steps })

it('checks real control flow after compilation including merges and after a local edit', () => {
  const candidate = compile(steps)
  const local = (checks: DraftChecks) => savedDraftCheckWarnings(candidate.document, checks)
  expect(local(flow)).toEqual([])
  const send = candidate.document.nodes.find((n) => n.label === '发送申请')!
  const release = candidate.document.nodes.find((n) => n.label === '放行')!
  const negative = candidate.document.edges.find((e) => e.guard === '已吊销')!
  negative.target = release.id
  expect(local(flow)).toHaveLength(1)
  const offline = candidate.document.edges.find((e) => e.guard === '离线')!
  offline.target = send.id
  expect(local(flow)).toHaveLength(2)
})

it('reads the cause from the transport decision when its guards are yes and no', () => {
  const graph = [
    steps[0],
    test('network', '传输是否失败', ['是', 'queue'], ['否', 'gate']),
    ...steps.slice(2),
  ]
  expect(savedDraftCheckWarnings(compile(graph).document, flow)).toEqual([])
  graph[1] = test('network', '传输是否失败', ['否', 'queue'], ['是', 'gate'])
  expect(savedDraftCheckWarnings(compile(graph).document, flow)).toHaveLength(1)
  const retry = flow.find((c) => c.kind === 'retry')!
  graph[1] = test('network', '发送结果', ['投递未成功', 'queue'], ['成功', 'gate'])
  expect(
    savedDraftCheckWarnings(compile(graph).document, [{ ...retry, failed: '传输失败或投递未成功' }]),
  ).toEqual([])
})

it('requires a transport failure at submission and a veto that ordinary updates cannot bypass', () => {
  const candidate = compile([
    ...steps.slice(0, 1),
    test('network', '检查身份', ['身份无效', 'queue'], ['通过', 'type']),
    ...steps.slice(2),
    test('type', '操作类型', ['撤回', 'gate'], ['更新', 'release']),
  ])
  const task = { title: '通行流程', kind: 'activity' as const, requirements: '', candidate }
  expect(collectionDeliveryStatus([task, task])).toBe('checked')
  expect(savedDraftCheckWarnings(candidate.document, flow)).toHaveLength(2)
  expect(collectionDeliveryStatus([{ ...task, draftChecks: flow }, task])).toBe('pending')
})

it('attaches a disconnected transport failure at the original submission without erasing the authorization check', () => {
  const base = {
    specVersion: 1 as const,
    title: '通行',
    mode: 'plain' as const,
    roles: [],
    steps: [
      action('send', '发送申请', 'auth'),
      test('auth', '身份有效？', ['是', 'gate'], ['否', '$end']),
      ...steps
        .slice(1)
        .map((s) =>
          s.id === 'network' ? test('network', '提交结果', ['传输失败', 'queue'], ['成功', 'release']) : s,
        ),
    ],
  }
  const result = completeFlowChecks(base, flow)
  expect(result.steps.filter((s, i) => s !== base.steps[i]).map((s) => s.id)).toEqual(['send', 'network'])
  expect(result.steps.find((s) => s.id === 'network')).toMatchObject({
    branches: [{ target: 'queue' }, { target: 'auth' }],
  })
  expect(savedDraftCheckWarnings(compile(result.steps).document, flow)).toEqual([])
})

it('fixes the offline self-loop and a uniquely miswired rejection without changing other steps', () => {
  const broken = [
    ...steps.slice(0, 3),
    test('wait', '恢复通讯？', ['连通', 'send'], ['离线', 'wait']),
    test('gate', '查验吊销记录', ['已吊销', 'deny'], ['有效', 'release']),
    action('deny', '拒绝进入', 'release'),
    action('release', '放行', 'result'),
    action('result', '返回状态', '$end'),
  ]
  const base = {
    specVersion: 1 as const,
    title: '通行流程',
    mode: 'plain' as const,
    roles: [],
    steps: broken,
  }
  const repaired = completeFlowChecks(base, flow)
  expect(repaired.steps.filter((s, i) => s !== broken[i]).map((s) => s.id)).toEqual(['wait', 'deny'])
  expect(repaired.steps.find((s) => s.id === 'deny')).toMatchObject({ next: 'result' })
  expect(savedDraftCheckWarnings(compile(repaired.steps).document, flow)).toEqual([])
  expect(completeFlowChecks(repaired, flow)).toBe(repaired)
  const ambiguous = {
    ...base,
    steps: broken.map((s) => (s.id === 'result' ? { ...s, label: '通知成功放行' } : s)),
  }
  expect(completeFlowChecks(ambiguous, flow).steps.find((s) => s.id === 'deny')).toEqual(broken[5])
})

it('moves a premature side effect after its veto, resolves a reversed planner label and respects negative guards', () => {
  const base = {
    specVersion: 1 as const,
    title: '许可',
    mode: 'plain' as const,
    roles: [],
    steps: [
      action('s', '申请许可', 'release'),
      action('release', '放行', 'gate'),
      test('gate', '查验吊销记录', ['已吊销', 'deny'], ['未吊销', 'reply']),
      action('deny', '拒绝通行', '$end'),
      action('reply', '返回状态', '$end'),
    ],
  }
  const gate = flow.find((c) => c.kind === 'gate')!
  const checks = bindFlowEffects(base, [{ ...gate, effect: '拒绝通行' }])
  expect(checks).toEqual([gate])
  expect(savedDraftCheckWarnings(compile(base.steps).document, checks)).toHaveLength(1)
  const improved = completeFlowChecks(base, checks)
  expect(improved.steps.find((s) => s.id === 's')).toMatchObject({ next: 'gate' })
  expect(improved.steps.find((s) => s.id === 'release')).toMatchObject({ next: 'reply' })
  expect(savedDraftCheckWarnings(compile(improved.steps).document, checks)).toEqual([])
})

it('can recover an explicit source obligation omitted by both model answers', () => {
  const spec = validateErDraft({
    title: '档案',
    entities: ['作者', '书册', '署名记录', '检验单', '合格证'].map((name, i) => ({ name, id: String(i) })),
  })
  const source = '作者与书册通过署名记录形成多对多联系。合格检验单可生成一张合格证。'
  const checks = sourceErLinks(spec, [], [source])
  expect(checks.map((c) => c.kind)).toEqual(['bridge', 'link'])
  expect(sourceErLinks(spec, checks, [source])).toEqual(checks)
  expect(sourceErLinks(spec, [], ['作者与书册相关。检验单上记录合格证。'])).toEqual([])
  expect(completeErLinks(spec, checks).spec.relationships).toHaveLength(3)
})

it('keeps a historical-write rule and a reconnect rule even if the plan included only prose', () => {
  const source =
    '传输中断时，保留待发送数据，恢复通信后重发。注销订阅时保留作废标记，后续根据过期版本阻止旧授权重新生效。'
  const checks = sourceFlowChecks([], '传输中断时重发，依据作废标记拒绝过期版本。', [source])
  expect(checks.map((c) => c.kind)).toEqual(['retry', 'gate'])
  expect(sourceFlowChecks(checks, '相同任务', [source])).toEqual(checks)
  expect(sourceFlowChecks([], '查看当日通行次数', [source])).toEqual([])
})

it('adds only a missing association end and corrects counts in participant order, even after reversing an edge', () => {
  const pair = (name: string, left: string, right: string, a = '1', b = '0..*') => ({
    name,
    participants: [
      { entity: left, cardinality: a },
      { entity: right, cardinality: b },
    ],
  })
  const base = validateErDraft({
    title: '档案',
    entities: ['作者', '署名记录', '书册', '检验单', '合格证'].map((name, i) => ({ id: String(i), name })),
    relationships: [
      pair('登记', '0', '1'),
      pair('参与', '0', '2', 'M', 'N'),
      pair('出具', '4', '3', '0..1', '0..1'),
    ],
  })
  const original = compileAiDraft('er', base)
  expect(savedDraftCheckWarnings(original.document, relationships)).toHaveLength(2)
  const { spec, warnings } = completeErLinks(base, relationships)
  expect(warnings).toEqual([])
  expect(spec.relationships.slice(0, 2)).toEqual(base.relationships.slice(0, 2))
  expect(spec.relationships[2].participants.map((p) => p.cardinality)).toEqual(['0..1', '1'])
  expect(spec.relationships[3].participants.map((p) => p.entity)).toEqual(['2', '1'])
  const { document } = compileAiDraft('er', spec)
  const edge = document.edges.find((e) => e.sourceMultiplicity === '0..1')!
  ;[edge.source, edge.target] = [edge.target, edge.source]
  edge.targetMultiplicity = edge.sourceMultiplicity
  delete edge.sourceMultiplicity
  expect(savedDraftCheckWarnings(document, relationships)).toEqual([])
  edge.targetMultiplicity = '1'
  expect(savedDraftCheckWarnings(document, relationships)).toHaveLength(1)
  expect(completeErLinks(spec, relationships).spec).toEqual(spec)
})

it('keeps only checks sourced for the right figure type and does not guess between duplicate relations', () => {
  const rules = [...flow, ...relationships]
  const sources = rules.map((c) => c.evidence)
  expect(sourcedDraftChecks(rules, 'er', sources)).toEqual(relationships)
  expect(sourcedDraftChecks(rules, 'activity', sources)).toEqual(flow)
  expect(sourcedDraftChecks(rules, 'activity', ['模型摘要'])).toEqual([])
  expect(modelChecksSchema.parse([flow[0], { kind: 'unknown' }])).toEqual([flow[0]])
  const plan = readCollectionPlan(
    {
      action: 'planCollection',
      title: '课设',
      facts: '',
      tasks: [{ kind: 'activity', title: '活动图', requirements: '通行流程', draftChecks: rules }],
    },
    '画图',
    sources,
  )
  expect(plan.tasks[0].draftChecks).toEqual(flow)
  const base = validateErDraft({
    title: '检验',
    entities: [
      { id: 'a', name: '检验单' },
      { id: 'b', name: '合格证' },
    ],
    relationships: ['归档', '备案'].map((name) => ({
      name,
      participants: [{ entity: 'a' }, { entity: 'b' }],
    })),
  })
  const reviewed = completeErLinks(base, [relationships[1]])
  expect(reviewed.spec).toEqual(base)
  expect(reviewed.warnings).toHaveLength(1)
})

it('lets the logical ER drafter use explicitly listed entities when the planner asks about physical storage', () => {
  const plan = readCollectionPlan(
    {
      action: 'planCollection',
      title: '质检',
      facts: '',
      tasks: [
        {
          kind: 'er',
          title: '检验逻辑图',
          requirements: '逻辑模型。实体包括检验单、证书、签发人。每张证书属于一个检验单。',
          needsInfo: '证书应当实体化还是嵌入存储？',
        },
        { kind: 'er', title: '留样图', requirements: '定义留样记录。', needsInfo: '采样主体由谁担任？' },
      ],
    },
    '根据资料规划',
  )
  expect(plan.tasks[0].needsInfo).toBeUndefined()
  expect(plan.tasks[1].needsInfo).toContain('采样主体')
})

it('keeps a numbered section, its cited evidence and explicitly referenced sections; falls back without an exact caption', () => {
  const section = '4.2 现场流程\n' + '现场说明。'.repeat(30) + '\n图4.2 通行\n'
  const reference = '2.1.3 证件说明\n一份证明对应一个申请。'
  const doc =
    '1.1 引言\n' +
    '无关内容'.repeat(1500) +
    '\n' +
    reference +
    '\n2.2 概览\n吊销须核查。\n' +
    section +
    '4.3 其他\n结束'
  const selected = figureSource(doc, '图4.2 通行', ['吊销须核查。'], '参考 2.1.3')
  expect(selected).toContain(reference)
  expect(selected).toContain('吊销须核查。')
  expect(selected).toContain(section.trim())
  expect(selected).not.toContain('无关内容')
  expect(figureSource(doc, '图4.3 未命名', [])).toBe(doc)
})
