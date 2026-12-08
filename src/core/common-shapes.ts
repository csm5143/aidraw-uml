import type { NodeKind, Point } from './model'

export const commonShapes = {
  cloud: ['云朵', 168, 104],
  callout: ['气泡标注', 174, 96],
  titledFrame: ['标题分组框', 320, 216],
  step: ['步骤箭头', 152, 64],
  stickyNote: ['便签备注', 180, 124],
  hyperlink: ['链接文字', 156, 48],
  bulletList: ['项目列表', 188, 102],
  gridTable: ['通用表格', 264, 102],
  trapezoid: ['梯形', 144, 76],
  blockArrow: ['右箭头', 152, 80],
  rectangle: ['矩形', 144, 68],
  roundedRectangle: ['圆角矩形', 144, 68],
  ellipse: ['椭圆', 144, 76],
  circle: ['圆形', 80, 80],
  flowDiamond: ['菱形', 120, 90],
  flowData: ['输入输出', 160, 72],
  database: ['数据库', 120, 94],
  document: ['文档', 148, 92],
  documentStack: ['文件组', 164, 96],
  server: ['服务器', 148, 88],
  browserWindow: ['网页窗口', 168, 94],
  queue: ['消息队列', 168, 72],
  groupFrame: ['虚线分组框', 320, 216],
  umlNote: ['UML 注释', 186, 100],
  terminator: ['开始／结束', 144, 62],
  flowStart: ['开始', 142, 56],
  flowEnd: ['结束', 142, 56],
  flowConnector: ['同页连接点', 56, 56],
  subprocess: ['子流程', 168, 72],
  manualInput: ['手动输入', 150, 80],
  preparation: ['准备', 148, 72],
  delay: ['延迟', 140, 72],
  triangle: ['三角形', 116, 92],
  pentagon: ['五边形', 120, 112],
  hexagon: ['六边形', 132, 112],
  octagon: ['八边形', 116, 116],
  star: ['五角星', 150, 144],
  offPage: ['跨页连接', 104, 90],
} as const

export const schematicShapeKinds = [
  'rectangle', 'roundedRectangle', 'ellipse', 'circle', 'flowDiamond', 'flowData',
  'database', 'document', 'documentStack', 'server', 'browserWindow', 'queue',
  'cloud', 'terminator', 'subprocess', 'step', 'text',
] as const satisfies readonly NodeKind[]
export const isSchematicShape = (kind: NodeKind) => (schematicShapeKinds as readonly NodeKind[]).includes(kind)

export type CommonShape = keyof typeof commonShapes
export const commonShapeKinds = Object.keys(commonShapes) as CommonShape[]
export const isCommonShape = (kind: NodeKind): kind is CommonShape => Object.hasOwn(commonShapes, kind)
export const isGroupingFrame = (kind: NodeKind) => kind === 'groupFrame' || kind === 'titledFrame'
export const isCommonAnnotation = (kind: NodeKind) =>
  kind === 'callout' ||
  kind === 'stickyNote' ||
  kind === 'hyperlink' ||
  kind === 'bulletList' ||
  kind === 'gridTable'

const cloudStart = [0.22, 0.83] as const
const cloudCurves = [
  [
    [0.02, 0.88],
    [0.01, 0.6],
  ],
  [
    [0, 0.38],
    [0.2, 0.36],
  ],
  [
    [0.17, 0.08],
    [0.38, 0.12],
  ],
  [
    [0.56, 0],
    [0.68, 0.22],
  ],
  [
    [0.88, 0.08],
    [0.91, 0.39],
  ],
  [
    [1, 0.45],
    [0.98, 0.67],
  ],
  [
    [0.93, 0.88],
    [0.76, 0.82],
  ],
  [
    [0.59, 1],
    [0.44, 0.87],
  ],
  [[0.3, 1], cloudStart],
] as const
// Use one outline for both the icon and attachment geometry.
const cloudOutline = cloudCurves.flatMap(([control, end], index) => {
  const start = index ? cloudCurves[index - 1][1] : cloudStart
  return Array.from({ length: 8 }, (_, i): [number, number] => {
    const t = i / 8
    const a = (1 - t) ** 2,
      b = 2 * (1 - t) * t,
      c = t ** 2
    return [start[0] * a + control[0] * b + end[0] * c, start[1] * a + control[1] * b + end[1] * c]
  })
})

