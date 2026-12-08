import { crossesNode } from '../core/checks'
import type { EditorEngine } from '../core/editor'
import { clone, nodeNames, type Diagram, type DiagramEdge, type Point } from '../core/model'
import { inspectRouteCaptions } from '../core/orthogonal-layout'
import { preferredRouteSpacing } from '../core/route-spacing'
import { laneBounds, SWIMLANE } from '../core/swimlanes'
import { edgeCaption } from '../core/uml'
import { renderSvg } from '../export/export'
import { routeActivity } from './activity-layout'
import { localEditBaseError } from './ai-local-edit'
import { lineSeparationCandidates, routeLength } from './ai-local-routing'
import {
  compareToOtherPaths,
  inspectAiRoutes,
  measureAiRoutes,
  routeEntersEndpoint,
  routePoints,
  type AiRouteIssue,
} from './ai-route-checks'

const captionIssue = '连线标签遮挡'
const margin = 0.01
const canRoute = (edge: DiagramEdge) =>
  !edge.pendingRelation && edge.kind !== 'freeLine' && edge.routing !== 'curve'

export function routeOptimizationUnavailable(doc: Diagram) {
  if (doc.diagramType === 'free' || doc.diagramType === 'sequence')
    return '此图种可使用画布上的局部调整工具。'
  if (!doc.edges.some(canRoute)) return '图中还没有可检查的关系连线。'
  const segments = doc.edges.reduce((sum, edge) => sum + edge.vertices.length + 1, 0)
  if (doc.edges.length > 100 || segments > 500 || segments * doc.nodes.length > 150000)
    return '当前图纸较大，请选中需优化的连线，再使用「拉开连线间距」。'
}

export type RouteOptimization = ReturnType<typeof buildRouteOptimization>

const getPaths = (doc: Diagram) =>
  new Map(doc.edges.filter(canRoute).map((edge) => [edge.id, routePoints(doc, edge)]))

type CaptionIssue = { kind: typeof captionIssue; ids: string[]; lines: string[] }

function collectIssues(doc: Diagram, captions: string[]): (AiRouteIssue | CaptionIssue)[] {
  const labels = captions.map((id): CaptionIssue => {
    const edge = doc.edges.find((item) => item.id === id)!
    const name = (id: string) => {
      const node = doc.nodes.find((item) => item.id === id)!
      return node.label || nodeNames[node.kind]
    }
    return {
      kind: captionIssue,
      ids: [id],
      lines: [`${name(edge.source)} → ${name(edge.target)} · ${edgeCaption(edge)}`],
    }
  })
  return [...inspectAiRoutes(doc), ...labels]
}

const geometry = (edge: DiagramEdge) =>
  JSON.stringify([
    edge.routing,
    edge.vertices,
    edge.sourceAnchor,
    edge.targetAnchor,
    edge.labelPosition,
    edge.labelWrapWidth,
  ])

const orthogonal = (points: Point[]) =>
  points
    .slice(1)
    .every((b, i) => Math.abs(points[i].x - b.x) < margin || Math.abs(points[i].y - b.y) < margin)

function backtracks(points: Point[]) {
  return points.slice(2).some((c, i) => {
    const [a, b] = [points[i], points[i + 1]]
    const ux = b.x - a.x,
      uy = b.y - a.y,
      vx = c.x - b.x,
      vy = c.y - b.y
    return Math.abs(ux * vy - uy * vx) < margin && ux * vx + uy * vy < -margin
  })
}

const through = (doc: Diagram, edge: DiagramEdge, path: Point[]) =>
  crossesNode(doc, edge, path) || routeEntersEndpoint(doc, edge, path)

