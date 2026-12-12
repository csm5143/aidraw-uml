import { clone, validateDiagram, worldPosition, type Diagram, type DiagramNode, type Point } from '../core/model'
import { isContainer } from '../core/swimlanes'
import { isDfdBubble } from '../core/dfd'
import { edgeCaption, routeString } from '../core/uml'
import { nodeParts } from '../core/notation'
import { inspectAiRoutes, routePoints } from '../generation/ai-route-checks'
import { buildRouteOptimization, routeOptimizationUnavailable } from '../generation/route-optimization'
import { measureNodeText, renderSvg, type ExportBox, type ExportLayout, type ExportText } from './export'

export type PaperSettings = { widthMm: number; minPt: number; heightMm?: number }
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

export const thesisFigureFit = { widthMm: 150, heightMm: 225, minPt: 6 } as const

const thesisWarningPrefix = '按 150 × 225 mm 论文版心等比缩放'
export const isThesisFigureWarning = (warning: string) => warning.startsWith(thesisWarningPrefix)

function paperSettings(width: number, height: number, settings: PaperSettings): PaperSettings {
  if (settings.heightMm === undefined) return settings
  return { ...settings, widthMm: Math.min(settings.widthMm, settings.heightMm * width / height) }
}

function minimumFont(layout: ExportLayout, width: number, settings: PaperSettings) {
  return layout.texts.reduce((smallest, label) => Math.min(smallest, toPt(label.fontSize, width, settings)), Infinity)
}

function thesisWarning(smallest: number, crowding = 0) {
  const small = smallest + 0.00001 < thesisFigureFit.minPt
  if (!small && !crowding) return
  const measured = smallest < 6 && round(smallest) === 6 ? '略低于 6 pt' :
    '约 ' + round(smallest) + ' pt，低于 6 pt'
  const font = small ? '最小字号' + measured : ''
  const overlaps = crowding ? '有 ' + crowding + ' 处文字遮挡' : ''
  return thesisWarningPrefix + '，' + [font, overlaps].filter(Boolean).join('，') +
    '。' + (small ? '可精简版面或分图。' : '可调整标注位置。')
}

export function thesisFigureFontWarning(doc: Diagram) {
  if (!doc.nodes.length && !doc.edges.length) return
  const { width, height, layout } = renderSvg(doc, {}, { collectLayout: true, paperWidthMm: thesisFigureFit.widthMm })
  return thesisWarning(minimumFont(layout!, width, paperSettings(width, height, thesisFigureFit)))
}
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
  const smallest = minimumFont(layout, width, settings)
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

const overlapKey = ({ cell, related }: PaperIssue) => JSON.stringify([cell, related])
const routeKey = ({ kind, ids }: ReturnType<typeof inspectAiRoutes>[number]) => JSON.stringify([kind, ids])

function readableChenSizes(node: DiagramNode) {
  const sizes = [0, 16, 32, 56, 80].flatMap((width) => [0, 16, 32, 48, 56].map((height) => ({
    width: node.width + width, height: node.height + height,
  })))
  const fitting: DiagramNode[] = []
  for (const { width, height } of sizes.sort((a, b) => a.width * a.height - b.width * b.height)) {
    const resized = {
      ...node, width, height,
      x: node.x - (width - node.width) / 2, y: node.y - (height - node.height) / 2,
    }
    if (measureNodeText(resized, nodeParts(resized), resized.x, resized.y).every(({ box }) =>
      textFits(resized, resized, box))) {
      if (width === node.width && height === node.height) return [node]
      fitting.push(resized)
      if (fitting.length === 3) break
    }
  }
  return node.kind === 'erRelationship'
    ? [...fitting, ...fitting.flatMap((resized) => [
      { ...resized, x: resized.x - 16 },
      { ...resized, x: resized.x + 16 },
      { ...resized, y: resized.y - 16 },
      { ...resized, y: resized.y + 16 },
    ])]
    : fitting
}

export function improvePaper(doc: Diagram, paths: Record<string, string>, settings: PaperSettings) {
  const { document, paths: adjustedPaths, adjusted } = adjustPaper(doc, paths, settings)
  return { document, paths: adjustedPaths, adjusted }
}

