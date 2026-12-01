import type { NodeKind, Point } from './model'

export const commonShapes = {
  rectangle: ['矩形', 144, 68],
  roundedRectangle: ['圆角矩形', 144, 68],
  ellipse: ['椭圆', 144, 76],
  circle: ['圆形', 80, 80],
  flowDiamond: ['菱形', 120, 90],
  flowData: ['输入输出', 160, 72],
  database: ['数据库', 120, 94],
  document: ['文档', 148, 92],
  groupFrame: ['虚线分组框', 320, 216],
  umlNote: ['UML 注释', 186, 100],
  terminator: ['开始／结束', 144, 62],
  subprocess: ['子流程', 168, 72],
  manualInput: ['手动输入', 150, 80],
  preparation: ['准备', 148, 72],
  delay: ['延迟', 140, 72],
  triangle: ['三角形', 116, 92],
  offPage: ['跨页连接', 104, 90],
} as const

export type CommonShape = keyof typeof commonShapes
export const commonShapeKinds = Object.keys(commonShapes) as CommonShape[]
export const isCommonShape = (kind: NodeKind): kind is CommonShape => Object.hasOwn(commonShapes, kind)

const outlines: Partial<Record<CommonShape, [number, number][]>> = {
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
