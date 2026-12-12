import { expect, it } from 'vitest'
import { artPlan, drawArt, drawLayers, applyArtReview } from '../../server/free-art-tools'
import { observeArt, prepareArt } from '../../server/free-art-view'
import { refineArt } from '../../server/free-art-detail'
import { finishArt } from '../../server/free-art-finish'
import { readFreeArt } from './free-art'

const paper = ['path', '纸', '#F4F0CF', 'M0 0H640V640H0Z']
const subject = ['path', '主体', '#B55A41', 'M200 120H400V420H200Z']
const base = drawArt({ title: '轮廓', calls: [paper, subject] })
const visible = observeArt(base)
const strokes = [
  [240, 150, 220, 230, 244, 310, 21],
  [250, 150, 240, 220, 255, 300, 14],
]
const extension = [255, 230, 200, 295, 168, 270, 38]

it('omits zero-ink draft commands while preserving mirror counts and strict replacements', () => {
  const empty = [
    'brush',
    '空笔',
    '#ff4433',
    [
      'leaf',
      0,
      [
        [151, 200],
        [123, 150],
      ],
    ],
  ]
  const clear = [...subject, 'none', 0, 0]
  const result = drawArt({
    title: '复制',
    calls: [paper, ['oval', '左眼', '#334455', [182, 250, 22, 12]], empty, clear, ['mirror', 3, 320]],
  })
  expect(result.layers.map((p) => p.name)).toEqual(['纸', '左眼', '右眼'])
  expect(() => applyArtReview({ detail: '替换', edits: [['replace', 2, [clear]]] }, base)).toThrow()
})

it('seats a silhouette and its highlights on a nearby support without moving other items', () => {
  const scene = drawArt({
    title: '山林',
    calls: [
      paper,
      ['path', '草地', '#123443', 'M0 500H640V640H0Z'],
      ['path', '树冠', '#102030', 'M220 300L270 480H170Z'],
      ['oval', '树冠高光', '#efefef', [216, 420, 6, 12]],
    ],
  })
  const result = finishArt(scene, '山林')
  const after = observeArt(result)
  expect(after.bounds[2][3]).toBeGreaterThan(500)
  expect(after.bounds[3][3] - 432).toEqual(after.bounds[2][3] - 480)
  expect(result.layers.slice(0, 2)).toEqual(scene.layers.slice(0, 2))
  expect(finishArt(scene, '悬浮的树')).toBe(scene)
})

it('restores a hidden ornament without revealing deliberately tucked clothing', () => {
  const scene = drawArt({
    title: '衣领',
    calls: [
      paper,
      ['oval', '胸针', '#ffee66', [302, 180, 18, 18]],
      ['path', '外套', '#224477', 'M200 130H430V550H200Z'],
    ],
  })
  expect(finishArt(scene, '画胸针').layers.at(-1)?.name).toBe('胸针')
  expect(finishArt(scene, '胸针藏在外套里')).toBe(scene)
})

it('moves detached belly texture onto the painted surface without relocating the body', () => {
  const scene = drawArt({
    title: '动物',
    calls: [
      paper,
      ['path', '躯干', '#244688', 'M100 100H510V360H100Z'],
      ['path', '腹部', '#88bbee', 'M160 370H420V410H160Z'],
      ['path', '腹纹', '#5588ff', 'M190 420Q270 424 360 420', '#5588ff', 2],
    ],
  })
  const after = observeArt(finishArt(scene, '动物'))
  expect(after.bounds[2][1]).toBeLessThan(360)
  expect(after.bounds[3][3]).toBeLessThanOrEqual(after.bounds[2][3])
  expect(after.bounds[1]).toEqual([100, 100, 510, 360])
})

it('carries a small form design through planning without invalidating a usable legacy plan', () => {
  const plan = { layout: [['部位', 12, 24, 60, 74]], palette: ['#000000', '#AAFFEE'], focus: '光源' }
  const forms = [['衣领', '沿颈部折返，向下压住外套']]
  expect(artPlan.parse({ ...plan, forms }).forms).toEqual(forms)
  expect(artPlan.parse({ ...plan, forms: Array(5).fill(['部位', ['抬起', '接入底色']]) }).forms?.[4]).toEqual(
    ['部位', '抬起，接入底色'],
  )
  expect(artPlan.parse({ ...plan, forms: '标题' }).layout).toEqual(plan.layout)
})

it('restores explicitly requested shapes below misplaced backdrops without crossing intentional occluders', () => {
  const sun = ['oval', '太阳', '#ffeebb', [320, 120, 40, 40]]
  const cover = ['path', '天空', '#114466', 'M0 0H640V210H0Z']
  const scene = drawArt({ title: '山景', calls: [paper, sun, cover, subject] })
  expect(prepareArt(scene, '太阳与山').view.hidden).not.toContain('太阳')
  expect(prepareArt(scene, '太阳被云遮住').spec).toBe(scene)
  const blocked = drawArt({
    title: '山景',
    calls: [paper, sun, [...cover.slice(0, 1), '山', ...cover.slice(2)]],
  })
  expect(prepareArt(blocked, '太阳').spec).toBe(blocked)
})

