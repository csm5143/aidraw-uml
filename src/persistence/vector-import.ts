import { Path } from '@antv/x6'
import svgpath from 'svgpath'
import { createVTracer } from 'vtracer-browser'
import { DIAGRAM_NODE_LIMIT, emptyDiagram, makeNode, validateDiagram, type DiagramNode } from '../core/model'
import { SVG_NUMBER, svgPathData, vectorPathSchema } from '../core/vector-path'
import { vectorEffects } from '../core/vector-effects'
import { vectorImageAccept, type ImportPlan } from './import'

type VectorPath = NonNullable<DiagramNode['vectorPath']>
type Matrix = VectorPath['transform']
const svgNamespace = 'http://www.w3.org/2000/svg'
const matrixArgs: Record<string, number[]> = {
  matrix: [6],
  translate: [1, 2],
  scale: [1, 2],
  rotate: [1, 3],
  skewX: [1],
  skewY: [1],
}
const transforms = /([A-Za-z]+)\s*\(([^()]*)\)/g
const paints = [
  'fill',
  'stroke',
  'fill-rule',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-miterlimit',
  'fill-opacity',
  'stroke-opacity',
] as const
type Paint = Partial<Record<(typeof paints)[number], string>>

function transformMatrix(value: string): Matrix {
  if (!value) return [1, 0, 0, 1, 0, 0]
  if (value.length > 4096) throw Error('SVG 路径变换过于复杂')
  const entries = [...value.matchAll(transforms)]
  if (
    value.replace(transforms, '').replace(/[\s,]/g, '') ||
    entries.some(([, name, args]) => {
      const numbers = [...args.matchAll(SVG_NUMBER)]
      return (
        !Object.hasOwn(matrixArgs, name) ||
        !matrixArgs[name].includes(numbers.length) ||
        !!args.replace(SVG_NUMBER, '').replace(/[\s,]/g, '') ||
        numbers.some(([n]) => Math.abs(Number(n)) > 100_000)
      )
    })
  )
    throw Error('SVG 包含无法读取的路径变换')
  // Transform an affine basis, then retain the matrix rather than resampling curves.
  const points: number[][] = []
  svgpath('M0 0L1 0L0 1')
    .transform(value)
    .iterate(([, ...coordinates]) => {
      points.push(coordinates)
    })
  const [[x, y], [u, v], [a, b]] = points
  return [u - x, v - y, a - x, b - y, x, y]
}

function readOpacity(value: string | undefined) {
  if (value === undefined) return 1
  if (!value.trim()) throw Error('SVG 包含无效的不透明度')
  const percent = value.endsWith('%')
  const number = Number(percent ? value.slice(0, -1) : value) / (percent ? 100 : 1)
  if (!Number.isFinite(number)) throw Error('SVG 包含无效的不透明度')
  return Math.min(1, Math.max(0, number))
}

// SVG exports can include a solid background rectangle beneath the drawing.
function rectanglePath(element: Element) {
  if (element.hasAttribute('rx') || element.hasAttribute('ry')) throw Error('请先将圆角矩形转成路径')
  const [x, y, width, height] = ['x', 'y', 'width', 'height'].map((name) =>
    Number((element.getAttribute(name) ?? '0').replace(/px$/i, '')),
  )
  if (![x, y, width, height].every(Number.isFinite) || width < 0 || height < 0)
    throw Error('SVG 矩形尺寸无效')
  return width && height ? `M${x} ${y}h${width}v${height}h${-width}Z` : null
}

