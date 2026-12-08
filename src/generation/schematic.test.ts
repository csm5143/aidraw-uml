import { describe, expect, it, vi } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import { EditorEngine } from '../core/editor'
import { emptyDiagram, validateDiagram } from '../core/model'
import { diagramDefinitions } from '../core/uml'
import { renderSvg } from '../export/export'
import { diagramPaletteShapes } from '../ui/diagram-palette'
import { wantsCollection } from './ai-collection'
import { applyLocalEdit, buildLocalEdit } from './ai-local-edit'
import { inspectAiRoutes } from './ai-route-checks'
import { compileSchematic } from './schematic'

const chain = {
  title: '报表数据绑定',
  layout: 'chain',
  orientation: 'topDown',
  nodes: [
    { id: 'report', name: '报表控件' },
    { id: 'binding', name: 'BindingSource' },
    { id: 'data', name: 'DataSet' },
    { id: 'db', name: '数据库', shape: 'database' },
  ],
  links: [
    { source: 'report', target: 'binding' },
    { source: 'binding', target: 'data' },
    { source: 'data', target: 'db' },
  ],
}

describe('通用示意图', () => {
  it('把数据绑定画成可编辑的自上而下的单向链', () => {
    const { document } = compileSchematic(chain)
    expect(document.diagramType).toBe('schematic')
    expect(document.nodes.map(({ label }) => label)).toEqual([
      '报表控件',
      'BindingSource',
      'DataSet',
      '数据库',
    ])
    const centers = document.nodes.map(({ x, width }) => x + width / 2)
    expect(Math.max(...centers) - Math.min(...centers)).toBeLessThan(2)
    expect(document.nodes.map(({ y }) => y)).toEqual(
      document.nodes.map(({ y }) => y).toSorted((a, b) => a - b),
    )
    expect(document.edges.map(({ lineStyle }) => lineStyle?.end)).toEqual(['open', 'open', 'open'])
    expect(inspectAiRoutes(document)).toEqual([])
  })

  it('保留明确分组、不同文件形状和读写方向，导出后文字仍可检索', () => {
    const { document } = compileSchematic({
      title: '报表文件读写',
      groups: [{ id: 'report', name: '报表系统' }],
      nodes: [
        { id: 'print', name: '报表打印', group: 'report' },
        { id: 'parser', name: '控件解析', group: 'report' },
        { id: 'template', name: '报表样式文件组', shape: 'documentStack' },
        { id: 'tag', name: '标签定义文件', shape: 'document' },
      ],
      links: [
        { source: 'print', target: 'parser', direction: 'both' },
        { source: 'template', target: 'parser', label: '读取结构', pattern: 'dashed' },
        { source: 'tag', target: 'parser', label: '解释标签' },
      ],
    })
    const frame = document.nodes.find(({ kind }) => kind === 'titledFrame')!
    expect(document.nodes.filter(({ parentId }) => parentId === frame.id)).toHaveLength(2)
    expect(document.edges[0].lineStyle).toEqual({ pattern: 'solid', start: 'open', end: 'open' })
    expect(document.edges[1].lineStyle?.pattern).toBe('dashed')
    expect(inspectAiRoutes(document).filter(({ kind }) => kind === '连线穿过图形')).toEqual([])
    const { svg } = renderSvg(validateDiagram(JSON.parse(JSON.stringify(document))))
    expect(svg).toContain('报表样式文件组')
    expect(svg).toContain('读取结构')
    expect(svg).toContain('stroke-dasharray')
  })

  it('支持组织树与带回路的关系网络，拒绝悬空关系', () => {
    const nodes = [
      { id: 'studio', name: '设计工作室' },
      { id: 'design', name: '设计组' },
      { id: 'test', name: '测试组' },
      { id: 'web', name: '界面设计' },
    ]
    const links = [
      { source: 'studio', target: 'design', direction: 'none' },
      { source: 'studio', target: 'test', direction: 'none' },
      { source: 'design', target: 'web', direction: 'none' },
    ]
    const tree = compileSchematic({ title: '部门组织结构', layout: 'tree', nodes, links }).document
    expect(tree.nodes.map(({ x }) => x)).toEqual([60, 294, 294, 528])
    expect(tree.edges.every(({ lineStyle }) => lineStyle?.end === 'none')).toBe(true)
    const network = compileSchematic({
      title: '回路',
      layout: 'free',
      nodes,
      links: [...links, { source: 'web', target: 'studio', label: '提交复核' }],
    }).document
    expect(network.edges).toHaveLength(4)
    expect(network.edges.map(({ label }) => label)).toContain('提交复核')
    expect(() =>
      compileSchematic({ title: '错误连线', nodes, links: [{ source: 'studio', target: 'phantom' }] }),
    ).toThrow('终点必须是另一个已定义的节点')
  })

  it('能用原生图形手绘，也能局部增补双向线并一步撤销', () => {
    const { document } = compileSchematic(chain)
    const engine = new EditorEngine(document)
    const [report, binding] = document.nodes
    engine.updateNode(report.id, { x: report.x + 21 })
    const before = engine.getSnapshot().document
    const candidate = buildLocalEdit(before, [
      { type: 'addNode', id: 'worker', kind: 'queue', name: '导出任务队列', near: binding.id },
      {
        type: 'addRelation',
        id: 'request',
        kind: 'freeLine',
        source: binding.id,
        target: 'worker',
        fields: { direction: 'both', pattern: 'dotted', label: '提交与查询' },
      },
    ])
    expect(candidate.changes).toHaveLength(2)
    expect(candidate.document.nodes.slice(0, before.nodes.length)).toEqual(before.nodes)
    expect(candidate.document.edges.slice(0, before.edges.length)).toEqual(before.edges)
    expect(candidate.document.edges.at(-1)?.lineStyle).toEqual({
      pattern: 'dotted',
      start: 'open',
      end: 'open',
    })
    applyLocalEdit(engine, before, candidate)
    engine.undo()
    expect(engine.getSnapshot().document.nodes).toEqual(before.nodes)
    expect(engine.getSnapshot().document.edges).toEqual(before.edges)
    const shapes = diagramPaletteShapes('schematic')
    expect(shapes.filter(({ kind }) => kind === 'text')).toHaveLength(1)
    const draw = new EditorEngine(emptyDiagram('schematic'))
    for (const [i, kind] of (['documentStack', 'server', 'browserWindow', 'queue'] as const).entries()) {
      expect(shapes.some((shape) => shape.kind === kind)).toBe(true)
      draw.addNode(kind, { x: 200 * i, y: 80 }, 'schematic')
    }
    expect(draw.getSnapshot().document.diagramType).toBe('schematic')
    expect(renderSvg(draw.getSnapshot().document).svg).toContain('消息队列')
    expect(diagramDefinitions.free.nodes).toContain('server')
  })

  it('只画指定的一张，显式组织架构图走单图生成且遵循用户方向', async () => {
    expect(wantsCollection('画一张通用示意图，参考现有架构图与用例图')).toBe(false)
    expect(wantsCollection('请生成一套图，包括通用示意图和用例图')).toBe(true)
    const provider = vi.fn<typeof fetch>(async (_url, init) => {
      const { messages } = JSON.parse(String(init?.body))
      expect(messages[0].content).toContain('通用示意图')
      expect(messages[0].content).not.toContain('用例图 {')
      return Response.json({
        choices: [{ message: { content: JSON.stringify({ ...chain, orientation: 'leftRight' }) } }],
      })
    })
    const result = await generateWithAi(
      {
        mode: 'chat',
        prompt: '画一张组织架构图，从上到下排列',
        attachments: [],
        history: [],
      },
      { baseUrl: 'https://example.com', apiKey: 'test-key', model: 'test-model' },
      new AbortController().signal,
      provider,
    )
    expect(provider).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({
      action: 'generate',
      diagramType: 'schematic',
      spec: { orientation: 'topDown' },
    })
  })
})
