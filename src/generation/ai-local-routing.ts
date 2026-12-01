import { crossesNode } from '../core/checks'
import { projectAttachment, samePoint } from '../core/geometry'
import { worldPosition, type Diagram, type DiagramEdge, type Point } from '../core/model'
import { isContainer } from '../core/swimlanes'
import { compareToOtherPaths, measureAiRoutes, routePoints } from './ai-route-checks'
import { routeActivity } from './activity-layout'

export function routeEditedComponentEdge(doc: Diagram, edge: DiagramEdge) {
  edge.vertices = []
  edge.routing = 'straight'
  const others = doc.edges.filter(
    (other) => other.id !== edge.id && other.messageY === undefined && other.routing !== 'curve',
  )
  if (others.length > 180 || others.reduce((sum, other) => sum + other.vertices.length, 0) > 1500) return
  const paths = others.map((other) => routePoints(doc, other))
  const compare = compareToOtherPaths(paths)
  const taken = new Map<string, Point[]>()
  others.forEach((other, i) => {
    for (const [id, point] of [
      [other.source, paths[i][0]],
      [other.target, paths[i].at(-1)!],
    ] as const)
      if (id) taken.set(id, [...(taken.get(id) ?? []), point])
  })
  const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
  const crowded = (id: string, point: Point) =>
    (taken.get(id) ?? []).reduce((sum, previous) => sum + Math.max(0, 24 - distance(point, previous)), 0)
  const original = routePoints(doc, edge)
  const anchors = (key: 'sourceAnchor' | 'targetAnchor', endpoint: string, at: Point) =>
    edge[key].mode === 'auto' && crowded(endpoint, at) > 0
      ? [
          edge[key],
          ...[0.25, 0.5, 0.75]
            .flatMap((v) => [
              { x: 0, y: v },
              { x: 1, y: v },
              { x: v, y: 0 },
              { x: v, y: 1 },
            ])
            .map((p) => ({ mode: 'fixed' as const, ...p })),
        ]
      : [edge[key]]
  let best = edge,
    lowest = Infinity
  const exitsBoundary = (anchor: DiagramEdge['sourceAnchor'], at: Point, toward: Point) =>
    anchor.mode === 'auto' ||
    (anchor.x === 0 && toward.x < at.x) ||
    (anchor.x === 1 && toward.x > at.x) ||
    (anchor.y === 0 && toward.y < at.y) ||
    (anchor.y === 1 && toward.y > at.y)
  for (const sourceAnchor of anchors('sourceAnchor', edge.source, original[0]))
    for (const targetAnchor of anchors('targetAnchor', edge.target, original.at(-1)!)) {
      const candidate = { ...edge, sourceAnchor, targetAnchor }
      const points = routePoints(doc, candidate)
      if (
        (sourceAnchor !== edge.sourceAnchor && !exitsBoundary(sourceAnchor, points[0], points.at(-1)!)) ||
        (targetAnchor !== edge.targetAnchor && !exitsBoundary(targetAnchor, points.at(-1)!, points[0]))
      )
        continue
      const { crossings, overlap, closeParallel } = compare(points)
      const total =
        (crossesNode(doc, candidate) ? 100_000 : 0) +
        140 * crossings +
        6 * overlap +
        closeParallel +
        16 * (crowded(edge.source, points[0]) + crowded(edge.target, points.at(-1)!)) +
        distance(points[0], points.at(-1)!)
      if (total < lowest) {
        lowest = total
        best = candidate
      }
    }
  Object.assign(edge, best)
  try {
    separateAiLines(doc, [edge.id])
  } catch {
    // If the surrounding routes are fixed, keep the best editable path.
  }
}

