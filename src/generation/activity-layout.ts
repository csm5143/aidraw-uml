import { attachmentPoint, presetAnchor } from '../core/geometry'
import { worldPosition, type Anchor, type Diagram, type DiagramEdge, type DiagramNode, type Point } from '../core/model'
import { SWIMLANE } from '../core/swimlanes'
import { wrapLabel } from '../core/text'
import { edgeCaption } from '../core/uml'
import { measureAiRoutes, routePoints } from './ai-route-checks'
import { routeSpacing } from '../core/route-spacing'

type Side = 'left' | 'right' | 'top' | 'bottom'
type Box = { x: number; y: number; width: number; height: number }
const laneClearance = 12
export const guardWidth = (guard: string) =>
  26 + Array.from(guard).reduce((sum, ch) => sum + (/^[\x00-\xff]$/.test(ch) ? 7 : 12), 0)
const directions: Record<Side, Point> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
}
const sides = Object.keys(directions) as Side[]
type Port = { side: Side; anchor: Anchor }
const ports: Port[] = sides.map((side) => ({ side, anchor: presetAnchor(side) }))
const extraMergePorts: Port[] = [
  { side: 'left', anchor: { mode: 'fixed', x: 0.25, y: 0.25 } },
  { side: 'right', anchor: { mode: 'fixed', x: 0.75, y: 0.25 } },
  { side: 'left', anchor: { mode: 'fixed', x: 0.25, y: 0.75 } },
  { side: 'right', anchor: { mode: 'fixed', x: 0.75, y: 0.75 } },
]
const distance = (a: Point, b: Point) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y)
const segments = (path: Point[]) => path.slice(1).map((point, i) => [path[i], point] as const)
const center = (b: Box) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 })
const compact = (points: Point[]) => {
  const path: Point[] = []
  for (const p of points) {
    const b = path.at(-1),
      a = path.at(-2)
    if (b && !distance(b, p)) continue
    if (
      a &&
      b &&
      distance(a, p) === distance(a, b) + distance(b, p) &&
      ((a.x === b.x && b.x === p.x) || (a.y === b.y && b.y === p.y))
    )
      path.pop()
    path.push(p)
  }
  return path
}
function hits(a: Point, b: Point, box: Box, pad = 8) {
  return (
    Math.max(a.x, b.x) >= box.x - pad &&
    Math.min(a.x, b.x) <= box.x + box.width + pad &&
    Math.max(a.y, b.y) >= box.y - pad &&
    Math.min(a.y, b.y) <= box.y + box.height + pad
  )
}
function overlaps(a: Box, b: Box) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}
const inside = (value: number, a: number, b: number) => value > Math.min(a, b) && value < Math.max(a, b)
function crosses(a: Point, b: Point, c: Point, d: Point) {
  if (a.y === b.y && c.x === d.x) return inside(c.x, a.x, b.x) && inside(a.y, c.y, d.y)
  if (a.x === b.x && c.y === d.y) return inside(a.x, c.x, d.x) && inside(c.y, a.y, b.y)
  return false
}

function parallelLength(a: Point, b: Point, c: Point, d: Point, gap: number) {
  const axis =
    a.x === b.x && c.x === d.x && Math.abs(a.x - c.x) <= gap
      ? 'y'
      : a.y === b.y && c.y === d.y && Math.abs(a.y - c.y) <= gap
        ? 'x'
        : null
  return axis
    ? Math.max(
        0,
        Math.min(Math.max(a[axis], b[axis]), Math.max(c[axis], d[axis])) -
          Math.max(Math.min(a[axis], b[axis]), Math.min(c[axis], d[axis])),
      )
    : 0
}

export function laneBorderSegments(groups: DiagramNode[]) {
  return groups.flatMap((group) => {
    let x = group.x
    const columns = [x, ...(group.lanes ?? []).map(({ width }) => (x += width))]
    return columns.map(
      (column) =>
        [
          { x: column, y: group.y + SWIMLANE.header },
          { x: column, y: group.y + group.height },
        ] as const,
    )
  })
}

export function laneBorderCrowding(path: Point[], borders: ReturnType<typeof laneBorderSegments>) {
  return segments(path).reduce(
    (total, [a, b]) =>
      total + borders.reduce((sum, [c, d]) => sum + parallelLength(a, b, c, d, routeSpacing - 0.001), 0),
    0,
  )
}

