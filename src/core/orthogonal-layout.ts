import { attachmentPoint, pathPoints, projectAttachment } from './geometry'
import { isDfdBubble, isParallelDfdStore } from './dfd'
import {
  worldPosition,
  type Anchor,
  type Diagram,
  type DiagramEdge,
  type DiagramNode,
  type Point,
} from './model'
import { containerInsets } from './containment'
import { wrapLabel } from './text'
import { edgeCaption, specialRoute } from './uml'
import { isCompositeConnector, syncCompositePorts } from './composite'
import { preferredRouteSpacing } from './route-spacing'
import { isContainer, SWIMLANE } from './swimlanes'

type Side = 'left' | 'right' | 'top' | 'bottom'
type Segment = [Point, Point]
type Box = Pick<DiagramNode, 'x' | 'y' | 'width' | 'height'>
const directions: Record<Side, Point> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
}
const sides = Object.keys(directions) as Side[]
const distance = (a: Point, b: Point) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y)
const segments = (points: Point[]): Segment[] => points.slice(1).map((p, i) => [points[i], p])
const inside = (value: number, a: number, b: number) => value > Math.min(a, b) && value < Math.max(a, b)
const boundsIntersect = ([a, b]: Segment, box: Box, pad = 0) =>
  Math.max(a.x, b.x) >= box.x - pad &&
  Math.min(a.x, b.x) <= box.x + box.width + pad &&
  Math.max(a.y, b.y) >= box.y - pad &&
  Math.min(a.y, b.y) <= box.y + box.height + pad

function interference([a, b]: Segment, [c, d]: Segment, parallelGap: number, dfd = false) {
  const horizontal = a.y === b.y,
    other = c.y === d.y
  if (horizontal !== other) {
    const [p, q, r, s] = horizontal ? [a, b, c, d] : [c, d, a, b]
    return inside(r.x, p.x, q.x) && inside(p.y, r.y, s.y) ? 170 : 0
  }
  const axis = horizontal ? 'x' : 'y'
  const perpendicular = horizontal ? 'y' : 'x'
  const gap = Math.abs(a[perpendicular] - c[perpendicular])
  if (gap >= parallelGap) return 0
  const length = Math.max(
    0,
    Math.min(Math.max(a[axis], b[axis]), Math.max(c[axis], d[axis])) -
      Math.max(Math.min(a[axis], b[axis]), Math.min(c[axis], d[axis])),
  )
  if (dfd && length > 0 && gap < 0.001) return 5000 + length * 45
  return length * (gap < 0.001 ? 20 : 4 * (1 - (gap / parallelGap) * 0.5))
}

function crossesSegment([a, b]: Segment, [c, d]: Segment) {
  const ux = b.x - a.x,
    uy = b.y - a.y,
    vx = d.x - c.x,
    vy = d.y - c.y
  const det = ux * vy - uy * vx
  if (Math.abs(det) < 0.001) return false
  const x = c.x - a.x,
    y = c.y - a.y
  return inside((x * vy - y * vx) / det, 0.0001, 0.9999) && inside((x * uy - y * ux) / det, 0.0001, 0.9999)
}

function localChannels(values: number[], from: number, to: number) {
  const ordered = [...new Set(values)].sort((a, b) => a - b)
  if (!ordered.length) return ordered
  const distance = (v: number) => Math.min(Math.abs(v - from), Math.abs(v - to))
  return [
    ...new Set([
      ordered[0],
      ordered.at(-1)!,
      ...ordered.toSorted((a, b) => distance(a) - distance(b)).slice(0, 10),
    ]),
  ]
}

function simplify(points: Point[]) {
  const result: Point[] = []
  for (const point of points) {
    const a = result.at(-2),
      b = result.at(-1)
    if (b && distance(b, point) === 0) continue
    if (a && b && ((a.x === b.x && b.x === point.x) || (a.y === b.y && b.y === point.y))) {
      if (distance(a, point) !== distance(a, b) + distance(b, point)) return null
      result.pop()
    }
    result.push(point)
  }
  return result
}

