import { pathPoints } from '../core/geometry'
import { crossesNode } from '../core/checks'
import { isDfdBubble, isParallelDfdStore } from '../core/dfd'
import { freeLinePoints } from '../core/free-lines'
import { SEQUENCE } from '../core/constraints'
import { nodeNames, worldPosition, type Diagram, type DiagramEdge, type Point } from '../core/model'
import { circleKinds, diamondKinds, edgeCaption, specialRoute } from '../core/uml'
import { preferredRouteSpacing } from '../core/route-spacing'

const delta = (a: Point, b: Point) => ({ x: b.x - a.x, y: b.y - a.y })
const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y
const inside = (fraction: number) => fraction > 0.0001 && fraction < 0.9999

const toSegments = (path: Point[]) => path.slice(1).map((end, index) => [path[index], end] as const)
type Segment = ReturnType<typeof toSegments>[number]
const emptyMetrics = () => ({ crossings: 0, overlap: 0, closeParallel: 0 })

function addInterference(route: Segment[], other: Segment[], metrics: ReturnType<typeof emptyMetrics>, gap: number) {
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
      else if (separation < gap) metrics.closeParallel += shared
    }
}

export function compareToOtherPaths(paths: Point[][], gap = preferredRouteSpacing()) {
  const others = paths.map(toSegments)
  return (path: Point[]) => {
    const route = toSegments(path)
    const metrics = emptyMetrics()
    for (const other of others) addInterference(route, other, metrics, gap)
    return metrics
  }
}

export function measureAiRoutes(
  doc: Diagram,
  onConflict?: (kind: 'overlap' | 'crossing' | 'spacing', first: string, second: string) => void,
) {
  const paths = doc.edges.map((edge) => toSegments(routePoints(doc, edge)))
  const spacing = preferredRouteSpacing(doc.diagramType)
  const { crossings, overlap, closeParallel } = paths.reduce((metrics, route, i) => {
    for (let j = 0; j < i; j++) {
      const { crossings, overlap, closeParallel } = metrics
      addInterference(route, paths[j], metrics, spacing)
      if (onConflict && metrics.crossings > crossings)
        onConflict('crossing', doc.edges[i].id, doc.edges[j].id)
      if (onConflict && metrics.overlap > overlap) onConflict('overlap', doc.edges[i].id, doc.edges[j].id)
      else if (onConflict && metrics.closeParallel - closeParallel >= 36)
        onConflict('spacing', doc.edges[i].id, doc.edges[j].id)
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

export function routeEntersEndpoint(doc: Diagram, edge: DiagramEdge, points = routePoints(doc, edge)) {
  if (points.length < 2) return false
  return (['source', 'target'] as const).some((end) => {
    const node = doc.nodes.find(({ id }) => id === edge[end])
    if (!node) return false
    const start = end === 'source' ? points[0] : points.at(-1)!
    const next = end === 'source' ? points[1] : points.at(-2)!
    const length = Math.hypot(next.x - start.x, next.y - start.y)
    if (length < 0.01) return false
    const t = Math.min(0.5, 1 / length)
    const x = start.x + (next.x - start.x) * t,
      y = start.y + (next.y - start.y) * t
    const bounds = worldPosition(node, doc.nodes)
    if (isParallelDfdStore(node)) {
      const outward = Math.abs(start.y - bounds.y) < 0.01 ? -1 : 1
      return (next.y - start.y) * outward < 1
    }
    if (!edge.vertices.length) return false
    if (node.kind === 'erRelationship' || diamondKinds.has(node.kind))
      return Math.abs((x - bounds.x) / node.width - 0.5) + Math.abs((y - bounds.y) / node.height - 0.5) < 0.499
    if (node.kind === 'erAttribute' || isDfdBubble(node) || circleKinds.has(node.kind))
      return Math.hypot((x - bounds.x) / node.width - 0.5, (y - bounds.y) / node.height - 0.5) < 0.499
    return (
      x > bounds.x + 0.01 &&
      x < bounds.x + node.width - 0.01 &&
      y > bounds.y + 0.01 &&
      y < bounds.y + node.height - 0.01
    )
  })
}

export type AiRouteIssue = {
  kind: '路径重叠' | '连线交叉' | '连线穿过图形' | '平行线间距较窄'
  ids: string[]
  lines: string[]
}

export function inspectAiRoutes(doc: Diagram): AiRouteIssue[] {
  if (doc.diagramType === 'free') return []
  const edges = doc.edges.filter(
    (edge) => edge.kind !== 'freeLine' && !edge.pendingRelation && edge.routing !== 'curve',
  )
  const segments = edges.reduce((sum, edge) => sum + edge.vertices.length + 1, 0)
  if (edges.length > 100 || segments > 500 || segments * doc.nodes.length > 150000) return []
  const names = new Map(doc.nodes.map(({ id, label, kind }) => [id, label || nodeNames[kind]]))
  const lines = new Map(
    edges.map((edge) => {
      const caption = edgeCaption(edge).trim()
      const endpoints = [names.get(edge.source), names.get(edge.target)].join(' → ')
      return [edge.id, caption ? `${endpoints} · ${caption}` : endpoints]
    }),
  )
  const issues: AiRouteIssue[] = []
  const add = (kind: AiRouteIssue['kind'], ids: string[]) =>
    issues.push({ kind, ids, lines: ids.map((id) => lines.get(id)!) })
  const obstacles =
    doc.diagramType === 'sequence'
      ? {
          ...doc,
          nodes: doc.nodes
            .filter(({ kind }) => kind !== 'fragment')
            .map((node) => (node.kind === 'lifeline' ? { ...node, height: SEQUENCE.header - 8 } : node)),
        }
      : doc
  for (const edge of edges)
    if (
      crossesNode(
        obstacles,
        edge,
        ['sequence', 'state'].includes(doc.diagramType) ? routePoints(doc, edge) : undefined,
      ) ||
      (doc.diagramType !== 'activity' && routeEntersEndpoint(doc, edge))
    )
      add('连线穿过图形', [edge.id])
  measureAiRoutes({ ...doc, edges }, (kind, first, second) =>
    add(kind === 'overlap' ? '路径重叠' : kind === 'spacing' ? '平行线间距较窄' : '连线交叉', [first, second]),
  )
  return issues
}
