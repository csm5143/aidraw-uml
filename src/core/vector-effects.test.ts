import { expect, it } from 'vitest'
import { applyArtReview, drawArt, drawLayers } from '../../server/free-art-tools'
import { observeArt } from '../../server/free-art-view'
import { refineArt } from '../../server/free-art-detail'
import { renderSvg } from '../export/export'
import { EditorEngine } from './editor'
import { decodeDocument } from './migrations'
import { emptyDiagram, makeNode } from './model'
import { vectorPathSchema } from './vector-path'
import { bendPath, stamps, vectorEffects } from './vector-effects'

const d = 'M0 0H100V100H0Z'
const effects = vectorEffects.parse({
  gradient: ['linear', '#FF9966', 90, 1],
  shade: ['#362846', 3, 5, 0.35],
  pattern: ['#FFFFAA', 12, 6, 4],
  bend: [50, 0, 0, 12, 25],
})

it('retains the source contour and all effect parameters through history and serialization', () => {
  const vectorPath = vectorPathSchema.parse({ d, width: 100, height: 100, transform: [1, 0, 0, 1, 0, 0] })
  const shape = { ...makeNode('vectorPath', { x: 10, y: 10 }), vectorPath, width: 100, height: 100 }
  const engine = new EditorEngine({ ...emptyDiagram('free'), nodes: [shape] })
  engine.updateNode(shape.id, { vectorPath: { ...vectorPath, effects } })
  engine.undo()
  expect(engine.getSnapshot().document.nodes[0].vectorPath?.effects).toBeUndefined()
  engine.redo()
  const doc = decodeDocument(JSON.parse(JSON.stringify(engine.getSnapshot().document)))
  expect(doc.nodes[0].vectorPath).toEqual({ ...vectorPath, effects })
  const { svg } = renderSvg(doc)
  expect(svg).toContain('data-aidraw-d="' + d + '"')
  expect(svg).toContain('<linearGradient')
  expect(svg).toContain('<clipPath')
  expect(svg).toContain('fill-rule="evenodd"')
  expect(svg).not.toMatch(/NaN|Infinity/)
})

it('bends a long line locally, leaving distant points and closed subpaths intact', () => {
  const path = bendPath(d, effects.bend)
  expect(path).toMatch(/^M0 0C/)
  expect(path).toContain(' 50 12C')
  expect(path.endsWith(' 0 0Z')).toBe(true)
  expect(bendPath(d, [50, 0, 0, 0, 25])).toBe(d)
  expect(bendPath('M0 0q10 20 20 0t20 0M40 0a10 10 0 1 0 20 0Z', effects.bend).match(/M/g)).toHaveLength(2)
})

it('distributes marks only on drawn portions of disconnected contours', () => {
  const marks = stamps('M0 0H10 M1000 0h10', ['#ffeeaa', 4, 2, 1])
  expect(marks.match(/M[\d.]+ 0/g)).toEqual(['M1.5 0', 'M6.5 0', 'M1001.5 0', 'M1006.5 0'])
  expect(stamps('M3 4Z', effects.pattern)).toBe('')
})

it('rejects external paints, excessive counts, invalid opacity and oversized deformation', () => {
  for (const value of [
    { gradient: ['linear', 'url(#a)', 0, 1] },
    { pattern: ['#ff0000', 65, 2, 2] },
    { shade: ['#ffffff', 1, 1, 1.1] },
    { bend: [25, 25, 49, 0, 20] },
    { filter: 'javascript:' },
  ])
    expect(vectorEffects.safeParse(value).success).toBe(false)
})

const backdrop = ['path', '背景', '#ffffff', 'M0 0H640V640H0Z']
const circle = ['oval', '圆形', '#ff5555', [320, 320, 120, 120]]
const spec = drawArt({ title: '测试', calls: [backdrop, circle] })
it('preserves solid subjects by default in both refinement and review, allowing explicit fades', () => {
  const view = observeArt(spec)
  const gradient = ['radial', '#204080', 0, 0.4]
  const payload = {
    effects: [
      [2, { gradient }],
      [1, { invalid: 1 }],
    ],
  }
  const refined = refineArt(payload, spec, view, '透明背景，红球')
  expect(refined.spec.layers[1].effects?.gradient?.[3]).toBe(1)
  expect(refined.spec.layers[0]).toEqual(spec.layers[0])
  expect(refineArt(payload, spec, view, '红球逐渐透明').spec.layers[1].effects?.gradient).toEqual(gradient)
  expect(gradient[3]).toBe(0.4)
  const reviewed = applyArtReview(
    { detail: '光影', edits: [['effect', 2, { ...effects, gradient }]] },
    spec,
  ).spec
  expect(reviewed.layers[1].effects).toEqual({ ...effects, gradient: ['radial', '#204080', 0, 1] })
  expect(observeArt(reviewed).pixels).not.toEqual(view.pixels)
  expect(spec.layers[1].effects).toBeUndefined()
})

it('accepts shorthand opacity and refuses grouped replacements that erase a silhouette', () => {
  expect(drawLayers([[...circle, 0.45]])[0].opacity).toBe(0.45)
  expect(() => drawLayers([[...circle, 2]])).toThrow()
  const noop = ['move', [2], 0, 0]
  expect(applyArtReview({ detail: '保留', edits: [noop] }, spec).spec).toBe(spec)
  const tiny = ['oval', '小点', '#ff4455', [320, 320, 5, 8]]
  expect(() =>
    applyArtReview(
      { detail: '重画', edits: [noop, ['replace', 2, tiny]] },
      spec,
      new Map(),
      observeArt(spec).bounds,
    ),
  ).toThrow(/轮廓/)
})