type PaperDrawing = ReturnType<typeof renderSvg>

function polylineCaptionPositions(route: ExportLayout['routes'][number], label: ExportText, size: number) {
  const scale = size / label.fontSize
  const spans = route.points.slice(1).map((b, index) => {
    const a = route.points[index]
    return { length: Math.hypot(b.x - a.x, b.y - a.y), x: Math.abs(b.x - a.x), y: Math.abs(b.y - a.y) }
  })
  const total = spans.reduce((sum, span) => sum + span.length, 0)
  let start = 0
  return spans.flatMap(({ length, x, y }) => {
    const from = start
    start += length
    if (length < 12) return []
    const clearance = (x * label.box.height + y * label.box.width) * scale / (2 * length) + 7
    return [0.5, 0.7, 0.84, 0.35, 0.2].flatMap((at) => [0, 10, 22, 36].flatMap((extra) =>
      [-1, 1].map((side) => ({ distance: (from + at * length) / total, offset: side * (clearance + extra) })),
    ))
  })
}

export function reviewThesisFigure(doc: Diagram, adjust = true) {
  if (!doc.nodes.length && !doc.edges.length) return { document: doc }
  const drawing = renderSvg(doc, {}, { collectLayout: true, paperWidthMm: thesisFigureFit.widthMm })
  const evaluate = (current: PaperDrawing) =>
    minimumFont(current.layout!, current.width, paperSettings(current.width, current.height, thesisFigureFit))
  const smallest = evaluate(drawing)
  const { texts, routes } = drawing.layout!
  // Detailed checks are quadratic. Large drawings still get the page-scale font check.
  if (doc.nodes.length + doc.edges.length > 140 || texts.length * (doc.nodes.length + texts.length +
    routes.reduce((sum, route) => sum + route.points.length, 0)) > 120000)
    return { document: doc, warning: thesisWarning(smallest) }
  const page = paperSettings(drawing.width, drawing.height, thesisFigureFit)
  const report = inspectPaper(doc, drawing.layout!, drawing.width, page)
  const crowding = report.crowding.filter(({ kind }) => kind === '文字遮挡').length
  if (adjust && doc.diagramType !== 'sequence' && (report.small.length || crowding)) {
    const result = adjustPaper(doc, {}, thesisFigureFit, { drawing, report })
    if (result.adjusted) {
      const document = validateDiagram(result.document)
      const final = result.drawing
      const blocked = distinct(textIssues(final.layout!, paperGeometry(document, final.layout!))).length
      return { document, warning: thesisWarning(evaluate(final), blocked) }
    }
  }
  return { document: doc, warning: thesisWarning(smallest, crowding) }
}

