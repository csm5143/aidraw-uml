import { crossesNode } from '../core/checks'
import { renderSvg, type ExportLayout } from '../export/export'
import { projectAttachment, samePoint } from '../core/geometry'
import { worldPosition, type Diagram, type DiagramEdge, type Point } from '../core/model'
import { routeOrthogonal, segmentTouchesCaption } from '../core/orthogonal-layout'
import { isContainer } from '../core/swimlanes'
import { compareToOtherPaths, measureAiRoutes, routeEntersEndpoint, routePoints } from './ai-route-checks'
import { activityLaneHeaders, activityRouteHitsHeader, laneBorderCrowding, laneBorderSegments, routeActivity } from './activity-layout'
import { preferredRouteSpacing } from '../core/route-spacing'

export function routeEditedStructure(
  before: Diagram,
  doc: Diagram,
  edited: ReadonlySet<string>,
  positionedLabels: ReadonlySet<string>,
) {
  const earlier = new Map(before.nodes.map((node) => [node.id, node]))
  const changed = new Set(
    doc.nodes
      .filter((node) => {
        const old = earlier.get(node.id)
        return (
          !old ||
          old.width !== node.width ||
          old.height !== node.height ||
          !samePoint(worldPosition(old, before.nodes), worldPosition(node, doc.nodes))
        )
      })
      .map(({ id }) => id),
  )
  if (!edited.size && !changed.size) return
  const edges = doc.edges.filter((edge) => !edge.pendingRelation &&
    (edge.kind !== 'freeLine' || (doc.diagramType === 'schematic' && edge.source && edge.target && edge.routing !== 'curve')),
  )
  const earlierEdges = new Map(before.edges.map((edge) => [edge.id, edge]))
  const affected = (edge: DiagramEdge) => {
    if (edited.has(edge.id)) return true
    if (!changed.has(edge.source) && !changed.has(edge.target)) return false
    if (doc.diagramType !== 'state') return true
    const old = earlierEdges.get(edge.id)
    return !!old && routeEntersEndpoint(doc, edge) && !routeEntersEndpoint(before, old)
  }
  const skipped = '受影响的关系较多，请在预览中核对路径后再应用。'
  if (
    doc.nodes.length > 80 ||
    edges.length > 55 ||
    edges.reduce((sum, e) => sum + e.vertices.length, 0) > 400
  )
    return edges.some(affected) ? skipped : undefined
  const selected = new Set(
    edges
      .filter((edge) => {
        const prior = earlierEdges.get(edge.id)
        return (
          affected(edge) || (changed.size && prior && crossesNode(doc, edge) && !crossesNode(before, prior))
        )
      })
      .map(({ id }) => id),
  )
  if (!selected.size) return
  if (selected.size > 16) return skipped

  const score = (drawing: Diagram) => {
    const { crossings, overlap, closeParallel } = measureAiRoutes(drawing)
    let through = 0,
      bent = 0,
      length = 0
    for (const edge of drawing.edges) {
      if (!selected.has(edge.id)) continue
      const points = routePoints(drawing, edge)
      if (crossesNode(drawing, edge) || routeEntersEndpoint(drawing, edge, points)) through++
      if (
        edge.routing === 'manual' &&
        points
          .slice(1)
          .some((p, i) => Math.abs(p.x - points[i].x) > 0.01 && Math.abs(p.y - points[i].y) > 0.01)
      )
        bent++
      length += routeLength(points) + 22 * edge.vertices.length
    }
    return [through, crossings, overlap, bent, closeParallel, length]
  }
  const better = (a: number[], b: number[]) => {
    const first = a.findIndex((value, i) => Math.abs(value - b[i]) > 0.01)
    return first >= 0 && a[first] < b[first]
  }
  const straight = {
    ...doc,
    edges: edges.map((edge) =>
      edited.has(edge.id)
        ? {
            ...edge,
            routing: 'straight' as const,
            vertices: [],
            sourceAnchor: { mode: 'auto' as const },
            targetAnchor: { mode: 'auto' as const },
          }
        : edge,
    ),
  }
  const endpoints = new Set(
    edges.filter((edge) => selected.has(edge.id)).flatMap((e) => [e.source, e.target]),
  )
  const gutters = doc.nodes
    .filter((node) => endpoints.has(node.id) || !node.parentId)
    .sort((a, b) => Number(endpoints.has(b.id)) - Number(endpoints.has(a.id)))
    .slice(0, 20)
    .map((node) => ({ ...node, ...worldPosition(node, doc.nodes) }))
  const columns = [...new Set(gutters.flatMap((node) => [node.x - 40, node.x + node.width + 40]))]
  const rows = [...new Set(gutters.flatMap((node) => [node.y - 40, node.y + node.height + 40]))]
  const orthogonal = (avoidCrossings: boolean, reverse = false) => {
    const ordered = reverse ? straight.edges.toReversed() : straight.edges
    const candidate = { ...straight, edges: ordered.map((edge) => ({ ...edge })) }
    routeOrthogonal(candidate, columns, rows, selected, avoidCrossings)
    return candidate
  }
  let best = { ...doc, edges }
  let bestScore = score(best)
  const consider = (candidate: Diagram) => {
    const rank = score(candidate)
    if (!better(rank, bestScore)) return
    best = candidate
    bestScore = rank
  }
  consider(straight)
  consider(orthogonal(false))
  if (['component', 'state', 'er'].includes(doc.diagramType) && selected.size <= 6 && doc.nodes.length <= 32) {
    if (bestScore.slice(0, 3).some(Boolean)) consider(orthogonal(true))
    if (selected.size > 1 && bestScore.slice(0, 3).some(Boolean)) consider(orthogonal(true, true))
  }
  const replacements = new Map(best.edges.map((edge) => [edge.id, edge]))
  doc.edges = doc.edges.map((edge) => {
    if (!selected.has(edge.id)) return edge
    const next = replacements.get(edge.id)!
    return positionedLabels.has(edge.id) ? { ...next, labelPosition: edge.labelPosition } : next
  })
}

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

