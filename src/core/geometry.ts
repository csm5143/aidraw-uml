import { contourPoint } from './contours'
import { isCommonAnnotation, isGroupingFrame } from './common-shapes'
import { isContainer, groupMinimumHeight } from './swimlanes'
import { circleKinds, diamondKinds } from './uml'
import { isDfdBubble } from './dfd'
import { contentSize } from './notation'
import { isDeploymentTarget } from './deployment'
import { containerInsets, isNestedContainer, isNestedKind } from './containment'
import type { Anchor, Diagram, DiagramNode, Point } from './model'
import { absolutePosition } from './positions'
export { absolutePosition } from './positions'

export const EPSILON = 0.001
export const round = (n: number) => Math.round(n * 10000) / 10000
export const samePoint = (a: Point, b: Point) =>
  Math.abs(a.x - b.x) < EPSILON && Math.abs(a.y - b.y) < EPSILON
export const minimumSize = (kind: DiagramNode['kind']) =>
  kind === 'compositeFrame'
    ? { width: 250, height: 150 }
    : kind === 'compositePort'
      ? { width: 16, height: 16 }
      : kind === 'compositePart'
        ? { width: 104, height: 52 }
        : kind === 'package' ||
            kind === 'objectInstance' ||
            kind === 'profileFrame' ||
            kind === 'profileStereotype' ||
            kind === 'profileMetaclass'
          ? { width: 120, height: 70 }
          : isDeploymentTarget(kind)
            ? { width: 150, height: 90 }
            : kind === 'artifact'
              ? { width: 108, height: 60 }
              : kind === 'swimlaneGroup'
                ? { width: 180, height: 240 }
                : kind === 'actor'
                  ? { width: 54, height: 90 }
                  : kind === 'lifeline'
                    ? { width: 100, height: 160 }
                    : kind === 'class' || kind === 'interface'
                      ? { width: 120, height: 100 }
                      : kind === 'component'
                        ? { width: 120, height: 56 }
                        : kind === 'fragment'
                          ? { width: 200, height: 120 }
                          : ['initial', 'activityFinal', 'flowFinal', 'stateInitial', 'stateFinal'].includes(
                                kind,
                              )
                            ? { width: 32, height: 32 }
                            : ['fork', 'join'].includes(kind)
                              ? { width: 24, height: 24 }
                              : kind === 'boundary'
                                ? { width: 180, height: 120 }
                                : { width: 48, height: 40 }