function readColor(context: CanvasRenderingContext2D, value: string) {
  if (['none', 'transparent'].includes(value.trim().toLowerCase())) return { color: '#000000', alpha: 0 }
  if (
    !CSS.supports('color', value) ||
    /\b(?:var|env)\s*\(|\bcurrentcolor\b|^(?:inherit|initial|unset|revert(?:-layer)?)$/i.test(value)
  )
    throw Error('SVG 矢量导入支持纯色填充和描边')
  if (/^#[0-9a-f]{6}$/i.test(value)) return { color: value.toLowerCase(), alpha: 1 }
  context.clearRect(0, 0, 1, 1)
  context.fillStyle = value
  context.fillRect(0, 0, 1, 1)
  const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data
  return { color: '#' + [r, g, b].map((n) => n.toString(16).padStart(2, '0')).join(''), alpha: a / 255 }
}

function compilePath(
  raw: string,
  transform: string,
  paint: Paint,
  opacity: number,
  context: CanvasRenderingContext2D,
): DiagramNode | undefined {
  const result = svgPathData.safeParse(raw.trim())
  if (!result.success) throw Error('SVG 路径数据无效或过于复杂')
  const d = result.data
  const parsed = svgpath(d)
  if ('err' in parsed && parsed.err) throw Error('SVG 包含无效的路径')
  const fill = readColor(context, paint.fill ?? '#000000')
  const stroke = readColor(context, paint.stroke ?? 'none')
  const fillOpacity = fill.alpha * readOpacity(paint['fill-opacity'])
  const strokeOpacity = stroke.alpha * readOpacity(paint['stroke-opacity'])
  const strokeWidth = Number((paint['stroke-width'] ?? '1').replace(/px$/i, ''))
  if (!Number.isFinite(strokeWidth) || strokeWidth < 0) throw Error('SVG 包含无效的描边粗细')
  if (!fillOpacity && !(strokeOpacity && strokeWidth)) return

  const matrix = transformMatrix(transform)
  const [a, b, c, dScale, x, y] = matrix
  const pathInCanvas = parsed.matrix(matrix).abs().unshort().unarc().round(6).toString()
  if (!svgPathData.safeParse(pathInCanvas).success) throw Error('SVG 路径超出画布坐标范围')
  const box = Path.parse(pathInCanvas).bbox()
  if (!box) return
  const lineJoin = paint['stroke-linejoin'] ?? 'miter'
  const miterLimit = Number(paint['stroke-miterlimit'] ?? 4)
  const strokeRadius = strokeOpacity
    ? (strokeWidth / 2) *
      Math.max(Math.hypot(a, c), Math.hypot(b, dScale)) *
      (lineJoin === 'miter' ? miterLimit : Math.SQRT2)
    : 0
  const left = box.x - strokeRadius,
    top = box.y - strokeRadius
  const width = Math.max(1, box.width + 2 * strokeRadius)
  const height = Math.max(1, box.height + 2 * strokeRadius)
  if (!fillOpacity && !strokeRadius) return
  const vectorPath = vectorPathSchema.parse({
    d,
    transform: [a, b, c, dScale, x - left, y - top],
    width,
    height,
    fillRule: paint['fill-rule'],
    lineCap: paint['stroke-linecap'],
    lineJoin,
    fillOpacity,
    strokeOpacity,
    strokeWidth,
    miterLimit,
  })
  const node = makeNode('vectorPath', { x: left, y: top })
  return {
    ...node,
    width,
    height,
    vectorPath,
    style: {
      ...node.style,
      fill: fill.color,
      stroke: stroke.color,
      opacity,
      fillVisible: fillOpacity > 0,
      borderVisible: strokeOpacity > 0 && strokeWidth > 0,
    },
  }
}

export function compileVectorSvg(svg: string, title: string) {
  if (svg.length > 4_000_000 || /<!doctype/i.test(svg)) throw Error('SVG 文件过大或使用了不支持的文档声明')
  const root = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement
  if (root.localName !== 'svg' || root.namespaceURI !== svgNamespace || root.querySelector('parsererror'))
    throw Error('文件不是有效的 SVG')
  if (root.querySelector('style')) throw Error('请将 SVG 样式表转换为路径上的纯色样式')
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw Error('当前浏览器无法读取 SVG 颜色')
  const nodes: DiagramNode[] = []
  function visit(element: Element, inherited: Paint, parentTransform: string, depth: number) {
    if (['title', 'desc', 'metadata', 'defs'].includes(element.localName)) return
    const shape = element.localName === 'path' || element.localName === 'rect'
    if (
      depth > 24 ||
      element.namespaceURI !== svgNamespace ||
      (element !== root && !shape && element.localName !== 'g')
    )
      throw Error('请导入由纯色路径组成的 SVG')
    const css = (element.getAttribute('style') ?? '').split(';').map((rule) => {
      const [name, value] = rule.split(':', 2)
      return [name.trim(), value?.trim()] as const
    })
    const styles = new Map(css)
    const read = (name: string) => styles.get(name) ?? element.getAttribute(name) ?? undefined
    if (read('display') === 'none' || read('visibility') === 'hidden') return
    const opacity = readOpacity(read('opacity'))
    if (!opacity) return
    const encoded = element.localName === 'g' && element.getAttribute('data-aidraw-effects')
    if (
      [
        'mask',
        'clip-path',
        'filter',
        'stroke-dasharray',
        'vector-effect',
        'marker-start',
        'marker-mid',
        'marker-end',
      ].some((key) => {
        const value = read(key)
        return value !== undefined && value !== 'none'
      }) ||
      (!shape && !encoded && opacity !== 1)
    ) {
      throw Error('SVG 含有暂不支持的蒙版、滤镜、虚线或图层效果')
    }
    const paint = { ...inherited }
    for (const key of paints) {
      const value = read(key)
      if (value !== undefined && value !== 'inherit') paint[key] = value
    }
    const transform = [parentTransform, read('transform')].filter(Boolean).join(' ')
    if (encoded) {
      // Only reconstruct our bounded effect parameters and source path.
      // Do not import arbitrary defs, links, masks, filters or nested markup.
      const source = Array.from(element.children).find((child) => child.localName === 'path')
      if (!source || encoded.length > 1024) throw Error('SVG 路径效果无效')
      const fx = vectorEffects.parse(JSON.parse(encoded))
      for (const key of paints) {
        const value = source.getAttribute(key)
        if (value !== null) paint[key] = value
      }
      paint.fill = element.getAttribute('data-aidraw-fill') ?? 'none'
      const raw = element.getAttribute('data-aidraw-d') ?? source.getAttribute('d')
      const node = raw ? compilePath(raw, transform, paint, opacity, context!) : undefined
      if (!node?.vectorPath) throw Error('SVG 路径效果缺少可见的轮廓')
      node.vectorPath.effects = fx
      nodes.push(node)
      if (nodes.length > DIAGRAM_NODE_LIMIT) throw Error('SVG 路径数量超限')
      return
    }
    if (shape) {
      const raw = element.localName === 'rect' ? rectanglePath(element) : element.getAttribute('d')
      const node = raw ? compilePath(raw, transform, paint, opacity, context!) : undefined
      if (node) nodes.push(node)
      if (nodes.length > DIAGRAM_NODE_LIMIT)
        throw Error(`图片超过 ${DIAGRAM_NODE_LIMIT} 条可编辑路径，请简化后再导入`)
      return
    }
    for (const child of element.children) visit(child, paint, transform, depth + 1)
  }
  visit(root, {}, '', 0)
  if (!nodes.length) throw Error('没有找到可见的矢量路径')
  return validateDiagram({ ...emptyDiagram('free'), title, nodes })
}

async function traceImage(file: File) {
  const tracer = createVTracer()
  let timeout = 0
  try {
    const convert = async () => {
      for (const filterSpeckle of [3, 5, 7, 10]) {
        const svg = await tracer.convert(file, {
          width: 1024,
          height: 1024,
          hierarchical: 'stacked',
          mode: 'spline',
          colorPrecision: 6,
          filterSpeckle,
          pathPrecision: 3,
        })
        if ((svg.match(/<path\b/g)?.length ?? 0) <= DIAGRAM_NODE_LIMIT) return svg
      }
      throw Error(`图片超过 ${DIAGRAM_NODE_LIMIT} 条可编辑路径，请缩小图片或减少细节后重试`)
    }
    return await Promise.race([
      convert(),
      new Promise<never>((_, reject) => {
        timeout = window.setTimeout(() => reject(Error('图片转换超时，请缩小图片后重试')), 30_000)
      }),
    ])
  } finally {
    window.clearTimeout(timeout)
    tracer.terminate()
  }
}

export async function readVectorImage(file: File): Promise<ImportPlan> {
  if (file.size > 12 * 1024 * 1024) throw Error('图片请控制在 12 MB 以内')
  const extension = file.name.split('.').at(-1)?.toLowerCase()
  if (!extension || !vectorImageAccept.split(',').includes('.' + extension))
    throw Error('请选择 PNG、JPEG、WebP 或路径型 SVG 图片')
  const title =
    file.name
      .replace(/\.[^.]+$/, '')
      .trim()
      .slice(0, 100) || '矢量图片'
  const svg = extension === 'svg' ? await file.text() : await traceImage(file)
  return {
    kind: 'single',
    filename: file.name,
    bytes: file.size,
    documents: [compileVectorSvg(svg, title)],
  }
}