export function routeEditedActivity(previous: Diagram, doc: Diagram, ids: ReadonlySet<string>) {
  if (!ids.size || ids.size > 8 || doc.edges.length > 55) return
  const earlierEdges = new Map(previous.edges.map((e) => [e.id, e]))
  const changed = doc.edges.filter((e) => {
    if (e.kind !== 'controlFlow') return false
    if (ids.has(e.id)) return true
    const earlier = earlierEdges.get(e.id)
    return earlier && crossesNode(doc, e) && !crossesNode(previous, earlier)
  })
  if (!changed.length || changed.length > 8) return
  const eligible = new Set(changed.map((e) => e.id))
  const score = (drawing: Diagram) => {
    const { crossings, overlap } = measureAiRoutes(drawing)
    return [drawing.edges.filter((e) => crossesNode(drawing, e)).length, crossings, overlap]
  }
  const before = score(doc)
  if (before.every((n) => n === 0)) return
  const better = (a: number[], b: number[]) => {
    const i = a.findIndex((n, index) => Math.abs(n - b[index]) > 0.001)
    return i !== -1 && a[i] < b[i]
  }
  const routed = { ...doc, edges: doc.edges.filter((e) => e.kind === 'controlFlow').map((e) => ({ ...e })) }
  routeActivity(routed, new Map())
  const alternatives = new Map(routed.edges.map((e) => [e.id, e]))
  const candidate = {
    ...doc,
    edges: doc.edges.map((e) => (eligible.has(e.id) ? alternatives.get(e.id)! : e)),
  }
  let best = better(score(candidate), before) ? candidate : doc
  const refinements = { ...doc, edges: best.edges.map((e) => ({ ...e })) }
  try {
    separateAiLines(
      refinements,
      changed.map((e) => e.id),
    )
    if (better(score(refinements), score(best))) best = refinements
  } catch {
    // A valid route can still require manual adjustment when the surrounding paths are fixed.
  }
  doc.edges = best.edges
}

function detours(doc: Diagram, edge: DiagramEdge, path: Point[]) {
  const a = path[0],
    b = path.at(-1)!
  const offsets = [18, -18, 32, -32, 48, -48, 66, -66]
  const length = Math.hypot(b.x - a.x, b.y - a.y)
  const x = (a.y - b.y) / length,
    y = (b.x - a.x) / length
  const candidates =
    edge.routing === 'orthogonal'
      ? []
      : offsets.map((offset) =>
          [0.22, 0.78].map((fraction) => ({
            x: Math.round(a.x + fraction * (b.x - a.x) + x * offset),
            y: Math.round(a.y + fraction * (b.y - a.y) + y * offset),
          })),
        )
  const legs = edge.vertices
    .slice(1)
    .flatMap((end, index) => {
      const start = edge.vertices[index]
      const axis: 'x' | 'y' | null =
        Math.abs(start.x - end.x) < 0.01 ? 'x' : Math.abs(start.y - end.y) < 0.01 ? 'y' : null
      return axis ? [{ index, axis, length: Math.hypot(start.x - end.x, start.y - end.y) }] : []
    })
    .sort((a, b) => b.length - a.length)
    .slice(0, 4)
  for (const { index, axis } of legs) {
    for (const delta of [16, -16, 28, -28]) {
      const bends = edge.vertices.map((p, i) =>
        i === index || i === index + 1 ? { ...p, [axis]: p[axis] + delta } : p,
      )
      candidates.push(bends)
    }
  }
  const axisCandidates = (axis: 'x' | 'y') => {
    const start = Math.min(a[axis], b[axis]),
      end = Math.max(a[axis], b[axis])
    const other = axis === 'x' ? 'y' : 'x'
    const tracks = [
      a[axis],
      b[axis],
      (start + end) / 2,
      ...offsets.flatMap((offset) => [start + offset, end + offset]),
    ]
    const nearby = doc.nodes.flatMap((n) => {
      if (
        isContainer(n) ||
        n.kind === 'fragment' ||
        n.kind === 'groupFrame' ||
        n.id === edge.source ||
        n.id === edge.target
      )
        return []
      const p = worldPosition(n, doc.nodes)
      const far = p[axis] + (axis === 'x' ? n.width : n.height)
      const crossFar = p[other] + (axis === 'x' ? n.height : n.width)
      if (
        p[axis] > end + 80 ||
        far < start - 80 ||
        p[other] > Math.max(a[other], b[other]) + 80 ||
        crossFar < Math.min(a[other], b[other]) - 80
      )
        return []
      return [p[axis] - 20, far + 20]
    })
    for (const track of new Set([...tracks, ...nearby.slice(0, 24)])) {
      const points = [
        { ...a, [axis]: track },
        { ...b, [axis]: track },
      ]
      const bends = points.filter(
        (p, i) => !samePoint(p, a) && !samePoint(p, b) && (i === 0 || !samePoint(p, points[0])),
      )
      if (bends.length) candidates.push(bends)
    }
  }
  axisCandidates('x')
  axisCandidates('y')
  return candidates
}

