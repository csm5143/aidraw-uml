import svgpath from 'svgpath'
import { z } from 'zod'

const color = z.string().regex(/^#[0-9a-f]{6}$/i)
const alpha = z.number().min(0).max(1)
const pct = z.number().min(0).max(100)
const delta = z.number().min(-48).max(48)
export const vectorEffects = z
  .object({
    gradient: z.tuple([z.enum(['linear', 'radial']), color, z.number().min(-360).max(360), alpha]),
    shade: z.tuple([color, delta, delta, alpha]),
    pattern: z.tuple([
      color,
      z.number().int().min(2).max(64),
      z.number().min(1).max(40),
      z.number().min(0.5).max(16),
    ]),
    bend: z.tuple([pct, pct, delta, delta, z.number().min(1).max(100)]),
  })
  .partial()
  .strict()
export type VectorEffects = z.infer<typeof vectorEffects>
type Point = { x: number; y: number }
const round = (v: number) => Math.round(v * 1000) / 1000
const pos = (p: Point) => round(p.x) + ' ' + round(p.y)
const mix = (a: Point, b: Point, t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })

// Convert to cubics so a local deformation can split long curves without
// flattening the unaffected parts. Move commands never count toward length.
type Curve = { p: Point; a: Point; b: Point; q: Point; start: boolean; close: boolean }
function curves(d: string) {
  const list: Curve[] = []
  let first = { x: 0, y: 0 },
    start = true
  svgpath(d)
    .abs()
    .unshort()
    .unarc()
    .iterate((segment, _, x, y) => {
      const op = segment[0],
        v = segment.slice(1) as number[]
      if (op === 'M') {
        first = { x: v[0], y: v[1] }
        start = true
        return
      }
      const p = { x, y },
        close = op === 'Z'
      const q = close
        ? first
        : op === 'V'
          ? { x, y: v[0] }
          : op === 'H'
            ? { x: v[0], y }
            : { x: v.at(-2)!, y: v.at(-1)! }
      const c = { x: v[0], y: v[1] }
      const a = op === 'C' ? c : mix(p, op === 'Q' ? c : q, op === 'Q' ? 2 / 3 : 1 / 3)
      const b = op === 'C' ? { x: v[2], y: v[3] } : mix(q, op === 'Q' ? c : p, op === 'Q' ? 2 / 3 : 1 / 3)
      list.push({ p, a, b, q, start, close })
      start = false
    })
  return list
}
function split({ p, a, b, q, start, close }: Curve): [Curve, Curve] {
  const l = mix(p, a, 0.5),
    m = mix(a, b, 0.5),
    r = mix(b, q, 0.5)
  const u = mix(l, m, 0.5),
    v = mix(m, r, 0.5),
    h = mix(u, v, 0.5)
  return [
    { p, a: l, b: u, q: h, start, close: false },
    { p: h, a: v, b: r, q, start: false, close },
  ]
}
export function bendPath(d: string, bend: VectorEffects['bend']) {
  if (!bend || (!bend[2] && !bend[3])) return d
  const parts = curves(d)
  if (!parts.length) return d
  let left = Infinity,
    right = -Infinity,
    top = Infinity,
    bottom = -Infinity
  for (const seg of parts)
    for (const p of [seg.p, seg.a, seg.b, seg.q]) {
      left = Math.min(left, p.x)
      right = Math.max(right, p.x)
      top = Math.min(top, p.y)
      bottom = Math.max(bottom, p.y)
    }
  const [u, v, dx, dy, size] = bend
  const cx = left + ((right - left) * u) / 100,
    cy = top + ((bottom - top) * v) / 100
  const radius = Math.max(1, (Math.max(right - left, bottom - top) * size) / 100)
  function warp(p: Point) {
    const k = Math.max(0, 1 - ((p.x - cx) ** 2 + (p.y - cy) ** 2) / (radius * radius)) ** 3
    return pos({ x: p.x + k * dx, y: p.y + k * dy })
  }
  let budget = 1024
  function draw(seg: Curve, depth: number): string {
    const { p, a, b, q, start, close } = seg
    const pts = [p, a, b, q]
    const near =
      !pts.every((t) => t.x < cx - radius) &&
      !pts.every((t) => t.x > cx + radius) &&
      !pts.every((t) => t.y < cy - radius) &&
      !pts.every((t) => t.y > cy + radius)
    if (near && depth < 7 && budget > 0 && pts.some((t) => Math.hypot(t.x - p.x, t.y - p.y) > radius / 3)) {
      budget--
      const [l, r] = split(seg)
      return draw(l, depth + 1) + draw(r, depth + 1)
    }
    return (start ? 'M' + warp(p) : '') + 'C' + warp(a) + ' ' + warp(b) + ' ' + warp(q) + (close ? 'Z' : '')
  }
  return parts.map((c) => draw(c, 0)).join('')
}

