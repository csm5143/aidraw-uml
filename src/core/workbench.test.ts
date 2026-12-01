import { it, expect, describe } from 'vitest'
import { EditorEngine } from './editor'
import { emptyDiagram, makeNode, makeEdge, inspectDiagram } from './model'
import { extractSpec } from '../generation/extract'
import { campusSample } from './samples'
import { selectionDocument } from '../export/selection'
import { renderSvg } from '../export/export'
import { generationInstructions } from '../generation/instructions'
import { inspectDrawing } from './checks'

const loose = () => ({
  ...emptyDiagram(),
  nodes: [
    { ...makeNode('actor', { x: 0, y: 0 }), width: 60 },
    { ...makeNode('actor', { x: 200, y: 150 }), width: 100 },
    { ...makeNode('actor', { x: 500, y: 320 }), width: 80 },
  ],
})
describe('workbench commands', () => {
  it('attaches conservative crossing hints to the affected edge without mutating geometry', () => {
    const doc = loose()
    doc.nodes[1] = { ...doc.nodes[1], kind: 'usecase', x: 500, y: 0, width: 100, height: 80 }
    doc.nodes[2] = { ...doc.nodes[2], x: 250, y: 0, height: 80 }
    const edge = makeEdge(doc.nodes[0].id, doc.nodes[1].id)
    doc.edges = [edge]
    const before = JSON.stringify(doc)
    expect(inspectDrawing(doc).some((i) => i.id === edge.id && i.code === 'drawing.edge-through-shape')).toBe(
      true,
    )
    expect(JSON.stringify(doc)).toBe(before)
  })
  it('aligns six sides and distributes edge gaps with one undo', () => {
    for (const mode of ['right', 'middle', 'bottom', 'distributeX', 'distribute'] as const) {
      const doc = loose(),
        engine = new EditorEngine(doc)
      engine.setSelection(doc.nodes.map((n) => n.id))
      engine.align(mode)
      const n = engine.getSnapshot().document.nodes
      if (mode === 'right') expect(new Set(n.map((p) => p.x + p.width)).size).toBe(1)
      if (mode === 'middle') expect(new Set(n.map((p) => p.y + p.height / 2)).size).toBe(1)
      if (mode === 'bottom') expect(new Set(n.map((p) => p.y + p.height)).size).toBe(1)
      if (mode === 'distributeX') expect(n[1].x - n[0].x - n[0].width).toBe(n[2].x - n[1].x - n[1].width)
      engine.undo()
      expect(engine.getSnapshot().document.nodes).toEqual(doc.nodes)
      expect(engine.getSnapshot().canUndo).toBe(false)
    }
  })
  it('pastes at a logical pointer location and preserves relative geometry', () => {
    const doc = loose(),
      engine = new EditorEngine(doc)
    engine.setSelection(doc.nodes.slice(0, 2).map((n) => n.id))
    engine.copySelection()
    engine.paste({ x: 1000, y: 1000 })
    const nodes = engine.getSnapshot().document.nodes.slice(-2)
    expect(nodes.map((n) => [n.x, n.y])).toEqual([
      [1000, 1000],
      [1200, 1150],
    ])
  })
  it('only patches explicit style fields, including locked nodes', () => {
    const doc = loose()
    doc.nodes[0].locked = true
    const engine = new EditorEngine(doc)
    engine.setSelection(doc.nodes.map((n) => n.id))
    engine.updateSelectedStyle({ fontSize: 20 })
    expect(
      engine.getSnapshot().document.nodes.every((n) => n.style.fontSize === 20 && n.style.fill === '#ffffff'),
    ).toBe(true)
    engine.undo()
    expect(engine.getSnapshot().document.nodes).toEqual(doc.nodes)
  })
  it('extracts the exact canonical UML structure without coordinates', () => {
    const doc = campusSample()
    doc.edges[0] = { ...doc.edges[0], source: doc.edges[0].target, target: doc.edges[0].source }
    const spec = extractSpec(doc)
    expect(spec.relations[0]).toMatchObject({ source: 'student', target: 'browse' })
    expect(spec.actors[0]).not.toHaveProperty('x')
    expect(generationInstructions()).toContain('extend 从条件扩展用例指向基础用例')
  })
  it('refuses unsupported hierarchy instead of flattening or truncating', () => {
    const doc = campusSample()
    doc.nodes.push(makeNode('boundary', { x: 1500, y: 0 }))
    expect(() => extractSpec(doc)).toThrow('单个系统')
  })
  it('detects duplicate undirected associations and duplicate names', () => {
    const doc = campusSample(),
      edge = doc.edges[0]
    doc.edges.push({ ...makeEdge(edge.target, edge.source) })
    doc.nodes[2].label = doc.nodes[1].label
    expect(
      inspectDiagram(doc).filter((i) => i.message.includes('重复') || i.message.includes('同名')),
    ).toHaveLength(2)
  })
  it('exports selected children in world coordinates and rejects dangling selected edges', () => {
    const doc = campusSample()
    expect(() => selectionDocument(doc, [doc.edges[0].id])).toThrow('两个端点')
    const sub = selectionDocument(doc, ['browse'])
    expect(sub.nodes[0].x).toBe(300)
    expect(sub.nodes[0].parentId).toBeUndefined()
    expect(doc.nodes.find((n) => n.id === 'browse')!.parentId).toBe('campus')
  })
  it('includes boundary descendants and their internal edges without external actors', () => {
    const doc = campusSample(),
      sub = selectionDocument(doc, ['campus'])
    expect(sub.nodes.every((n) => n.kind !== 'actor')).toBe(true)
    expect(sub.edges).toHaveLength(0)
  })
  it('omits only the background in transparent SVG while keeping shape white fill', () => {
    const doc = loose(),
      white = renderSvg(doc),
      transparent = renderSvg(doc, {}, { transparent: true })
    expect(white.svg).toContain('<rect x=')
    expect(transparent.svg).not.toContain('<rect x=')
    expect(transparent.svg).toContain('fill="#ffffff"')
  })
})
