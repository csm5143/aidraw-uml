import svgpath from 'svgpath'
import { z } from 'zod'
import { artLayer, brushGuide, effectGuide, readFreeArt, type FreeArt } from '../src/generation/free-art'
import { vectorEffects, type VectorEffects } from '../src/core/vector-effects'
import { clipDetail, localImprovement, observeArt } from './free-art-view'
import { foldDetails, formEntry, growForm } from './free-art-form'

export const detailInstructions = [
  '观察本次矢量底稿，按用户要求和造型方案精绘。优先修正看起来僵直的外形，再沿结构组织明暗。索引为编号 部位 左上右下 颜色，@x,y是该层露出的可画区域内一点。坐标640×640。保留已完成的风格、构图和线条，极简或扁平风格可省略光影。',
  '只输出 JSON {"forms":[[编号,"grow或fold",[[起x,起y,弧中x,弧中y,末x,末y,中宽],...]]],"details":[[编号,"名称","#RRGGBB","M...Q...Z",不透明度]],"effects":[[编号,效果对象]],"zoom":[[中心x,中心y,边长],[中心x,中心y,边长]]}。',
  'forms 选2–4个部位，每组2–5条有长短变化的弧形曲笔，两端收尖。grow 会把根部接入底色并延伸外剪影，适合侧发碎卷、参差枝梢、羽尖，从色块内部向外探出8–30，避开五官；fold 在层内自动裁出成对的亮暗切面，顺着发束、衣褶、鳍翼、山脊等走向画，宽6–24。例 [4,"fold",[[130,240,114,266,125,300,15],[140,244,128,265,135,285,8]]]。',
  'details 补4–8个独立色面、弧光、纹理或亮点，自动裁在对应可见填色层内，路径也可用椭圆[中心x,中心y,半径x,半径y]。统一光源，避免堆圆点或覆盖底色。' +
    brushGuide,
  'effects 选2–4个主体部位，渐变终点用邻近色且不透明。' + effectGuide,
  '注意嵌套格式，示例 "details":[[3,"亮纹","#FFD399",["leaf",8,[[153,281],[182,256],[201,255]]],0.8]],"effects":[[3,{"gradient":["linear","#92355E",90,1]}]]。',
  'zoom 选两处最需复核的结构或连接，边长96–208，避开空白。',
].join('\n')

const coord = z.number().min(0).max(640)
const response = z
  .object({
    zoom: z
      .array(z.tuple([coord, coord, z.number().positive()]))
      .max(2)
      .catch([]),
    details: z.array(z.unknown()).max(16).optional(),
    effects: z.array(z.unknown()).max(8).optional(),
    forms: z.array(z.unknown()).max(6).optional().catch([]),
  })
  .refine((p) => !!p.details || !!p.effects || !!p.forms)
const entry = z.array(z.unknown()).min(4).max(5)
const polygon = z
  .array(z.tuple([coord, coord]))
  .min(3)
  .max(60)
function detailPath(value: unknown) {
  if (!Array.isArray(value) || !Array.isArray(value[0])) return value
  const points = polygon.safeParse(value.length === 1 ? value[0] : value)
  return points.success ? 'M' + points.data.map((p) => p.join(' ')).join('L') + 'Z' : value
}
type Layer = FreeArt['layers'][number]
type View = ReturnType<typeof observeArt>

export function withAutoEffects(layer: Layer, fx: VectorEffects, prompt: string): Layer {
  const effects = { ...layer.effects, ...fx }
  // Avoid making opaque subjects translucent when adding highlights.
  const request = prompt.replace(/(?:背景透明|透明背景|不透明|不要透明|transparent background|opaque)/giu, '')
  if (
    fx.gradient &&
    (layer.opacity ?? 1) === 1 &&
    (layer.effects?.gradient?.[3] ?? 1) === 1 &&
    !/透明|透光|渐隐|translucent|transparen|fade out/iu.test(request)
  ) {
    effects.gradient = [fx.gradient[0], fx.gradient[1], fx.gradient[2], 1]
  }
  return { ...layer, effects }
}