type Port = { side: Side; anchor: Anchor; point: Point; tip: Point }
function ports(node: DiagramNode, slot: number, count: number, escape: number, constrained?: Side, preferCenter = false): Port[] {
  const frac = count === 1 ? 0.5 : Math.round((0.19 + (0.62 * slot) / (count - 1)) * 10000) / 10000
  const allowedSides = constrained ? [constrained] : isParallelDfdStore(node) ? (['top', 'bottom'] as const) : sides
  const distinctSides = count <= 2 || (node.kind === 'flowDiamond' && count <= 4)
  const positions = preferCenter ? (distinctSides ? [0.5] : [...new Set([0.5, frac])]) : [frac]
  return allowedSides.flatMap((side) => positions.map((fraction) => {
    const horizontal = side === 'left' || side === 'right'
    const envelope = {
      mode: 'fixed' as const,
      x: horizontal ? Number(side === 'right') : fraction,
      y: horizontal ? fraction : Number(side === 'bottom'),
    }
    const anchor = ['ellipse', 'circle', 'flowDiamond', 'flowConnector'].includes(node.kind) || isDfdBubble(node) || ['stateInitial', 'stateFinal', 'choice', 'erRelationship', 'erAttribute'].includes(node.kind)
      ? projectAttachment(node, { x: envelope.x * node.width, y: envelope.y * node.height })
      : envelope
    const point = attachmentPoint(node, anchor, node, [node])
    const { x, y } = directions[side]
    return { side, anchor, point, tip: { x: point.x + x * escape, y: point.y + y * escape } }
  }))
}

