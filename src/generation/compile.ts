import {
  makeNode,
  makeEdge,
  newId,
  validateDiagram,
  inspectDiagram,
  worldPosition,
  type Diagram,
  type DiagramNode,
} from '../core/model'
import { projectAttachment } from '../core/geometry'
import { crossesNode, routeUseCaseRelations } from './routing'
import { layoutSpec, layoutUseCaseGroups } from './layout'
import { validateSpec, inspectSpec } from './spec'

export type Candidate = { document: Diagram; warnings: string[] }

export function compileSpec(input: unknown, columns?: number, defaultBoundary = true): Candidate {
  const spec = validateSpec(input),
    showBoundary = spec.systemBoundary ?? defaultBoundary,
    grouped = !showBoundary && columns === undefined ? layoutUseCaseGroups(spec) : undefined,
    legacy = grouped ? undefined : layoutSpec(spec, columns),
    layout = grouped ?? legacy!,
    frame = legacy?.boundary,
    boundary = showBoundary && frame
      ? { ...makeNode('boundary', frame), ...frame, label: spec.title }
      : undefined
  const map = new Map<string, DiagramNode>()
  for (const [kind, items, placements] of [
    ['actor', spec.actors, layout.actors],
    ['usecase', spec.usecases, layout.usecases],
  ] as const) {
    for (const item of items) {
      const p = placements.find((n) => n.id === item.id)!
      const origin = (kind === 'usecase' && !boundary && frame) || { x: 0, y: 0 }
      const node: DiagramNode = {
        ...makeNode(kind, { x: p.x + origin.x, y: p.y + origin.y }),
        width: p.width,
        height: p.height,
        label: item.name,
        ...(kind === 'usecase' && boundary ? { parentId: boundary.id } : {}),
      }
      map.set(item.id, node)
    }
  }
  const nodes = boundary ? [boundary, ...map.values()] : [...map.values()]
  const edges = spec.relations.map((r) => {
    const a = map.get(r.source)!,
      b = map.get(r.target)!,
      ap = worldPosition(a, nodes),
      bp = worldPosition(b, nodes)
    const edge = makeEdge(a.id, b.id, r.kind)
    edge.sourceAnchor = projectAttachment(a, { x: bp.x + b.width / 2 - ap.x, y: bp.y + b.height / 2 - ap.y })
    edge.targetAnchor = projectAttachment(b, { x: ap.x + a.width / 2 - bp.x, y: ap.y + a.height / 2 - bp.y })
    return edge
  })
  // Separate repeated endpoints while keeping every point on the actual shape boundary.
  for (const node of map.values()) {
    const terminals = edges.flatMap((e) =>
      [
        e.source === node.id ? { e, key: 'sourceAnchor' as const } : null,
        e.target === node.id ? { e, key: 'targetAnchor' as const } : null,
      ].filter((t) => t !== null),
    )
    const groups = new Map<string, typeof terminals>()
    for (const t of terminals) {
      const a = t.e[t.key]
      if (a.mode !== 'fixed') continue
      const key = `${Math.round(a.x * 8)}:${Math.round(a.y * 8)}`
      groups.set(key, [...(groups.get(key) ?? []), t])
    }
    for (const group of groups.values()) {
      if (group.length < 2) continue
      group.forEach((t, i) => {
        const a = t.e[t.key]
        if (a.mode !== 'fixed') return
        const angle =
          Math.atan2(a.y - 0.5, a.x - 0.5) + (i - (group.length - 1) / 2) * Math.min(0.12, 0.8 / group.length)
        t.e[t.key] = projectAttachment(node, {
          x: (0.5 + Math.cos(angle) * 0.5) * node.width,
          y: (0.5 + Math.sin(angle) * 0.5) * node.height,
        })
      })
    }
  }
  const draft: Diagram = {
    schemaVersion: 2,
    id: newId(),
    title: spec.title,
    diagramType: 'usecase',
    revision: 0,
    nodes,
    edges,
  }
  const routeWarnings = routeUseCaseRelations(draft)
  const document = validateDiagram(draft)
  const warnings = [...inspectSpec(spec), ...inspectDiagram(document).map((i) => i.message), ...routeWarnings]
  if (document.edges.some((edge) => crossesNode(document, edge)))
    warnings.push('部分连线可能经过其他图形，应用后可调整折点或图形位置')
  return { document, warnings: [...new Set(warnings)] }
}
