import { z } from 'zod'
import { validateDiagram, type Diagram } from '../core/model'
import { describeChanges, type LocalCandidate } from './ai-local-edit'
import type { VectorMap } from './vector-regions'

export const MAX_VECTOR_REGIONS = 36
const png = z
  .string()
  .max(3_000_000)
  .regex(/^iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/)
const hex = z.string().regex(/^#[0-9a-f]{6}$/i)
const percent = z.number().int().min(0).max(100)
export const vectorViewSchema = z
  .object({
    image: png,
    sheet: png,
    areas: z
      .array(
        z
          .object({
            color: hex,
            box: z.tuple([percent, percent, percent, percent]),
          })
          .strict(),
      )
      .min(1)
      .max(MAX_VECTOR_REGIONS),
  })
  .strict()
export type VectorView = z.infer<typeof vectorViewSchema>

export function rgb(hex: string) {
  return hex
    .slice(1)
    .match(/../g)!
    .map((v) => parseInt(v, 16))
}

export function colorDistance(a: string, b: string) {
  const other = rgb(b)
  return Math.hypot(...rgb(a).map((v, i) => v - other[i]))
}

// When a model only picks one half of a matching pair, leave the pair alone.
// A directional instruction or explicit selection takes precedence.
export function consistentRegions(view: VectorView, ids: number[], prompt: string) {
  if (/左|右|单侧|一边|其中|选中|选区|left|right|selected/iu.test(prompt)) return ids
  return ids.filter((id) => {
    const {
      color,
      box: [l, t, r, b],
    } = view.areas[id - 1]
    const x = (l + r) / 2,
      y = (t + b) / 2
    return !view.areas.some(({ color: other, box: [a, c, d, e] }, index) => {
      if (ids.includes(index + 1)) return false
      const opposite = (a + d) / 2
      return (
        Math.abs(x - opposite) > 20 &&
        Math.abs(x + opposite - 100) < 12 &&
        Math.abs(y - (c + e) / 2) < 7 &&
        Math.abs(d - a - (r - l)) < 8 &&
        colorDistance(color, other) < 6
      )
    })
  })
}

const hues: Record<string, number> = { 红: 0, 橙: 30, 黄: 56, 绿: 125, 青: 180, 蓝: 220, 紫: 275, 粉: 334 }
const colorTransition = /改成|改为|换成|换为|涂成|染成|调成|变成|变为|换到|设置为|\bto\b/iu

// Only resolve a single unqualified destination. Leave descriptions such as
// “带一点灰的粉色” to the model, and never use a color from the source clause.
const targetSwatches = new Map([
  ['红', '#e34646'],
  ['橙', '#ff9933'],
  ['黄', '#ffda44'],
  ['绿', '#43ae65'],
  ['青', '#40cece'],
  ['蓝', '#4485e0'],
  ['紫', '#a279da'],
  ['粉', '#ffb6c1'],
  ['粉红', '#ffb6c1'],
  ['棕', '#996644'],
  ['黑', '#000000'],
  ['白', '#ffffff'],
  ['灰', '#808080'],
  ['金', '#e8be49'],
  ['银', '#c0c0c0'],
])

function requestedFill(prompt: string) {
  const clauses = prompt.split(colorTransition)
  if (clauses.length !== 2) return
  const target = clauses[1].split(/[，。！？；,;!\n]/u, 1)[0].trim()
  if (hex.safeParse(target).success) return target.toLowerCase()
  return targetSwatches.get(target.replace(/色$/u, ''))
}

export function sourcePalette(prompt: string) {
  const [before, after] = prompt.split(colorTransition, 2)
  if (!after) return
  const match = /([浅深淡亮暗]?)([红橙黄绿青蓝紫粉])色/u.exec(before)
  if (!match || /[、与和及或]|除了/u.test(before)) return
  const hue = hues[match[2]]
  return (color: number[]) => {
    const [r, g, b] = color
    const hi = Math.max(...color),
      lo = Math.min(...color),
      delta = hi - lo
    if (delta < (/[浅淡]/u.test(match[1]) ? 22 : 46) || (hi < 125 && !/[深暗]/u.test(match[1]))) return false
    const angle = 60 * (hi === r ? (g - b) / delta : hi === g ? 2 + (b - r) / delta : 4 + (r - g) / delta)
    return Math.abs(((angle - hue + 540) % 360) - 180) <= (match[2] === '绿' ? 40 : 28)
  }
}

const fillOperation = z
  .object({
    type: z.literal('vectorFill'),
    subject: z.string().trim().min(1).max(60),
    regions: z.array(z.number().int().min(1).max(MAX_VECTOR_REGIONS)).min(1).max(MAX_VECTOR_REGIONS),
    color: hex,
  })
  .strict()
export function readVectorFill(raw: unknown, count: number, prompt = '') {
  const [op] = z.tuple([fillOperation]).parse(raw)
  if (op.regions.some((index) => index > count) || new Set(op.regions).size !== op.regions.length)
    throw Error('换色区域编号无效，请核对编号。')
  return { ...op, color: requestedFill(prompt) ?? op.color }
}

export function wantsVectorFill(prompt: string) {
  const command = prompt.trim().replace(/角色/gu, '人物')
  if (
    /^(?:请问|如何|怎么|能否解释)|^[^，。；,;]*?(?:先别|先不|不要|不用|禁止)(?:修改|换|改|调整|上色)|只(?:分析|解释|看看)/u.test(
      command,
    )
  )
    return false
  return (
    /换色|改色|涂色|上色|染色|改成|变成|改为|换成|换为|调成|换到|变为|填充|涂成|改一下|改下|调整|修改|染成|recolou?r|change|paint/iu.test(
      command,
    ) &&
    /色|粉|红|蓝|绿|紫|橙|黄|棕|金|银|灰|黑|白|#[a-f\d]{6}|colou?r|pink|red|blue|green|yellow|purple|orange|black|white/iu.test(
      command,
    )
  )
}

// Map the main fill to the requested color, interpolating its shadows toward
// black and highlights toward white. Keep the original alpha and stroke.
function tone(source: string, reference: string, target: string) {
  const light = (hex: string) => {
    const [r, g, b] = rgb(hex)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const value = light(source),
    middle = light(reference)
  return (
    '#' +
    rgb(target)
      .map((c) => {
        const n =
          value === middle
            ? c
            : value < middle
              ? (c * value) / middle
              : c + ((255 - c) * (value - middle)) / (255 - middle)
        return Math.round(n).toString(16).padStart(2, '0')
      })
      .join('')
  )
}

export function vectorCandidate(doc: Diagram, map: VectorMap, raw: unknown, base = doc): LocalCandidate {
  const op = readVectorFill(raw, map.regions.length)
  const regions = op.regions.map((n) => map.regions[n - 1])
  const ids = new Set(regions.flatMap((r) => r.ids))
  const reference = map.regions[Math.min(...op.regions) - 1].color
  const nodes = doc.nodes.map((node) => {
    if (!ids.delete(node.id)) return node
    if (!node.vectorPath || node.style.fillVisible === false || !node.vectorPath.fillOpacity)
      throw Error('所选区域不包含有效的路径填色。')
    return { ...node, style: { ...node.style, fill: tone(node.style.fill, reference, op.color) } }
  })
  if (ids.size) throw Error('矢量图元已变化，请重新选择区域。')
  const document = validateDiagram({ ...doc, nodes })
  return { document, changes: describeChanges(base, document), warnings: [] }
}
