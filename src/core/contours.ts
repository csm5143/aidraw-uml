import type { Anchor, DiagramNode, Point } from './model'
import { commonPolygonAnchor, isCommonShape } from './common-shapes'
import { DEPLOY_DEPTH, isDeploymentTarget } from './deployment'
import { packageTabHeight, packageTabWidth } from './package-notation'
import { isDfdBubble, isParallelDfdStore } from './dfd'

type ContourNode = Pick<DiagramNode, 'kind' | 'width' | 'height'> &
  Partial<Pick<DiagramNode, 'label' | 'style' | 'dfdNotation'>>

const ovalKinds = [
  'usecase',
  'ellipse',
  'circle',
  'flowConnector',
  'initial',
  'activityFinal',
  'flowFinal',
  'stateInitial',
  'stateFinal',
  'erAttribute',
]
const directions: Record<string, Point> = {
  top: { x: 0.5, y: 0 },
  'top-right': { x: 1, y: 0 },
  right: { x: 1, y: 0.5 },
  'bottom-right': { x: 1, y: 1 },
  bottom: { x: 0.5, y: 1 },
  'bottom-left': { x: 0, y: 1 },
  left: { x: 0, y: 0.5 },
  'top-left': { x: 0, y: 0 },
}

export function connectionPortIds(kind: DiagramNode['kind']) {
  if (kind === 'actor')
    return ['top', 'top-right', 'right', 'joint', 'hip', 'bottom-right', 'bottom', 'left', 'top-left']
  if (kind === 'lifeline') return ['top', 'right', 'bottom', 'left']
  return Object.keys(directions)
}

