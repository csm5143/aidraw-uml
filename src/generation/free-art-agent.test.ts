import { expect, it } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import { applyArtReview, artPlan, drawArt, drawLayers } from '../../server/free-art-tools'
import { localImprovement, observeArt, prepareArt } from '../../server/free-art-view'
import { refineArt } from '../../server/free-art-detail'
import type { AiAttempt } from '../../server/ai-telemetry'
import { aiChatRequestSchema } from './ai-chat'
import { freeArtAnswer } from './free-art'

const plan = {
  layout: [['主体', 120, 120, 520, 520]],
  palette: ['#ffeedd', '#335577'],
  focus: '两眼保留反光',
}
const paper = ['path', '背景', '#ffeedd', 'M0 0H640V640H0Z']
const eye = ['oval', '左眼', '#335577', [225, 300, 28, 32]]
const drawing = { title: '猫咪', calls: [paper, eye, ['mirror', 1, 320]] }
const base = drawArt(drawing)
const request = {
  mode: 'chat',
  prompt: '自由绘图：画一只猫',
  history: [],
  attachments: [],
  freeArt: { agent: true },
}

it('discards plan metadata and accepts omitted stroke slots in translucent fills', () => {
  expect(artPlan.parse({ ...plan, type: 'json_object' })).toEqual(plan)
  expect(drawLayers([[...paper, null, null, 0.55]])[0]).toMatchObject({ opacity: 0.55 })
  expect(() => drawLayers([[...paper, null, null, 2]])).toThrow()
})

it('normalizes unambiguous width/height plans and avoids mirroring the centered base over the eyes', () => {
  expect(
    artPlan.parse({
      ...plan,
      layout: [
        ['主体', 120, 220, 390, 150],
        ['细节', 450, 110, 80, 120],
      ],
    }).layout,
  ).toEqual([
    ['主体', 120, 220, 510, 370],
    ['细节', 450, 110, 530, 230],
  ])
  expect(artPlan.safeParse({ ...plan, layout: [['主体', 500, 300, 440, 30]] }).success).toBe(false)
  expect(drawLayers([paper, eye, ['mirror', 2, 320]])).toEqual(base.layers)
  const face = ['oval', '脸', '#ffeeaa', [320, 320, 160, 160]]
  const layers = drawLayers([face, eye, ['mirror', 2, 320]])
  expect(layers.map((l) => l.name)).toEqual(['脸', '左眼', '右眼'])
  expect(observeArt({ title: '头像', layers }).hidden).toEqual([])
})

it('executes validated tool calls in order and mirrors layers without a shape template', () => {
  const layers = drawLayers([
    eye,
    ['path', '光斑', '#ffffff', 'M210 280H230L210 300Z'],
    ['mirror', 2, 320],
    ['copy', 1, 12, 5],
    ['star', '星', '#FFFFAA', 32, 15, 8, 5],
  ])
  expect(layers[2]).toMatchObject({ name: '右眼', d: [415, 300, 28, 32] })
  expect(layers[3].d).toBe('M430 280H410L430 300Z')
  expect(layers[4].d).toBe('M442 285H422L442 305Z')
  expect(layers[5].d).toMatch(/^M32 7L.*Z$/)
  for (const bad of [
    ['copy', 5, 40, 40],
    ['oval', '图', 'red', [3, 4, 5, 6]],
    ['eval', 'url', 'x'],
    ['path', '图', '#ffffff', 'M2 3" onclick='],
    ['mirror', 1, 1280],
  ])
    expect(() => drawLayers([eye, bad])).toThrow()
})

it('sends only a fresh agent request with no user image or active diagram', () => {
  expect(aiChatRequestSchema.safeParse(request).success).toBe(true)
  for (const extra of [
    { freeArt: { base, agent: true } },
    { current: { kind: 'free', title: 'private' } },
    { history: [{ role: 'user', text: 'private' }] },
    { attachments: [{ type: 'text', name: 'data', text: 'notes' }] },
  ])
    expect(aiChatRequestSchema.safeParse({ ...request, ...extra }).success).toBe(false)
})

it('keeps the unaffected paths and rejects invalid or destructive automatic edits', () => {
  const glow = ['oval', '反光', '#ffffff', [225, 295, 5, 5]]
  const update = (edits: unknown) => applyArtReview({ detail: '增加反光', edits }, base).spec
  const changed = update([
    ['after', 2, glow],
    ['move', [3], 0, 5],
  ])
  expect(changed.layers.slice(0, 2)).toEqual(base.layers.slice(0, 2))
  expect(changed.layers[3].d).toEqual([415, 305, 28, 32])
  expect(update([['replace', 2, [glow]]]).layers[1].name).toBe('反光')
  expect(update([['paint', [2, 3], '#338899']]).layers[2].fill).toBe('#338899')
  expect(update([])).toBe(base)
  expect(() => update([['move', [2, 100], 1, 2]])).toThrow()
  expect(() => update([['after', 1, Array(17).fill(glow)]])).toThrow()
  expect(() =>
    update([
      ['replace', 1, []],
      ['replace', 2, []],
      ['replace', 3, []],
    ]),
  ).toThrow()
  const view = observeArt(base)
  expect(localImprovement(view, observeArt(changed))).toBe(true)
  expect(localImprovement(view, observeArt(update([['paint', [1], '#111111']])))).toBe(false)
  expect(localImprovement(view, observeArt(update([['after', 0, glow]])))).toBe(false)
  expect(localImprovement(view, observeArt(update([['move', [3], 280, 0]])))).toBe(false)
  expect(localImprovement(view, observeArt(update([['move', [3], -190, 0]])))).toBe(false)
})

