import { pathPoints, samePoint } from './geometry'
import { worldPosition, type Diagram, type DiagramEdge } from './model'
import { routeOrthogonal } from './orthogonal-layout'
import { crossesNode } from './checks'
import { edgeDiagramType } from './uml'
import { syncCompositePorts } from './composite'

export function rerouteMovedNestedLinks(before: Diagram, after: Diagram) {
  syncCompositePorts(after)
  const edges = after.edges.filter(
    (e) =>
      !e.pendingRelation &&
      ((after.diagramType === 'schematic' && e.kind === 'freeLine' && !!e.source && !!e.target) ||
        ['package', 'deployment', 'component', 'object', 'composite', 'profile'].includes(edgeDiagramType(after, e))),
  )
  if (!edges.length || after.nodes.length > 80 || edges.length > 50) return
  const oldEdges = new Map(before.edges.map((e) => [e.id, e]))
  const oldNodes = new Map(before.nodes.map((n) => [n.id, n]))
  const nodes = new Map(after.nodes.map((n) => [n.id, n]))
  const selected = new Set<string>()
  for (const edge of edges) {
    const old = oldEdges.get(edge.id)
    if (
      edgeDiagramType(after, edge) === 'component' &&
      ![edge.source, edge.target].some((id) => nodes.get(id)?.parentId || oldNodes.get(id)?.parentId)
    )
      continue
    if (
      !old ||
      old.source !== edge.source ||
      old.target !== edge.target ||
      (edge.routing !== 'manual' && edgeDiagramType(after, edge) !== 'composite') ||
      JSON.stringify(old.vertices) !== JSON.stringify(edge.vertices) ||
      JSON.stringify(old.sourceAnchor) !== JSON.stringify(edge.sourceAnchor) ||
      JSON.stringify(old.targetAnchor) !== JSON.stringify(edge.targetAnchor)
    )
      continue
    const changed = [edge.source, edge.target].some((id) => {
      const previous = oldNodes.get(id)!,
        next = nodes.get(id)!
      return (
        !samePoint(worldPosition(previous, before.nodes), worldPosition(next, after.nodes)) ||
        previous.width !== next.width ||
        previous.height !== next.height
      )
    })
    if (!changed) continue
    // A shared translation keeps the path. Otherwise replace only paths that lost their right angles.
    const points = pathPoints(
      after,
      edge.source,
      edge.target,
      edge.sourceAnchor,
      edge.targetAnchor,
      edge.vertices,
    )
    const bent = points
      .slice(1)
      .some((point, i) => Math.abs(point.x - points[i].x) > 0.01 && Math.abs(point.y - points[i].y) > 0.01)
    const pointsInward = (
      anchor: DiagramEdge['sourceAnchor'],
      from: (typeof points)[number],
      to: (typeof points)[number],
    ) =>
      anchor.mode === 'fixed' &&
      ((anchor.x === 0 && to.x > from.x) ||
        (anchor.x === 1 && to.x < from.x) ||
        (anchor.y === 0 && to.y > from.y) ||
        (anchor.y === 1 && to.y < from.y))
    if (
      bent ||
      crossesNode(after, edge) ||
      pointsInward(edge.sourceAnchor, points[0], points[1]) ||
      pointsInward(edge.targetAnchor, points.at(-1)!, points.at(-2)!)
    )
      selected.add(edge.id)
  }
  if (!selected.size || selected.size > 12) return
  const rootNodes = after.nodes.filter((n) => !n.parentId).slice(0, 12)
  const scenes = {
    ...after,
    diagramType:
      after.diagramType === 'package' ||
      after.diagramType === 'object' ||
      after.diagramType === 'composite' ||
      after.diagramType === 'profile' ||
      after.diagramType === 'schematic'
        ? after.diagramType
        : ('deployment' as const),
    edges: edges.map(
      (e): DiagramEdge =>
        selected.has(e.id)
          ? {
              ...e,
              routing: 'straight',
              vertices: [],
              sourceAnchor: { mode: 'auto' },
              targetAnchor: { mode: 'auto' },
            }
          : e,
    ),
  }
  routeOrthogonal(
    scenes,
    rootNodes.flatMap((node) => [node.x - 48, node.x + node.width + 48]),
    rootNodes.flatMap((node) => [node.y - 48, node.y + node.height + 48]),
    selected,
  )
  const replacements = new Map(scenes.edges.map((e) => [e.id, e]))
  after.edges = after.edges.map((e) => (selected.has(e.id) ? replacements.get(e.id)! : e))
}
