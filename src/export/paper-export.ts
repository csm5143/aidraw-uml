import { clone, worldPosition, type Diagram, type DiagramNode, type Point } from '../core/model'
import { isContainer } from '../core/swimlanes'
import { isDfdBubble } from '../core/dfd'
import { edgeCaption, routeString } from '../core/uml'
import { routePoints } from '../generation/ai-route-checks'
import { buildRouteOptimization, routeOptimizationUnavailable } from '../generation/route-optimization'
import { renderSvg, type ExportBox, type ExportLayout, type ExportText } from './export'

export type PaperSettings = { widthMm: number; minPt: number }
export type PaperIssue = {
  cell: string
  kind: '字号偏小' | '文字遮挡' | '箭头拥挤'
  text: string
  box: ExportBox
  related?: string
  pt?: number
}
export type PaperReport = ReturnType<typeof inspectPaper>
type RouteSegment = { cell: string; a: Point; b: Point }

const toPt = (fontSize: number, width: number, settings: PaperSettings) =>
  (fontSize * settings.widthMm * 72) / (width * 25.4)
const round = (value: number) => Math.round(value * 100) / 100
const between = (a: Point, b: Point): ExportBox => ({
  x: Math.min(a.x, b.x),
  y: Math.min(a.y, b.y),
  width: Math.abs(a.x - b.x),
  height: Math.abs(a.y - b.y),
})
const padded = (box: ExportBox, amount: number) => ({
  x: box.x - amount,
  y: box.y - amount,
  width: box.width + 2 * amount,
  height: box.height + 2 * amount,
})
const overlaps = (a: ExportBox, b: ExportBox) =>
  a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y

function intersects(box: ExportBox, a: Point, b: Point) {
  if (!overlaps(box, between(a, b))) return false
  let from = 0,
    to = 1
  for (const [start, end, min, max] of [
    [a.x, b.x, box.x, box.x + box.width],
    [a.y, b.y, box.y, box.y + box.height],
  ]) {
    if (start === end) continue
    const lo = (min - start) / (end - start),
      hi = (max - start) / (end - start)
    from = Math.max(from, Math.min(lo, hi))
    to = Math.min(to, Math.max(lo, hi))
  }
  return from <= to
}

const resizableNode = (node: DiagramNode) =>
  ['dfdExternal', 'dfdProcess', 'dfdStore', 'erEntity', 'erAttribute', 'erRelationship'].includes(node.kind)

function textFits(node: DiagramNode, bounds: ExportBox, box: ExportBox) {
  const x = Math.max(
    Math.abs(box.x - bounds.x - bounds.width / 2),
    Math.abs(box.x + box.width - bounds.x - bounds.width / 2),
  )
  const y = Math.max(
    Math.abs(box.y - bounds.y - bounds.height / 2),
    Math.abs(box.y + box.height - bounds.y - bounds.height / 2),
  )
  const dx = x / Math.max(1, bounds.width / 2 - 4),
    dy = y / Math.max(1, bounds.height / 2 - 4)
  if (node.kind === 'erRelationship') return dx + dy <= 1
  if (node.kind === 'erAttribute' || isDfdBubble(node)) return Math.hypot(dx, dy) <= 1
  return dx <= 1 && dy <= 1
}

function paperGeometry(doc: Diagram, layout: ExportLayout) {
  const nodes = doc.nodes
    .filter((node) => !isContainer(node) && !['lifeline', 'fragment', 'freehand'].includes(node.kind))
    .map((node) => ({
      node,
      bounds: { ...worldPosition(node, doc.nodes), width: node.width, height: node.height },
    }))
  const segments: RouteSegment[] = layout.routes.flatMap(({ cell, points }) =>
    points.slice(1).map((b, index) => ({ cell, a: points[index], b })),
  )
  return { nodes, segments }
}

function textIssues(layout: ExportLayout, geometry: ReturnType<typeof paperGeometry>, cell?: string) {
  const issues: PaperIssue[] = []
  const add = (label: ExportText, related: string) => issues.push({ ...label, kind: '文字遮挡', related })
  for (const label of layout.texts) {
    if (cell && label.cell !== cell) continue
    const { box } = label
    for (const { node, bounds } of geometry.nodes) {
      if (node.id === label.cell) {
        if (resizableNode(node) && !textFits(node, bounds, box)) add(label, node.id)
      } else if (overlaps(box, bounds)) add(label, node.id)
    }
    for (const other of layout.texts) if (other !== label && overlaps(box, other.box)) add(label, other.cell)
    // Node captions are screened against ink inside their own symbol by textFits.
    if (!label.node) {
      for (const { cell, a, b } of geometry.segments) if (intersects(box, a, b)) add(label, cell)
    }
  }
  return issues
}