export function routeEditedActivity(
  previous: Diagram,
  doc: Diagram,
  ids: ReadonlySet<string>,
  positionedLabels: ReadonlySet<string>,
) {
  const earlierNodes = new Map(previous.nodes.map((node) => [node.id, node]))
  const moved = new Set(
    doc.nodes.flatMap((node) => {
      const prior = earlierNodes.get(node.id)
      return !prior ||
        prior.width !== node.width ||
        prior.height !== node.height ||
        !samePoint(worldPosition(prior, previous.nodes), worldPosition(node, doc.nodes))
        ? [node.id]
        : []
    }),
  )
  if (!ids.size && !moved.size) return
  const flows = doc.edges.filter((edge) => edge.kind === 'controlFlow')
  const directlyAffected = (edge: DiagramEdge) =>
    ids.has(edge.id) || moved.has(edge.source) || moved.has(edge.target)
  const skipped = '受影响的流程较复杂，请在预览中核对连线后再应用。'
  if (
    doc.nodes.length > 80 ||
    doc.edges.length > 55 ||
    doc.edges.reduce((sum, edge) => sum + edge.vertices.length, 0) > 400
  )
    return flows.some(directlyAffected) ? skipped : undefined
  const earlierEdges = new Map(previous.edges.map((e) => [e.id, e]))
  const changed = flows.filter((edge) => {
    if (directlyAffected(edge)) return true
    const prior = earlierEdges.get(edge.id)
    return moved.size && prior && crossesNode(doc, edge) && !crossesNode(previous, prior)
  })
  if (!changed.length) return
  if (changed.length > 16) return skipped
  const eligible = new Set(changed.map((e) => e.id))
  const borders = laneBorderSegments(doc.nodes.filter((node) => node.lanes))
  const headers = activityLaneHeaders(doc.nodes)
  const score = (drawing: Diagram) => {
    const { crossings, overlap, closeParallel } = measureAiRoutes(drawing)
    let length = 0
    let bends = 0
    let borderCrowding = 0
    let invalid = 0
    let diagonal = 0
    for (const edge of drawing.edges) {
      if (!eligible.has(edge.id)) continue
      const path = routePoints(drawing, edge)
      length += routeLength(path)
      bends += edge.vertices.length
      if (borders.length) borderCrowding += laneBorderCrowding(path, borders)
      if (routeEntersEndpoint(drawing, edge, path) || activityRouteHitsHeader(path, headers)) invalid++
      if (path.slice(1).some((p, i) => p.x !== path[i].x && p.y !== path[i].y)) diagonal++
    }
    return [
      drawing.edges.filter((e) => crossesNode(drawing, e)).length + invalid,
      crossings,
      overlap,
      closeParallel,
      borderCrowding,
      diagonal,
      length + 24 * bends,
    ]
  }
  const before = score(doc)
  const better = (a: number[], b: number[]) => {
    const i = a.findIndex((n, index) => Math.abs(n - b[index]) > 0.001)
    return i !== -1 && a[i] < b[i]
  }
  const routed = { ...doc, edges: flows.map((edge) => ({ ...edge })) }
  routeActivity(routed, new Map(), eligible)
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
  for (const edge of best.edges) {
    if (!eligible.has(edge.id) || !positionedLabels.has(edge.id)) continue
    edge.labelPosition = changed.find(({ id }) => id === edge.id)!.labelPosition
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

export function routeLabelConflicts(layout: ExportLayout, edgeId: string) {
  const conflicts = new Set<string>()
  const selected = layout.routes.find(({ cell }) => cell === edgeId)
  if (!selected) return conflicts
  for (const { cell, text, box } of layout.texts) {
    for (const route of cell === edgeId ? layout.routes : [selected]) {
      if (route.points.slice(1).some((point, i) =>
        segmentTouchesCaption([route.points[i], point], box))) {
        conflicts.add(JSON.stringify([route.cell, cell, text]))
      }
    }
  }
  return conflicts
}

export function separateAiLines(doc: Diagram, ids: string[], avoidLabels = false) {
  const comparable = (edge: DiagramEdge) =>
    !edge.pendingRelation && edge.messageY === undefined && edge.routing !== 'curve'
  const requested = [...new Set(ids)].map((id) => {
    const edge = doc.edges.find((e) => e.id === id)
    if (!edge || !comparable(edge) || (edge.kind !== 'freeLine' && edge.source === edge.target))
      throw Error('请选择普通直线或折线。时序消息可通过调整间距来留白。')
    return edge
  })
  const others = doc.edges.filter(comparable)
  if (others.length > 180 || others.reduce((sum, e) => sum + e.vertices.length, 0) > 1500)
    throw Error('图纸连线较多，请在画布上手动调整这些路径。')
  if (avoidLabels && (doc.nodes.length > 80 || doc.edges.length > 100))
    throw Error('当前图纸较大，请在画布上调整选中连线的折点。')
  let adjusted = false
  let blocked = false
  for (const edge of requested) {
    const path = routePoints(doc, edge)
    const a = path[0],
      b = path.at(-1)!
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    if (length < 15) continue
    const compare = compareToOtherPaths(
      others.filter((e) => e.id !== edge.id).map((e) => routePoints(doc, e)),
      preferredRouteSpacing(doc.diagramType),
      avoidLabels && doc.diagramType === 'er',
    )
    const score = (points: Point[]) => {
      const { crossings, overlap, closeParallel } = compare(points)
      return { collisions: crossings, shared: overlap + 0.4 * closeParallel }
    }
    const initial = score(path)
    const initiallyCrossesNode = crossesNode(doc, edge) || routeEntersEndpoint(doc, edge, path)
    const currentLabels = avoidLabels
      ? routeLabelConflicts(renderSvg(doc, {}, { collectLayout: true }).layout!, edge.id) : undefined
    if (currentLabels) {
      if (!currentLabels.size) continue
      blocked = true
    } else if (!initial.collisions && !initial.shared && !initiallyCrossesNode) continue
    let best = initiallyCrossesNode ? Infinity : initial.shared + 20 * initial.collisions
    let replacement: DiagramEdge | undefined
    let bestLabelCount = currentLabels?.size ?? 0
    const originalLength = routeLength(path)
    const candidates = lineSeparationCandidates(doc, edge, path, others)
    if (currentLabels && edge.routing === 'manual')
      candidates.unshift({ ...edge, routing: 'straight', vertices: [] })
    for (const route of candidates) {
      if (crossesNode(doc, route)) continue
      const points = routePoints(doc, route)
      if (routeEntersEndpoint(doc, route, points)) continue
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
      if (currentLabels) {
        if (next.shared > initial.shared + 0.01) continue
        const trial = { ...doc, edges: doc.edges.map((item) => item.id === edge.id ? route : item) }
        const layout = renderSvg(trial, {}, { collectLayout: true }).layout!
        const nextLabels = routeLabelConflicts(layout, edge.id)
        if (nextLabels.size >= currentLabels.size || [...nextLabels].some((key) => !currentLabels.has(key))) continue
        if (nextLabels.size > bestLabelCount || (nextLabels.size === bestLabelCount && value >= best)) continue
        bestLabelCount = nextLabels.size
      }
      if (currentLabels || value < best) {
        replacement = route
        best = value
      }
    }
    if (replacement) {
      Object.assign(edge, replacement)
      adjusted = true
    }
  }
  if (!adjusted) {
    if (avoidLabels) throw Error(blocked ? '未找到能避开文字且保留连接的走线。' : '所选连线当前没有压到可见文字。')
    throw Error('未找到能改善这些连线且避开其他图形的路径，请尝试缩小范围。')
  }
}

export function lineSeparationCandidates(
  doc: Diagram,
  edge: DiagramEdge,
  path: Point[],
  others: DiagramEdge[],
  tryNewAnchors = edge.kind === 'dfdFlow' || edge.routing === 'orthogonal',
) {
  const fixedEnd = (end: 'source' | 'target', point: Point) => {
    const anchor = edge[`${end}Anchor`]
    const node = doc.nodes.find((n) => n.id === edge[end])
    if (edge.routing !== 'orthogonal' || anchor.mode === 'fixed' || !node) return anchor
    const p = worldPosition(node, doc.nodes)
    return projectAttachment(node, { x: point.x - p.x, y: point.y - p.y })
  }
  const sourceAnchor = fixedEnd('source', path[0])
  const targetAnchor = fixedEnd('target', path.at(-1)!)
  const candidates = detours(doc, edge, path).map((vertices): DiagramEdge => ({
    ...edge,
    routing: 'manual',
    vertices,
    sourceAnchor,
    targetAnchor,
  }))
  if (tryNewAnchors && edge.kind !== 'freeLine' && others.length <= 65 && doc.nodes.length <= 60) {
    const shapeEdges = others.filter((item) => item.kind !== 'freeLine' && !item.pendingRelation)
    const alternative = { ...doc, edges: shapeEdges.map((item) => ({ ...item })) }
    const boxes = doc.nodes.map((node) => ({ ...node, ...worldPosition(node, doc.nodes) }))
    const columns = boxes.flatMap(({ x, width }) => [x - 46, x + width + 46])
    const rows = boxes.flatMap(({ y, height }) => [y - 46, y + height + 46])
    if (routeOrthogonal(alternative, columns, rows, new Set([edge.id]), true).fallbacks === 0) {
      const routed = alternative.edges.find((item) => item.id === edge.id)
      if (routed) candidates.unshift(routed)
    }
  }
  return candidates
}

export function routeLength(path: Point[]) {
  return path.slice(1).reduce((total, p, i) => total + Math.hypot(p.x - path[i].x, p.y - path[i].y), 0)
}