export function stamps(d: string, pattern: VectorEffects['pattern']) {
  if (!pattern) return ''
  const [, count, length, width] = pattern
  const steps: { p: Point; q: Point; end: number; span: number }[] = []
  let total = 0
  for (const { p, a, b, q } of curves(d)) {
    let last = p
    for (let j = 1; j <= 10; j++) {
      const t = j / 10,
        m = mix(a, b, t)
      const next = mix(mix(mix(p, a, t), m, t), mix(m, mix(b, q, t), t), t)
      const span = Math.hypot(next.x - last.x, next.y - last.y)
      if (span > 0.0001) steps.push({ p: last, q: next, end: (total += span), span })
      last = next
    }
  }
  if (!total) return ''
  const half = Math.min(length / 2, (total / count) * 0.46)
  let index = 0
  return Array.from({ length: count }, (_, i) => {
    const s = ((i + 0.5) * total) / count
    while (index < steps.length - 1 && steps[index].end < s) index++
    const { p, q, end, span } = steps[index],
      c = mix(p, q, 1 - (end - s) / span)
    const x = (q.x - p.x) / span,
      y = (q.y - p.y) / span
    const at = (t: number, n: number) => pos({ x: c.x + x * t - y * n, y: c.y + y * t + x * n })
    return (
      'M' +
      at(-half, 0) +
      'Q' +
      at(0, width) +
      ' ' +
      at(half, 0) +
      'Q' +
      at(0, -width) +
      ' ' +
      at(-half, 0) +
      'Z'
    )
  }).join('')
}

export function gradientAxis(angle: number) {
  const a = (angle * Math.PI) / 180,
    x = Math.cos(a),
    y = Math.sin(a),
    r = 0.5 * (Math.abs(x) + Math.abs(y))
  return { x1: round(0.5 - r * x), y1: round(0.5 - r * y), x2: round(0.5 + r * x), y2: round(0.5 + r * y) }
}
export function shadePath(d: string, shade: NonNullable<VectorEffects['shade']>) {
  // Paint the difference inside the original outline, with the displaced
  // silhouette acting as a hole. Positive Y casts shade along the lower rim.
  let l = Infinity,
    r = -Infinity,
    t = Infinity,
    b = -Infinity
  for (const seg of curves(d))
    for (const p of [seg.p, seg.a, seg.b, seg.q]) {
      l = Math.min(l, p.x)
      r = Math.max(r, p.x)
      t = Math.min(t, p.y)
      b = Math.max(b, p.y)
    }
  if (!Number.isFinite(l + r + t + b)) return ''
  return (
    'M' +
    (l - 1) +
    ' ' +
    (t - 1) +
    'H' +
    (r + 1) +
    'V' +
    (b + 1) +
    'H' +
    (l - 1) +
    'Z' +
    svgpath(d).translate(-shade[1], -shade[2]).abs().round(4).toString()
  )
}
type Attrs = Record<string, string | number>
export type EffectElement = { tagName: string; attrs: Attrs; children?: EffectElement[] }
export function effectTree(attrs: Attrs, fx: VectorEffects, id: string): EffectElement {
  const { transform, opacity = 1, ...paint } = attrs
  const d = bendPath(String(paint.d), fx.bend)
  const children: EffectElement[] = [],
    defs: EffectElement[] = []
  const filled = paint.fill !== 'none'
  let fill = paint.fill
  if (fx.gradient && filled) {
    const [type, end, angle, alpha] = fx.gradient
    const axis = type === 'linear' ? gradientAxis(angle) : { cx: 0.5, cy: 0.5, r: 0.65 }
    defs.push({
      tagName: type + 'Gradient',
      attrs: { id: id + 'g', ...axis },
      children: [
        { tagName: 'stop', attrs: { offset: 0, stopColor: filled ? fill : paint.stroke } },
        { tagName: 'stop', attrs: { offset: 1, stopColor: end, stopOpacity: alpha } },
      ],
    })
    fill = 'url(#' + id + 'g)'
  }
  const overlays: EffectElement[] = []
  if (filled && fx.shade) {
    overlays.push({
      tagName: 'path',
      attrs: { d: shadePath(d, fx.shade), fillRule: 'evenodd', fill: fx.shade[0], opacity: fx.shade[3] },
    })
  }
  if (fx.pattern) overlays.push({ tagName: 'path', attrs: { d: stamps(d, fx.pattern), fill: fx.pattern[0] } })
  if (overlays.length && filled)
    defs.push({
      tagName: 'clipPath',
      attrs: { id: id + 'c' },
      children: [{ tagName: 'path', attrs: { d, clipRule: paint.fillRule ?? 'nonzero' } }],
    })
  if (defs.length) children.push({ tagName: 'defs', attrs: {}, children: defs })
  children.push({ tagName: 'path', attrs: { ...paint, d, fill } })
  if (overlays.length)
    children.push({
      tagName: 'g',
      attrs: { ...(filled ? { clipPath: 'url(#' + id + 'c)' } : {}), pointerEvents: 'none', stroke: 'none' },
      children: overlays,
    })
  // Keep the source of a non-destructive edit for reimport of our SVG.
  return {
    tagName: 'g',
    attrs: {
      ...(transform ? { transform } : {}),
      opacity,
      'data-aidraw-effects': JSON.stringify(fx),
      'data-aidraw-fill': paint.fill,
      ...(fx.bend ? { 'data-aidraw-d': paint.d } : {}),
    },
    children,
  }
}
export function effectSvg(el: EffectElement): string {
  const attrs = Object.entries(el.attrs)
    .map(
      ([k, v]) =>
        k.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()) +
        '="' +
        String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;') +
        '"',
    )
    .join(' ')
  return (
    '<' +
    el.tagName +
    ' ' +
    attrs +
    '>' +
    (el.children ?? []).map(effectSvg).join('') +
    '</' +
    el.tagName +
    '>'
  )
}