export function activityLaneHeaders(nodes: DiagramNode[]) {
  return nodes
    .filter((node) => node.lanes)
    .map(({ x, y, width }) => ({ x, y, width, height: SWIMLANE.header }))
}

export function activityRouteHitsHeader(path: Point[], headers: Box[]) {
  return segments(path).some(([a, b]) => headers.some((header) => hits(a, b, header, 2)))
}

export function routeActivity(doc: Diagram, branchSides: Map<string, Side>, selected?: ReadonlySet<string>) {
  let best = chooseRoutes(doc, branchSides, false, false, selected)
  if (best.crowdedLength > 0) {
    const spaced = chooseRoutes(doc, branchSides, true, false, selected)
    if (
      spaced.crowdedLength < best.crowdedLength &&
      spaced.quality.every((value, i) => value <= best.quality[i])
    )
      best = spaced
    if (best.crowdedLength > 0) {
      const extra = chooseRoutes(doc, branchSides, true, true, selected)
      if (extra.quality.slice(0, 4).every((value, i) => value <= best.quality[i])) {
        const before = measureAiRoutes({ ...doc, edges: best.edges })
        const after = measureAiRoutes({ ...doc, edges: extra.edges })
        if (
          after.closeParallel <= before.closeParallel &&
          after.crossings <= before.crossings &&
          after.overlap <= before.overlap &&
          (after.closeParallel < before.closeParallel ||
            after.crossings < before.crossings ||
            after.overlap < before.overlap)
        )
          best = extra
      }
    }
  }
  const current = measureAiRoutes({ ...doc, edges: best.edges })
  if (current.closeParallel > 0) {
    const widened = chooseRoutes(doc, branchSides, true, true, selected, routeSpacing)
    const after = measureAiRoutes({ ...doc, edges: widened.edges })
    if (
      widened.quality.every((value, i) => value <= best.quality[i]) &&
      widened.crowdedLength <= best.crowdedLength &&
      after.closeParallel < current.closeParallel
    )
      best = widened
  }
  doc.edges = best.edges
  return best.status
}

function chooseRoutes(
  doc: Diagram,
  branchSides: Map<string, Side>,
  spaceParallel: boolean,
  extraChannels: boolean,
  selected?: ReadonlySet<string>,
  flowClearance = laneClearance,
) {
  const rank = ({ quality, crowdedLength }: ReturnType<typeof routeInOrder>) =>
    spaceParallel ? [...quality.slice(0, -1), crowdedLength, quality.at(-1)!] : quality
  const inputOrder = doc.edges.flatMap((edge, i) => (!selected || selected.has(edge.id) ? [i] : []))
  let best = routeInOrder(doc, branchSides, inputOrder, false, spaceParallel, extraChannels, selected, flowClearance)
  if (rank(best).some(Boolean)) {
    // Neighboring steps and short retry loops can reserve their channels before long branches.
    const rows = new Map(doc.nodes.map((node) => [node.id, worldPosition(node, doc.nodes).y]))
    const spans = doc.edges.map((edge) => rows.get(edge.target)! - rows.get(edge.source)!)
    const priority = spans.map((span) => Math.abs(span) * (span < 0 ? 0.4 : 1))
    const nearReturns = [...inputOrder].sort((a, b) => priority[a] - priority[b])
    const byDistance = [...inputOrder].sort((a, b) => Math.abs(spans[a]) - Math.abs(spans[b]))
    const forwardFirst = [...byDistance].sort((a, b) => Number(spans[a] < 0) - Number(spans[b] < 0))
    for (const order of [nearReturns, forwardFirst, byDistance]) {
      const alternate = routeInOrder(doc, branchSides, order, true, spaceParallel, extraChannels, selected, flowClearance)
      const current = rank(best)
      const next = rank(alternate)
      const difference = next.findIndex((value, i) => value !== current[i])
      if (difference >= 0 && next[difference] < current[difference]) best = alternate
      if (!rank(best).some(Boolean)) break
    }
  }
  return best
}

