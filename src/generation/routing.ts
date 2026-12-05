import { pathPoints, presetAnchor, projectAttachment, samePoint } from '../core/geometry'
import { worldPosition, type Diagram, type DiagramEdge, type DiagramNode, type Point } from '../core/model'
import { crossesNode } from '../core/checks'
import { inspectRouteCaptions } from '../core/orthogonal-layout'
import { routeSpacing } from '../core/route-spacing'
export { crossesNode } from '../core/checks'

type Segment = readonly [Point, Point]
const vector = (a: Point, b: Point) => ({ x: b.x - a.x, y: b.y - a.y })
const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y
const magnitude = (p: Point) => Math.hypot(p.x, p.y)

function departureCost([a, b]: Segment, [c, d]: Segment) {
  const from = samePoint(a, c) || samePoint(a, d) ? a : samePoint(b, c) || samePoint(b, d) ? b : undefined
  if (!from) return 0
  const u = vector(from, from === a ? b : a)
  const v = vector(from, samePoint(from, c) ? d : c)
  if (dot(u, v) <= 0) return 0
  const length = Math.min(magnitude(u), magnitude(v))
  const sine = Math.abs(cross(u, v)) / (magnitude(u) * magnitude(v))
  // A short shared endpoint is fine. Penalize lines that stay close well past the glyph.
  return Math.min(120, length) * 2 * Math.max(0, 1 - sine / 0.18)
}

function interaction([a, b]: Segment, [c, d]: Segment) {
  const ab = vector(a, b),
    cd = vector(c, d),
    ac = vector(a, c)
  const length = magnitude(ab)
  if (length < 0.001 || magnitude(cd) < 0.001) return 0
  const determinant = cross(ab, cd)
  if (Math.abs(determinant) < 0.001) {
    const separation = Math.abs(cross(ab, ac) / length)
    if (separation >= routeSpacing) return 0
    const start = dot(ab, ac) / length,
      end = dot(ab, vector(a, d)) / length
    const shared = Math.max(0, Math.min(length, Math.max(start, end)) - Math.max(0, Math.min(start, end)))
    return shared * (separation < 0.001 ? 24 : 3 * (1 - separation / routeSpacing))
  }
  const t = cross(ac, cd) / determinant,
    u = cross(ac, ab) / determinant
  const interior = (position: number) => position > 0.0001 && position < 0.9999
  const onSegment = (position: number) => position >= -0.0001 && position <= 1.0001
  if ((interior(t) && onSegment(u)) || (interior(u) && onSegment(t))) return 300
  return departureCost([a, b], [c, d])
}

function route(doc: Diagram, edge: DiagramEdge) {
  const points = pathPoints(
    doc,
    edge.source,
    edge.target,
    edge.sourceAnchor,
    edge.targetAnchor,
    edge.vertices,
  )
  const lines = points.slice(1).map((p, i) => [points[i], p] as const)
  const cost =
    lines.reduce((length, [a, b]) => length + magnitude(vector(a, b)), 0) + edge.vertices.length * 22
  return { edge, points, lines, cost }
}

function associationAlternatives(doc: Diagram, edge: DiagramEdge) {
  const a = doc.nodes.find((n) => n.id === edge.source)!,
    b = doc.nodes.find((n) => n.id === edge.target)!
  const ap = worldPosition(a, doc.nodes),
    bp = worldPosition(b, doc.nodes)
  const facingRight = ap.x + a.width / 2 < bp.x + b.width / 2
  const direction = facingRight ? 1 : -1
  const gutter = facingRight ? ap.x + a.width : ap.x
  const targetSide = presetAnchor(facingRight ? 'left' : 'right')
  const sourceAnchors = [
    edge.sourceAnchor,
    ...[0.23, 0.42, 0.73].map((y) => ({ mode: 'fixed' as const, x: Number(facingRight), y })),
  ]
  const candidates: DiagramEdge[] = [edge]
  for (const sourceAnchor of sourceAnchors) {
    const add = (targetAnchor: DiagramEdge['targetAnchor'], vertices: Point[] = []) => {
      const points = vertices.filter((point, i) => !i || !samePoint(point, vertices[i - 1]))
      candidates.push({
        ...edge,
        sourceAnchor,
        targetAnchor,
        vertices: points,
        routing: points.length ? 'manual' : 'straight',
      })
    }
    add(edge.targetAnchor)
    add(targetSide)
    const [start, side] = pathPoints(doc, a.id, b.id, sourceAnchor, targetSide, [])
    for (const offset of [14, 28, 42]) {
      const x = side.x - direction * offset
      if ((x - gutter) * direction > 4)
        add(targetSide, [
          { x, y: start.y },
          { x, y: side.y },
        ])
    }
    for (const face of ['top', 'bottom'] as const) {
      const targetAnchor = presetAnchor(face)
      const [, end] = pathPoints(doc, a.id, b.id, sourceAnchor, targetAnchor, [])
      for (const gap of [14, 24, 34]) {
        const x = gutter + direction * (gap + 24)
        if ((end.x - x) * direction <= 8) continue
        const y = end.y + (face === 'top' ? -gap : gap)
        // Give each outlying edge its own departure slope before entering the gutter.
        for (const fan of [0, -16, 16]) {
          const departure = { x, y: start.y + fan }
          add(targetAnchor, [departure, { x, y }, { x: end.x, y }])
        }
      }
    }
  }
  return candidates
    .filter((candidate) => !crossesNode(doc, candidate))
    .map((candidate) => route(doc, candidate))
}

