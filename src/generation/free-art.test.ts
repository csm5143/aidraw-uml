import { expect, it } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import { aiChatRequestSchema } from './ai-chat'
import { freeArtIntent, freeArtPrefix } from './free-art-intent'
import { freeArtSvg, readFreeArt, type FreeArt } from './free-art'

const wing = { name: '翼', d: 'M60 330Q220 20 400 60C320 200 210 220 60 330Z', fill: '#7dbced' }
const pupil = { name: '瞳孔', d: [175, 310, 14, 16] as [number, number, number, number], fill: '#183041' }
const spec: FreeArt = { title: '鸟', layers: [wing, pupil] }
const line = {
  name: '羽纹',
  d: 'M100 260Q160 160 300 128',
  stroke: '#18689e',
  width: 5,
  fill: 'none',
  opacity: 0.6,
}
const request = { mode: 'chat', prompt: '画一只鸟', freeArt: {}, history: [], attachments: [] }

it('routes art, custom avatars and follow-ups separately from diagram generation and existing edits', () => {
  for (const prompt of [
    '画一只飞鸟',
    '画一幅星空下的海洋插画',
    '在自由画布上画一个紫发小魔女头像',
    '自由绘图：玻璃灯塔',
    '设计一个花朵图标',
  ]) {
    expect(freeArtIntent(prompt, false), prompt).toBe('create')
  }
  expect(freeArtIntent('画个水壶', true)).toBe('create')
  expect(freeArtIntent(freeArtPrefix, true)).toBeUndefined()
  expect(freeArtIntent(freeArtPrefix + '玻璃水壶', false)).toBe('create')
  expect(freeArtIntent('请在尾巴旁边加一只蝴蝶', true, true)).toBe('revise')
  for (const prompt of [
    '怎么画猫？',
    '给我画一个猫咪管理系统用例图',
    '画图书借阅流程',
    '画一个快速Q版头像',
    '把头发改成粉色',
    '生成整套图',
    '画一套图',
    '请解释这幅插画',
    '把插画里的鸟换成蓝色',
    '画一个鲸鱼图标的设计流程图',
    '不要画插画',
  ]) {
    expect(freeArtIntent(prompt, true), prompt).toBeUndefined()
  }
  expect(freeArtIntent('这是什么颜色？', true, true)).toBeUndefined()
  expect(freeArtIntent('我想知道图里有几条路径', true, true)).toBeUndefined()
  expect(freeArtIntent('谢谢', true, true)).toBeUndefined()
  expect(freeArtIntent('帮我画用例图', true, true)).toBeUndefined()
})

it('keeps original curves, paint, opacity and stacking while excluding XML from labels', () => {
  const svg = freeArtSvg({
    title: '<script>',
    layers: [{ ...wing, name: '"/><image href="bad">' }, pupil, line],
  })
  expect(svg).not.toMatch(/script|image|href/)
  expect(svg).toContain(wing.d)
  expect(svg).toContain('M161 310a14 16')
  expect(svg.indexOf(pupil.fill)).toBeLessThan(svg.indexOf(line.d))
  expect(svg).toContain('stroke-width="5" opacity="0.6"')
})

it('rejects executable data, broken contours, unbounded geometry and unexpected context', () => {
  for (const invalid of [
    { d: 'M1 2" onload="x' },
    { d: 'M0 0 C1 2' },
    { d: 'M0 0Z' },
    { d: 'M0 0 l1000 0 1000 0' },
    { d: [4, 5, 6, -5] },
    { d: 'M1 1L9 9'.repeat(400) },
    { fill: 'url(#x)' },
    { fill: 'none' },
    { style: 'fill:black' },
    { opacity: 0 },
    { width: 500 },
    { stroke: 'javascript:bad' },
  ])
    expect(() => readFreeArt({ ...spec, layers: [{ ...wing, ...invalid }] })).toThrow()
  expect(() => readFreeArt({ ...spec, layers: Array(161).fill(wing) })).toThrow()
  expect(() =>
    readFreeArt({ ...spec, layers: Array(70).fill({ ...wing, d: 'M1 1L9 9'.repeat(110) }) }),
  ).toThrow()
  for (const data of [
    { avatar: {} },
    { history: [{ role: 'user', text: 'private' }] },
    { attachments: [{ type: 'text', name: 'txt', text: 'private' }] },
    { current: { kind: 'free', title: 'private' } },
  ])
    expect(aiChatRequestSchema.safeParse({ ...request, ...data }).success).toBe(false)
})

it('applies inserts and removals atomically against the original order and protects unrelated layers', () => {
  const result = readFreeArt(
    {
      edits: [
        { after: 2, layers: [line] },
        { after: 0, layers: [wing] },
        { replace: 1, layers: [] },
      ],
    },
    spec,
  )
  expect(result.layers).toEqual([wing, pupil, line])
  for (const edits of [
    [
      { replace: 1, layers: [] },
      { replace: 1, layers: [line] },
    ],
    [{ after: 3, layers: [line] }],
    [{ after: 1, layers: [pupil] }],
    [{ replace: 0, layers: [] }],
    [
      { replace: 1, layers: [] },
      { replace: 2, layers: [] },
    ],
    [{ replace: 1, layers: [wing] }],
    [],
  ])
    expect(() => readFreeArt({ edits }, spec)).toThrow()
  expect(spec.layers).toEqual([wing, pupil])
})

it('keeps the top opaque copy when a replacement repeats a detail but retains translucent overlays', () => {
  const updated = readFreeArt({ edits: [{ replace: 1, layers: [wing, pupil, line, line] }] }, spec)
  expect(updated.layers).toEqual([wing, line, line, pupil])
  expect(readFreeArt({ ...spec, layers: [pupil, wing, pupil] })).toEqual(spec)
})

it('moves a whole group without changing its palette or moving newly inserted layers', () => {
  const result = readFreeArt(
    {
      edits: [
        { after: 0, layers: [line] },
        { move: [1, 2], dx: 30, dy: -10 },
      ],
    },
    spec,
  )
  expect(result.layers).toEqual([
    line,
    { ...wing, d: 'M90 320Q250 10 430 50C350 190 240 210 90 320Z' },
    { ...pupil, d: [205, 300, 14, 16] },
  ])
  expect(() => readFreeArt({ edits: [{ move: [1, 1], dx: 10, dy: 0 }] }, spec)).toThrow()
  expect(() => readFreeArt({ edits: [{ move: [3], dx: 10, dy: 0 }] }, spec)).toThrow()
})

it('uses the artwork protocol for new designs and returns only the requested edits merged into the base', async () => {
  for (const base of [undefined, spec]) {
    const response = await generateWithAi(
      { ...request, freeArt: { base }, prompt: base ? '画上羽纹' : request.prompt },
      { baseUrl: 'https://api.deepseek.com', apiKey: 'test', model: 'test', contextWindow: 8192 },
      new AbortController().signal,
      async (_url, opts) => {
        const { messages, max_tokens } = JSON.parse(String(opts?.body))
        expect(messages).toHaveLength(2)
        expect(max_tokens).toBeLessThan(8192)
        expect(messages[0].content).toContain('贝塞尔')
        const input = JSON.parse(messages[1].content)
        expect(input.base?.layers.map((p: { id: number }) => p.id)).toEqual(base ? [1, 2] : undefined)
        const payload = base ? { edits: [{ after: 1, layers: [line] }] } : spec
        return Response.json({ choices: [{ message: { content: JSON.stringify(payload) } }] })
      },
    )
    expect(response).toEqual({
      action: 'freeArt',
      spec: base ? { ...spec, layers: [wing, line, pupil] } : spec,
    })
  }
})