export function routeOrthogonal(
  doc: Diagram,
  columns: number[],
  rows: number[],
  selected?: ReadonlySet<string>,
  avoidCrossings = false,
  spacing = preferredRouteSpacing(doc.diagramType),
) {
  const state = doc.diagramType === 'state'
  const flowchart = doc.diagramType === 'flowchart'
  const dfd = doc.diagramType === 'dfd'
  const nested =
    doc.diagramType === 'schematic' ||
    doc.diagramType === 'component' ||
    doc.diagramType === 'deployment' ||
    doc.diagramType === 'package' ||
    doc.diagramType === 'composite' ||
    doc.diagramType === 'profile'
  const obstacles = doc.nodes.filter((node) => node.kind !== 'freehand')
  const boxes = nested
    ? obstacles.map((n) => ({ ...n, ...worldPosition(n, doc.nodes), parentId: undefined }))
    : obstacles
  const nodes = new Map(boxes.map((node) => [node.id, node]))
  const parents = new Map(doc.nodes.map((node) => [node.id, node.parentId]))
  const facingPort = (node: DiagramNode, edge: DiagramEdge) => {
    if (!node.port || !isCompositeConnector(edge.kind)) return
    if (nodes.get(parents.get(node.id) ?? '')?.kind !== 'compositeFrame') return node.port.side
    return { left: 'right', right: 'left', top: 'bottom', bottom: 'top' }[node.port.side] as Side
  }
  const enclosing = (edge: DiagramEdge) => {
    const ids = new Set<string>()
    if (nested)
      for (const endpoint of [edge.source, edge.target])
        for (let id = parents.get(endpoint); id && !ids.has(id); id = parents.get(id)) ids.add(id)
    return ids
  }
  const attachments = new Map(doc.nodes.map((n) => [n.id, [] as string[]]))
  for (const edge of doc.edges) {
    attachments.get(edge.source)!.push(edge.id + '-source')
    attachments.get(edge.target)!.push(edge.id + '-target')
  }
  const routes = new Map<string, Segment[]>()
  const existing = selected ? doc.edges.filter((edge) => !selected.has(edge.id)) : []
  const existingPaths = existing.map((edge) => ({
    edge,
    path: segments(pathPoints(doc, edge.source, edge.target, edge.sourceAnchor, edge.targetAnchor, edge.vertices)),
  }))
  const previous = existingPaths.flatMap(({ path }) => path)
  let fallbacks = 0
  const edges = doc.edges
    .map((edge, index) => ({ edge, index }))
    .filter(({ edge }) => !selected || selected.has(edge.id))
  if (state) {
    // Establish the nearby forward paths before routing detours and loops.
    const span = (e: DiagramEdge) => nodes.get(e.target)!.y - nodes.get(e.source)!.y
    const priority = (e: DiagramEdge) => (e.source === e.target ? 2 : span(e) < 0 ? 1 : 0)
    edges.sort(
      (a, b) => priority(a.edge) - priority(b.edge) || Math.abs(span(a.edge)) - Math.abs(span(b.edge)),
    )
  }
  if (dfd) {
    const center = (id: string) => {
      const node = nodes.get(id)!
      return { x: node.x + node.width / 2, y: node.y + node.height / 2 }
    }
    const span = (edge: DiagramEdge) => distance(center(edge.source), center(edge.target))
    edges.sort((a, b) => span(a.edge) - span(b.edge) || (a.edge.label ?? '').localeCompare(b.edge.label ?? '', 'zh-CN'))
  }
  for (const { index, edge } of edges) {
    const from = nodes.get(edge.source)!,
      to = nodes.get(edge.target)!
    const fromEnds = attachments.get(from.id)!,
      toEnds = attachments.get(to.id)!
    const fromSlot = fromEnds.indexOf(edge.id + '-source')
    const toSlot = toEnds.indexOf(edge.id + '-target')
    const self = from === to
    const escape = flowchart ? 19 : state && self ? 72 : 30
    const stagger = (slot: number, count: number) =>
      !flowchart && count > 1 ? (slot % 4) * (dfd ? 10 : count > 2 ? 6 : 0) : 0
    const a = ports(
      from,
      fromSlot,
      fromEnds.length,
      escape + stagger(fromSlot, fromEnds.length),
      facingPort(from, edge),
      flowchart,
    )
    const b = ports(to, toSlot, toEnds.length, escape + stagger(toSlot, toEnds.length), facingPort(to, edge), flowchart)
    const hierarchy = edge.kind === 'generalization' || edge.kind === 'realization'
    const forward = state && to.y > from.y
    const ancestors = enclosing(edge)
    const frame = isCompositeConnector(edge.kind)
      ? boxes.find((node) => node.kind === 'compositeFrame' && ancestors.has(node.id))
      : undefined
    const routeBoxes = boxes.filter(
      (n) =>
        !ancestors.has(n.id) ||
        n === from ||
        n === to ||
        (n.kind === 'compositePart' && isCompositeConnector(edge.kind)),
    )
    const obstacles = routeBoxes.filter((n) => n !== from && n !== to)
    const edgeChannels = (axis: 'x' | 'y', values: number[]) => [
      ...values,
      ...previous.flatMap(([a, b]) =>
        Math.abs(a[axis] - b[axis]) < 0.01 ? [a[axis] - spacing - 2, a[axis] + spacing + 2] : [],
      ),
    ]
    const horizontalChannels = edgeChannels('x', columns)
    const verticalChannels = edgeChannels('y', rows)
    let best: { from: Port; to: Port; path: Point[]; score: number } | undefined
    for (const left of a)
      for (const right of b) {
        if (self && (left.side !== right.side || (state && left.side !== 'left' && left.side !== 'right')))
          continue
        if (
          obstacles.some(
            (box) =>
              (box.id !== parents.get(from.id) && boundsIntersect([left.point, left.tip], box, 8)) ||
              (box.id !== parents.get(to.id) && boundsIntersect([right.tip, right.point], box, 8)),
          )
        )
          continue
        const p = left.tip,
          q = right.tip
        const offset = ((index % 7) - 3) * 7
        const xs = localChannels(horizontalChannels, p.x, q.x)
        const ys = localChannels(verticalChannels, p.y, q.y)
        const trials: Point[][] = [
          ...(p.x === q.x || p.y === q.y ? [[p, q]] : []),
          [p, { x: p.x, y: q.y }, q],
          [p, { x: q.x, y: p.y }, q],
          ...[...new Set([...columns.map((x) => x + offset), ...xs, p.x, q.x, (p.x + q.x) / 2])].map((x) => [
            p,
            { x, y: p.y },
            { x, y: q.y },
            q,
          ]),
          ...[...new Set([...rows.map((y) => y + offset), ...ys, p.y, q.y, (p.y + q.y) / 2])].map((y) => [
            p,
            { x: p.x, y },
            { x: q.x, y },
            q,
          ]),
        ]
        if (avoidCrossings) {
          for (const x of xs)
            for (const y of ys) {
              trials.push(
                [p, { x, y: p.y }, { x, y }, { x: q.x, y }, q],
                [p, { x: p.x, y }, { x, y }, { x, y: q.y }, q],
              )
            }
        }
        for (const trial of trials) {
          if (
            frame &&
            trial.some(
              (point) =>
                point.x < frame.x + 4 ||
                point.y < frame.y + 4 ||
                point.x > frame.x + frame.width - 4 ||
                point.y > frame.y + frame.height - 4,
            )
          )
            continue
          if (segments(trial).some((line) => routeBoxes.some((box) => boundsIntersect(line, box, 8))))
            continue
          const path = simplify([left.point, ...trial, right.point])
          if (!path || path.length < 2) continue
          const lines = segments(path)
          const score =
            lines.reduce(
              (sum, line) =>
                sum +
                distance(...line) +
                previous.reduce(
                  (n, prior) =>
                    n +
                    (avoidCrossings && crossesSegment(line, prior)
                      ? dfd ? 36000 : 5000
                      : interference(line, prior, spacing, dfd) * (dfd ? 6 : avoidCrossings ? 10 : 2)),
                  0,
                ),
              0,
            ) +
            30 * (path.length - 2) +
            (hierarchy && left.side !== 'top' ? 55 : 0) +
            (hierarchy && right.side !== 'bottom' ? 55 : 0) +
            (forward && left.side !== 'bottom' ? 72 : 0) +
            (forward && right.side !== 'top' ? 72 : 0)
          if (!best || score < best.score) best = { from: left, to: right, path, score }
        }
      }
    if (!best) {
      fallbacks++
      continue
    }
    edge.sourceAnchor = best.from.anchor
    edge.targetAnchor = best.to.anchor
    edge.vertices = best.path.slice(1, -1)
    edge.routing = edge.vertices.length ? 'manual' : 'straight'
    const lines = segments(best.path)
    routes.set(edge.id, lines)
    previous.push(...lines)
  }
  let crowdedLabels = 0
  const labels = existingPaths.flatMap(({ edge, path }) => {
    const caption = edgeCaption(edge).trim()
    const box = caption && captionBox(edge, caption, path)
    return box ? [box] : []
  })
  const captionEdges = doc.edges.toSorted((a, b) => edgeCaption(b).length - edgeCaption(a).length)
  for (const edge of captionEdges) {
    const lines = routes.get(edge.id)
    const caption = edgeCaption(edge).trim()
    const ancestors = enclosing(edge)
    const captionBoxes = ancestors.size
      ? boxes.map((box) =>
          ancestors.has(box.id) && box.id !== edge.source && box.id !== edge.target
            ? { ...box, height: containerInsets(box).top }
            : box,
        )
      : boxes
    if (lines && caption && !placeCaption(edge, caption, lines, captionBoxes, previous, labels)) {
      const original = edge.labelWrapWidth
      const placed = dfd && [180, 132, 96].some((width) => {
        edge.labelWrapWidth = Math.min(original ?? 260, width)
        return placeCaption(edge, caption, lines, captionBoxes, previous, labels)
      })
      if (!placed) {
        if (original === undefined) delete edge.labelWrapWidth
        else edge.labelWrapWidth = original
        crowdedLabels++
      }
    }
  }
  return { fallbacks, crowdedLabels }
}