function arrowIssues(doc: Diagram, layout: ExportLayout, segments: RouteSegment[]) {
  const links = new Map(doc.edges.map((edge) => [edge.id, edge]))
  const labels = new Map(doc.nodes.map(({ id, label }) => [id, label]))
  const result: PaperIssue[] = []
  for (const { cell, points, markers, polyline } of layout.routes) {
    const edge = links.get(cell)!
    const text =
      edgeCaption(edge).trim() ||
      [labels.get(edge.source), labels.get(edge.target)].filter(Boolean).join(' → ') ||
      '自由线'
    for (const { at, size } of markers) {
      const from = at === 'start' ? points : points.toReversed()
      const tip = from[0]
      const next = from.find((point) => Math.hypot(point.x - tip.x, point.y - tip.y) > 0.01)
      if (!next) continue
      const length = Math.hypot(next.x - tip.x, next.y - tip.y)
      const back = {
        x: tip.x + ((next.x - tip.x) * size) / length,
        y: tip.y + ((next.y - tip.y) * size) / length,
      }
      const box = padded(between(tip, back), size > 15 ? 5 : 3)
      if (
        (polyline && length < size) ||
        segments.some((line) => line.cell !== cell && intersects(box, line.a, line.b))
      )
        result.push({ cell, text, box, kind: '箭头拥挤', related: at })
    }
  }
  return result
}

