import { describe, expect, it, vi } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import { EditorEngine } from '../core/editor'
import { inspectFlowchart } from '../core/flowchart'
import { emptyDiagram } from '../core/model'
import { relationVisual } from '../core/uml'
import { renderSvg } from '../export/export'
import { reviewThesisFigure } from '../export/paper-export'
import { diagramPaletteShapes } from '../ui/diagram-palette'
import { wantsCollection } from './ai-collection'
import { applyLocalEdit, buildLocalEdit } from './ai-local-edit'
import { inspectAiRoutes } from './ai-route-checks'
import { compileFlowchart, refineFlowchartMenuRoutes, validateFlowchart } from './flowchart'

const application = {
  title: '资料申请',
  nodes: [
    { id: 'start', kind: 'flowStart', name: '开始' },
    { id: 'file', kind: 'document', name: '提交申请表' },
    { id: 'review', kind: 'flowDiamond', name: '审核结果？' },
    { id: 'released', kind: 'flowEnd', name: '已发放' },
    { id: 'add', kind: 'rectangle', name: '补充资料' },
    { id: 'denied', kind: 'flowEnd', name: '已拒绝' },
  ],
  links: [
    { source: 'start', target: 'file' },
    { source: 'file', target: 'review' },
    { source: 'review', target: 'released', label: '通过' },
    { source: 'review', target: 'add', label: '补充' },
    { source: 'add', target: 'file' },
    { source: 'review', target: 'denied', label: '拒绝' },
  ],
}

