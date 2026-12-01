import { pathPoints } from '../core/geometry'
import { freeLinePoints } from '../core/free-lines'
import type { Diagram, DiagramEdge, Point } from '../core/model'
import { specialRoute } from '../core/uml'

const delta = (a: Point, b: Point) => ({ x: b.x - a.x, y: b.y - a.y })
const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y
const inside = (fraction: number) => fraction > 0.0001 && fraction < 0.9999

const toSegments = (path: Point[]) => path.slice(1).map((end, index) => [path[index], end] as const)
type Segment = ReturnType<typeof toSegments>[number]
const emptyMetrics = () => ({ crossings: 0, overlap: 0, closeParallel: 0 })

function addInterference(route: Segment[], other: Segment[], metrics: ReturnType<typeof emptyMetrics>) {
  for (const [a, b] of route)
    for (const [c, d] of other) {
      const u = delta(a, b),
        v = delta(c, d),
        offset = delta(a, c)
      const length = Math.hypot(u.x, u.y)
      if (length < 0.001 || Math.hypot(v.x, v.y) < 0.001) continue
      const det = cross(u, v)
      if (Math.abs(det) >= 0.001) {
        if (inside(cross(offset, v) / det) && inside(cross(offset, u) / det)) metrics.crossings++
        continue
      }
      const start = dot(u, offset) / length,
        end = dot(u, delta(a, d)) / length
      const shared = Math.max(0, Math.min(length, Math.max(start, end)) - Math.max(0, Math.min(start, end)))
      const separation = Math.abs(cross(u, offset)) / length
      if (separation < 0.001) metrics.overlap += shared
      else if (separation < 12) metrics.closeParallel += shared
    }
}

export function compareToOtherPaths(paths: Point[][]) {
  const others = paths.map(toSegments)
  return (path: Point[]) => {
    const route = toSegments(path)
    const metrics = emptyMetrics()
    for (const other of others) addInterference(route, other, metrics)
    return metrics
  }
}

export function measureAiRoutes(
  doc: Diagram,
  onConflict?: (kind: 'overlap' | 'crossing', first: string, second: string) => void,
) {
  const paths = doc.edges.map((edge) => toSegments(routePoints(doc, edge)))
  const { crossings, overlap, closeParallel } = paths.reduce((metrics, route, i) => {
    for (let j = 0; j < i; j++) {
      const { crossings, overlap } = metrics
      addInterference(route, paths[j], metrics)
      if (onConflict && metrics.crossings > crossings)
        onConflict('crossing', doc.edges[i].id, doc.edges[j].id)
      if (onConflict && metrics.overlap > overlap) onConflict('overlap', doc.edges[i].id, doc.edges[j].id)
    }
    return metrics
  }, emptyMetrics())
  return {
    crossings,
    overlap: Math.round(overlap * 100) / 100,
    closeParallel: Math.round(closeParallel * 100) / 100,
  }
}

export function routePoints(doc: Diagram, edge: DiagramEdge) {
  return edge.kind === 'freeLine'
    ? freeLinePoints(doc, edge)
    : (specialRoute(doc, edge) ??
        pathPoints(doc, edge.source, edge.target, edge.sourceAnchor, edge.targetAnchor, edge.vertices))
}