function isUseCaseDependency(edge: DiagramEdge) {
  return edge.kind === 'include' || edge.kind === 'extend'
}

function dependencyAlternatives(doc: Diagram, edge: DiagramEdge) {
  const from = doc.nodes.find((node) => node.id === edge.source)!
  const to = doc.nodes.find((node) => node.id === edge.target)!
  const frame = doc.nodes.find(
    (node) => node.kind === 'boundary' && node.id === from.parentId && node.id === to.parentId,
  )
  const bounds = doc.nodes
    .filter((node) => node.kind === 'usecase' || node.kind === 'actor')
    .map((node) => ({ ...worldPosition(node, doc.nodes), width: node.width, height: node.height }))
  const candidates: ReturnType<typeof route>[] = []
  const add = (candidate: DiagramEdge) => {
    const path = route(doc, candidate)
    if (
      frame &&
      path.points.some(
        ({ x, y }) => x < frame.x + 8 || x > frame.x + frame.width - 8 ||
          y < frame.y + 40 || y > frame.y + frame.height - 8,
      )
    )
      return
    if (!crossesNode(doc, candidate, path.points)) candidates.push(path)
  }
  add(edge)
  // Try nearby channels alongside the ellipses, with distinct attachment points and parallel gaps.
  for (const [axis, inset, size] of [['x', 'y', 'width'], ['y', 'x', 'height']] as const) {
    const insetSize = inset === 'x' ? 'width' : 'height'
    for (const direction of [-1, 1]) {
      const anchor = (node: DiagramNode, offset: number) => {
        const side = node[size] * (direction === 1 ? 1 : 0)
        const position = node[insetSize] * (0.5 + offset)
        return projectAttachment(node, axis === 'x' ? { x: side, y: position } : { x: position, y: side })
      }
      for (const offset of [0, -0.22, 0.22]) {
        const sourceAnchor = anchor(from, offset)
        const targetAnchor = anchor(to, offset)
        const [start, end] = pathPoints(doc, edge.source, edge.target, sourceAnchor, targetAnchor, [])
        if (Math.abs(start[inset] - end[inset]) < 1) continue
        const low = Math.min(start[inset], end[inset]) - 4
        const high = Math.max(start[inset], end[inset]) + 4
        const channels = bounds.filter((box) => box[inset] <= high && box[inset] + box[insetSize] >= low)
        const sides = channels.map((box) => box[axis] + (direction === 1 ? box[size] : 0))
        const outer = direction === 1 ? Math.max(...sides) : Math.min(...sides)
        for (const position of new Set([start[axis], end[axis], outer])) {
          for (const gap of [16, 16 + routeSpacing, 16 + routeSpacing * 2]) {
            const lane = position + direction * gap
            if ((lane - start[axis]) * direction < 12 || (lane - end[axis]) * direction < 12) continue
            const vertices = [{ ...start, [axis]: lane }, { ...end, [axis]: lane }]
            add({ ...edge, sourceAnchor, targetAnchor, vertices, routing: 'manual' })
          }
        }
      }
    }
  }
  return candidates
}

export function routeUseCaseRelations(doc: Diagram, only?: ReadonlySet<string>): string[] {
  const paths = doc.edges.map((edge) => route(doc, edge))
  const dependencies = doc.edges.filter((edge) => isUseCaseDependency(edge) && (!only || only.has(edge.id)))
  const choices = doc.edges.map((edge) => {
    if (only && !only.has(edge.id)) return []
    if (edge.kind === 'association') return associationAlternatives(doc, edge)
    return isUseCaseDependency(edge) ? dependencyAlternatives(doc, edge) : []
  })
  // Start with legal paths, then compare each relation with the chosen paths of its neighbors.
  for (const [i, candidates] of choices.entries()) {
    if (candidates.length && crossesNode(doc, paths[i].edge, paths[i].points))
      paths[i] = candidates.reduce((a, b) => (a.cost <= b.cost ? a : b))
  }
  for (let pass = 0; pass < 2; pass++) {
    for (const [i, candidates] of choices.entries()) {
      if (!candidates.length) continue
      const neighbors = paths.flatMap((path, j) => (i === j ? [] : path.lines))
      const score = (path: (typeof paths)[number]) =>
        path.lines.reduce(
          (total, line) => total + neighbors.reduce((sum, other) => sum + interaction(line, other), 0),
          path.cost,
        )
      let bestScore = score(paths[i])
      for (const candidate of candidates) {
        const value = score(candidate)
        if (value + 0.001 >= bestScore) continue
        paths[i] = candidate
        bestScore = value
      }
    }
  }
  for (const [i, path] of paths.entries()) Object.assign(doc.edges[i], path.edge)
  if (!dependencies.length) return []
  const byId = new Map(paths.map(({ edge, points }) => [edge.id, points]))
  let crowded = inspectRouteCaptions(doc, byId)
  for (const edge of dependencies) {
    if (crowded.includes(edge.id)) crowded = inspectRouteCaptions(doc, byId, edge.id)
  }
  return dependencies.some(({ id }) => crowded.includes(id))
    ? ['部分包含或扩展关系的标注空间不足，可在应用后拖动标签']
    : []
}
