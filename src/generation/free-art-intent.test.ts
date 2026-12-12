import { describe, expect, it } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import { aiChatRequestSchema } from './ai-chat'
import { asksPreviewPathCount, illustrationIntent } from './free-art-intent'

describe('choose a drawing tool by the requested output', () => {
  const decide = (prompt: string, freeCanvas = false) => illustrationIntent(prompt, { freeCanvas })
  it('distinguishes a preview count from an edit, a scoped count or a multi-part request', () => {
    for (const prompt of ['这张图有多少条路径', '图里有几条路径？', '当前预览一共有几条可编辑的矢量路径'])
      expect(asksPreviewPathCount(prompt)).toBe(true)
    for (const prompt of ['选中的有几条路径', '有几条路径需要改色', '加几条路径', '头发有多少条路径'])
      expect(asksPreviewPathCount(prompt)).toBe(false)
  })
  it.each([
    '画一只飞鸟',
    '在自由画布上画一个紫发小魔女头像',
    '给图书管理系统设计一个蓝色图标',
    '给数据库软件设计一个吉祥物',
    '设计一张校园艺术节海报',
    '画一个鲸鱼图标',
    '画一头蓝鲸在星空中游动',
    '设计一个红色花朵 logo',
    '画一张动漫头像',
    '请帮我画个水壶',
    '自由绘图：玻璃灯塔',
    '自由绘图: 灯塔',
    'Draw a vector illustration of a fox',
    'create a mascot for a delivery system',
    '请帮我做个小鸟图标',
    '设计一个猫咪图标，不要画背景',
    '画一幅海景',
  ])('creates standalone artwork on either canvas for %s', (prompt) => {
    for (const free of [true, false]) expect(decide(prompt, free)).toBe('create')
  })

  it.each([
    '画一张手绘风格的登录流程图',
    '画一只猫从领养到登记的业务流程',
    '画一个猫咪头像上传流程',
    '给管理系统画图标上传的活动图',
    '画一个动漫人物管理系统用例图',
    '画一幅软件模块之间的调用关系示意图',
    '创建一个数据库',
    '画一份论文里的图书借阅系统架构',
    '画一张普通的 E-R 图',
    '生成两张活动图',
    '生成整套课设图',
    '画一个 UML 类图',
    '生成一张折线图',
    '画一张校园路线图',
    '画一张头像设置界面',
    '画一个矢量图标的设计流程图',
    'Draw a cartoon style flowchart',
    'Create a diagram of the avatar upload workflow',
    '画客户端 → 服务端 → 数据库',
    '给我写一个生成插画的提示词',
    '我想知道什么时候用自由绘图',
    '自由绘图：先别画，只讨论头像配色',
    '卡通头像怎么画？',
    '你能画一只猫吗',
    '我想了解AI能不能画头像',
    '不要生成插画',
    '先别画一只鲸鱼',
    '评价这幅动漫插画',
    '把插画里的鸟换成蓝色',
    '帮我调整头像颜色',
    '把头像改为蓝色，其他不变',
    '选中路径改成粉色',
    '在这张图上再画一只鸟',
    'What is an illustration?',
    'Do not draw a logo',
    '画一张图',
    '你觉得画一只猫难不难',
    '帮我制作一个头像生成器',
    '讲讲怎么设计一个海报',
    '画一幅猫咪和小狗的关系',
    '不用自由绘图，画一只猫',
    '生成一个头像管理页面',
    '把这个头像做成贴纸',
    '给我画一个学生和课程之间的一对多联系',
  ])('preserves other workflows for %s', (prompt) => {
    for (const free of [true, false]) expect(decide(prompt, free)).toBeUndefined()
  })

  it('respects selection, attachments, pending tasks and template previews', () => {
    expect(illustrationIntent('画一只猫', { freeCanvas: true, blocked: true })).toBeUndefined()
    expect(illustrationIntent('画一个头像', { freeCanvas: true, selection: true })).toBeUndefined()
    expect(illustrationIntent('生成动漫头像', { freeCanvas: true, preview: 'other' })).toBeUndefined()
    expect(illustrationIntent('手绘头像', { freeCanvas: true, continuing: true })).toBeUndefined()
    expect(decide('画一个快速Q版头像')).toBe('avatar')
    expect(illustrationIntent('换成双马尾', { freeCanvas: true, preview: 'avatar' })).toBe('reviseAvatar')
  })

  it('only edits a preview on an actionable follow-up', () => {
    const context = { freeCanvas: true, preview: 'art' as const }
    for (const prompt of [
      '头发换成粉色',
      '再加一颗星星',
      '把树往右移动',
      '请在尾巴旁边画一只蝴蝶',
      '去掉背景',
      '眼睛再大一点',
      '把头发换成粉色，其他不要改',
    ])
      expect(illustrationIntent(prompt, context), prompt).toBe('revise')
    for (const prompt of [
      '很好',
      '谢谢',
      '这张图挺漂亮',
      '这张图有多少条路径',
      '这张画的背景是什么颜色',
      '可以解释一下吗',
      '改图之前先别画',
      '画订单审批流程图',
      '我觉得这个改得不错',
      '先不改了',
      '修改代码',
    ])
      expect(illustrationIntent(prompt, context), prompt).toBeUndefined()
    expect(illustrationIntent('另外画一张星空插画', context)).toBe('create')
  })

  it('reserves semantic routing for otherwise unclassified new drawing requests', () => {
    for (const free of [true, false]) expect(decide('帮我画一座钟楼旁的花园', free)).toBe('create')
    expect(decide('画一个校园')).toBe('classify')
    expect(decide('画个模型', true)).toBe('classify')
    expect(illustrationIntent('画个模型', { freeCanvas: true, continuing: true })).toBeUndefined()
    expect(decide('画' + '文'.repeat(601))).toBeUndefined()
  })
})