function distinct(issues: PaperIssue[]) {
  const seen = new Set<string>()
  return issues.filter(({ cell, text, kind, related }) => {
    const key = JSON.stringify([cell, text, kind, kind === '箭头拥挤' ? related : undefined])
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function inspectPaper(doc: Diagram, layout: ExportLayout, width: number, settings: PaperSettings) {
  const geometry = paperGeometry(doc, layout)
  const small = layout.texts.flatMap((label): PaperIssue[] => {
    const pt = toPt(label.fontSize, width, settings)
    return pt + 0.00001 < settings.minPt ? [{ ...label, kind: '字号偏小', pt: round(pt) }] : []
  })
  const crowding = distinct([...textIssues(layout, geometry), ...arrowIssues(doc, layout, geometry.segments)])
  const smallest = layout.texts.reduce(
    (value, text) => Math.min(value, toPt(text.fontSize, width, settings)),
    Infinity,
  )
  const smallestLink = layout.texts
    .filter((text) => !text.node)
    .reduce((value, text) => Math.min(value, toPt(text.fontSize, width, settings)), Infinity)
  return {
    smallest: Number.isFinite(smallest) ? round(smallest) : undefined,
    smallestLink: Number.isFinite(smallestLink) ? round(smallestLink) : undefined,
    small: distinct(small),
    crowding,
  }
}

export function improvePaper(doc: Diagram, paths: Record<string, string>, settings: PaperSettings) {
  const candidate = clone(doc)
  const svgOptions = { collectLayout: true, paperWidthMm: settings.widthMm }
  const render = () => renderSvg(candidate, paths, svgOptions)
  let current = render()
  const initialWidth = current.width
  const initialHeight = current.height
  const initial = inspectPaper(candidate, current.layout!, current.width, settings)
  const target = Math.min(48, Math.ceil(settings.minPt / toPt(1, current.width, settings)))
  const unresolved = [...initial.crowding.filter((issue) => issue.kind === '文字遮挡'), ...initial.small]
  const edges = new Map(candidate.edges.map(({ id }, i) => [id, i]))
  const nodes = new Map(candidate.nodes.map(({ id }, i) => [id, i]))
  const adjusted = new Set<string>()
  // Try local label positions and sizes against the same geometry used for SVG output.
  for (const id of new Set(unresolved.map(({ cell }) => cell))) {
    const edgeIndex = edges.get(id)
    const nodeIndex = nodes.get(id)
    const labels = current.layout!.texts.filter((text) => text.cell === id)
    const original = labels.reduce((size, text) => Math.min(size, text.fontSize), Infinity)
    const previous = textIssues(current.layout!, paperGeometry(candidate, current.layout!), id)
    const previousKeys = new Set(previous.map(({ related }) => related))
    const fits = (drawing: typeof current) =>
      drawing.width <= initialWidth && drawing.height <= initialHeight + 48
    const obstructions = (drawing: typeof current) => {
      if (!fits(drawing)) return
      const issues = textIssues(drawing.layout!, paperGeometry(candidate, drawing.layout!), id)
      if (issues.every(({ related }) => previousKeys.has(related)) && issues.length <= previous.length)
        return issues.length
    }
    const trialSizes = (preferred: number, base: number) =>
      [...new Set([1, 0.85, 0.7, 0.5, 0.25, 0].map((fraction) => base + Math.floor((preferred - base) * fraction)))]
    if (nodeIndex !== undefined && resizableNode(candidate.nodes[nodeIndex])) {
      const node = candidate.nodes[nodeIndex]
      const preferred = Math.min(48, node.style.fontSize + Math.max(0, target - original))
      for (const size of trialSizes(preferred, node.style.fontSize)) {
        if (size <= node.style.fontSize) continue
        candidate.nodes[nodeIndex] = { ...node, style: { ...node.style, fontSize: size } }
        const drawing = render()
        if (obstructions(drawing) === 0) {
          current = drawing
          adjusted.add(id)
          break
        }
        candidate.nodes[nodeIndex] = node
      }
    } else if (edgeIndex !== undefined) {
      const edge = candidate.edges[edgeIndex]
      const { distance, offset } = edge.labelPosition
      const hasCaption = !!edgeCaption(edge).trim() && edge.messageY === undefined
      let best: { edge: typeof edge; drawing: typeof current; size: number; hits: number } | undefined
      for (const size of trialSizes(Math.max(original, target), original)) {
        const positions = [{ distance, offset }]
        if (hasCaption) {
          const side = offset <= 0 ? -1 : 1
          const raise = Math.max(Math.abs(offset), size * 0.65 + 6)
          for (const at of [distance, 0.35, 0.65, 0.25, 0.75]) {
            positions.push({ distance: at, offset: side * raise }, { distance: at, offset: -side * raise })
          }
        }
        for (const labelPosition of positions) {
          if (size === original && labelPosition.distance === distance && labelPosition.offset === offset)
            continue
          const shrink = size > original && hasCaption && edge.labelWrapWidth === undefined
          candidate.edges[edgeIndex] = {
            ...edge,
            appearance: { ...edge.appearance, fontSize: size },
            labelPosition,
            ...(shrink ? { labelWrapWidth: 180 } : {}),
          }
          const drawing = render()
          const hits = obstructions(drawing)
          if (
            hits !== undefined &&
            (hits < previous.length || (hits === 0 && size > original)) &&
            (!best || hits < best.hits || (hits === best.hits && size > best.size))
          )
            best = { edge: candidate.edges[edgeIndex], drawing, size, hits }
          candidate.edges[edgeIndex] = edge
          if (best?.hits === 0) break
        }
        if (best?.hits === 0) break
      }
      if (best) {
        candidate.edges[edgeIndex] = best.edge
        current = best.drawing
        adjusted.add(id)
      }
    }
  }
  const cramped = new Set(
    initial.crowding.filter((issue) => issue.kind === '箭头拥挤').map(({ cell }) => cell),
  )
  if (cramped.size && !routeOptimizationUnavailable(candidate)) {
    const routed = buildRouteOptimization(candidate, cramped)
    if (routed.changedIds.length) {
      const alternatePaths = { ...paths }
      for (const edge of routed.document.edges) {
        if (!cramped.has(edge.id) || !routed.changedIds.includes(edge.id)) continue
        const old = candidate.edges[edges.get(edge.id)!]
        if (
          JSON.stringify(routePoints(candidate, old)) !== JSON.stringify(routePoints(routed.document, edge))
        )
          alternatePaths[edge.id] = routeString(routePoints(routed.document, edge))
      }
      const updated = renderSvg(routed.document, alternatePaths, svgOptions)
      const before = inspectPaper(candidate, current.layout!, current.width, settings)
      const after = inspectPaper(routed.document, updated.layout!, updated.width, settings)
      const key = ({ cell, kind, text, related }: PaperIssue) => JSON.stringify([cell, kind, text, related])
      const beforeKeys = new Set(before.crowding.map(key))
      if (
        updated.width <= current.width &&
        updated.height <= initialHeight + 48 &&
        after.crowding.length < before.crowding.length &&
        after.crowding.every((issue) => beforeKeys.has(key(issue)))
      ) {
        return {
          document: routed.document,
          paths: alternatePaths,
          adjusted: new Set([...adjusted, ...routed.changedIds]).size,
        }
      }
    }
  }
  return { document: candidate, paths, adjusted: adjusted.size }
}