describe('普通流程图', () => {
  it('生成三路判断、返回旧步骤的箭头和独立结束结果', () => {
    const { document } = compileFlowchart(application)
    expect(document.diagramType).toBe('flowchart')
    expect(inspectFlowchart(document)).toEqual([])
    expect(inspectAiRoutes(document)).toEqual([])
    const [start, form, review, yes, supplement, no] = document.nodes
    expect([start, form, review, yes].map(({ x, width }) => x + width / 2)).toEqual(
      Array.from({ length: 4 }, () => start.x + start.width / 2),
    )
    expect(document.edges).toHaveLength(application.links.length)
    const byName = (source: string, target: string) =>
      document.edges.find((edge) => edge.source === source && edge.target === target)
    expect(byName(supplement.id, form.id)?.kind).toBe('flowArrow')
    expect(byName(review.id, yes.id)?.label).toBe('通过')
    expect(byName(review.id, no.id)?.label).toBe('拒绝')
    expect(document.edges.every((edge) => relationVisual(edge).filled)).toBe(true)
    expect(renderSvg(document).svg).toContain('marker-end="url(#solid-arrow)"')
  })

  it('拒绝缺条件、走死路和终点出线，允许导向另一个页面', () => {
    expect(() =>
      validateFlowchart({
        ...application,
        links: application.links.map((link) =>
          link.label === '通过' ? { ...link, label: undefined } : link,
        ),
      }),
    ).toThrow('分支条件需要有文字')
    expect(() =>
      validateFlowchart({
        ...application,
        links: application.links.filter((link) => link.source !== 'add'),
      }),
    ).toThrow('没有可达的结束节点')
    expect(() =>
      validateFlowchart({
        ...application,
        links: [...application.links, { source: 'released', target: 'file' }],
      }),
    ).toThrow('结束只能作为终点')
    expect(() =>
      compileFlowchart({
        ...application,
        nodes: application.nodes.map((node) =>
          node.id === 'denied' ? { ...node, kind: 'offPage', name: '续 A' } : node,
        ),
      }),
    ).not.toThrow()
  })

  it('收紧长主线的留白，让流程节点字号在论文版心内达标', () => {
    const count = 16
    const nodes = Array.from({ length: count }, (_, index) => ({
      id: `step-${index}`,
      kind: index === 0 ? 'flowStart' : index === count - 1 ? 'flowEnd' : 'rectangle',
      name: index === 0 ? '开始' : index === count - 1 ? '结束' : `处理第 ${index} 项资料`,
    }))
    const links = nodes.slice(1).map(({ id }, index) => ({ source: nodes[index].id, target: id }))
    const { document } = compileFlowchart({ title: '资料流程', nodes, links })
    expect(document.edges).toHaveLength(links.length)
    expect(inspectAiRoutes(document)).toEqual([])
    expect(reviewThesisFigure(document, false).warning).toBeUndefined()
  })

  it('保持菜单的纵向主线，并保留分支及其中间入口', () => {
    const actions = ['编辑资料', '查阅明细', '导出文件', '选择范围', '显示已选信息', '查看结果']
    const spec = {
      title: '操作菜单',
      nodes: [
        { id: 'start', kind: 'flowStart', name: '开始' },
        { id: 'menu', kind: 'flowDiamond', name: '选择操作' },
        ...actions.map((name, index) => ({ id: `a${index}`, kind: 'rectangle', name })),
        { id: 'end', kind: 'flowEnd', name: '结束' },
      ],
      links: [
        { source: 'start', target: 'menu', label: undefined },
        ...[0, 1, 2, 3, 5].map((i) => ({ source: 'menu', target: `a${i}`, label: actions[i] })),
        { source: 'a3', target: 'a4', label: undefined },
        { source: 'a4', target: 'a5', label: undefined },
        ...[0, 1, 2, 5].map((i) => ({ source: `a${i}`, target: 'end', label: undefined })),
      ],
    }
    const { document } = compileFlowchart(spec)
    const ids = new Map(document.nodes.map(({ id, label }) => [label, id]))
    const [start, menu] = document.nodes
    expect(start.x + start.width / 2).toBeCloseTo(menu.x + menu.width / 2, 0)
    expect(start.y).toBeLessThan(menu.y)
    const refined = refineFlowchartMenuRoutes(document) ?? document
    expect(refined.nodes.map(({ id, x }) => [id, x])).toEqual(document.nodes.map(({ id, x }) => [id, x]))
    expect(document.edges.map(({ source, target, label }) => [source, target, label])).toEqual(
      expect.arrayContaining(
        spec.links.map(({ source, target, label }) => [
          ids.get(spec.nodes.find(({ id }) => id === source)!.name),
          ids.get(spec.nodes.find(({ id }) => id === target)!.name),
          label,
        ]),
      ),
    )
    expect(document.edges).toHaveLength(spec.links.length)
    expect(inspectFlowchart(document)).toEqual([])
  })

  it('从空白画布的流程图形库起稿并保留流程箭头语义', () => {
    const engine = new EditorEngine(emptyDiagram('free'))
    const symbols = diagramPaletteShapes('flowchart')
    const start = symbols.find(({ kind }) => kind === 'flowStart')!
    engine.addNode(start.kind, { x: 50, y: 40 }, 'flowchart', true, start.preset)
    engine.addNode('flowEnd', { x: 45, y: 200 }, 'flowchart')
    const draft = engine.getSnapshot().document
    const [a, b] = draft.nodes
    expect(draft.diagramType).toBe('flowchart')
    expect(() => engine.connect(b.id, a.id, 'flowArrow')).toThrow()
    engine.connect(a.id, b.id, 'flowArrow')
    expect(engine.getSnapshot().document.edges[0].kind).toBe('flowArrow')
  })

  it('局部插入步骤保留其他位置与判断条件，并支持一步撤销', () => {
    const base = compileFlowchart(application).document
    const engine = new EditorEngine(base)
    const [, form, review, released] = base.nodes
    engine.updateNode(form.id, { x: form.x + 12 })
    const before = engine.getSnapshot().document
    const old = before.edges.find((edge) => edge.source === review.id && edge.target === released.id)!
    const candidate = buildLocalEdit(before, [
      { type: 'addNode', id: 'register', kind: 'rectangle', name: '登记发放', near: released.id },
      { type: 'reconnect', id: old.id, target: 'register' },
      { type: 'addRelation', id: 'register-out', kind: 'flowArrow', source: 'register', target: released.id },
    ])
    expect(candidate.document.nodes.slice(0, -1)).toEqual(before.nodes)
    expect(candidate.document.edges.find(({ id }) => id === old.id)).toMatchObject({
      label: '通过',
      target: 'register',
    })
    expect(candidate.document.edges.filter(({ id }) => id !== old.id && id !== 'register-out')).toEqual(
      before.edges.filter(({ id }) => id !== old.id),
    )
    applyLocalEdit(engine, before, candidate)
    engine.undo()
    expect(engine.getSnapshot().document.nodes).toEqual(before.nodes)
    expect(engine.getSnapshot().document.edges).toEqual(before.edges)
  })

  it('生成请求只进入指定的普通流程图，用户给定的横向方向优先', async () => {
    expect(wantsCollection('画一张普通流程图，参考架构图和用例图交代的角色')).toBe(false)
    expect(wantsCollection('画一套图，包括普通流程图和用例图')).toBe(true)
    const call = vi.fn<typeof fetch>(async (_url, init) => {
      const { messages } = JSON.parse(String(init?.body))
      expect(messages[0].content).toContain('flowStart')
      return Response.json({ choices: [{ message: { content: JSON.stringify(application) } }] })
    })
    const result = await generateWithAi(
      {
        mode: 'chat',
        prompt: '生成一张审批流程图，横向布局',
        attachments: [],
        history: [],
      },
      { baseUrl: 'https://example.com', apiKey: 'key', model: 'model' },
      new AbortController().signal,
      call,
    )
    expect(call).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({
      action: 'generate',
      diagramType: 'flowchart',
      spec: { orientation: 'leftRight' },
    })
  })
})
