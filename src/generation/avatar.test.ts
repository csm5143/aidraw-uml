import { expect, it } from 'vitest'
import svgpath from 'svgpath'
import { generateWithAi } from '../../server/diagram-ai'
import { DIAGRAM_NODE_LIMIT } from '../core/model'
import { svgPathData } from '../core/vector-path'
import { avatarArt } from './avatar-art'
import { avatarSpec, readAvatarSpec, revisesAvatar, wantsAvatar, type AvatarSpec } from './avatar-spec'
import { aiChatRequestSchema } from './ai-chat'

const spec: AvatarSpec = {
  title: '蓝莓布丁',
  hair: '#607bc3',
  eyes: '#4b7ed8',
  skin: '#ffebdf',
  outfit: '#3f507d',
  accent: '#617ab7',
  background: '#e7eeff',
  hairstyle: 'long',
  bangs: 'swept',
  expression: 'pout',
  ears: 'human',
  headwear: 'lace',
  clip: 'bow',
  clothing: 'maid',
  glasses: false,
  ahoge: true,
  sparkles: true,
  tilt: 3,
}

it('detects text avatar requests without hijacking diagrams, questions or color edits', () => {
  expect(wantsAvatar('蓝色短发、猫耳、浅色背景的动漫头像')).toBe(true)
  expect(wantsAvatar('动漫头像怎么画？')).toBe(false)
  expect(revisesAvatar('改成眨眼，其他不要改动')).toBe(true)
  expect(revisesAvatar('帮我修改活动图')).toBe(false)
  for (const prompt of [
    '帮我画一个蓝色头发的动漫头像',
    'Q版头像，金发蓝眼',
    '在自由画布画一位二次元少女',
    'draw a chibi avatar',
  ])
    expect(wantsAvatar(prompt), prompt).toBe(true)
  for (const prompt of [
    '如何生成动漫头像？',
    '把头像改成粉色',
    '画头像上传流程图',
    '画头像管理系统用例图',
    '画一张类图，用户拥有头像',
    '不要画头像',
    '画一只蓝色蝴蝶',
  ])
    expect(wantsAvatar(prompt), prompt).toBe(false)
  expect(revisesAvatar('把眼睛改成绿色，其他不变')).toBe(true)
  expect(revisesAvatar('为什么头发是蓝色？')).toBe(false)
})

it('rejects arbitrary markup, malformed colors, excessive angles and mixed requests', () => {
  expect(() => avatarArt({ ...spec, hair: 'url(https://example.com)' })).toThrow()
  expect(() => readAvatarSpec({ tilt: 9000 }, spec)).toThrow()
  expect(() => readAvatarSpec({ d: 'M0 0Z' }, spec)).toThrow()
  expect(() => readAvatarSpec({}, spec)).toThrow()
  const input = {
    mode: 'chat',
    prompt: '画个头像',
    avatar: {},
    history: [],
    attachments: [{ type: 'text', name: 'private', text: 'notes' }],
  }
  expect(aiChatRequestSchema.safeParse(input).success).toBe(false)
  expect(avatarArt({ ...spec, title: '<script>alert(1)</script>' }).svg).not.toContain('script')
})

it('produces bounded editable curves for each hairstyle, expression and accessory', () => {
  for (let i = 0; i < 7; i++) {
    const variant = avatarSpec.parse({
      ...spec,
      hairstyle: avatarSpec.shape.hairstyle.options[i % 5],
      expression: avatarSpec.shape.expression.options[i],
      bangs: avatarSpec.shape.bangs.options[i % 3],
      ears: avatarSpec.shape.ears.options[i % 4],
      headwear: avatarSpec.shape.headwear.options[i % 3],
      clip: avatarSpec.shape.clip.options[i % 5],
      clothing: avatarSpec.shape.clothing.options[i % 4],
      glasses: i % 2 === 0,
      tilt: i % 2 ? 8 : -8,
    })
    const { svg, labels } = avatarArt(variant)
    const paths = [...svg.matchAll(/<path d="([^"]+)"/g)].map((m) => m[1])
    expect(paths.length).toBeGreaterThan(65)
    expect(paths.length).toBeLessThan(DIAGRAM_NODE_LIMIT)
    expect(labels).toHaveLength(paths.length)
    expect(labels).toContain('头发')
    expect(labels).toContain('眼睛')
    expect(svg).not.toMatch(/NaN|undefined|<image|<text/)
    for (const d of paths) {
      expect(svgPathData.safeParse(d).success, d).toBe(true)
      expect(svgpath(d)).toMatchObject({ err: '' })
    }
  }
  expect(avatarArt({ ...spec, background: 'transparent', sparkles: false }).labels).not.toContain('背景')
})

it('sends only text and optional draft parameters and merges a follow-up without rewriting other details', async () => {
  const call = async (prompt: string, reply: object, base?: AvatarSpec) =>
    generateWithAi(
      {
        mode: 'chat',
        prompt,
        history: [],
        attachments: [],
        avatar: { base },
      },
      { baseUrl: 'https://model.example', apiKey: 'test', model: 'test' },
      new AbortController().signal,
      async (_url, options) => {
        const { messages } = JSON.parse(String(options?.body))
        expect(messages).toHaveLength(2)
        expect(JSON.parse(messages[1].content)).toEqual({ prompt, base })
        expect(messages[0].content).toContain('hairstyle')
        return Response.json({ choices: [{ message: { content: JSON.stringify(reply) } }] })
      },
    )
  expect(await call('画个蓝色头发的动漫头像', spec)).toEqual({ action: 'avatar', spec })
  const patch = { expression: 'wink', clip: 'flower' }
  expect(await call('改成眨眼和花朵发夹', patch, spec)).toEqual({
    action: 'avatar',
    spec: { ...spec, ...patch },
  })
})