it('flags low contrast only where the actual underlying paint matches', () => {
  const spot = ['oval', '圆点', '#b55a41', [264, 174, 18, 18]]
  const scene = drawArt({ title: '叠色', calls: [paper, subject, spot, ['copy', 1, 210, 0]] })
  const lines = observeArt(scene).index.split('\n')
  expect(lines[2]).toContain('同色')
  expect(lines[3]).not.toContain('同色')
})

it('accepts equivalent flattened brush/effect tuples without relaxing paint or width validation', () => {
  const line = [
    [245, 190],
    [266, 200],
    [288, 246],
  ]
  const gradient = ['linear', '#4499AA', 90, 0.2]
  const a = refineArt(
    {
      effects: [[2, 'gradient', gradient]],
      details: [
        [2, '线', '#ffffff', 'leaf', 8, line],
        [2, '无效', '#ffffff', 'leaf', 0, line],
      ],
    },
    base,
    visible,
  )
  const b = refineArt(
    { effects: [[2, { gradient }]], details: [[2, '线', '#ffffff', ['leaf', 8, line]]] },
    base,
    visible,
  )
  expect(a.spec).toEqual(b.spec)
  expect(a.spec.layers).toHaveLength(3)
  expect(a.spec.layers[1].effects?.gradient?.[3]).toBe(1)
})

it('groups multiple curved sweeps in one named layer and permits mirrored copies in review', () => {
  const [left, right] = drawLayers([
    ['flow', '左弧光', '#ffeed1', strokes, 0.65],
    ['mirror', 1, 320],
  ])
  expect(left.opacity).toBe(0.65)
  expect(String(left.d).match(/Z/g)).toHaveLength(2)
  expect(right.name).toBe('右弧光')
  const next = applyArtReview(
    { detail: '加弧光', edits: [['after', 2, [['flow', '左弧光', '#ffeed1', strokes, 0.65]]]] },
    base,
  )
  expect(next.spec.layers[2]).toEqual(left)
  for (const invalid of [
    Array(11).fill(extension),
    [1, 2, 3, 4, 1, 2, 5],
    [1, 2, 3, 4, 5, 6, 1000],
    ['url()'],
  ])
    expect(() => drawLayers([['flow', '笔触', '#ffeed1', invalid]])).toThrow()
})

it('extends an existing contour at attached roots while rejecting detached or excessive tips', () => {
  const detached = [174, 242, 158, 255, 166, 302, 12]
  const huge = [260, 244, 151, 310, 60, 210, 32]
  const grow = (rows: unknown[]) => refineArt({ forms: [[2, 'grow', rows]] }, base, visible)
  expect(grow([detached, huge]).spec).toBe(base)
  const result = grow([extension, detached, huge])
  expect(result.spec).toEqual(grow([extension]).spec)
  expect(result.spec.layers).toHaveLength(2)
  expect(result.view.bounds[1][0]).toBeLessThan(195)
  expect(result.view.visible[1]).toBeGreaterThan(visible.visible[1])
  expect(result.spec.layers[0]).toEqual(base.layers[0])
  expect(readFreeArt(result.spec)).toEqual(result.spec)
})

it('protects a small feature behind an extension and keeps valid independent details', () => {
  const before = drawArt({
    title: '遮挡',
    calls: [paper, ['oval', '眼睛', '#112233', [187, 292, 5, 5]], subject],
  })
  const result = refineArt(
    {
      forms: [
        [3, 'grow', [extension]],
        [2, 'bad', strokes],
        [3, 'fold', strokes],
      ],
    },
    before,
    observeArt(before),
  )
  expect(result.spec.layers[2].d).toEqual(before.layers[2].d)
  expect(result.children.get(3)).toEqual([4, 5])
  expect(result.view.hidden).toHaveLength(0)
})

it('places paired light and dark folds inside a contour and moves them with their parent', () => {
  const step = refineArt(
    { forms: [[2, 'fold', [[145, 180, 240, 204, 270, 260, 20], ...strokes]]] },
    base,
    visible,
  )
  expect(step.spec.layers.map((l) => l.name)).toEqual(['纸', '主体', '主体·暗部', '主体·亮部'])
  for (const [l, t, r, b] of step.view.bounds.slice(2)) {
    expect(l).toBeGreaterThanOrEqual(200)
    expect(t).toBeGreaterThanOrEqual(120)
    expect(r).toBeLessThanOrEqual(400)
    expect(b).toBeLessThanOrEqual(420)
  }
  const after = applyArtReview(
    { detail: '整体平移', edits: [['move', [2], 10, 5]] },
    step.spec,
    step.children,
  )
  expect(observeArt(after.spec).bounds[3][0]).toBe(step.view.bounds[3][0] + 10)
})

it('locates a detail anchor on the visible part of a partly hidden shape', () => {
  const spec = drawArt({
    title: '遮挡',
    calls: [paper, subject, ['path', '前景', '#EEEFFF', 'M255 100H450V450H255Z']],
  })
  const view = observeArt(spec)
  const anchor = view.index.split('\n')[1].match(/@(\d+),(\d+)/)
  expect(Number(anchor?.[1])).toBeGreaterThan(200)
  expect(Number(anchor?.[1])).toBeLessThan(255)
})