export function routeCompositeConnectors(doc: Diagram, selected?: ReadonlySet<string>) {
  syncCompositePorts(doc)
  const parts = doc.nodes
    .filter((node) => node.kind === 'compositePart')
    .map((node) => ({ ...node, ...worldPosition(node, doc.nodes) }))
  return routeOrthogonal(
    { ...doc, diagramType: 'composite', edges: doc.edges.filter((edge) => isCompositeConnector(edge.kind)) },
    parts.flatMap((part) => [part.x - 45, part.x + part.width + 45]),
    parts.flatMap((part) => [part.y - 45, part.y + part.height + 45]),
    selected,
  )
}

function captionSize(edge: DiagramEdge, caption: string) {
  const size = edge.appearance?.fontSize ?? 12
  const text = wrapLabel(caption, edge.labelWrapWidth ?? 260, size)
  return {
    width:
      Math.max(
        ...text.map((line) =>
          Array.from(line).reduce((n, c) => n + (/^[\x00-\xff]$/.test(c) ? size * 0.58 : size), 0),
        ),
      ) + 10,
    height: text.length * size * 1.35 + 6,
  }
}

const segmentLength = ([a, b]: Segment) => Math.hypot(b.x - a.x, b.y - a.y)
const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y

function captionBox(edge: DiagramEdge, caption: string, path: Segment[]) {
  const { width, height } = captionSize(edge, caption)
  let at = path.reduce((sum, segment) => sum + segmentLength(segment), 0) * edge.labelPosition.distance
  for (const [a, b] of path) {
    const length = segmentLength([a, b])
    if (at <= length && length) {
      const offset = edge.labelPosition.offset
      return {
        x: a.x + ((b.x - a.x) * at - (b.y - a.y) * offset) / length - width / 2,
        y: a.y + ((b.y - a.y) * at + (b.x - a.x) * offset) / length - height / 2,
        width,
        height,
      }
    }
    at -= length
  }
}