// Geometry shared by the visible actor strokes and connection endpoints.
export function actorGeometry(node: Pick<DiagramNode, 'width' | 'height'>) {
  const x = node.width / 2,
    joint = node.height * 0.42,
    hip = node.height * 0.59,
    foot = node.height - 28
  const segments: [Point, Point][] = [
    [
      { x, y: 22 },
      { x, y: hip },
    ],
    [
      { x: x - 22, y: joint },
      { x: x + 22, y: joint },
    ],
    [
      { x, y: hip },
      { x: x - 20, y: foot },
    ],
    [
      { x, y: hip },
      { x: x + 20, y: foot },
    ],
  ]
  return {
    x,
    headY: 13,
    radius: 9,
    joint,
    hip,
    foot,
    segments,
    path: segments.map(([a, b]) => `M ${a.x} ${a.y} L ${b.x} ${b.y}`).join(' '),
  }
}
function closestOnSegment(p: Point, a: Point, b: Point): Point {
  const dx = b.x - a.x,
    dy = b.y - a.y,
    length = dx * dx + dy * dy
  const t = length ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length)) : 0
  return { x: a.x + t * dx, y: a.y + t * dy }
}
// Stored anchors keep their v2/v3/v4 normalized envelope meaning. Render them
// on actual ink; never rewrite a user's anchor or manual vertices to fix display.
export function contourPoint(node: ContourNode, anchor: Point): Point {
  const w = node.width,
    h = node.height,
    p = { x: anchor.x * w, y: anchor.y * h }
  if (node.kind === 'actor') {
    const g = actorGeometry(node),
      dx = p.x - g.x,
      dy = p.y - g.headY,
      length = Math.hypot(dx, dy)
    const candidates = [
      length
        ? { x: g.x + (g.radius * dx) / length, y: g.headY + (g.radius * dy) / length }
        : { x: g.x, y: g.headY - g.radius },
      ...g.segments.map(([a, b]) => closestOnSegment(p, a, b)),
    ]
    return candidates.reduce((a, b) =>
      Math.hypot(a.x - p.x, a.y - p.y) <= Math.hypot(b.x - p.x, b.y - p.y) ? a : b,
    )
  }
  if (ovalKinds.includes(node.kind) || isDfdBubble(node)) {
    const dx = anchor.x - 0.5,
      dy = anchor.y - 0.5,
      length = Math.hypot(dx, dy) || 0.5,
      inset = ['usecase', 'ellipse', 'circle', 'flowConnector', 'erAttribute'].includes(node.kind) || isDfdBubble(node) ? 0 : 1
    return { x: w / 2 + ((w / 2 - inset) * dx) / length, y: h / 2 + ((h / 2 - inset) * dy) / length }
  }
  if (node.kind === 'lifeline') return { x: w / 2, y: Math.max(60, Math.min(h, p.y)) }
  if (isParallelDfdStore(node))
    return { x: p.x, y: p.y < h / 2 ? 0 : h }
  if (node.kind === 'erRelationship') {
    const dx = anchor.x - 0.5, dy = anchor.y - 0.5
    const sum = Math.abs(dx) + Math.abs(dy)
    return sum ? { x: w * (0.5 + dx / (2 * sum)), y: h * (0.5 + dy / (2 * sum)) } : { x: w, y: h / 2 }
  }
  if (node.kind === 'package' && p.x > packageTabWidth(w) && p.y < packageTabHeight(node))
    return { x: p.x, y: packageTabHeight(node) }
  if (isDeploymentTarget(node.kind)) {
    if (p.x < DEPLOY_DEPTH && p.y < DEPLOY_DEPTH)
      return closestOnSegment(p, { x: 0, y: DEPLOY_DEPTH }, { x: DEPLOY_DEPTH, y: 0 })
    if (p.x > w - DEPLOY_DEPTH && p.y > h - DEPLOY_DEPTH)
      return closestOnSegment(p, { x: w, y: h - DEPLOY_DEPTH }, { x: w - DEPLOY_DEPTH, y: h })
    return p
  }
  if (isCommonShape(node.kind)) {
    const polygonPoint = commonPolygonAnchor(node.kind, anchor, w, h)
    if (polygonPoint) return polygonPoint
  }
  const radius =
    node.kind === 'action'
      ? 16
      : node.kind === 'state' || node.kind === 'roundedRectangle' || node.kind === 'dfdProcess'
        ? 12
        : ['terminator', 'flowStart', 'flowEnd'].includes(node.kind)
          ? Math.min(w, h) / 2
          : ['fork', 'join'].includes(node.kind)
            ? 2
            : 0
  const r = Math.min(radius, w / 2, h / 2)
  if (r && (p.x < r || p.x > w - r) && (p.y < r || p.y > h - r)) {
    const cx = p.x < r ? r : w - r,
      cy = p.y < r ? r : h - r,
      dx = p.x - w / 2,
      dy = p.y - h / 2,
      ox = w / 2 - cx,
      oy = h / 2 - cy
    const a = dx * dx + dy * dy,
      b = 2 * (dx * ox + dy * oy),
      c = ox * ox + oy * oy - r * r
    const t = (-b + Math.sqrt(Math.max(0, b * b - 4 * a * c))) / (2 * a)
    return { x: w / 2 + t * dx, y: h / 2 + t * dy }
  }
  return p
}
export function portAnchor(
  node: ContourNode,
  side: string,
): Anchor & Point {
  const fixed = (point: Point) => ({ mode: 'fixed' as const, x: point.x, y: point.y })
  const id = side === 'launch' ? 'right' : side
  if (node.kind === 'lifeline') {
    const ratio = id === 'top' ? 0 : id === 'right' ? 0.33 : id === 'left' ? 0.66 : 1
    return fixed({ x: 0.5, y: (60 + (node.height - 60) * ratio) / node.height })
  }
  if (node.kind === 'actor') {
    const g = actorGeometry(node)
    const points: Record<string, Point> = {
      top: { x: g.x, y: g.headY - g.radius },
      'top-left': { x: g.x - g.radius, y: g.headY },
      'top-right': { x: g.x + g.radius, y: g.headY },
      left: g.segments[1][0],
      right: g.segments[1][1],
      joint: { x: g.x, y: g.joint },
      hip: { x: g.x, y: g.hip },
      bottom: g.segments[2][1],
      'bottom-right': g.segments[3][1],
    }
    const point = points[id] ?? points.right
    return fixed({ x: point.x / node.width, y: point.y / node.height })
  }
  const { x, y } = directions[id] ?? directions.right
  if (x === 0.5 || y === 0.5) return fixed({ x, y })
  if (node.kind === 'fork' || node.kind === 'join')
    return node.width >= node.height ? fixed({ x: 0.25 + x / 2, y }) : fixed({ x, y: 0.25 + y / 2 })
  const diagonal = ovalKinds.includes(node.kind) || isDfdBubble(node)
    ? Math.SQRT1_2
    : ['decision', 'merge', 'choice', 'flowDiamond'].includes(node.kind)
      ? 0.5
      : 1
  return fixed({ x: 0.5 + (x - 0.5) * diagonal, y: 0.5 + (y - 0.5) * diagonal })
}

export function portPoint(node: ContourNode, side: string): Point {
  return contourPoint(node, portAnchor(node, side))
}