export function separateAiLines(doc: Diagram, ids: string[]) {
  const comparable = (edge: DiagramEdge) => edge.messageY === undefined && edge.routing !== 'curve'
  const requested = [...new Set(ids)].map((id) => {
    const edge = doc.edges.find((e) => e.id === id)
    if (!edge || !comparable(edge) || (edge.kind !== 'freeLine' && edge.source === edge.target))
      throw Error('请选择普通直线或折线。时序消息可通过调整间距来留白。')
    return edge
  })
  const others = doc.edges.filter(comparable)
  if (others.length > 180 || others.reduce((sum, e) => sum + e.vertices.length, 0) > 1500)
    throw Error('图纸连线较多，请在画布上手动调整这些路径。')
  let adjusted = false
  for (const edge of requested) {
    const path = routePoints(doc, edge)
    const a = path[0],
      b = path.at(-1)!
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    if (length < 15) continue
    const compare = compareToOtherPaths(
      others.filter((e) => e.id !== edge.id).map((e) => routePoints(doc, e)),
    )
    const score = (points: Point[]) => {
      const { crossings, overlap, closeParallel } = compare(points)
      return { collisions: crossings, shared: overlap + 0.4 * closeParallel }
    }
    const initial = score(path)
    const initiallyCrossesNode = crossesNode(doc, edge)
    if (!initial.collisions && !initial.shared && !initiallyCrossesNode) continue
    let best = initiallyCrossesNode ? Infinity : initial.shared + 20 * initial.collisions
    let replacement: DiagramEdge | undefined
    const originalLength = routeLength(path)
    const fixedEnd = (end: 'source' | 'target', point: Point) => {
      const anchor = edge[`${end}Anchor`]
      const node = doc.nodes.find((n) => n.id === edge[end])
      if (edge.routing !== 'orthogonal' || anchor.mode === 'fixed' || !node) return anchor
      const p = worldPosition(node, doc.nodes)
      return projectAttachment(node, { x: point.x - p.x, y: point.y - p.y })
    }
    const sourceAnchor = fixedEnd('source', a),
      targetAnchor = fixedEnd('target', b)
    for (const vertices of detours(doc, edge, path)) {
      const route: DiagramEdge = { ...edge, routing: 'manual', vertices, sourceAnchor, targetAnchor }
      if (crossesNode(doc, route)) continue
      const points = routePoints(doc, route)
      if (
        edge.routing === 'orthogonal' &&
        points
          .slice(1)
          .some((p, i) => Math.abs(p.x - points[i].x) > 0.01 && Math.abs(p.y - points[i].y) > 0.01)
      )
        continue
      const next = score(points)
      if (next.collisions > initial.collisions) continue
      const value =
        next.shared + 20 * next.collisions + Math.max(0, routeLength(points) - originalLength) * 0.025
      if (value < best) {
        replacement = route
        best = value
      }
    }
    if (replacement) {
      Object.assign(edge, replacement)
      adjusted = true
    }
  }
  if (!adjusted) throw Error('未找到能改善这些连线且避开其他图形的路径，请尝试缩小范围。')
}

function routeLength(path: Point[]) {
  return path.slice(1).reduce((total, p, i) => total + Math.hypot(p.x - path[i].x, p.y - path[i].y), 0)
}
