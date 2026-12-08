import { expect, it, vi } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import { crossesNode } from '../core/checks'
import { nodeParts } from '../core/notation'
import { renderSvg } from '../export/export'
import { decodeProject, decodeProjectCollections } from '../persistence/import'
import { compileAiDraft } from './ai-draft'
import { measureAiRoutes, routePoints } from './ai-route-checks'
import { readCollectionPlan, wantsCollection } from './ai-collection'
import { validateFunctionTree } from './function-tree'

const draft = {
  specVersion: 1,
  diagramType: 'functionTree',
  title: '菜单规划功能结构图',
  root: '菜单规划',
  functions: [
    { id: 'schedule', name: '菜单安排' },
    { id: 'prep', name: '备菜清单' },
    { id: 'sharing', name: '菜单分享' },
    { id: 'date', name: '安排日期与餐次', parent: 'schedule' },
    { id: 'choose', name: '选菜并设置份数', parent: 'schedule' },
    { id: 'totals', name: '按食材和单位汇总用量', parent: 'prep' },
    { id: 'check', name: '更新备菜进度', parent: 'prep' },
    { id: 'share', name: '分享给好友', parent: 'sharing' },
    { id: 'save', name: '收藏分享菜单', parent: 'sharing' },
    { id: 'visit', name: '查看分享菜单', parent: 'sharing' },
  ],
} as const

it('keeps names horizontal in a left-to-right tree and places children to the right', () => {
  const { document } = compileAiDraft('functionTree', {
    ...draft,
    orientation: 'leftRight',
    functions: [{ id: 'producer', name: 'Producer Management' }, { id: 'order', name: '订单管理' }],
  })
  const [root, first, second] = document.nodes
  expect(first.x).toBeGreaterThan(root.x + root.width)
  expect(second.x).toBe(first.x)
  expect(second.y).toBeGreaterThan(first.y + first.height)
  expect(first.functionTextHorizontal).toBe(true)
  expect(nodeParts(first).filter(({ tag }) => tag === 'text').map(({ text }) => text).join(' ')).toBe('Producer Management')
})

it('renders the same editable vertical tree in the document and export', () => {
  const { document, warnings } = compileAiDraft('functionTree', draft)
  const [root, menu] = document.nodes
  expect(warnings).toEqual([])
  expect(root).toMatchObject({ kind: 'functionRoot', label: '菜单规划' })
  expect(root.width).toBeGreaterThan(root.height)
  expect(
    nodeParts(root)
      .filter(({ tag }) => tag === 'text')
      .map(({ text }) => text),
  ).toEqual(['菜单规划'])
  expect(
    nodeParts(menu)
      .filter(({ tag }) => tag === 'text')
      .map(({ text }) => text),
  ).toEqual(['菜', '单', '安', '排'])
  expect(new Set(document.nodes.map(({ label }) => label))).toEqual(
    new Set([draft.root, ...draft.functions.map(({ name }) => name)]),
  )
  expect(
    new Set(
      document.nodes
        .filter(({ label }) => ['菜单安排', '备菜清单', '菜单分享'].includes(label))
        .map(({ y }) => y),
    ).size,
  ).toBe(1)
  const leaf = document.nodes.find(({ label }) => label === '按食材和单位汇总用量')!
  const svg = renderSvg(document, {}, { collectLayout: true })
  const rows = svg.layout!.texts.filter(({ cell }) => cell === leaf.id)
  expect(rows.map(({ text }) => text).join('')).toBe(leaf.label)
  expect(rows.every(({ box }) => box.y > leaf.y && box.y + box.height < leaf.y + leaf.height)).toBe(true)
  expect(svg.svg).toContain('SimSun')
  expect(svg.svg).not.toMatch(/marker-(?:start|end)="url\(/)
  for (const edge of document.edges) {
    const [a, b] = routePoints(document, edge)
    expect(a.x === b.x || a.y === b.y).toBe(true)
    expect(crossesNode(document, edge)).toBe(false)
  }
  expect(measureAiRoutes(document)).toEqual({ crossings: 0, overlap: 0, closeParallel: 0 })
  const project = {
    projectVersion: 1,
    diagrams: [document],
    collections: [{ id: 'suite', title: '图集', diagramIds: [document.id] }],
  }
  expect(decodeProject(project)).toEqual([document])
  expect(decodeProjectCollections(project, [document])).toEqual(project.collections)
})

it.each(
  [
    [{ id: 'a', name: '一级', parent: 'missing' }],
    [
      { id: 'a', name: '一级', parent: 'b' },
      { id: 'b', name: '二级', parent: 'a' },
    ],
    [
      { id: 'a', name: '一级' },
      { id: 'a', name: '另一个一级' },
    ],
  ].map((functions) => [functions]),
)('rejects invalid function hierarchies', (functions) => {
  expect(() => validateFunctionTree({ ...draft, functions })).toThrow()
})

it('uses the functional-tree contract from single chat and the document collection workflow', async () => {
  const { title, root, functions } = draft
  const task = { kind: 'functionTree', title, requirements: '菜单安排、备菜清单和菜单分享。' }
  const plan = { action: 'planCollection', title: '家庭菜单系统', facts: task.requirements, tasks: [task] }
  const provider = vi.fn<typeof fetch>(async (_url, init) => {
    const { messages } = JSON.parse(String(init?.body))
    const system = messages[0].content
    const planning = system.includes('"planCollection"')
    expect(system).toContain(planning ? 'functionTree' : '竖排功能框')
    const result = planning ? plan : { title, root, functions }
    return Response.json({ choices: [{ message: { content: JSON.stringify(result) } }] })
  })
  const request = { mode: 'chat', prompt: '帮我画一张菜单规划功能层次图', history: [], attachments: [] }
  const send = (input: unknown) =>
    generateWithAi(
      input,
      { baseUrl: 'https://example.test/v1', model: 'test', apiKey: 'test' },
      new AbortController().signal,
      provider,
    )
  const answer = { action: 'generate', diagramType: 'functionTree', spec: draft }
  expect(await send(request)).toMatchObject(answer)
  expect(
    await send({
      ...request,
      collectionMode: 'plan',
      prompt: '按材料生成一整套图。',
      attachments: [{ type: 'text', name: '需求.txt', text: task.requirements }],
    }),
  ).toMatchObject(plan)
  expect(
    await send({ ...request, collectionMode: 'functionTree', prompt: '画「菜单规划功能结构图」。' }),
  ).toMatchObject(answer)
  expect(provider).toHaveBeenCalledTimes(3)
  expect(wantsCollection('生成一套图，包含功能模块图和活动图。')).toBe(true)
  expect(
    readCollectionPlan(
      { ...plan, tasks: [{ kind: 'activity', title: '活动图', requirements: '编制菜单。' }, task] },
      '生成一套图，只要功能模块图和活动图。',
    ).tasks.map(({ kind }) => kind),
  ).toEqual(['functionTree', 'activity'])
})