export function minimumResizeSize(node: DiagramNode, nodes: DiagramNode[]) {
  if (node.vectorPath) return { width: 1, height: 1 }
  if (node.kind === 'swimlaneGroup')
    return { width: node.width, height: groupMinimumHeight({ nodes } as Diagram, node) }
  const minimum = minimumSize(node.kind)
  const commonSize = isCommonAnnotation(node.kind) ? contentSize(node) : undefined
  const children = nodes.filter((n) => n.parentId === node.id && !n.port)
  const insets = isNestedContainer(node.kind) ? containerInsets(node) : { right: 16, bottom: 16 }
  return {
    width: Math.max(
      minimum.width,
      node.kind === 'gridTable' ? (commonSize?.width ?? 0) : 0,
      ...children.map((n) => n.x + n.width + insets.right),
    ),
    height: Math.max(
      minimum.height,
      commonSize?.height ?? 0,
      node.instance ||
        node.kind === 'component' ||
        node.kind === 'compositeFrame' ||
        node.kind === 'profileFrame' ||
        node.kind === 'profileMetaclass' ||
        node.kind === 'erTable' ||
        isNestedKind(node.kind)
        ? contentSize(node).height
        : 0,
      ...children.map((n) => n.y + n.height + insets.bottom),
    ),
  }
}
export const defaultStyle = () => ({ fill: '#ffffff', stroke: '#30323b', fontSize: 14 })
export const presetAnchor = (name: string): Anchor => {
  const points: Record<string, Point> = {
    left: { x: 0, y: 0.5 },
    right: { x: 1, y: 0.5 },
    top: { x: 0.5, y: 0 },
    bottom: { x: 0.5, y: 1 },
  }
  return points[name] ? { mode: 'fixed', ...points[name] } : { mode: 'auto' }
}
export function anchorPreset(anchor: Anchor): string {
  if (anchor.mode === 'auto') return 'auto'
  return (
    ['left', 'right', 'top', 'bottom'].find((name) => samePoint(anchor, presetAnchor(name) as Point)) ??
    'custom'
  )
}
export function projectAttachment(
  node: DiagramNode,
  local: Point,
  fallback: Point = { x: 1, y: 0.5 },
): Anchor {
  let dx = local.x / node.width - 0.5,
    dy = local.y / node.height - 0.5
  if (Math.hypot(local.x - node.width / 2, local.y - node.height / 2) < 2) {
    dx = fallback.x - 0.5
    dy = fallback.y - 0.5
  }
  if (Math.hypot(dx, dy) < 0.00001) dx = 0.5
  if (node.kind === 'lifeline')
    return { mode: 'fixed', x: 0.5, y: round(Math.max(60 / node.height, Math.min(1, local.y / node.height))) }
  const scale = circleKinds.has(node.kind) || isDfdBubble(node)
    ? 0.5 / Math.hypot(dx, dy)
    : diamondKinds.has(node.kind)
      ? 0.5 / (Math.abs(dx) + Math.abs(dy))
      : 0.5 / Math.max(Math.abs(dx), Math.abs(dy))
  return { mode: 'fixed', x: round(0.5 + dx * scale), y: round(0.5 + dy * scale) }
}
export function isBoundaryAttachment(node: DiagramNode, a: Anchor) {
  if (a.mode === 'auto') return true
  if (node.kind === 'actor') return a.x >= 0 && a.x <= 1 && a.y >= 0 && a.y <= 1
  const dx = a.x - 0.5,
    dy = a.y - 0.5
  if (node.kind === 'lifeline') return Math.abs(a.x - 0.5) < EPSILON && a.y >= 60 / node.height
  if (diamondKinds.has(node.kind)) return Math.abs(Math.abs(dx) + Math.abs(dy) - 0.5) < EPSILON
  return circleKinds.has(node.kind) || isDfdBubble(node)
    ? Math.abs(dx * dx + dy * dy - 0.25) < 0.0002
    : Math.abs(Math.max(Math.abs(dx), Math.abs(dy)) - 0.5) < EPSILON
}
export function attachmentPoint(
  node: DiagramNode,
  anchor: Anchor,
  toward: Point,
  nodes: DiagramNode[],
): Point {
  const p = absolutePosition(node, nodes)
  const fixed =
    anchor.mode === 'fixed' ? anchor : projectAttachment(node, { x: toward.x - p.x, y: toward.y - p.y })
  const local = contourPoint(node, fixed.mode === 'fixed' ? fixed : { x: 1, y: 0.5 })
  return { x: p.x + local.x, y: p.y + local.y }
}
export function pathPoints(
  doc: Diagram,
  source: string,
  target: string,
  a: Anchor,
  b: Anchor,
  vertices: Point[],
) {
  const s = doc.nodes.find((n) => n.id === source)!,
    t = doc.nodes.find((n) => n.id === target)!
  const sp = absolutePosition(s, doc.nodes),
    tp = absolutePosition(t, doc.nodes)
  const end = attachmentPoint(
    t,
    b,
    vertices.at(-1) ?? { x: sp.x + s.width / 2, y: sp.y + s.height / 2 },
    doc.nodes,
  )
  const start = attachmentPoint(
    s,
    a,
    vertices[0] ?? { x: tp.x + t.width / 2, y: tp.y + t.height / 2 },
    doc.nodes,
  )
  return [start, ...vertices, end]
}

export function renderOrder(nodes: DiagramNode[]): DiagramNode[] {
  const byId = new Map(nodes.map((n) => [n.id, n])),
    depths = new Map<string, number>(),
    visiting = new Set<string>()
  const depth = (node: DiagramNode): number => {
    if (depths.has(node.id)) return depths.get(node.id)!
    if (visiting.has(node.id)) throw new Error('系统边界不能循环嵌套')
    visiting.add(node.id)
    const parent = node.parentId ? byId.get(node.parentId) : undefined
    if (node.parentId && !parent) throw new Error('找不到图形所属的系统边界')
    const value = parent ? depth(parent) + 1 : 0
    visiting.delete(node.id)
    depths.set(node.id, value)
    return value
  }
  nodes.forEach(depth)
  return [
    ...nodes.filter((n) => n.kind === 'swimlaneGroup'),
    ...nodes.filter((n) => isGroupingFrame(n.kind)),
    ...nodes.filter((n) => n.kind === 'fragment'),
    ...nodes.filter((n) => n.kind === 'lifeline'),
    ...nodes
      .filter((n) => n.kind === 'boundary' || (!isGroupingFrame(n.kind) && isNestedContainer(n.kind)))
      .toSorted((a, b) => depth(a) - depth(b)),
    ...nodes.filter(
      (n) =>
        !isContainer(n) &&
        !isGroupingFrame(n.kind) &&
        n.kind !== 'fragment' &&
        n.kind !== 'lifeline' &&
        n.kind !== 'freehand' && n.kind !== 'vectorPath',
    ),
    ...nodes.filter((n) => n.kind === 'vectorPath'),
    ...nodes.filter((n) => n.kind === 'freehand'),
  ]
}
