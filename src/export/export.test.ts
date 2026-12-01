import { describe, expect, it } from 'vitest'
import { renderSvg, requirePaths } from './export'
import { bankSample } from '../core/samples'
import { emptyDiagram, makeEdge, makeNode } from '../core/model'
import { presetAnchor } from '../core/geometry'
import { EditorEngine } from '../core/editor'
import { decodeDocument } from '../core/migrations'
describe('SVG export', () => {
  it('round-trips appearance and exports styled text, contours, and colored UML markers', () => {
    const engine = new EditorEngine(bankSample())
    const { nodes, edges } = engine.getSnapshot().document
    const node = nodes.find((node) => node.kind === 'usecase')!
    const edge = edges.find((edge) => edge.kind === 'include')!
    const appearance = {
      stroke: '#973749',
      strokeWidth: 3,
      opacity: 0.5,
      textColor: '#29579b',
      fontSize: 16,
      bold: true,
      italic: true,
    }
    engine.updateNode(node.id, {
      style: { ...node.style, opacity: 0.7, strokeWidth: 2, textColor: '#2b6945', italic: true },
    })
    engine.updateEdge(edge.id, { appearance })
    const saved = decodeDocument(JSON.parse(JSON.stringify(engine.getSnapshot().document)))
    expect(saved.edges.find(({ id }) => id === edge.id)?.appearance).toEqual(appearance)
    const { svg } = renderSvg(saved)
    expect(svg).toContain('stroke-width="2" opacity="0.7"')
    expect(svg).toContain('fill="#2b6945"')
    expect(svg).toContain('stroke="#973749" stroke-width="3" opacity="0.5"')
    expect(svg).toContain('marker-end="url(#arrow-973749)"')
    expect(svg).toContain('<marker id="arrow-973749"')
    expect(svg).toContain('fill="#29579b" font-size="16" font-weight="700" font-style="italic"')
    engine.undo()
    expect(engine.getSnapshot().document.edges.find(({ id }) => id === edge.id)?.appearance).toBeUndefined()
    engine.redo()
    expect(engine.getSnapshot().document.edges.find(({ id }) => id === edge.id)?.appearance).toEqual(
      appearance,
    )
  })
  it('escapes user text and preserves UML markers and current edge paths', () => {
    const doc = bankSample()
    doc.nodes[0].label = '<script>&"测试'
    const edge = doc.edges.find((e) => e.kind === 'include')!
    const { svg, width, height } = renderSvg(doc, { [edge.id]: 'M 1 2 L 3 4' })
    expect(svg).toContain('&lt;script&gt;&amp;&quot;测试')
    expect(svg).not.toContain('<script>')
    expect(svg).toContain('M 1 2 L 3 4')
    expect(svg).toContain('marker-end="url(#generalization)"')
    expect(svg).toContain('«include»')
    expect(svg).toContain('«extend»')
    expect(width).toBeGreaterThan(1000)
    expect(height).toBeGreaterThan(800)
  })
  it('reports an empty document instead of generating an invalid SVG', () => {
    expect(() => renderSvg(emptyDiagram())).toThrow('画布为空')
  })
  it('places offline SVG annotations along actual model bends', () => {
    const doc = emptyDiagram('class')
    const left = { ...makeNode('class', { x: 0, y: 0 }), width: 200, height: 160 }
    const right = { ...makeNode('class', { x: 500, y: 500 }), width: 200, height: 160 }
    doc.nodes = [left, right]
    doc.edges = [
      {
        ...makeEdge(left.id, right.id),
        label: '折线标注',
        sourceAnchor: presetAnchor('right'),
        targetAnchor: presetAnchor('top'),
        routing: 'manual',
        vertices: [{ x: 600, y: 80 }],
        labelPosition: { distance: 0.5, offset: 0 },
      },
    ]
    expect(renderSvg(doc).svg).toContain('<tspan x="600" dy="0">折线标注</tspan>')
    expect(renderSvg(doc).svg).toContain('<text x="600" y="90"')
  })
  it('keeps class multiplicities on their own end of a long bent path', () => {
    const doc = emptyDiagram('class')
    const a = { ...makeNode('class', { x: 0, y: 0 }), width: 200, height: 160 }
    const b = { ...makeNode('class', { x: 600, y: 600 }), width: 200, height: 160 }
    doc.nodes = [a, b]
    doc.edges = [
      {
        ...makeEdge(a.id, b.id),
        sourceAnchor: presetAnchor('right'),
        targetAnchor: presetAnchor('left'),
        vertices: [
          { x: 570, y: 80 },
          { x: 570, y: 680 },
        ],
        routing: 'manual',
        targetMultiplicity: '0..*',
      },
    ]
    const svg = renderSvg(doc).svg
    expect(svg).toContain('y="696"')
    const x = Number(/<tspan x="([^"]+)" dy="0">0\.\.\*<\/tspan>/.exec(svg)?.[1])
    expect(x).toBeGreaterThan(570)
    expect(x).toBeLessThan(580)
  })
  it('keeps long Chinese labels intact and expands export bounds instead of cropping', () => {
    const doc = bankSample()
    const node = doc.nodes.find((n) => n.id === 'debit')!
    node.label = '这是一段需要完整显示的中文名称'.repeat(8)
    node.width = 50
    const { svg, height } = renderSvg(doc)
    expect(svg.replace(/<[^>]*>/g, '')).toContain(node.label)
    expect(height).toBeGreaterThan(1000)
  })
})

describe('export route integrity', () => {
  it('requires every real path and rejects invalid route snapshots', () => {
    const doc = bankSample(),
      paths = Object.fromEntries(doc.edges.map((e) => [e.id, 'M 0 0 L 100 100']))
    expect(() => requirePaths(doc, paths)).not.toThrow()
    delete paths[doc.edges[0].id]
    expect(() => requirePaths(doc, paths)).toThrow()
    paths[doc.edges[0].id] = 'M NaN 0 L Infinity 0'
    expect(() => requirePaths(doc, paths)).toThrow()
  })
})

describe('nested boundary export', () => {
  it('draws inner boundaries after opaque outer boundaries even for reversed legacy node order', () => {
    const doc = emptyDiagram(),
      outer = {
        ...makeNode('boundary', { x: 100, y: 50 }),
        id: 'outer',
        label: '外部',
        width: 900,
        height: 700,
      },
      inner = { ...makeNode('boundary', { x: 40, y: 60 }), id: 'inner', label: '内部', parentId: 'outer' }
    doc.nodes = [inner, outer]
    const { svg } = renderSvg(doc)
    expect(svg.indexOf('x="100" y="50" width="900"')).toBeLessThan(svg.indexOf('x="140" y="110" width="560"'))
  })
})