export function segmentTouchesCaption([a, b]: Segment, box: Box) {
  if (!boundsIntersect([a, b], box, 2)) return false
  if (a.x === b.x || a.y === b.y) return true
  const interval = (from: number, to: number, min: number, max: number) => {
    const p = (min - 2 - from) / (to - from)
    const q = (max + 2 - from) / (to - from)
    return [Math.min(p, q), Math.max(p, q)]
  }
  const [left, right] = interval(a.x, b.x, box.x, box.x + box.width)
  const [top, bottom] = interval(a.y, b.y, box.y, box.y + box.height)
  return Math.max(0, left, top) <= Math.min(1, right, bottom)
}

export function inspectRouteCaptions(doc: Diagram, paths: ReadonlyMap<string, Point[]>, adjustId?: string) {
  const entries = doc.edges.flatMap((edge) => {
    const points = paths.get(edge.id)
    if (!points) return []
    const path = segments(points)
    const caption = edgeCaption(edge).trim()
    const box = caption ? captionBox(edge, caption, path) : undefined
    return [{ edge, path, caption, box }]
  })
  const nodes = doc.nodes.flatMap((node) => {
    if (node.kind === 'freehand') return []
    const origin = worldPosition(node, doc.nodes)
    if (node.kind === 'swimlaneGroup') {
      let x = origin.x
      const separators = (node.lanes ?? []).map(({ width }) => {
        const line = { x: x - 1, y: origin.y, width: 2, height: node.height }
        x += width
        return line
      })
      return [
        { ...origin, width: node.width, height: SWIMLANE.header },
        ...separators,
        { x: x - 1, y: origin.y, width: 2, height: node.height },
      ]
    }
    const height = node.kind === 'boundary' ? 40 : isContainer(node) ? containerInsets(node).top : node.height
    return [{ ...origin, width: node.width, height }]
  })
  const lines = entries.flatMap(({ path }) => path)
  const conflicts = (id: string, box: Box) =>
    nodes.some((node) => overlaps(node, box)) ||
    entries.some(({ edge, box: other }) => edge.id !== id && other && overlaps(other, box)) ||
    lines.some((line) => segmentTouchesCaption(line, box))
  const selected = adjustId && entries.find(({ edge }) => edge.id === adjustId)
  if (selected && selected.box && conflicts(selected.edge.id, selected.box)) {
    const { edge, caption, path } = selected
    const labels = entries.flatMap((entry) => (entry !== selected && entry.box ? [entry.box] : []))
    if (placeCaption(edge, caption, path, nodes, lines, labels)) selected.box = captionBox(edge, caption, path)
  }
  return entries.flatMap(({ edge, box }) => box && conflicts(edge.id, box) ? [edge.id] : [])
}

function stateCaptionPaths(doc: Diagram) {
  return doc.edges
    .filter((edge) => edge.kind === 'transition')
    .map((edge) => ({
      edge,
      caption: edgeCaption(edge).trim(),
      path: segments(
        specialRoute(doc, edge) ??
          pathPoints(doc, edge.source, edge.target, edge.sourceAnchor, edge.targetAnchor, edge.vertices),
      ),
    }))
}

export function dfdCaptionConflicts(doc: Diagram) {
  if (doc.diagramType !== 'dfd' || doc.edges.length > 100) return []
  const paths = doc.edges.filter((edge) => edge.kind === 'dfdFlow' && !edge.pendingRelation).map((edge) => ({
    edge,
    path: segments(pathPoints(doc, edge.source, edge.target, edge.sourceAnchor, edge.targetAnchor, edge.vertices)),
  }))
  const entries = paths.flatMap(({ edge, path }) => {
    const caption = edgeCaption(edge).trim()
    const box = caption && captionBox(edge, caption, path)
    return box ? [{ id: edge.id, caption, box }] : []
  })
  const lines = paths.flatMap(({ path }) => path)
  return entries.filter(({ id, box }) =>
    doc.nodes.some((node) => overlaps(node, box)) ||
    entries.some((other) => other.id !== id && overlaps(other.box, box)) ||
    lines.some((line) => segmentTouchesCaption(line, box)),
  )
}