const outlines: Partial<Record<CommonShape, [number, number][]>> = {
  cloud: cloudOutline,
  pentagon: [[0.5, 0], [1, 0.38], [0.81, 1], [0.19, 1], [0, 0.38]],
  hexagon: [[0.25, 0], [0.75, 0], [1, 0.5], [0.75, 1], [0.25, 1], [0, 0.5]],
  octagon: [[0.29, 0], [0.71, 0], [1, 0.29], [1, 0.71], [0.71, 1], [0.29, 1], [0, 0.71], [0, 0.29]],
  star: [[0.5, 0], [0.63, 0.36], [1, 0.38], [0.71, 0.63], [0.81, 1], [0.5, 0.78], [0.19, 1], [0.29, 0.63], [0, 0.38], [0.37, 0.36]],
  callout: [
    [0, 0],
    [1, 0],
    [1, 0.79],
    [0.42, 0.79],
    [0.22, 1],
    [0.25, 0.79],
    [0, 0.79],
  ],
  step: [
    [0, 0],
    [0.79, 0],
    [1, 0.5],
    [0.79, 1],
    [0, 1],
    [0.15, 0.5],
  ],
  trapezoid: [
    [0.18, 0],
    [0.82, 0],
    [1, 1],
    [0, 1],
  ],
  blockArrow: [
    [0, 0.24],
    [0.5, 0.24],
    [0.5, 0],
    [1, 0.5],
    [0.5, 1],
    [0.5, 0.76],
    [0, 0.76],
  ],
  flowData: [
    [0.13, 0],
    [1, 0],
    [0.87, 1],
    [0, 1],
  ],
  manualInput: [
    [0, 0.24],
    [1, 0],
    [1, 1],
    [0, 1],
  ],
  preparation: [
    [0.16, 0],
    [0.84, 0],
    [1, 0.5],
    [0.84, 1],
    [0.16, 1],
    [0, 0.5],
  ],
  triangle: [
    [0.5, 0],
    [1, 1],
    [0, 1],
  ],
  offPage: [
    [0, 0],
    [1, 0],
    [1, 0.66],
    [0.5, 1],
    [0, 0.66],
  ],
  umlNote: [
    [0, 0],
    [0.88, 0],
    [1, 0.22],
    [1, 1],
    [0, 1],
  ],
  document: [
    [0, 0],
    [1, 0],
    [1, 0.82],
    [0.78, 0.82],
    [0.48, 0.94],
    [0.25, 1],
    [0, 0.98],
  ],
  delay: [
    [0, 0],
    [0.69, 0],
    [0.91, 0.14],
    [1, 0.5],
    [0.91, 0.86],
    [0.69, 1],
    [0, 1],
  ],
  database: [
    [0, 0.18],
    [0.13, 0.05],
    [0.5, 0],
    [0.87, 0.05],
    [1, 0.18],
    [1, 0.82],
    [0.87, 0.95],
    [0.5, 1],
    [0.13, 0.95],
    [0, 0.82],
  ],
}
export const commonPolygon = (kind: CommonShape) => outlines[kind]

export function commonPolygonAnchor(kind: CommonShape, anchor: Point, width: number, height: number) {
  const polygon = commonPolygon(kind)
  if (!polygon) return null
  const dx = anchor.x - 0.5,
    dy = anchor.y - 0.5
  for (const [i, [x, y]] of polygon.entries()) {
    const [nx, ny] = polygon[(i + 1) % polygon.length]
    const sx = nx - x,
      sy = ny - y
    const det = dx * sy - dy * sx
    if (Math.abs(det) < 1e-8) continue
    const t = ((x - 0.5) * sy - (y - 0.5) * sx) / det
    const u = ((x - 0.5) * dy - (y - 0.5) * dx) / det
    if (t >= 0 && u >= 0 && u <= 1) return { x: (0.5 + t * dx) * width, y: (0.5 + t * dy) * height }
  }
  return null
}
