import { expect, it } from 'vitest'
import { brushKinds, brushOutline } from './vector-brush'
import { inkPath, inkNodePoints, makeInkNode } from './freehand'
import { decodeDocument } from './migrations'
import { emptyDiagram } from './model'
import { renderSvg } from '../export/export'
import { applyArtReview, drawArt } from '../../server/free-art-tools'
import { refineArt } from '../../server/free-art-detail'
import { observeArt, prepareArt } from '../../server/free-art-view'
import { artLayer } from '../generation/free-art'

const points = [
  { x: 100, y: 100, pressure: 0.5 },
  { x: 122, y: 134, pressure: 0.5 },
  { x: 100, y: 185, pressure: 0.5 },
]
const coords = points.map(({ x, y }) => [x, y])
const paper = ['path', '背景', '#EEEEEE', 'M0 0H640V640H0Z']

it.each(brushKinds)('shares %s outlines between stylus, AI, saved document and export', (kind) => {
  const style = { kind, width: 36, brush: true, color: '#112233' }
  const node = makeInkNode(points, style)
  const preview = inkPath(points, 36, true, kind)
  const spec = drawArt({ title: '测试', calls: [['brush', '线条', '#112233', [kind, 36, coords]]] })
  expect(spec.layers[0].d).toBe(preview.d)
  expect(preview.d).toMatch(/^M.+C.+Z$/)
  const saved = decodeDocument(JSON.parse(JSON.stringify({ ...emptyDiagram('free'), nodes: [node] })))
  const restored = saved.nodes[0]
  expect(restored.ink?.nib).toEqual({ kind, width: 36 })
  const local = inkNodePoints(restored)
  expect(local[0].x + restored.x).toBeCloseTo(100)
  expect(renderSvg(saved).svg).toContain(inkPath(local, 36, true, kind).d)
})

it('reverses the crescent, keeping the cutout transparent and the bow inside selection bounds', () => {
  const drag = [points[0], points[2]]
  const bounds = (pair: typeof drag) =>
    observeArt(
      drawArt({
        title: '月牙',
        calls: [['brush', '月', '#FFFFAA', ['crescent', 6, pair.map((p) => [p.x, p.y])]]],
      }),
    ).bounds[0]
  const a = bounds(drag),
    b = bounds(drag.toReversed())
  expect(a[0]).toBeLessThan(65)
  expect(a[2]).toBe(100)
  expect(b[0]).toBe(100)
  expect(b[2]).toBeGreaterThan(135)
  const node = makeInkNode(drag, { kind: 'crescent', width: 6, brush: false })
  expect(node.x).toBeLessThan(a[0])
  expect(node.x + node.width).toBeGreaterThan(b[2])
})

it('responds to pressure and rejects malformed or unbounded tool arguments', () => {
  const stylus = points.map((p, i) => ({ ...p, pressure: [0.1, 0.9, 0.5][i] }))
  expect(inkPath(stylus, 20, true, 'spline')).not.toEqual(inkPath(stylus, 20, false, 'spline'))
  const stroke = (d: unknown) => artLayer.safeParse({ name: '线', fill: '#123456', d }).success
  expect(stroke(['spline', [2, 15, 0], coords])).toBe(true)
  for (const data of [
    ['spline', [20, 0], coords],
    ['leaf', 200, coords],
    ['eval', 3, coords],
    ['leaf', 0, coords],
    [
      'drop',
      15,
      [
        [0, 0],
        [0, 0],
      ],
    ],
    ['drop', 20, Array(100).fill(coords[0])],
  ])
    expect(stroke(data)).toBe(false)
  for (const kind of brushKinds) {
    const d = brushOutline(
      kind,
      Array.from({ length: 1024 }, (_, i) => ({ x: i, y: Math.sin(i / 10) * 80, width: 15 })),
    )
    expect(d).not.toMatch(/NaN|Infinity/)
    expect(d.length).toBeLessThan(20000)
    expect(inkPath([points[0]], 15, true, kind).d).toContain('a')
  }
})

it('allows clipped brush accents and mirrored or locally inserted brush layers', () => {
  const shape = ['leaf', 16, coords]
  const spec = drawArt({
    title: '弧线',
    calls: [paper, ['brush', '左弧光', '#123456', shape], ['mirror', 1, 320]],
  })
  expect(spec.layers[2].name).toBe('右弧光')
  const result = refineArt(
    { details: [[2, '光', '#FFFFFF', ['taper', 5, coords], 0.75]] },
    spec,
    observeArt(spec),
  )
  expect(result.spec.layers[2].name).toBe('光')
  const updated = applyArtReview(
    { detail: '加一笔', edits: [['after', 3, [['brush', '新笔触', '#654321', shape]]]] },
    spec,
  )
  expect(updated.spec.layers).toHaveLength(4)
})

it('keeps attached decoration aligned when lifting a brim, except for intended occlusion', () => {
  const spec = drawArt({
    title: '头像',
    calls: [
      paper,
      ['oval', '左眼白', '#ffffff', [225, 300, 28, 32]],
      ['oval', '左眉', '#222222', [225, 252, 25, 5]],
      ['path', '帽檐', '#334455', 'M120 205H520V310H120Z'],
      ['oval', '帽冠', '#334455', [320, 150, 100, 125]],
      ['oval', '帽徽', '#ffccaa', [300, 245, 16, 16]],
    ],
  })
  const before = observeArt(spec),
    after = prepareArt(spec, '大眼睛')
  expect(before.hidden).toContain('左眉')
  expect(after.view.hidden).not.toContain('左眉')
  expect(after.view.bounds[5][3]).toBeLessThan(after.view.bounds[3][3])
  expect(prepareArt(spec, '帽檐盖住眉毛').spec).toEqual(spec)
})

it('constrains a group translation at the edge without detaching its pieces', () => {
  const spec = drawArt({
    title: '右岸',
    calls: [
      paper,
      ['oval', 'A', '#222222', [560, 325, 20, 32]],
      ['oval', 'B', '#333333', [615, 280, 20, 28]],
    ],
  })
  const before = observeArt(spec)
  const move = applyArtReview(
    { detail: '右移', edits: [['move', [2, 3], 80, 0]] },
    spec,
    new Map(),
    before.bounds,
  )
  const view = observeArt(move.spec)
  expect(view.outside).toBe(0)
  expect(view.bounds[2][0] - view.bounds[1][0]).toBe(55)
  expect(view.bounds[2][0]).toBeGreaterThan(before.bounds[2][0])
})