export function stateCaptionConflicts(doc: Diagram) {
  if (doc.diagramType !== 'state') return []
  const entries = stateCaptionPaths(doc)
    .filter(({ caption }) => caption)
    .map(({ edge, caption, path }) => ({ id: edge.id, caption, box: captionBox(edge, caption, path) }))
  return entries
    .filter(
      ({ id, box }) =>
        box &&
        (doc.nodes.some((node) => node.kind !== 'freehand' && overlaps(node, box)) ||
          entries.some((other) => other.id !== id && other.box && overlaps(other.box, box))),
    )
    .map(({ id, caption }) => ({ id, caption }))
}

export function positionStateTransitionCaptions(doc: Diagram, selected: ReadonlySet<string>) {
  const entries = stateCaptionPaths(doc)
  const nodes = doc.nodes.filter((node) => node.kind !== 'freehand')
  const routes = entries.flatMap(({ path }) => path)
  const labels = entries.flatMap(({ edge, caption, path }) => {
    const box = caption && !selected.has(edge.id) && captionBox(edge, caption, path)
    return box ? [box] : []
  })
  let crowded = false
  for (const { edge, caption, path } of entries) {
    if (!caption || !selected.has(edge.id)) continue
    const box = captionBox(edge, caption, path)
    if (
      box &&
      ![...nodes, ...labels].some((other) => overlaps(other, box)) &&
      !routes.some((segment) => segmentTouchesCaption(segment, box))
    ) {
      labels.push(box)
      continue
    }
    if (!placeCaption(edge, caption, path, nodes, routes, labels)) {
      const width = edge.labelWrapWidth
      edge.labelWrapWidth = Math.min(width ?? 260, 140)
      if (!placeCaption(edge, caption, path, nodes, routes, labels)) {
        if (width === undefined) delete edge.labelWrapWidth
        else edge.labelWrapWidth = width
        crowded = true
      }
    }
  }
  return crowded
}

function placeCaption(
  edge: DiagramEdge,
  caption: string,
  lines: Segment[],
  nodes: Box[],
  routes: Segment[],
  labels: Box[],
) {
  const total = lines.reduce((n, s) => n + segmentLength(s), 0)
  const { width, height } = captionSize(edge, caption)
  let scanned = 0
  let best: { distance: number; offset: number; box: (typeof labels)[number]; score: number } | undefined
  const transition = edge.kind === 'transition'
  const compact = edge.kind === 'dfdFlow' || edge.kind === 'include' || edge.kind === 'extend'
  const fractions = transition || compact ? [0.5, 0.35, 0.65, 0.2, 0.8] : [0.5, 0.35, 0.65]
  const extraOffsets = transition ? [0, 14, 28, 46, 68, 92] : compact ? [0, 8, 16, 24, 36] : [0]
  for (const [a, b] of lines) {
    const len = segmentLength([a, b])
    const horizontal = a.y === b.y
    const spacing = (Math.abs(b.x - a.x) * height + Math.abs(b.y - a.y) * width) / (2 * len) + 8
    if (len >= (horizontal ? (transition ? 36 : width + 12) : transition ? 14 : height + 12)) {
      for (const fraction of fractions)
        for (const offset of extraOffsets.flatMap((extra) => [-spacing - extra, spacing + extra])) {
          const x = a.x + (b.x - a.x) * fraction - ((b.y - a.y) / len) * offset - width / 2
          const y = a.y + (b.y - a.y) * fraction + ((b.x - a.x) / len) * offset - height / 2
          const box = { x, y, width, height }
          if ([...nodes, ...labels].some((other) => overlaps(other, box))) continue
          if (routes.some((s) => segmentTouchesCaption(s, box))) continue
          const at = (scanned + len * fraction) / total
          const score =
            Math.abs(at - 0.5) * 60 +
            (horizontal ? 0 : 20) +
            (compact ? (Math.abs(offset) - spacing) * 1.6 : 0) +
            (transition
              ? (Math.abs(offset) - spacing) * 1.2 +
                Math.max(0, (horizontal ? width : height) + 12 - len) * 0.45
              : 0)
          if (!best || score < best.score) best = { distance: at, offset, box, score }
        }
    }
    scanned += len
  }
  if (!best) return false
  edge.labelPosition = { distance: best.distance, offset: best.offset }
  labels.push(best.box)
  return true
}