const polish = {
  zoom: [
    [225, 300, 112],
    [415, 300, 112],
  ],
  details: [
    [2, '左反光', '#ffffff', [204, 300, 15, 12], 0.9],
    [3, '右反光', '#ffffff', [394, 300, 15, 12], 0.9],
  ],
}
it('protects occluded eyes unless the prompt asks for covered eyes', () => {
  const draft = drawArt({
    title: '头像',
    calls: [...drawing.calls, ['path', '前发', '#112233', 'M100 160H540V360H100Z']],
  })
  expect(prepareArt(draft, '画头像').view.hidden).toEqual([])
  expect(prepareArt(draft, '刘海遮住双眼').spec).toEqual(draft)
})
it('filters concealed translucent accents without dropping visible siblings', () => {
  const refined = refineArt(
    {
      details: [
        [1, '背后', '#ffffff', [225, 300, 12, 12], 0.25],
        [2, '可见', '#ffffff', [225, 300, 12, 12], 0.25],
      ],
    },
    base,
    observeArt(base),
  )
  expect(refined.spec.layers.map((p) => p.name)).toEqual(['背景', '左眼', '可见', '右眼'])
  expect(drawArt({ ...drawing, calls_count: 3 })).toEqual(base)
})
it('repairs fill-only line segments and fills only a requested full-bleed background', () => {
  const draft = drawArt({
    title: '风景',
    calls: [
      ['path', '天空', '#123456', 'M0 0H640V300H0Z'],
      ['path', '湖泊', '#112233', 'M0 320H640V640H0Z'],
      ['path', '倒影', '#FFEEDD', 'M55 410H120M52 430H112'],
    ],
  })
  const prepared = prepareArt(draft, '满版风景')
  expect(prepared.view.gaps).toBe(0)
  expect(prepared.spec.layers.at(-1)).toMatchObject({ fill: 'none', stroke: '#FFEEDD' })
  expect(prepareArt(draft, '透明背景，满版').view.gaps).toBeGreaterThan(0)
})
it('accepts finite nested polygon details and rejects excessively large patches', () => {
  const refined = refineArt(
    {
      details: [
        [
          2,
          '眼神光',
          '#FFFFFF',
          [
            [
              [220, 295],
              [230, 295],
              [220, 305],
            ],
          ],
          0.8,
        ],
      ],
    },
    base,
    observeArt(base),
  )
  expect(refined.spec.layers[2].name).toBe('眼神光')
  const excessive = refineArt(
    { details: [[1, '覆盖', '#112233', 'M0 0H640V640H0Z']] },
    base,
    observeArt(base),
  )
  expect(excessive.spec).toEqual(base)
})
it('clips accents, skips wrong IDs and fully concealed inserts and maintains layer groups', () => {
  const result = refineArt(
    {
      ...polish,
      details: [
        ...polish.details,
        [2, '偏离', '#333333', [10, 10, 4, 4]],
        [18, '无效', '#334455', [200, 300, 10, 10]],
        [1, '眼下', '#221133', [225, 300, 8, 8]],
        [2, '坏数据', 'red', 'unsafe'],
      ],
    },
    base,
    observeArt(base),
  )
  expect(result.spec.layers.map((p) => p.name)).toEqual(['背景', '左眼', '左反光', '右眼', '右反光'])
  expect(result.children).toEqual(
    new Map([
      [2, [3]],
      [4, [5]],
    ]),
  )
  expect(result.view.index).toContain('左反光 197 288 219 312')
  const reviewed = applyArtReview(
    {
      detail: '调整',
      edits: [
        ['move', [2, 3], 15, 0],
        ['replace', 4, []],
      ],
    },
    result.spec,
    result.children,
  )
  expect(reviewed.spec.layers.length).toBe(3)
  expect(observeArt(reviewed.spec).index).toContain('左反光 212 288 234 312')
})
it('renders two distinct, bounded zooms from source paths even when suggested targets overlap', () => {
  const initial = observeArt(base)
  const { crops, png } = initial.magnify([
    [1, 3, 48],
    [1, 3, 48],
  ])
  expect(crops[0]).toEqual([0, 0, 96, 96])
  expect(crops).toHaveLength(2)
  expect(crops[1]).not.toEqual(crops[0])
  expect(png).not.toBe(initial.png)
  expect(initial.magnify([]).crops).toHaveLength(2)
})
async function runAgent(review: unknown, detail: unknown = { details: [] }) {
  const attempts: AiAttempt[] = []
  let calls = 0
  const result = await generateWithAi(
    request,
    { baseUrl: 'https://api.deepseek.com', model: 'test', apiKey: 'test' },
    new AbortController().signal,
    async (_url, init) => {
      const { messages, max_tokens } = JSON.parse(String(init?.body))
      const input = messages[1].content
      calls++
      if (calls === 1) expect(JSON.parse(input)).toEqual({ prompt: request.prompt })
      if (calls === 2) expect(JSON.parse(input)).toEqual({ prompt: request.prompt, plan })
      if (calls >= 3) {
        expect(max_tokens).toBeLessThanOrEqual(1900)
        expect(input[1].image_url.url).toMatch(/^data:image\/png;base64,iVBOR/)
        expect(input[0].text).toContain('右眼')
        expect(input[0].text).not.toContain('M0 0H640')
        if (review === 'unavailable') return new Response('', { status: 415 })
        if (calls === 4) expect(JSON.parse(input[0].text).crops).toHaveLength(2)
      }
      const content =
        calls === 4 && typeof review === 'string'
          ? review
          : JSON.stringify([plan, drawing, detail, review][calls - 1])
      return Response.json({
        choices: [{ message: { content }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 100, completion_tokens: 50 },
      })
    },
    (attempt) => attempts.push(attempt),
  )
  expect(calls).toBe(review === 'unavailable' ? 3 : 4)
  expect(attempts.map((a) => a.phase)).toEqual([
    'art-plan',
    'initial',
    'art-detail',
    ...(calls === 4 ? ['art-review'] : []),
  ])
  return { result: freeArtAnswer.parse(result), attempts }
}
it('plans, draws, sees a raster preview and corrects once, accounting for every call', async () => {
  const { result, attempts } = await runAgent({
    detail: '补画反光',
    edits: [['after', 3, [['oval', '亮点', '#ffffff', [225, 300, 5, 5]]]]],
  })
  expect(result.agent?.status).toBe('adjusted')
  expect(result.agent?.original).toEqual(base)
  expect(result.spec.layers.length).toBe(4)
  expect(attempts.reduce((sum, a) => sum + a.inputTokens! + a.outputTokens!, 0)).toBe(600)
})
it('preserves detail when zoom review fails and returns to the draft on a failed detail pass', async () => {
  const refined = await runAgent('invalid', polish)
  expect(refined.result.spec.layers).toHaveLength(5)
  expect(refined.result.agent?.original).toEqual(base)
  const failed = await runAgent({ detail: '保留', edits: [] }, { wrong: true })
  expect(failed.result.spec).toEqual(base)
  expect(failed.attempts[2].outcome).toBe('invalid-draft')
})
it('never repeats generation or loses a valid drawing when vision is unavailable or a fix fails', async () => {
  for (const [status, review] of [
    ['skipped', 'unavailable'],
    ['kept', { detail: '保留', edits: [] }],
    ['rejected', { detail: '误改', edits: [['move', [8], 1, 2]] }],
    ['rejected', { detail: '误改', edits: [['paint', [1], '#000000']] }],
  ] as const) {
    const { result } = await runAgent(review)
    expect(result.agent?.status).toBe(status)
    expect(result.spec).toEqual(base)
  }
})

it('retries an invalid tool call without enabling reasoning or repeating planning', async () => {
  const attempts: AiAttempt[] = []
  const replies = [
    plan,
    { ...drawing, calls: [['copy', 5, 10, 10]] },
    drawing,
    { details: [] },
    { detail: '保留', edits: [] },
  ]
  const thinking: string[] = []
  const result = await generateWithAi(
    request,
    { baseUrl: 'https://api.deepseek.com', model: 'test', apiKey: 'test' },
    new AbortController().signal,
    async (_url, init) => {
      thinking.push(JSON.parse(String(init?.body)).thinking.type)
      return Response.json({
        choices: [{ message: { content: JSON.stringify(replies.shift()) }, finish_reason: 'stop' }],
      })
    },
    (attempt) => attempts.push(attempt),
  )
  expect(freeArtAnswer.parse(result).spec).toEqual(base)
  expect(attempts.map((a) => a.phase)).toEqual(['art-plan', 'initial', 'repair', 'art-detail', 'art-review'])
  expect(thinking).toEqual(Array(5).fill('disabled'))
})

it('only repairs a missing outer edits bracket when the resulting tool call validates', async () => {
  const { result } = await runAgent(
    '{"detail":"补光","edits":[["after",3,["oval","小点","#FFFFFF",[225,300,5,5]]]}',
  )
  expect(result.agent?.status).toBe('adjusted')
  const bad = await runAgent('{"detail":"错误","edits":[["eval",3,[]]}')
  expect(bad.result.agent?.status).toBe('rejected')
})
