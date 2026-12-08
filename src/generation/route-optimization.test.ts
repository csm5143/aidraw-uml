import { describe, expect, it } from 'vitest'
import { EditorEngine } from '../core/editor'
import { crossesNode } from '../core/checks'
import { presetAnchor } from '../core/geometry'
import { emptyDiagram, makeEdge, makeNode } from '../core/model'
import { inspectAiRoutes, measureAiRoutes } from './ai-route-checks'
import { compileActivity } from './activity-compile'
import { activitySamples } from './activity-samples'
import { ecommerceDfd } from './dfd-complex.fixture'
import { compileDfd } from './dfd-draft'
import {
  applyRouteOptimization,
  buildRouteOptimization,
  repairObstructedPreviewRoutes,
} from './route-optimization'

function classWithCrowdedLines() {
  const doc = emptyDiagram('class')
  doc.nodes = [
    { ...makeNode('class', { x: 80, y: 150 }), id: 'order', label: '订单' },
    { ...makeNode('class', { x: 570, y: 150 }), id: 'payment', label: '支付记录' },
  ]
  doc.edges = [0.5, 0.55].map((y, i) => ({
    ...makeEdge('order', 'payment'),
    id: `edge-${i}`,
    label: i ? '退款记录' : '支付记录',
    sourceAnchor: { mode: 'fixed', x: 1, y },
    targetAnchor: { mode: 'fixed', x: 0, y },
  }))
  return doc
}

const semantics = (doc: ReturnType<typeof emptyDiagram>) =>
  doc.edges.map(({ id, kind, source, target, label, guard }) => [id, kind, source, target, label, guard])

describe('whole-drawing route preview', () => {
  it('repairs a newly generated obstructed route while preserving graph semantics', () => {
    const doc = classWithCrowdedLines()
    doc.edges = doc.edges.slice(0, 1)
    const center = doc.nodes[0].y + doc.nodes[0].height / 2
    doc.nodes.push({ ...makeNode('class', { x: 340, y: center - 10 }), label: '发票', width: 50, height: 20 })
    expect(crossesNode(doc, doc.edges[0])).toBe(true)
    const preview = repairObstructedPreviewRoutes(doc)
    expect(crossesNode(preview, preview.edges[0])).toBe(false)
    expect(semantics(preview)).toEqual(semantics(doc))
    expect(preview.nodes).toEqual(doc.nodes)
    expect(repairObstructedPreviewRoutes(preview)).toBe(preview)
  })

  it('untangles crossing entrances to a merge by changing a single flow', () => {
    const doc = emptyDiagram('activity')
    const upper = { ...makeNode('action', { x: 10, y: 20 }), width: 80, height: 40 }
    const lower = { ...makeNode('action', { x: 10, y: 320 }), width: 80, height: 40 }
    const merge = { ...makeNode('merge', { x: 240, y: 130 }), width: 30, height: 30 }
    const end = { ...makeNode('activityFinal', { x: 240, y: 240 }), width: 30, height: 30 }
    doc.nodes = [upper, lower, merge, end]
    const arrival = { ...makeEdge(upper.id, merge.id, 'controlFlow'), routing: 'manual' as const,
      sourceAnchor: presetAnchor('right'), targetAnchor: presetAnchor('left'),
      vertices: [{ x: 220, y: 40 }, { x: 220, y: 145 }] }
    const retry = { ...makeEdge(lower.id, merge.id, 'controlFlow'), routing: 'manual' as const,
      sourceAnchor: presetAnchor('top'), targetAnchor: presetAnchor('top'),
      vertices: [{ x: 50, y: 110 }, { x: 255, y: 110 }] }
    const onward = { ...makeEdge(merge.id, end.id, 'controlFlow'),
      sourceAnchor: presetAnchor('bottom'), targetAnchor: presetAnchor('top') }
    doc.edges = [arrival, retry, onward]
    expect(inspectAiRoutes(doc)).toEqual([expect.objectContaining({ kind: '连线交叉', ids: [retry.id, arrival.id] })])
    const repaired = repairObstructedPreviewRoutes(doc)
    expect(inspectAiRoutes(repaired)).toEqual([])
    expect(measureAiRoutes(repaired)).toEqual({ crossings: 0, overlap: 0, closeParallel: 0 })
    expect(repaired.nodes).toEqual(doc.nodes)
    expect(semantics(repaired)).toEqual(semantics(doc))
    expect(repaired.edges[2]).toEqual(onward)
    expect(repaired.edges.filter((e,i) => JSON.stringify(e) !== JSON.stringify(doc.edges[i]))).toHaveLength(1)
    expect(repairObstructedPreviewRoutes(repaired)).toBe(repaired)
  })

  it('previews without mutating the drawing and commits a single undoable edit', () => {
    const engine = new EditorEngine(classWithCrowdedLines())
    const base = engine.getSnapshot().document
    const preview = buildRouteOptimization(base)
    expect(engine.getSnapshot().document).toBe(base)
    expect(preview.changedIds.length).toBeGreaterThan(0)
    expect(preview.after.closeParallel).toBe(0)
    expect(preview.after.captions).toBe(0)
    expect(preview.document.nodes).toEqual(base.nodes)
    expect(semantics(preview.document)).toEqual(semantics(base))
    expect(applyRouteOptimization(engine, preview)).toBe(true)
    expect(engine.getSnapshot().document.edges).toEqual(preview.document.edges)
    engine.undo()
    expect(engine.getSnapshot().document.edges).toEqual(base.edges)
    engine.redo()
    expect(engine.getSnapshot().document.edges).toEqual(preview.document.edges)
  })

  it('rejects a preview after a document edit even if the selected edges are unchanged', () => {
    const engine = new EditorEngine(classWithCrowdedLines())
    const preview = buildRouteOptimization(engine.getSnapshot().document)
    engine.commit('重命名', (doc) => {
      doc.nodes[0].label = '采购订单'
    })
    const changed = engine.getSnapshot().document
    expect(() => applyRouteOptimization(engine, preview)).toThrow('原图纸已更新')
    expect(engine.getSnapshot().document).toBe(changed)
  })

  it('finds and fixes a branch caption obscured by its own swimlane route', () => {
    const doc = compileActivity(activitySamples[1]).document
    const edge = doc.edges.find(({ guard }) => guard === '需要补充')!
    edge.labelPosition = { ...edge.labelPosition, offset: 0 }
    const result = buildRouteOptimization(doc)
    expect(result.beforeIssues).toContainEqual(
      expect.objectContaining({ kind: '连线标签遮挡', ids: [edge.id] }),
    )
    expect(result.after.captions).toBe(0)
    expect(result.changedIds).toContain(edge.id)
    expect(result.document.nodes).toEqual(doc.nodes)
    expect(semantics(result.document)).toEqual(semantics(doc))
  })

  it('improves dense data flows without adding intersections or expanding the export width', () => {
    const doc = compileDfd(ecommerceDfd).document
    const result = buildRouteOptimization(doc)
    expect(result.after.closeParallel).toBeLessThan(result.before.closeParallel)
    expect(result.after.crossings).toBeLessThanOrEqual(result.before.crossings)
    expect(result.after.overlap).toBeLessThanOrEqual(result.before.overlap)
    expect(result.after.through).toBe(0)
    expect(result.after.captions).toBe(0)
    expect(result.after.width).toBeLessThanOrEqual(result.before.width)
    expect(result.document.nodes).toEqual(doc.nodes)
    expect(semantics(result.document)).toEqual(semantics(doc))
  })
})
