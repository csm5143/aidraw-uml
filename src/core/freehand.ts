import { INK_WIDTH_LIMIT, makeNode, type DiagramNode, type Point } from './model'
import { brushOutline, type BrushKind } from './vector-brush'

export type InkPoint = Point & { pressure: number }
export type InkStyle = { width: number; brush: boolean; color?: string; kind?: BrushKind }

const rounded = (value: number) => Math.round(value * 1000) / 1000
const position = ({ x, y }: Point) => `${rounded(x)} ${rounded(y)}`
const midpoint = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })

export function centerline(points: Point[]) {
  const first = points[0]
  if (!first) return ''
  if (points.length === 1) return `M ${position(first)} l .001 0`
  return 'M ' + position(first) + smoothToEnd(points)
}

function smoothToEnd(points: Point[]) {
  const end = points.at(-1)!
  return (
    points
      .slice(1, -1)
      .map((point, i) => ` Q ${position(point)} ${position(midpoint(point, points[i + 2]))}`)
      .join('') + ` L ${position(end)}`
  )
}

export function inkPath(points: InkPoint[], width: number, brush: boolean, kind?: BrushKind) {
  if (kind && points.length)
    return {
      d: brushOutline(
        kind,
        points.map((p) => ({ x: p.x, y: p.y, width: width * (brush ? 0.4 + 1.2 * p.pressure : 1) })),
      ),
      filled: true,
    }
  const radius = (point: InkPoint) => width * (brush ? 0.2 + 0.6 * point.pressure : 0.5)
  if (!brush) return { d: centerline(points), filled: false }
  if (points.length === 1) {
    const point = points[0],
      r = rounded(radius(point))
    return {
      d: `M ${position({ x: point.x - r, y: point.y })} a ${r} ${r} 0 1 0 ${2 * r} 0 a ${r} ${r} 0 1 0 ${-2 * r} 0 Z`,
      filled: true,
    }
  }
  const left: Point[] = [],
    right: Point[] = []
  points.forEach((point, i) => {
    const a = points[Math.max(0, i - 1)],
      b = points[Math.min(points.length - 1, i + 1)]
    const dx = b.x - a.x,
      dy = b.y - a.y
    const length = Math.hypot(dx, dy)
    const r = radius(point)
    const offset = length > 0.001 ? { x: (-dy * r) / length, y: (dx * r) / length } : { x: 0, y: r }
    left.push({ x: point.x + offset.x, y: point.y + offset.y })
    right.push({ x: point.x - offset.x, y: point.y - offset.y })
  })
  right.reverse()
  const end = rounded(radius(points.at(-1)!)),
    start = rounded(radius(points[0]))
  return {
    d:
      centerline(left) +
      ` A ${end} ${end} 0 0 0 ${position(right[0])}` +
      smoothToEnd(right) +
      ` A ${start} ${start} 0 0 0 ${position(left[0])} Z`,
    filled: true,
  }
}

export function inkNodePoints(node: DiagramNode): InkPoint[] {
  return (node.ink?.points ?? []).map(({ x, y, pressure }) => ({
    x: x * node.width,
    y: y * node.height,
    pressure,
  }))
}

export function makeInkNode(points: InkPoint[], style: InkStyle): DiagramNode {
  const xs = points.map(({ x }) => x),
    ys = points.map(({ y }) => y)
  if (style.kind === 'crescent') {
    // The bow can extend far outside the recorded drag between its horns.
    const first = points[0],
      last = points.at(-1)!
    const r = Math.hypot(first.x - last.x, first.y - last.y) / 2
    const cx = (first.x + last.x) / 2,
      cy = (first.y + last.y) / 2
    xs.push(cx - r, cx + r)
    ys.push(cy - r, cy + r)
  }
  const left = Math.min(...xs),
    top = Math.min(...ys)
  const w = Math.max(...xs) - left,
    h = Math.max(...ys) - top
  const padding = style.kind ? Math.max(INK_WIDTH_LIMIT, style.width) : INK_WIDTH_LIMIT
  const width = Math.max(32, w + 2 * padding)
  const height = Math.max(24, h + 2 * padding)
  const x = left - (width - w) / 2,
    y = top - (height - h) / 2
  const node = makeNode('freehand', { x, y })
  return {
    ...node,
    width,
    height,
    style: {
      ...node.style,
      stroke: style.color ?? node.style.stroke,
      strokeWidth: Math.min(INK_WIDTH_LIMIT, style.width),
      fillVisible: false,
    },
    ink: {
      brush: style.brush,
      ...(style.kind ? { nib: { kind: style.kind, width: style.width } } : {}),
      autoColor: style.color === undefined,
      points: points.map((point) => ({
        x: Math.round(((point.x - x) / width) * 1e6) / 1e6,
        y: Math.round(((point.y - y) / height) * 1e6) / 1e6,
        pressure: point.pressure,
      })),
    },
  }
}