export function refineArt(payload: unknown, base: FreeArt, before: View, prompt = '') {
  const { zoom, details = [], effects = [], forms = [] } = response.parse(payload)
  const folds: unknown[] = []
  for (const raw of forms) {
    const parsed = formEntry.safeParse(raw)
    if (!parsed.success) continue
    const [id, operation, rows] = parsed.data
    const parent = base.layers[id - 1]
    if (!parent || parent.fill === 'none' || before.obscuredIds.includes(id)) continue
    if (operation === 'fold') {
      folds.push(...foldDetails(id, parent, rows))
      continue
    }
    const shape = growForm(parent, rows)
    if (!shape) continue
    const layers = base.layers.slice()
    layers[id - 1] = shape
    const candidate = { ...base, layers }
    if (JSON.stringify(candidate).length > 48000) continue
    const view = observeArt(candidate)
    // A new lock can overhang the background, but must not hide an eye
    // or other existing details. Keep a rejected operation local.
    if (
      !localImprovement(before, view) ||
      before.visible.some((n, i) => n > 0 && i !== id - 1 && view.visible[i] < n * 0.84)
    )
      continue
    base = candidate
    before = view
  }
  if (effects.length) {
    const layers = base.layers.slice()
    for (const entry of effects) {
      const normalized =
        Array.isArray(entry) &&
        entry.length === 3 &&
        ['gradient', 'shade', 'pattern', 'bend'].includes(entry[1])
          ? [entry[0], { [entry[1]]: entry[2] }]
          : entry
      const parsed = z.tuple([z.number().int().positive(), vectorEffects]).safeParse(normalized)
      if (!parsed.success) continue
      const [id, fx] = parsed.data
      const layer = layers[id - 1]
      if (!layer || layer.fill === 'none' || before.obscuredIds.includes(id)) continue
      layers[id - 1] = withAutoEffects(layer, fx, prompt)
    }
    const candidate =
      JSON.stringify({ ...base, layers }).length <= 48000 ? readFreeArt({ ...base, layers }) : base
    const view = observeArt(candidate)
    // Gradients can legitimately change a whole sky. Guard the silhouette,
    // transparency and visibility separately from the detail pixel budget.
    if (
      candidate.layers.length === layers.length &&
      view.outside <= before.outside &&
      view.gaps <= before.gaps + 32 &&
      view.obscuredIds.every((id) => before.obscuredIds.includes(id)) &&
      view.pixels.some((x, i) => Math.abs(x - before.pixels[i]) > 12)
    ) {
      base = candidate
      before = view
    }
  }
  const none = { spec: base, view: before, zoom, children: new Map<number, number[]>() }
  const additions = new Map<number, Layer[]>()
  let count = 0
  let room = 48000 - JSON.stringify(base).length
  for (const raw of [...folds, ...details]) {
    if (base.layers.length + count >= 160 || count >= 22) break
    // Some providers flatten the brush tuple alongside the detail name.
    const normalized =
      Array.isArray(raw) && (raw.length === 6 || raw.length === 7) && typeof raw[3] === 'string'
        ? [...raw.slice(0, 3), raw.slice(3, 6), ...raw.slice(6)]
        : raw
    const parsed = entry.safeParse(normalized)
    if (!parsed.success) continue
    const [id, name, fill, d, opacity] = parsed.data
    if (
      typeof id !== 'number' ||
      !Number.isInteger(id) ||
      !base.layers[id - 1] ||
      before.obscuredIds.includes(id)
    )
      continue
    const parent = base.layers[id - 1]
    const child = artLayer.safeParse({ name, fill, d: detailPath(d), opacity: opacity ?? 1 })
    if (!child.success || child.data.fill === parent.fill) continue
    const clipped = clipDetail(parent, child.data)
    if (!clipped || typeof clipped.d !== 'string') continue
    const result = artLayer.safeParse({ ...clipped, d: svgpath(clipped.d).round(3).toString() })
    if (!result.success) continue
    const cost = JSON.stringify(result.data).length + 1
    if (cost > room) continue
    room -= cost
    additions.set(id, [...(additions.get(id) ?? []), result.data])
    count++
  }
  if (!count) return none
  function compose() {
    const children = new Map<number, number[]>()
    const layers: Layer[] = []
    base.layers.forEach((p, i) => {
      const parent = layers.push(p)
      const group = additions.get(i + 1)
      if (group?.length)
        children.set(
          parent,
          group.map((detail) => layers.push(detail)),
        )
    })
    const spec = readFreeArt({ ...base, layers })
    if (spec.layers.length !== layers.length) return none
    return { spec, children, zoom, view: observeArt(spec) }
  }
  let next = compose()
  // Later opaque layers may conceal part of the new shading. Remove only
  // concealed additions, never an existing layer, then rebuild numeric IDs.
  let offset = 0,
    removed = false
  base.layers.forEach((_, i) => {
    const group = additions.get(i + 1)
    if (!group) return
    const visible = group.filter((_, k) => !next.view.obscuredIds.includes(i + offset + k + 2))
    offset += group.length
    if (visible.length !== group.length) {
      additions.set(i + 1, visible)
      removed = true
    }
  })
  if (removed) next = compose()
  return localImprovement(before, next.view) ? next : none
}