function routeInOrder(
  doc: Diagram,
  branchSides: Map<string, Side>,
  order: number[],
  allowExtraPorts: boolean,
  spaceParallel: boolean,
  extraChannels: boolean,
  selected?: ReadonlySet<string>,
  flowClearance = laneClearance,
) {
  const figures = doc.nodes.filter((n) => n.kind !== 'swimlaneGroup')
  const nodes = new Map(figures.map((n) => [n.id, n]))
  const boxes = new Map(figures.map((n) => [n.id, { ...n, ...worldPosition(n, doc.nodes) }]))
  const all = [...boxes.values()]
  const group = doc.nodes.find((n) => n.kind === 'swimlaneGroup')
  const editedLaneBorders = selected ? laneBorderSegments(doc.nodes.filter((n) => n.lanes)) : []
  const editedHeaders = selected ? activityLaneHeaders(doc.nodes) : []
  const minX = Math.min(...figures.map((n) => boxes.get(n.id)!.x))
  const maxX = Math.max(...figures.map((n) => boxes.get(n.id)!.x + n.width))
  const previous = selected
    ? doc.edges.filter((edge) => !selected.has(edge.id)).flatMap((edge) => segments(routePoints(doc, edge)))
    : []
  const paths = new Map<string, Point[]>()
  const edges = doc.edges.map((edge) => ({ ...edge }))
  const arrivals = new Map<string, number>()
  if (allowExtraPorts || selected) {
    for (const { target } of edges) arrivals.set(target, (arrivals.get(target) ?? 0) + 1)
  }
  const usedSides = new Map<string, Set<Side>>()
  const captions: Box[] = []
  const labelObstacles: Box[] = [...boxes.values()]
  const laneBorders: number[] = []
  const laneBodies = new Map<string, Box>()
  if (group) {
    let x = group.x
    for (const lane of group.lanes!) {
      laneBorders.push(x)
      labelObstacles.push({ x: x - 5, y: group.y, width: 10, height: group.height })
      laneBodies.set(lane.id, {
        x: x + 5,
        y: group.y + SWIMLANE.header + 4,
        width: lane.width - 10,
        height: group.height - SWIMLANE.header - 9,
      })
      x += lane.width
    }
    laneBorders.push(x)
    labelObstacles.push({ x: x - 5, y: group.y, width: 10, height: group.height })
    labelObstacles.push({ x: group.x, y: group.y, width: group.width, height: SWIMLANE.header + 4 })
  }
  let fallbacks = 0,
    crowdedLabels = 0,
    outsideLabels = 0,
    overlap = 0,
    crowdedLength = 0,
    crossings = 0

  const clearLaneBorder = (x: number) => {
    const clearance = selected ? routeSpacing : laneClearance
    const border = laneBorders.find((line) => Math.abs(line - x) < clearance)
    return border === undefined ? [x] : [border - clearance, border + clearance]
  }

  for (const index of order) {
    const e = edges[index]
    const a = nodes.get(e.source)!,
      b = nodes.get(e.target)!
    const A = boxes.get(a.id)!,
      B = boxes.get(b.id)!
    const ac = center(A),
      bc = center(B)
    const down = bc.y > ac.y,
      sideways = bc.x >= ac.x ? 'right' : 'left'
    const escape = (p: Point, side: Side) => ({
      x: p.x + directions[side].x * 20,
      y: p.y + directions[side].y * 20,
    })
    const preferred = branchSides.get(e.id) ?? (bc.y === ac.y ? sideways : down ? 'bottom' : 'left')
    const across = sideways === 'right' ? 'left' : 'right'
    const preferredTarget =
      bc.y === ac.y || (b.kind === 'merge' && bc.x !== ac.x) ? across : down ? 'top' : 'left'
    const obstacles = all.filter((n) => n.id !== a.id && n.id !== b.id)
    const gutters = [minX - 28 - (index % 4) * 8, maxX + 28 + (index % 4) * 8]
    if (group) {
      // Offer several channels so long exception paths can pass the same nodes side by side.
      const offsets = spaceParallel ? [16, 28, 40, 52, 64, 76] : [24 + (index % 4) * 6]
      for (const offset of offsets) gutters.push(group.x + offset, group.x + group.width - offset)
      let x = group.x
      for (const lane of group.lanes!.slice(0, -1)) {
        x += lane.width
        gutters.push(x - 24, x + 24)
        if (extraChannels) gutters.push(x - 12, x + 12, x - 36, x + 36)
      }
    }
    // Keep the bottom for the continuation. Dense merges can use the sloped edges as well.
    const editedReturn = !!selected && b.kind === 'merge' && !down && (arrivals.get(b.id) ?? 0) >= 3
    const expanded = b.kind === 'merge' && ((allowExtraPorts && (arrivals.get(b.id) ?? 0) > 3) || editedReturn)
    const targets = expanded ? [...ports, ...extraMergePorts] : ports
    let best: { path: Point[]; score: number; source: Port; target: Port } | undefined
    for (const source of ports)
      for (const target of targets) {
        const { side: s } = source,
          { side: t } = target
        const sp = attachmentPoint(a, source.anchor, bc, doc.nodes),
          tp = attachmentPoint(b, target.anchor, ac, doc.nodes)
        const from = escape(sp, s),
          to = escape(tp, t)
        if (obstacles.some((n) => hits(sp, from, n) || hits(to, tp, n))) continue
        const midY = Math.round((from.y + to.y) / 2)
        const channels = [midY, from.y, to.y, Math.min(from.y, to.y) - 22, Math.max(from.y, to.y) + 22]
        const trunks = [...gutters, Math.round((from.x + to.x) / 2), from.x, to.x].flatMap(clearLaneBorder)
        const trials = [
          [],
          ...channels.map((y) => [from, { x: from.x, y }, { x: to.x, y }, to]),
          ...trunks.map((x) => [from, { x, y: from.y }, { x, y: to.y }, to]),
        ]
        if (editedReturn && group && (t === 'left' || t === 'right')) {
          // Approach a shared merge above or below its existing return channel.
          const x = t === 'left' ? group.x - routeSpacing : group.x + group.width + routeSpacing
          for (const y of [to.y - 2 * routeSpacing, to.y + 2 * routeSpacing])
            trials.push([from, { x, y: from.y }, { x, y }, { x: to.x, y }, to])
        }
        for (const middle of trials) {
          if (segments(compact(middle)).some(([p, q]) => all.some((n) => hits(p, q, n)))) continue
          const path = compact([sp, ...middle, tp])
          // A zero-length middle or a shortcut must not retrace the terminal stub.
          if (
            path.length < 2 ||
            (editedHeaders.length > 0 && activityRouteHitsHeader(path, editedHeaders)) ||
            segments(path).some(
              ([p, q]) => (p.x !== q.x && p.y !== q.y) || obstacles.some((n) => hits(p, q, n)),
            )
          )
            continue
          const start = path[1],
            stop = path[path.length - 2]
          if (
            (start.x - sp.x) * directions[s].x + (start.y - sp.y) * directions[s].y <= 0 ||
            (stop.x - tp.x) * directions[t].x + (stop.y - tp.y) * directions[t].y <= 0
          )
            continue
          const lines = segments(path)
          if (
            lines.some(([p, q], i) => {
              const r = path[i + 2]
              return r && ((p.x === q.x && q.x === r.x) || (p.y === q.y && q.y === r.y))
            })
          )
            continue
          const interference = lines.reduce(
            (sum, [p, q]) =>
              sum +
              previous.reduce((total, [u, v]) => {
                if (crosses(p, q, u, v)) return total + 260
                const shared = parallelLength(p, q, u, v, 0)
                const spacingCost = spaceParallel
                  ? 8 * (parallelLength(p, q, u, v, flowClearance - 0.001) - shared)
                  : 0
                return total + 36 * shared + spacingCost
              }, 0),
            0,
          )
          const score =
            lines.reduce((sum, [p, q]) => sum + distance(p, q), 0) +
            27 * (path.length - 2) +
            (s === preferred ? 0 : e.guard ? 95 : down ? 40 : 180) +
            (t === preferredTarget ? 0 : 35) +
            // The merge's continuation is directly below it. Leave that side to its
            // outgoing edge so a retry does not arrive along the continuation.
            (b.kind === 'merge' && t === 'bottom' ? 900 : 0) +
            (usedSides.get(a.id)?.has(s) ? (a.kind === 'decision' ? 1400 : 210) : 0) +
            (usedSides.get(b.id)?.has(t) ? (b.kind === 'decision' ? 1400 : 210) : 0) +
            interference +
            (editedLaneBorders.length ? 8 * laneBorderCrowding(path, editedLaneBorders) : 0) +
            (group ? path.filter((p) => p.x < group.x || p.x > group.x + group.width).length * 65 : 0)
          if (!best || score < best.score) best = { path, score, source, target }
        }
      }
    if (!best) {
      fallbacks++
      continue
    }
    const { path, source, target } = best
    e.sourceAnchor = source.anchor
    e.targetAnchor = target.anchor
    e.vertices = path.slice(1, -1)
    e.routing = e.vertices.length ? 'manual' : 'straight'
    for (const [id, side] of [
      [a.id, source.side],
      [b.id, target.side],
    ] as const) {
      if (!usedSides.has(id)) usedSides.set(id, new Set())
      usedSides.get(id)!.add(side)
    }
    if (e.guard) paths.set(e.id, path)
    const lines = segments(path)
    for (const [p, q] of lines)
      for (const [u, v] of previous) {
        if (crosses(p, q, u, v)) crossings++
        const shared = parallelLength(p, q, u, v, 0)
        overlap += shared
        if (group) crowdedLength += parallelLength(p, q, u, v, laneClearance - 0.001) - shared
      }
    previous.push(...lines)
  }
  for (const edge of edges) {
    const path = paths.get(edge.id)
    if (!path) continue
    const laneId = nodes.get(edge.source)?.laneId
    const placement = placeGuard(edge, path, labelObstacles, captions, previous, laneBodies, laneId)
    if (placement === 'missing') crowdedLabels++
    if (placement === 'outside') outsideLabels++
  }
  return {
    edges,
    quality: [fallbacks, overlap, crowdedLabels, outsideLabels, crossings],
    crowdedLength,
    status: { fallback: fallbacks > 0, labelCrowded: crowdedLabels > 0, labelOutside: outsideLabels > 0 },
  }
}