function adjustPaper(
  doc: Diagram, paths: Record<string, string>, settings: PaperSettings,
  generation?: { drawing: PaperDrawing; report: PaperReport },
) {
  const candidate = clone(doc)
  const svgOptions = { collectLayout: true, paperWidthMm: settings.widthMm }
  const render = () => renderSvg(candidate, paths, svgOptions)
  let current = generation?.drawing ?? render()
  const initialWidth = current.width
  const initialHeight = current.height
  const fitted = paperSettings(initialWidth, initialHeight, settings)
  const initial = generation?.report ?? inspectPaper(candidate, current.layout!, initialWidth, fitted)
  const target = Math.min(48, Math.ceil(fitted.minPt / toPt(1, initialWidth, fitted)))
  const routeIssues = generation && doc.diagramType === 'er'
    ? new Set(inspectAiRoutes(doc).map(routeKey)) : undefined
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
    const paperScale = (drawing: PaperDrawing) =>
      toPt(1, drawing.width, paperSettings(drawing.width, drawing.height, settings))
    const fits = (drawing: PaperDrawing) => generation
      ? paperScale(drawing) >= paperScale(current) * 0.97 &&
        minimumFont(drawing.layout!, drawing.width, paperSettings(drawing.width, drawing.height, settings)) + 0.00001 >=
          minimumFont(current.layout!, current.width, paperSettings(current.width, current.height, settings))
      : drawing.width <= initialWidth && drawing.height <= initialHeight + 48
    const knownTextOverlap = generation ? new Set(
      textIssues(current.layout!, paperGeometry(candidate, current.layout!)).map(overlapKey),
    ) : undefined
    const obstructions = (drawing: typeof current) => {
      if (!fits(drawing)) return
      const geometry = paperGeometry(candidate, drawing.layout!)
      const allIssues = textIssues(drawing.layout!, geometry, knownTextOverlap ? undefined : id)
      if (knownTextOverlap && allIssues.some((issue) => !knownTextOverlap.has(overlapKey(issue)))) return
      const issues = knownTextOverlap ? allIssues.filter(({ cell }) => cell === id) : allIssues
      if (issues.every(({ related }) => previousKeys.has(related)) && issues.length <= previous.length)
        return issues.length
    }
    const trialSizes = (preferred: number, base: number) =>
      [...new Set([1, 0.85, 0.7, 0.5, 0.25, 0].map((fraction) => base + Math.floor((preferred - base) * fraction)))]
    if (nodeIndex !== undefined && resizableNode(candidate.nodes[nodeIndex])) {
      const node = candidate.nodes[nodeIndex]
      const preferred = Math.min(48, node.style.fontSize + Math.max(0, target - original))
      for (const size of trialSizes(preferred, node.style.fontSize)) {
        const chen = routeIssues && node.kind.startsWith('er')
        if (size <= node.style.fontSize && (!chen || !previousKeys.has(id))) continue
        const styled = { ...node, style: { ...node.style, fontSize: size } }
        const alternatives = chen ? readableChenSizes(styled) : [styled]
        for (const next of alternatives) {
          const grows = next.width !== node.width || next.height !== node.height
          if (grows && (node.parentId || candidate.nodes.some((other) => other.id !== id &&
            overlaps(padded(next, 4), other)))) continue
          candidate.nodes[nodeIndex] = next
          const drawing = render()
          if (obstructions(drawing) === 0 && (!grows ||
            inspectAiRoutes(candidate).every((issue) => routeIssues!.has(routeKey(issue))))) {
            current = drawing
            adjusted.add(id)
            break
          }
          candidate.nodes[nodeIndex] = node
        }
        if (adjusted.has(id)) break
      }
    } else if (edgeIndex !== undefined) {
      const edge = candidate.edges[edgeIndex]
      const { distance, offset } = edge.labelPosition
      const hasCaption = !!edgeCaption(edge).trim() && edge.messageY === undefined
      const captionRoute = (['flowchart', 'usecase', 'class', 'er'].includes(doc.diagramType)) && previous.length &&
        current.layout!.routes.find(({ cell }) => cell === id)
      let best: { edge: typeof edge; drawing: typeof current; size: number; hits: number } | undefined
      const sizes = trialSizes(Math.max(original, target), original)
      if (captionRoute && generation) {
        const page = paperSettings(current.width, current.height, settings)
        const floor = Math.max(target, Math.ceil(minimumFont(current.layout!, current.width, page) / paperScale(current) - 0.00001))
        if (floor < original) sizes.push(...trialSizes(floor, original).filter((value) => value < original && value >= floor))
      }
      for (const size of sizes) {
        const positions = [{ distance, offset }]
        if (hasCaption) {
          const side = offset <= 0 ? -1 : 1
          const raise = Math.max(Math.abs(offset), size * 0.65 + 6)
          const clearance = doc.diagramType === 'flowchart'
            ? Math.ceil(Math.max(...labels.map(({ box }) => box.width)) * size / original / 2) + 6
            : raise
          const offsets = clearance > raise ? [raise, clearance] : [raise]
          for (const at of [distance, 0.35, 0.65, 0.25, 0.75]) {
            for (const gap of offsets)
              positions.push({ distance: at, offset: side * gap }, { distance: at, offset: -side * gap })
          }
          if (captionRoute && labels.length === 1) positions.push(...polylineCaptionPositions(captionRoute, labels[0], size))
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
  if (!generation && cramped.size && !routeOptimizationUnavailable(candidate)) {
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
          drawing: updated,
        }
      }
    }
  }
  return { document: candidate, paths, adjusted: adjusted.size, drawing: current }
}