function preserveLaneBounds(doc: Diagram, edge: DiagramEdge, path: Point[]) {
  const start = doc.nodes.find(({ id }) => id === edge.source)
  const end = doc.nodes.find(({ id }) => id === edge.target)
  const group = doc.nodes.find(
    ({ id }) => id === start?.parentId && id === end?.parentId && start?.laneId && end?.laneId,
  )
  if (!group?.lanes) return () => true
  const lane = start?.laneId === end?.laneId && start?.laneId ? laneBounds(group, start.laneId) : undefined
  const left = group.x + (lane?.x ?? 0)
  const right = left + (lane?.width ?? group.width)
  const inside = ({ x, y }: Point) =>
    x >= left && x <= right && y >= group.y + SWIMLANE.header && y <= group.y + group.height
  return path.every(inside) ? (points: Point[]) => points.every(inside) : () => true
}

function measure(doc: Diagram, issues: ReturnType<typeof collectIssues>) {
  const { width, height } = renderSvg(doc)
  return {
    ...measureAiRoutes({ ...doc, edges: doc.edges.filter(canRoute) }),
    through: issues.filter(({ kind }) => kind === '连线穿过图形').length,
    captions: issues.filter(({ kind }) => kind === captionIssue).length,
    width,
    height,
  }
}

export function buildRouteOptimization(base: Diagram, eligible?: ReadonlySet<string>, rerouteActivityCrossings = false) {
  const unavailable = routeOptimizationUnavailable(base)
  if (unavailable) throw Error(unavailable)
  const document = clone(base)
  const paths = getPaths(document)
  let captions = inspectRouteCaptions(document, paths)
  const beforeIssues = collectIssues(base, captions)
  const before = measure(base, beforeIssues)
  const dimensionFits = (size: { width: number; height: number }) =>
    size.width <= before.width + Math.min(64, before.width * 0.08) &&
    size.height <= before.height + Math.min(64, before.height * 0.08)
  for (let pass = 0; pass < 2; pass++) {
    const priorities = new Map<string, number>()
    for (const { kind, ids } of collectIssues(document, captions)) {
      const weight = kind === '连线穿过图形' ? 16 : kind === '路径重叠' ? 8 : kind === '连线交叉' ? 4 : 2
      for (const id of ids)
        if (!eligible || eligible.has(id)) priorities.set(id, (priorities.get(id) ?? 0) + weight)
    }
    let changed = false
    for (const [id] of [...priorities].sort((a, b) => b[1] - a[1]).slice(0, 24)) {
      const index = document.edges.findIndex((edge) => edge.id === id)
      const edge = document.edges[index]
      const path = paths.get(id)
      if (!path) continue
      const compare = compareToOtherPaths(
        [...paths].filter(([other]) => other !== id).map(([, points]) => points),
        preferredRouteSpacing(document.diagramType),
      )
      const original = compare(path)
      const pierces = through(document, edge, path)
      const length = routeLength(path)
      const withinLane = preserveLaneBounds(document, edge, path)
      const captionClashes = captions.includes(id)
      const tryActivityPorts = rerouteActivityCrossings && edge.kind === 'controlFlow' && original.crossings > 0
      const routes =
        edge.source === edge.target || length < 15
          ? []
          : lineSeparationCandidates(document, edge, path, document.edges.filter(canRoute), tryActivityPorts ? false : undefined)
      if (tryActivityPorts && edge.source !== edge.target) {
        // Route one flow against the fixed paths, using the activity router's swimlane geometry and ports.
        const trial = { ...document }
        routeActivity(trial, new Map(), new Set([id]))
        routes.push(trial.edges[index])
      }
      const variants = [{ ...edge }, ...routes]
        .flatMap((candidate, variant) => {
          const points = variant ? routePoints(document, candidate) : path
          if (
            variant &&
            (backtracks(points) ||
              !withinLane(points) ||
              through(document, candidate, points) ||
              ((document.diagramType === 'activity' ||
                edge.kind === 'dfdFlow' ||
                edge.routing === 'orthogonal') &&
                !orthogonal(points)))
          )
            return []
          const next = variant ? compare(points) : original
          if (next.crossings > original.crossings || next.overlap > original.overlap + margin) return []
          const gain =
            (variant && pierces ? 2500 : 0) +
            (original.crossings - next.crossings) * 180 +
            (original.overlap - next.overlap) * 6 +
            (original.closeParallel - next.closeParallel) * 0.5
          if (gain <= margin && !(captionClashes && gain >= -margin)) return []
          const cost = Math.max(0, routeLength(points) - length) * 0.05
          return [{ candidate, points, gain, score: gain - cost }]
        })
        .sort((a, b) => b.score - a.score)

      let best: { edges: DiagramEdge[]; points: Point[]; captions: string[]; score: number } | undefined
      const existingCaptions = new Set(captions)
      for (const { candidate, points, gain, score } of variants.slice(0, 12)) {
        const trial = { ...document, edges: document.edges.slice() }
        trial.edges[index] = candidate
        paths.set(id, points)
        let next = inspectRouteCaptions(trial, paths, id)
        const obstructed = next.filter((conflict) => !existingCaptions.has(conflict) && conflict !== id)
        if (obstructed.length > 3 || (rerouteActivityCrossings && obstructed.some(id => !eligible?.has(id)))) continue
        for (const conflict of obstructed) {
          const affected = trial.edges.findIndex((item) => item.id === conflict)
          trial.edges[affected] = { ...trial.edges[affected] }
          next = inspectRouteCaptions(trial, paths, conflict)
        }
        if (next.some((conflict) => !existingCaptions.has(conflict))) continue
        const captionGain = captions.length - next.length
        if (gain <= margin && !captionGain) continue
        const total = score + captionGain * 40 - obstructed.length * 3
        if (total <= margin || (best && best.score >= total)) continue
        if (!dimensionFits(renderSvg(trial))) continue
        best = { edges: trial.edges, points, captions: next, score: total }
      }
      paths.set(id, best?.points ?? path)
      if (best) {
        document.edges = best.edges
        captions = best.captions
        changed = true
      }
    }
    if (!changed) break
  }
  const changedIds = document.edges
    .filter((edge, i) => geometry(edge) !== geometry(base.edges[i]))
    .map(({ id }) => id)
  const afterIssues = collectIssues(document, captions)
  const after = measure(document, afterIssues)
  return { base, document, changedIds, before, after, beforeIssues, afterIssues }
}

