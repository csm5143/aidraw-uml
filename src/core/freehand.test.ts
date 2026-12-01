import { describe, expect, it } from 'vitest'
import { EditorEngine } from './editor'
import { inspectDrawing } from './checks'
import { inkNodePoints, inkPath, makeInkNode } from './freehand'
import { emptyDiagram, makeEdge, makeNode, validateDiagram } from './model'
import { decodeDocument } from './migrations'
import { renderSvg } from '../export/export'
import { selectionDocument } from '../export/selection'
import { buildLocalEdit, describeLocalCanvas, semanticCanvas } from '../generation/ai-local-edit'

describe('freehand drawing', () => {
  const point = { x: 120, y: 210, pressure: 0.25 }
  const points = [point, { x: 180, y: 200, pressure: 0.8 }, { x: 231, y: 270, pressure: 0.5 }]

  it('retains editable ink on structured diagrams and keeps checks and AI context clean', () => {
    const base = { ...emptyDiagram('class'), nodes: [makeNode('class', { x: 120, y: 210 })] }
    const engine = new EditorEngine(base)
    const ink = makeInkNode(points, { width: 4, brush: true, color: '#1a457f' })
    engine.commit('自由绘图', (doc) => {
      doc.nodes.push(ink)
    })
    const doc = engine.getSnapshot().document
    expect(decodeDocument(JSON.parse(JSON.stringify(doc)))).toEqual(doc)
    expect(inspectDrawing(doc)).toEqual(inspectDrawing(base))
    expect(describeLocalCanvas({ document: doc, selected: [ink.id] })).toEqual(
      describeLocalCanvas({ document: base, selected: [] }),
    )
    expect(semanticCanvas({ document: doc, selected: [ink.id] }).document.nodes).toEqual(base.nodes)
    const edited = buildLocalEdit(doc, [{ type: 'rename', id: base.nodes[0].id, name: '报修单' }])
    expect(edited.document.nodes.at(-1)).toEqual(ink)
    const selection = selectionDocument(doc, [ink.id])
    expect(selection.nodes).toEqual([ink])
    expect(renderSvg(selection).svg).toContain('fill="#1a457f"')
    expect(() => validateDiagram({ ...doc, edges: [makeEdge(ink.id, base.nodes[0].id)] })).toThrow('连线端点')
    engine.undo()
    expect(engine.getSnapshot().document.nodes).toEqual(base.nodes)
    engine.redo()
    expect(engine.getSnapshot().document.nodes.at(-1)).toEqual(ink)
  })

  it('preserves pressure, rounded dots, and relative geometry when moved or resized', () => {
    const ink = makeInkNode(points, { width: 6, brush: true })
    const local = inkNodePoints(ink)
    expect(local[0].x + ink.x).toBeCloseTo(point.x)
    expect(local[0].y + ink.y).toBeCloseTo(point.y)
    expect(local.map((p) => p.pressure)).toEqual(points.map((p) => p.pressure))
    expect(inkPath([point], 5, false).d).toMatch(/l \.001 0$/)
    expect(inkPath([point], 5, true).d).toMatch(/a .* Z$/)
    expect(inkPath(local, 6, true).d).toContain(' Q ')
    const resized = inkNodePoints({ ...ink, width: 2 * ink.width })
    expect(resized[1].x).toBeCloseTo(local[1].x * 2)
  })
})