function placeGuard(
  e: DiagramEdge,
  path: Point[],
  obstacles: Box[],
  captions: Box[],
  routes: ReturnType<typeof segments>,
  laneBodies: Map<string, Box>,
  laneId: string | undefined,
) {
  const caption = edgeCaption(e)
  const clear = [...obstacles, ...captions]
  const lines = segments(path)
  const total = lines.reduce((sum, [p, q]) => sum + distance(p, q), 0)
  const wraps = [260, 128, 100, 80, 64].map((wrapWidth) => {
    const rows = wrapLabel(caption, wrapWidth, 12)
    return {
      wrapWidth,
      width: rows.length === 1 ? guardWidth(e.guard!) : Math.max(...rows.map((row) => guardWidth(row) - 12)),
      height: rows.length * 17 + 5,
      rows: rows.length,
    }
  })
  const lanes = [...laneBodies]
  const contains = (lane: Box, box: Box) =>
    box.x >= lane.x &&
    box.y >= lane.y &&
    box.x + box.width <= lane.x + lane.width &&
    box.y + box.height <= lane.y + lane.height
  let best:
    | { score: number; distance: number; offset: number; box: Box; wrapWidth: number; outside: boolean }
    | undefined
  for (const { wrapWidth, width, height, rows } of wraps) {
    if (wrapWidth !== 260 && rows === 1) continue
    let before = 0
    for (const [a, b] of lines) {
      const length = distance(a, b)
      if (length >= 28)
        for (const fraction of [0.5, 0.35, 0.65, 0.2, 0.8, 0.12, 0.88]) {
          const above = b.x >= a.x ? -1 : 1
          const offsets =
            a.y === b.y
              ? [5, 13, 25, 41].flatMap((gap) => [above * (height / 2 + gap), -above * (height / 2 + gap)])
              : [7, 15, 29, 47].flatMap((gap) => [width / 2 + gap, -width / 2 - gap])
          for (const [index, offset] of offsets.entries()) {
            const p = { x: a.x + (b.x - a.x) * fraction, y: a.y + (b.y - a.y) * fraction }
            const box = {
              x: p.x - ((b.y - a.y) / length) * offset - width / 2,
              y: p.y + ((b.x - a.x) / length) * offset - height / 2,
              width,
              height,
            }
            const at = (before + length * fraction) / total
            if (clear.some((n) => overlaps(box, n))) continue
            if (routes.some(([p, q]) => hits(p, q, box, 1))) continue
            const lane = lanes.find(([, body]) => contains(body, box))
            const outside = lanes.length > 0 && !lane
            const score =
              (outside ? 1000 : lane && lane[0] !== laneId ? 14 : 0) +
              (rows - 1) * 28 +
              at * 54 +
              (a.y === b.y ? 0 : 22) +
              (index % 2) * 3 +
              Math.floor(index / 2) * 8
            if (!best || score < best.score) best = { score, distance: at, offset, box, wrapWidth, outside }
          }
        }
      before += length
    }
  }
  if (!best) return 'missing'
  e.labelPosition = { distance: best.distance, offset: best.offset }
  if (best.wrapWidth !== 260) e.labelWrapWidth = best.wrapWidth
  captions.push(best.box)
  return best.outside ? 'outside' : 'inside'
}