export function applyRouteOptimization(engine: EditorEngine, preview: RouteOptimization) {
  engine.flushEdit()
  if (localEditBaseError(engine.getSnapshot().document, preview.base))
    throw Error('原图纸已更新。请重新生成走线预览。')
  if (!preview.changedIds.length) return false
  return engine.commit('应用整图走线优化', (draft) => {
    draft.edges = clone(preview.document.edges)
  })
}

export function repairObstructedPreviewRoutes(document: Diagram) {
  // Keep the automatic pass small. Dense drawings use their compiler's layout and explicit route tools.
  if (document.edges.length > 24 || document.nodes.length > 32 || routeOptimizationUnavailable(document))
    return document
  const issues = inspectAiRoutes(document)
  const affected = new Set(issues.flatMap(({ kind, ids }) => kind === '连线穿过图形' ? ids : []))
  if (affected.size > 3) return document
  const activity = document.diagramType === 'activity'
  if (activity) {
    for (const { kind, ids } of issues) {
      if (kind !== '连线交叉') continue
      // Keep a crossing pair together and bound the work on the interactive preview.
      if (new Set([...affected, ...ids]).size > 4) continue
      for (const id of ids) affected.add(id)
    }
  }
  if (!affected.size) return document
  try {
    const { document: repaired, before, after, changedIds } = buildRouteOptimization(document, affected, activity)
    const reducedCrossings = activity && after.crossings < before.crossings && after.through <= before.through &&
      after.closeParallel <= before.closeParallel && after.overlap <= before.overlap
    if ((after.through < before.through || reducedCrossings) && changedIds.every(id => affected.has(id))) return repaired
  } catch {
    // The original preview remains usable if the optional layout pass cannot complete.
  }
  return document
}
