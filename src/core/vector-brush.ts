// Full widths are in canvas units. The same outline is used for live ink,
// saved strokes and the agent's filled paths.
export const brushKinds = ['spline', 'taper', 'ribbon', 'leaf', 'drop', 'crescent'] as const
export type BrushKind = (typeof brushKinds)[number]
export const brushLimit = 96
type XY = { x: number; y: number }
export type BrushPoint = XY & { width: number }

const distance = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.y - b.y)
const fmt = (p: XY) => Math.round(p.x * 100) / 100 + ' ' + Math.round(p.y * 100) / 100
const offset = (a: XY, b: XY, k: number) => ({ x: a.x + b.x * k, y: a.y + b.y * k })
function direction(a: XY, b: XY) {
  const len = distance(a, b)
  return len < 0.0001 ? { x: 1, y: 0 } : { x: (b.x - a.x) / len, y: (b.y - a.y) / len }
}
function profile(kind: BrushKind, t: number) {
  if (kind === 'leaf') return Math.sin(Math.PI * t) ** 0.82 * (1.12 - 0.24 * t)
  if (kind === 'drop') return Math.sqrt(1 - t * t) * (1 - t ** 1.4)
  if (kind === 'taper') return (1 - t) ** 0.92
  if (kind === 'ribbon') return 0.86 + 0.14 * Math.cos(2 * Math.PI * t)
  return 1
}

// Interpolate a smooth centerline through short control-point lists. Resample
// densely recorded gestures by distance so width does not depend on event rate.
function samples(points: BrushPoint[], steps: number) {
  const lengths = [0]
  for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + distance(points[i - 1], points[i]))
  const length = lengths.at(-1)!
  if (length < 0.01) return [points[0]]
  let i = 0
  const curve = Array.from({ length: steps + 1 }, (_, j) => {
    const s = (length * j) / steps
    while (i < points.length - 2 && lengths[i + 1] < s) i++
    const a = points[i],
      b = points[i + 1]
    const t = (s - lengths[i]) / (lengths[i + 1] - lengths[i])
    const p = points[Math.max(0, i - 1)],
      q = points[Math.min(i + 2, points.length - 1)]
    const before = direction(p, b),
      after = direction(a, q)
    const span = lengths[i + 1] - lengths[i]
    const axis = (k: 'x' | 'y') =>
      a[k] + (b[k] - a[k]) * t * t * (3 - 2 * t) + span * t * (1 - t) * ((1 - t) * before[k] - t * after[k])
    return { x: axis('x'), y: axis('y'), width: a.width + (b.width - a.width) * t }
  })
  if (points.length <= steps) return curve
  return curve.map((p, j) => {
    if (!j || j === steps) return p
    const smooth = (k: keyof BrushPoint) => (curve[j - 1][k] + p[k] * 2 + curve[j + 1][k]) / 4
    return { x: smooth('x'), y: smooth('y'), width: smooth('width') }
  })
}

function edge(points: XY[]) {
  let d = ''
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i],
      p = points[Math.max(0, i - 2)],
      q = points[Math.min(i + 1, points.length - 1)]
    const k = distance(a, b) / 3
    const first = offset(a, direction(p, b), k),
      last = offset(b, direction(a, q), -k)
    d += 'C' + fmt(first) + ' ' + fmt(last) + ' ' + fmt(b)
  }
  return d
}

// Drag between the horns. Two semicircular Bezier arcs share their ends,
// so the cutout remains transparent on patterned and multicoloured artwork.
function crescent(a: BrushPoint, b: BrushPoint, width: number) {
  const radius = distance(a, b) / 2
  const tangent = direction(a, b)
  const normal = { x: -tangent.y, y: tangent.x }
  const center = offset(a, tangent, radius)
  function arc(from: XY, to: XY, depth: number, sign: number) {
    const mid = offset(center, normal, depth)
    const k = 0.55228475
    const h = radius * k * sign
    return (
      'C' +
      fmt(offset(from, normal, k * depth)) +
      ' ' +
      fmt(offset(mid, tangent, -h)) +
      ' ' +
      fmt(mid) +
      'C' +
      fmt(offset(mid, tangent, h)) +
      ' ' +
      fmt(offset(to, normal, k * depth)) +
      ' ' +
      fmt(to)
    )
  }
  return 'M' + fmt(a) + arc(a, b, radius, 1) + arc(b, a, radius - Math.min(width, radius * 1.85), -1) + 'Z'
}

export function brushOutline(kind: BrushKind, input: BrushPoint[]) {
  const points: BrushPoint[] = []
  for (const p of input) {
    if (![p.x, p.y, p.width].every(Number.isFinite) || p.width < 0) throw Error('无效的笔刷参数')
    if (!points.length || distance(points.at(-1)!, p) > 0.001) points.push(p)
    else points[points.length - 1] = p
  }
  if (!points.length || !points.some((p) => p.width > 0)) throw Error('笔刷需要有效宽度')
  const curve = samples(points, Math.min(128, Math.max(8, points.length * 2)))
  if (curve.length === 1) {
    const { x, y, width } = curve[0],
      r = width / 2
    return (
      'M' +
      fmt({ x: x - r, y }) +
      'a' +
      r +
      ' ' +
      r +
      ' 0 1 0 ' +
      width +
      ' 0a' +
      r +
      ' ' +
      r +
      ' 0 1 0 ' +
      -width +
      ' 0Z'
    )
  }
  if (kind === 'crescent' && distance(points[0], points.at(-1)!) > 0.1)
    return crescent(points[0], points.at(-1)!, Math.max(...points.map((p) => p.width)))
  const left: XY[] = [],
    right: XY[] = [],
    radii: number[] = []
  const end = curve.length - 1
  curve.forEach((p, i) => {
    const prev = curve[Math.max(0, i - 1)],
      next = curve[Math.min(end, i + 1)]
    const tangent = direction(prev, next)
    const n = { x: -tangent.y, y: tangent.x }
    let r = (p.width * profile(kind, i / end)) / 2
    // Limit the offset on tight bends before the inner edge folds over.
    if (i && i < end) {
      const a = direction(prev, p),
        b = direction(p, next)
      const turn = Math.abs(a.x * b.y - a.y * b.x)
      if (turn > 0.01) r = Math.min(r, (0.45 * distance(prev, next)) / turn)
    }
    radii.push(r)
    left.push(offset(p, n, r))
    right.push(offset(p, n, -r))
  })
  const cap = (i: number, to: XY) => {
    const r = Math.round(radii[i] * 100) / 100
    if (!r || kind === 'ribbon') return 'L' + fmt(to)
    return 'A' + r + ' ' + r + ' 0 0 0 ' + fmt(to)
  }
  return (
    'M' + fmt(left[0]) + edge(left) + cap(end, right[end]) + edge(right.reverse()) + cap(0, left[0]) + 'Z'
  )
}