describe('semantic routing is instruction-only and separate from image generation', () => {
  const request = {
    mode: 'chat',
    prompt: '画一个校园',
    routing: { drawing: true },
    attachments: [],
    history: [],
  }
  const config = { baseUrl: 'https://api.deepseek.com', model: 'test', apiKey: 'test' }
  it('explains the choice of tools without starting an illustration', async () => {
    const instructions: string[] = []
    const result = await generateWithAi(
      { mode: 'chat', prompt: '什么时候应该用自由绘图？', attachments: [], history: [] },
      config,
      new AbortController().signal,
      async (_, init) => {
        instructions.push(JSON.parse(String(init?.body)).messages[0].content)
        return Response.json({
          choices: [
            {
              message: { content: JSON.stringify({ action: 'reply', message: '画插画时使用。' }) },
              finish_reason: 'stop',
            },
          ],
        })
      },
    )
    expect(instructions).toHaveLength(1)
    expect(instructions[0]).toContain('可编辑矢量插画')
    expect(result).toMatchObject({ action: 'reply' })
  })
  it('does not accept extra conversation or workspace context', () => {
    expect(aiChatRequestSchema.safeParse(request).success).toBe(true)
    for (const extra of [
      { current: { kind: 'free', title: '画布' } },
      { freeArt: { agent: true } },
      { history: [{ role: 'user', text: '私有' }] },
      { attachments: [{ type: 'text', name: '资料', text: '私有' }] },
      { prompt: '字'.repeat(601) },
    ])
      expect(aiChatRequestSchema.safeParse({ ...request, ...extra }).success).toBe(false)
  })
  it.each(['illustration', 'ordinary', 'bad-format', 'invalid-action'])(
    'classifies once and fails closed for %s',
    async (intent) => {
      const bodies: { max_tokens: number; messages: { content: string }[] }[] = []
      const output = intent === 'bad-format' ? 'not json' : JSON.stringify({ action: 'drawingRoute', intent })
      const result = await generateWithAi(request, config, new AbortController().signal, async (_, init) => {
        bodies.push(JSON.parse(String(init?.body)))
        return Response.json({ choices: [{ message: { content: output }, finish_reason: 'stop' }] })
      })
      expect(bodies).toHaveLength(1)
      expect(bodies[0].max_tokens).toBeLessThanOrEqual(80)
      expect(bodies[0].messages[0].content).toContain('成品类型')
      expect(JSON.parse(bodies[0].messages[1].content)).toEqual({ prompt: request.prompt })
      expect(result).toEqual({
        action: 'drawingRoute',
        intent: intent === 'illustration' ? 'illustration' : 'ordinary',
      })
    },
  )
})
