import svgpath from 'svgpath'
import { z } from 'zod'
import { svgPathData } from '../core/vector-path'
import { effectSvg, effectTree, vectorEffects } from '../core/vector-effects'
import { brushKinds, brushLimit, brushOutline } from '../core/vector-brush'

// Limit both the encoded size and the work required to flatten curves for hit testing.
const limit = 160
const paint = z.string().regex(/^(?:#[0-9a-fA-F]{6}|none)$/)
const center = z.number().min(-128).max(768)
const radius = z.number().positive().max(640)
const contour = z
  .string()
  .trim()
  .max(2400)
  .pipe(svgPathData)
  .refine((d) => {
    const path = svgpath(d)
    if ('err' in path && path.err) return false
    let drawn = false,
      valid = true
    path
      .abs()
      .unshort()
      .unarc()
      .iterate(([command, ...args], index, x, y) => {
        if (index > 150 || args.some((value) => !Number.isFinite(value) || value < -1280 || value > 1920))
          valid = false
        if (command !== 'M' && args.some((value, i) => value !== (command === 'V' || i % 2 ? y : x)))
          drawn = true
      })
    return valid && drawn
  }, '路径语法错误、为空或超出画布范围')

const diameter = z.number().min(0).max(brushLimit)
const brushCommand = z
  .tuple([
    z.enum(brushKinds),
    z.union([diameter, z.array(diameter).min(2).max(10)]),
    z
      .array(z.tuple([center, center]))
      .min(2)
      .max(10),
  ])
  .refine(([, width, points]) =>
    typeof width === 'number' ? width > 0 : width.length === points.length && width.some((w) => w > 0),
  )
  .refine(([, , points]) =>
    points.slice(1).every(([x, y], i) => Math.hypot(x - points[i][0], y - points[i][1]) >= 0.1),
  )
  .transform(([kind, width, points]) =>
    brushOutline(
      kind,
      points.map(([x, y], i) => ({ x, y, width: typeof width === 'number' ? width : width[i] })),
    ),
  )
  .pipe(contour)
export const brushGuide =
  '路径可用 [笔型,宽度,中心线点列]，如 ["leaf",8,[[92,82],[116,75],[137,78]]]。宽1–96或逐点宽度数组，2–10个[x,y]点。spline 圆头平滑线，taper 收锋，ribbon 平切丝带，leaf 两头尖，drop 圆根水滴，crescent 月牙只需两个尖端坐标，从上到下画则开口向右。'

export const effectGuide =
  '效果对象可选字段 gradient:["linear"或"radial",终点色,角度,终点不透明度] 从原填色渐变，90度向下；shade:[颜色,偏移x,偏移y,不透明度] 轮廓内侧光影，正值在右下；pattern:[颜色,数量2–64,长度1–40,粗细1–16] 沿路径均匀排列叶形细笔；bend:[中心x百分比,中心y百分比,位移x,位移y,半径百分比] 局部弯曲。所有色值用六位十六进制，位移或偏移不超过48，不透明度0–1。'
export const artLayer = z
  .object({
    name: z.string().trim().min(1).max(48),
    d: z.union([contour, z.tuple([center, center, radius, radius]), brushCommand]),
    fill: paint,
    effects: vectorEffects.optional(),
    stroke: paint.optional(),
    width: z.number().min(0).max(64).optional(),
    opacity: z.number().positive().max(1).optional(),
  })
  .strict()
  .refine((p) => p.fill !== 'none' || (p.stroke && p.stroke !== 'none' && p.width !== 0), '路径不可见')

const layers = z.array(artLayer).max(limit)
const art = z
  .object({
    title: z.string().trim().min(1).max(60),
    layers: layers.min(1),
  })
  .strict()
  .refine((s) => JSON.stringify(s).length <= 48000, '路径总量过大')
export type FreeArt = z.infer<typeof art>
export const freeArtRequest = z
  .object({ base: art.optional(), agent: z.literal(true).optional() })
  .strict()
  .refine((request) => !request.agent || !request.base)
export const freeArtAnswer = z
  .object({
    action: z.literal('freeArt'),
    spec: art,
    agent: z
      .object({
        status: z.enum(['adjusted', 'kept', 'skipped', 'rejected']),
        original: art.optional(),
        detail: z.string().max(160).optional(),
      })
      .strict()
      .optional(),
  })
  .strict()

const edit = z.union([
  z.object({ replace: z.number().int().positive(), layers }).strict(),
  z.object({ after: z.number().int().nonnegative(), layers: layers.min(1) }).strict(),
  z
    .object({
      move: z.array(z.number().int().positive()).min(1).max(limit),
      dx: z.number().min(-640).max(640),
      dy: z.number().min(-640).max(640),
    })
    .strict(),
])
const patch = z.object({ edits: z.array(edit).min(1).max(limit) }).strict()

// A replacement may repeat an existing highlight above the same highlight.
// Keep the frontmost exact copy. Translucent repeats can build up shading.
function uniqueOpaqueLayers(input: unknown): FreeArt {
  const spec = art.parse(input)
  const seen = new Set<string>()
  spec.layers = spec.layers
    .toReversed()
    .filter((layer) => {
      if ((layer.opacity ?? 1) < 1) return true
      const key = JSON.stringify(layer)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .reverse()
  return spec
}

// All references point into the original stack, even when other edits insert or remove layers.
export function readFreeArt(payload: unknown, base?: FreeArt): FreeArt {
  if (!base) return uniqueOpaqueLayers(payload)
  const { edits } = patch.parse(payload)
  const replace = new Map<number, FreeArt['layers']>()
  const insert = new Map<number, FreeArt['layers']>()
  for (const op of edits) {
    if ('move' in op) {
      for (const id of op.move) {
        const original = base.layers[id - 1]
        if (!original || replace.has(id)) throw Error('移动的图层不存在或已被替换')
        const { d } = original
        const moved: typeof d =
          typeof d === 'string'
            ? svgpath(d).translate(op.dx, op.dy).round(6).toString()
            : [d[0] + op.dx, d[1] + op.dy, d[2], d[3]]
        replace.set(id, [{ ...original, d: moved }])
      }
      continue
    }
    const id = 'replace' in op ? op.replace : op.after
    if (id > base.layers.length) throw Error('图层编号不存在')
    if ('replace' in op) {
      if (replace.has(id)) throw Error('同一图层只允许替换一次')
      replace.set(id, op.layers)
    } else insert.set(id, [...(insert.get(id) ?? []), ...op.layers])
  }
  // A model sometimes repeats the whole original stack in an insertion. A move
  // in z-order can still be expressed by removing that layer at its old index.
  const retained = new Set(base.layers.filter((_, i) => !replace.has(i + 1)).map((p) => JSON.stringify(p)))
  for (const group of insert.values()) {
    if (group.some((p) => retained.has(JSON.stringify(p))))
      throw Error('after 的 layers 中仅填写新增路径，请勿重复已有图层')
  }
  const next = [...(insert.get(0) ?? [])]
  base.layers.forEach((p, i) => next.push(...(replace.get(i + 1) ?? [p]), ...(insert.get(i + 1) ?? [])))
  const result = uniqueOpaqueLayers({ ...base, layers: next })
  if (JSON.stringify(result) === JSON.stringify(base)) throw Error('未改变任何路径')
  return result
}

export function layerPath(d: FreeArt['layers'][number]['d']) {
  if (typeof d === 'string') return d
  const [x, y, a, b] = d
  return `M${x - a} ${y}a${a} ${b} 0 1 0 ${2 * a} 0a${a} ${b} 0 1 0 ${-2 * a} 0Z`
}

// Only validated coordinates and paint values enter XML. Names remain plain node labels.
export function freeArtSvg(input: FreeArt, withEffects = true) {
  const { layers } = art.parse(input)
  const paths = layers.map(({ d, fill, stroke = 'none', width = 2, opacity = 1, effects }, i) => {
    if (withEffects && effects)
      return effectSvg(
        effectTree({ d: layerPath(d), fill, stroke, strokeWidth: width, opacity }, effects, 'art' + i),
      )
    return `<path d="${layerPath(d)}" fill="${fill}" stroke="${stroke}" stroke-width="${width}" opacity="${opacity}"/>`
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 640" stroke-linejoin="round" stroke-linecap="round">${paths.join('')}</svg>`
}

export function artMessages(prompt: string, base?: FreeArt) {
  const instructions = [
    '你是专业矢量插画师。为用户的题材从零构思独特剪影、姿态、构图与配色。直接绘制每条路径的控制点。只输出一个完整 JSON 对象，禁止代码、XML、文字说明。',
    '640×640 坐标，左上角原点，向下为正。主体占画面约 82%，四周留边。layers 按从后到前绘制，后画的遮盖先画的。用流畅且有张力的三次贝塞尔曲线塑形，精确衔接端点。用不同轮廓的色面表现受光、投影、反光和细节，突出主题、统一光源和色调。人物或动物要认真设计眼睛、神态和肢体遮挡关系。除非明确要求极简，避免基础几何拼贴。背景按要求画，透明背景不铺底。',
    '先规划主体的连续外轮廓。相连的部件必须与主体有实际交叠，不要只让包围盒相接。把连接根部深入主体内部并放在主体后面，避免肢体、头发、尾巴或配件悬空。检查每块阴影与底色轮廓的边界。背景装饰少而精，把笔墨留给主体。',
    '先分配主要部件的坐标区间，再核对叠放关系。不要用后画的不透明大色块盖住细节。若用户要求描边，主体每个主要色块均须写 stroke 和 width，粗细约为主体宽度的 1%。',
    /头像|少女|男孩|女孩|动漫|人物|portrait|anime/iu.test(prompt) && !base
      ? '人物头像特写要有饱满画幅。突出大眼睛和层次丰富的头发。画到肩膀，衣服延伸至画面下缘，颈部与下巴衔接、衣领盖住颈根。头饰应留足空间，避免盖住刘海和眼睛。眼睛用瞳孔、渐层色块、粗眼线与两级高光突出神态。服装与发型应有可辨的轮廓、褶皱或发束。动漫风格按专业贴纸插画设计，轮廓深色描边，阴影高光不描边。'
      : '',
    '每层格式 {"name":"部位短名","d":"M...C...Q...Z","fill":"#RRGGBB","stroke":"#RRGGBB","width":3,"opacity":1}。d 是合法 SVG 路径数据，优先整数绝对坐标，填色轮廓用 Z 闭合。椭圆可将 d 写成四个数的数组 [中心x,中心y,水平半径,垂直半径]。fill 必填，颜色只允许六位十六进制或 none。无描边省略 stroke 和 width。非透明省略 opacity。每个独立部件单独一层。',
    brushGuide,
    '图层可包含 effects 字段。' + effectGuide,
    base
      ? '现在修改已有作品。base.layers 每项的 id 为原图层编号。仅输出 {"edits":[{"move":[1,2,4],"dx":0,"dy":-30},{"after":7,"layers":[新增图层]},{"replace":3,"layers":[新图层]}]}。移动部件优先用 move 数组列出所有相关图层编号（含阴影高光配件），dx 向右为正，dy 向下为正。replace 将一层替换为零或多层，空数组表示删除。after 在指定层上方插入，0 表示最底。所有编号均按原图计算。只列必要的修改，同一层不要重复替换或移动。未提及的图层会自动保留，绝对不要在 layers 里重复已有图层。不要在新图层里写 id。'
      : '输出 {"title":"简短作品名","layers":[图层对象,...]}。通常 30 到 45 层，复杂角色可画到 65 层，简笔图可更少。控制在 6000 tokens 内完成全部图层。',
  ]
    .filter(Boolean)
    .join('\n')
  return {
    instructions,
    content: JSON.stringify({
      prompt,
      base: base && { title: base.title, layers: base.layers.map((p, i) => ({ id: i + 1, ...p })) },
    }),
  }
}
