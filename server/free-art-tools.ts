import svgpath from 'svgpath'
import { z } from 'zod'
import { artLayer, brushGuide, effectGuide, readFreeArt, type FreeArt } from '../src/generation/free-art'
import { vectorEffects } from '../src/core/vector-effects'
import { artBounds } from './free-art-view'
import { withAutoEffects } from './free-art-detail'
import { flowGuide, flowPath } from './free-art-form'

type Layer = FreeArt['layers'][number]
const number = z.number().finite().min(-640).max(1280)
const count = z.number().int().min(1).max(160)
const color = z.string().regex(/^#[0-9a-f]{6}$/i)
const tool = z.array(z.unknown()).min(3).max(7)
const tools = z.array(tool).max(160)
const batch = z.preprocess(
  (value) => (Array.isArray(value) && typeof value[0] === 'string' ? [value] : value),
  tools,
)
const phrase = z.string().trim().min(1).max(160)
export const artPlan = z
  .object({
    layout: z
      .array(z.tuple([phrase, number, number, number, number]))
      .min(1)
      .max(12)
      .transform((boxes) => {
        // Accept x,y,width,height only when all regions fit and corners cannot describe this response.
        const dimensions =
          boxes.some(([, x, y, r, b]) => x >= r || y >= b) &&
          boxes.every(([, x, y, w, h]) => w > 0 && h > 0 && x + w <= 640 && y + h <= 640)
        if (dimensions)
          for (const box of boxes) {
            box[3] += box[1]
            box[4] += box[2]
          }
        return boxes
      })
      .refine((boxes) => boxes.every(([, x, y, r, b]) => x < r && y < b)),
    palette: z.array(color).min(2).max(10),
    focus: phrase,
    // Keep useful notes when a planner returns one entry per region
    // or several short phrases per entry. Bound the downstream context.
    forms: z
      .array(
        z.tuple([
          phrase,
          z.union([
            phrase,
            z
              .array(phrase)
              .min(1)
              .max(6)
              .transform((v) => v.join('，')),
          ]),
        ]),
      )
      .max(12)
      .transform((rows) =>
        rows.slice(0, 6).map(([name, description]) => [name.slice(0, 22), description.slice(0, 46)]),
      )
      .optional()
      .catch(undefined),
  })
  .strip()
export type ArtPlan = z.infer<typeof artPlan>

// Transform only validated path data. Reuse full precision for unmodified paths.
function copy(p: Layer, sx: number, dx: number, dy: number): Layer {
  const d = p.d
  const name = sx < 0 ? p.name.replace(/[左右]/gu, (side) => (side === '左' ? '右' : '左')) : p.name
  return artLayer.parse({
    ...p,
    name,
    d:
      typeof d === 'string'
        ? svgpath(d).matrix([sx, 0, 0, 1, dx, dy]).round(4).toString()
        : [sx * d[0] + dx, d[1] + dy, d[2], d[3]],
  })
}

// Exclude broad centered underlays from grouped mirrors. Duplicating one
// above the original features can completely hide the first half.
function straddles(p: Layer, axis: number) {
  if (typeof p.d !== 'string') return Math.abs(p.d[0] - axis) < p.d[2] * 0.7
  let min = Infinity,
    max = -Infinity
  svgpath(p.d)
    .abs()
    .unshort()
    .unarc()
    .iterate(([cmd, ...values]) => {
      if (cmd === 'V' || !values.length) return
      const x = values[cmd === 'H' ? 0 : values.length - 2]
      min = Math.min(min, x)
      max = Math.max(max, x)
    })
  return min < axis && max > axis && Math.abs((min + max) / 2 - axis) < (max - min) * 0.35
}

export function drawLayers(commands: unknown, freshDraft = false) {
  const result: (Layer | undefined)[] = []
  for (const [op, ...args] of tools.parse(commands)) {
    if (op === 'mirror' || op === 'copy') {
      const [n, x, y] =
        op === 'mirror' ? z.tuple([count, number]).parse(args) : z.tuple([count, number, number]).parse(args)
      if (n > result.length || result.length + n > 160) throw Error('复制数量超出已有图层')
      for (const p of result.slice(-n)) {
        if (!p) {
          result.push(undefined)
          continue
        }
        if (op === 'mirror' && n > 1 && straddles(p, x)) continue
        result.push(op === 'mirror' ? copy(p, -1, 2 * x, 0) : copy(p, 1, x, y!))
      }
    } else if (op === 'star') {
      const [name, fill, x, y, r, tips] = z
        .tuple([phrase, color, number, number, number.positive(), count.max(16).min(3)])
        .parse(args)
      const points = Array.from({ length: tips * 2 }, (_, i) => {
        const angle = (i * Math.PI) / tips,
          radius = i % 2 ? r * 0.426 : r
        return [x + Math.sin(angle) * radius, y - Math.cos(angle) * radius]
          .map((v) => +v.toFixed(2))
          .join(' ')
      })
      result.push(artLayer.parse({ name, fill, d: 'M' + points.join('L') + 'Z' }))
    } else {
      if (op !== 'path' && op !== 'oval' && op !== 'brush' && op !== 'flow') throw Error('不支持的绘图工具')
      const [name, fill, source, stroke, width, opacity] = args
      const shortOpacity = typeof stroke === 'number' && args.length === 4
      // An invisible draft stroke still takes a slot in a copy/mirror group.
      // Never ignore one in review, where an empty replacement means delete.
      if (
        freshDraft &&
        (opacity === 0 ||
          (shortOpacity && stroke === 0) ||
          (op === 'brush' && Array.isArray(source) && source[1] === 0))
      ) {
        if (result.length >= 160) throw Error('绘图超过 160 层')
        result.push(undefined)
        continue
      }
      const d = op === 'flow' ? flowPath(source) : source
      const nib = Array.isArray(d) && typeof d[0] === 'string'
      if (op === 'oval' ? !Array.isArray(d) || nib : op === 'brush' ? !nib : Array.isArray(d) && !nib)
        throw Error('oval 使用四个数，path 使用路径字符串或笔刷参数')
      // Positional JSON arrays use null to skip a stroke when setting opacity.
      result.push(
        artLayer.parse({
          name,
          d,
          fill,
          stroke: shortOpacity ? undefined : (stroke ?? undefined),
          width: width ?? undefined,
          opacity: shortOpacity ? stroke : (opacity ?? undefined),
        }),
      )
    }
    if (result.length > 160) throw Error('绘图超过 160 层')
  }
  return result.filter((p) => p !== undefined)
}

export function drawArt(payload: unknown): FreeArt {
  const { title, calls } = z
    .object({ title: phrase, calls: tools.min(1), calls_count: z.number().int().nonnegative().optional() })
    .strict()
    .parse(payload)
  return readFreeArt({ title, layers: drawLayers(calls, true) })
}

const ids = z.array(count).min(1).max(24)
const adjustment = z.union([
  z.tuple([z.literal('effect'), count, vectorEffects]),
  z.tuple([z.literal('move'), ids, number, number]),
  z.tuple([z.literal('paint'), ids, color]),
  z.tuple([z.literal('after'), count.or(z.literal(0)), batch.refine((v) => v.length > 0)]),
  z.tuple([z.literal('replace'), count, batch]),
])
export function applyArtReview(
  payload: unknown,
  base: FreeArt,
  children = new Map<number, number[]>(),
  bounds?: number[][],
  prompt = '',
) {
  const { detail, edits } = z
    .object({ detail: phrase, edits: z.array(adjustment).max(10) })
    .strict()
    .parse(payload)
  if (!edits.length) return { detail, spec: base }
  const patch: unknown[] = []
  let additions = 0,
    touched = 0
  for (const action of edits) {
    const [op, id, arg, dy] = action
    if (op === 'effect') {
      const layer = base.layers[id - 1]
      if (!layer || layer.fill === 'none') throw Error('效果需要可填色的路径')
      if (arg.bend && children.has(id)) throw Error('局部弯曲会导致精绘层脱离')
      touched++
      patch.push({ replace: id, layers: [withAutoEffects(layer, arg, prompt)] })
    } else if (op === 'move') {
      if (arg === 0 && dy === 0) continue
      touched += id.length
      const group = new Set(id.flatMap((i) => [i, ...(children.get(i) ?? [])]))
      // Preserve the relative placement of a group at the artboard edge.
      // Limit the full translation so no visible part disappears entirely.
      let fraction = 1
      if (bounds && group.size > 1)
        for (const index of group) {
          const box = bounds[index - 1]
          if (!box) throw Error('移动的图层不存在')
          const [l, t, r, b] = box
          for (const [start, end, delta] of [
            [l, r, arg],
            [t, b, dy],
          ]) {
            if (!delta || end <= 0 || start >= 640) continue
            const margin = Math.max(1, Math.min(24, (end - start) / 2))
            const room = delta > 0 ? 640 - start - margin : end - margin
            fraction = Math.min(fraction, Math.max(0, room / Math.abs(delta)))
          }
        }
      if (!fraction) throw Error('整组移动超出画布')
      patch.push({ move: [...group], dx: arg * fraction, dy: dy * fraction })
    } else if (op === 'paint') {
      touched += id.length
      for (const index of id) {
        const p = base.layers[index - 1]
        if (!p) throw Error('改色引用了不存在的图层')
        patch.push({
          replace: index,
          layers: [{ ...p, ...(p.fill === 'none' ? { stroke: arg } : { fill: arg }) }],
        })
      }
    } else {
      const layers = drawLayers(arg)
      // A review may replace several detailed silhouettes by much smaller
      // fragments. Do not remove their shading or originals in that case.
      if (op === 'replace' && bounds && layers.length === 1 && edits.length > 1) {
        const [l, t, r, b] = bounds[id - 1] ?? []
        const [x, y, right, bottom] = artBounds(layers[0])
        if (r - l >= 24 && b - t >= 24 && (right - x) * (bottom - y) < (r - l) * (b - t) * 0.45)
          throw Error('批量重画会丢失原有轮廓')
      }
      additions += layers.length
      if (op === 'replace') {
        touched++
        for (const child of children.get(id) ?? []) patch.push({ replace: child, layers: [] })
      }
      patch.push({ [op]: id, layers })
    }
  }
  if (touched > Math.max(3, Math.ceil(base.layers.length * 0.45)) || additions > 16)
    throw Error('自动修改范围过大')
  return { detail, spec: patch.length ? readFreeArt({ edits: patch }, base) : base }
}

const portrait = /头像|半身像|大头照|portrait|avatar/iu
const landscape = /风景|景观|山水|山脉|湖面|树林|landscape|scenery|forest/iu
const minimal = /极简|简笔|几何风|单线|抽象|像素|线稿|图标|icon\b|minimal|pixel art|geometric|line art/iu
function designAdvice(prompt: string) {
  if (minimal.test(prompt)) return '按指定简化程度控制形状与颜色。'
  return [
    /头发|刘海|卷发|短发|长发|发型|少女|女孩|男孩|anime|hair/iu.test(prompt)
      ? '有头发时分后发整体、两侧转折的发束、前额分缝刘海。外缘成团凹凸，发尖内扣与外翻交替，长短不齐。发束内部留顺发向的暗缝及成组弧光。衣物设计领口前后叠压，褶皱从收紧点散开，肩线下垂。'
      : '',
    /动物|兽|鸟类|鲸|鱼|鳍|翼|猫|狗|兔|狐|龙|animal|fish|whale|bird|cat\b|dog\b/iu.test(prompt)
      ? '动物先找头到尾的动作曲线，背腹轮廓一张一弛，刻画眼口、躯干收窄和肢体根部。鳍翅等从宽根转向尖端，前后肢分层，根部与躯干充分相交，腹纹随体积转弯。'
      : '',
    landscape.test(prompt)
      ? '风景构图用重叠的远近剪影，远简近繁。山脊凹凸带小峰，受光面与阴面共用参差折线。树冠枝簇自上而下逐渐展开，左右不对称。倒影在光源正下方，用错落的断续窄笔触。'
      : '',
  ]
    .filter(Boolean)
    .join('\n')
}

export function planningInstructions(prompt: string) {
  return [
    '为原创矢量画设计构图和造型。只输出 JSON {"layout":[["部位",左,上,右,下]],"palette":["#RRGGBB",...],"focus":"主光、动势和遮挡关系","forms":[["部位","可画出来的轮廓转折、分层与细节走向"]]}。',
    '画布640×640，原点左上。用4–7个整数外框规划饱满构图，4–7色。focus限35字。forms只挑两个难画部位！各用一句15字短语写轮廓转折与连接，不逐项重复layout。禁止写路径。',
    portrait.test(prompt)
      ? '头像特写，头部含头饰约占宽度85%，脸宽至少260，双眼以脸为中心。头饰、发际、眉眼分开，给头发留侧面空间，肩胸在下部20%，衣服延至底边。'
      : '',
    '遵循用户题材和风格，区分主体和背景色，总计250字以内。',
  ]
    .filter(Boolean)
    .join('\n')
}

const toolGuide =
  '["path","部位名","#RRGGBB","M...C...Z"] 或 ["oval","部位名","#RRGGBB",[中心x,中心y,半径x,半径y]]。末尾可追加 描边色,宽度,不透明度。线用 ["path","线","none","M10 30Q50 5 90 30","#345667",3,0.8]。颜色限六位十六进制或 none。["mirror",N,轴x] 镜像最后N层，["copy",N,dx,dy] 平移复制最后N层。N是层数，跨轴底层会跳过。["star","名称","#RRGGBB",中心x,中心y,外半径,尖角数]。'

export function drawingInstructions(prompt: string) {
  return [
    '你是专业矢量插画师，按 prompt 和 plan 逐层画完。只输出 JSON {"title":"简短作品名","calls":[工具数组,...]}。画布640×640，原点左上，layout为左上右下。由远到近，后画覆盖先画，主要部位分别命名。建议35–58条指令，简笔可少。不要输出文字或代码。',
    toolGuide,
    flowGuide + ' 只补充成组发丝、褶纹、细枝或水纹，禁止用它替代主体。主体和剪影用连续闭合path。',
    '["brush","名称","#RRGGBB",笔刷参数]。' + brushGuide,
    '先兑现 forms 的每一项造型。把最多笔墨留给主体外轮廓和结构，最后再加点缀。自然形体用闭合 path 的多段 C/Q 曲线表现大弧、反弧和转折，清晰的凹口与重叠，避免椭圆或单个尖角替代。附属部分根部深入主体至少12，轮廓不自交。主光一致，保留明暗切面。重复小物可合成多段路径。除满版或刻意裁切外，四周留24。具体画风以用户为准。',
    designAdvice(prompt),
    '避免在主体背后使用同色大块。弯月用 ["brush","月牙","#FFDA79",["crescent",15,[[100,80],[100,142]]]]，按构图调整。每个笔刷宽度必须大于0。',
    portrait.test(prompt)
      ? '正面人像先画肩颈后发再画柔和下颌与五官。睁眼用宽约脸宽28%的大椭圆眼白，成组画眼白、渐层虹膜、瞳孔、大小高光、粗上睫毛和眉毛，正面用 mirror。前发在头饰下缘和眉毛间至少预留60高。头饰要有厚度，压住发根，饰物在最上层。若要求描边，主体各外轮廓都附加统一深色描边和宽度3–6，光影不描边。衣服连成完整底色延伸至底边，领口环抱颈部，不得露出背景。'
      : '',
    landscape.test(prompt)
      ? '满版先画贯穿全画布的天空。日月在天空色层和光晕上方。山峰高低错落，分出一大主峰，山脚延至下层背后。每棵树从树尖沿一侧画到根部再沿另一侧回树尖，用带回折的连续闭合剪影，禁止横排锯齿或菱形拼接。'
      : '',
    '最后检查要求的色彩、位置、衔接和遮挡，calls 数组必须闭合。',
  ]
    .filter(Boolean)
    .join('\n')
}

export const reviewInstructions = [
  '左为全图，右上和右下为 crops 指定的两块放大图，裁切边缘不算残缺。核对 prompt、造型计划和实际轮廓，先查连接、遮挡和要求缺失，再看是否有生硬几何块、刻板重复、细节脱离。简单风格尊重原意。只纠正能确认的1–2处。无需改动时 edits 为空。',
  '只输出 JSON {"detail":"一句话说明可见问题与修正","edits":[操作数组,...]}。索引为原图编号、部位、左上右下、颜色，可带遮挡或@可见点。使用640原坐标。children为精绘子层，随父层移动，替换父层会删除子层，尽量保留。编号不能重复修改，最多8个操作、12层新增。',
  '操作 ["move",[编号,...],dx,dy]，["paint",[编号,...],"#RRGGBB"]，["after",编号,[绘画工具,...]] 在该层上方补画，["replace",编号,[绘画工具,...]] 替换一层（空数组删除），["effect",编号,效果对象]。0只用于after最底。优先移动或补充短曲面，避免整块替换精绘层。衔接时让根部深入底色，避免覆盖五官。仅当真实露底时补背景。',
  toolGuide,
  flowGuide,
  effectGuide,
].join('\n')
