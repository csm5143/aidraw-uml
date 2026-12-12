import { z } from 'zod'
import { artLayer, type FreeArt } from '../src/generation/free-art'
import { extendContour } from './free-art-view'

type Layer = FreeArt['layers'][number]
const coordinate = z.number().min(-128).max(768)
const stroke = z
  .tuple([
    coordinate,
    coordinate,
    coordinate,
    coordinate,
    coordinate,
    coordinate,
    z.number().min(0.5).max(96),
  ])
  .refine(
    ([x, y, m, n, u, v]) =>
      Math.min(Math.hypot(m - x, n - y), Math.hypot(u - m, v - n), Math.hypot(u - x, v - y)) >= 1,
  )
const strokes = z.preprocess(
  (value) => (Array.isArray(value) && typeof value[0] === 'number' ? [value] : value),
  z.array(stroke).min(1).max(10),
)
type Sweeps = z.infer<typeof strokes>

// A sweep passes through the requested waist. Its two sides share a
// tangent there. Clamp the width on short curves to avoid folded lobes.
function outline([x, y, m, n, u, v, w]: Sweeps[number], left: number, right: number) {
  const span = Math.hypot(u - x, v - y)
  const dx = (u - x) / span,
    dy = (v - y) / span
  const length = Math.min(Math.hypot(m - x, n - y), Math.hypot(u - m, v - n))
  const reach = Math.min(length * 0.48, span * 0.26)
  const width = Math.min(w, length * 1.25)
  const point = (a: number, b: number) => +a.toFixed(2) + ' ' + +b.toFixed(2)
  function side(t: number, k: number) {
    const a = m - dy * width * k,
      b = n + dx * width * k
    return (
      'Q' +
      point(a - dx * reach * t, b - dy * reach * t) +
      ' ' +
      point(a, b) +
      'T' +
      (t > 0 ? point(u, v) : point(x, y))
    )
  }
  return 'M' + point(x, y) + side(1, left) + side(-1, right) + 'Z'
}

export function flowPath(input: unknown) {
  return strokes
    .parse(input)
    .map((s) => outline(s, -0.5, 0.5))
    .join('')
}

export const formEntry = z.tuple([z.number().int().positive(), z.enum(['grow', 'fold']), strokes])

// Only attached, local additions can change the outer silhouette. Subsequent
// shading uses the updated contour, so it cannot spill past an extended tip.
export function growForm(layer: Layer, rows: Sweeps) {
  if (layer.effects?.bend || layer.fill === 'none') return
  const d = extendContour(
    layer,
    rows.map((row) => outline(row, -0.5, 0.5)),
  )
  if (!d) return
  const next = artLayer.safeParse({ ...layer, d })
  if (next.success) return next.data
}

// A pair of tapered faces on opposite sides of the same curve. Keep the
// light on the upper left even if a line is specified in reverse order.
export function foldDetails(id: number, layer: Layer, rows: Sweeps) {
  const tint = (to: number, amount: number) =>
    '#' +
    layer.fill
      .slice(1)
      .match(/../g)!
      .map((c) =>
        Math.round(parseInt(c, 16) * (1 - amount) + to * amount)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  const shadow: string[] = [],
    light: string[] = []
  for (const row of rows) {
    const [x, y, , , u, v] = row
    const direction = (u - x) * 1.35 - (v - y)
    const k = direction > 0 || (direction === 0 && u > x) ? 1 : -1
    shadow.push(outline(row, 0, k * 0.64))
    light.push(outline(row, -k * 0.32, 0))
  }
  const label = layer.name.slice(0, 40)
  return [
    [id, label + '·暗部', tint(0, 0.53), shadow.join(''), 0.67],
    [id, label + '·亮部', tint(255, 0.72), light.join(''), 0.68],
  ]
}

export const flowGuide =
  '曲笔组用 ["flow","部位名","#RRGGBB",[[起x,起y,弧中x,弧中y,尖端x,尖端y,中宽],...]]，1–10笔合成一层，两头收尖，经过弧中，宽1–96。'
