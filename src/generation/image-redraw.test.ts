import { describe, expect, it, vi } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import { compileAiDraft } from './ai-draft'
import { aiChatAnswerSchema } from './ai-chat'
import { buildLocalEdit } from './ai-local-edit'
import { asksToRedrawImage } from './image-redraw'

const config = { baseUrl: 'https://model.example/v1', model: 'vision-test', apiKey: 'test-key' }
const image = { type: 'image', name: '课设截图.png', mime: 'image/png', data: 'AQID' }
const request = {
  mode: 'chat', prompt: '把截图里的课设图复现成可编辑的图，先给我预览。',
  attachments: [image], newAttachmentCount: 1, history: [],
}
const firstDraft = {
  title: '阅读角用例图',
  actors: [{ id: 'reader', name: '读者' }],
  usecases: [{ id: 'loan', name: '办理借阅' }, { id: 'check', name: '核对借书证' }],
  relations: [
    { kind: 'association', source: 'reader', target: 'loan' },
    { kind: 'include', source: 'loan', target: 'check' },
  ],
  assumptions: [],
}
const generated = { action: 'generate', diagramType: 'usecase', spec: firstDraft }
const completion = (value: unknown) => Response.json({ choices: [{ message: { content: JSON.stringify(value) } }] })
const provider = (...answers: unknown[]) => {
  const call = vi.fn<typeof fetch>()
  answers.forEach((answer) => call.mockResolvedValueOnce(answer instanceof Response ? answer : completion(answer)))
  return call
}
const signal = () => new AbortController().signal

describe('editable redraw from an image', () => {
  it('recognizes requests to redraw, leaving general style advice and questions alone', () => {
    for (const prompt of ['照着这张图片重画用例图', '把原图里的数据流图画出来', '帮我复刻这张课设图', '把截图里的 E-R 图还原一下'])
      expect(asksToRedrawImage(prompt)).toBe(true)
    for (const prompt of ['怎么复现图片里的用例图？', '参考附件的风格画我的菜单系统', '不要复现，只参考风格'])
      expect(asksToRedrawImage(prompt)).toBe(false)
  })

  it('reviews the newest source, applies verified corrections, then supports a localized edit', async () => {
    const call = provider(generated, {
      changes: [
        { op: 'set', path: ['usecases', 1, 'name'], value: '核验借阅证' },
        { op: 'append', path: ['usecases'], value: { id: 'receipt', name: '打印回执' } },
        { op: 'append', path: ['relations'], value: { kind: 'extend', source: 'receipt', target: 'loan' } },
      ],
      notes: ['右下角第二条虚线的箭头尖端看不清。'],
    })
    const report = vi.fn()
    const result = aiChatAnswerSchema.parse(await generateWithAi({
      ...request,
      attachments: [{ ...image, name: '旧图.png', data: 'AAAB' }, image],
    }, { ...config, baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-flash' }, signal(), call, report))
    expect(result).toMatchObject({ action: 'generate', referenceWarnings: ['右下角第二条虚线的箭头尖端看不清。'] })
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ phase: 'image-review', outcome: 'valid' }))
    for (const [, options] of call.mock.calls) {
      const { messages, response_format } = JSON.parse(String(options?.body))
      expect(response_format).toEqual({ type: 'json_object' })
      expect(messages[0].content).toMatch(/json/iu)
      expect(JSON.stringify(messages)).toContain('data:image/png;base64,AQID')
      expect(JSON.stringify(messages)).not.toContain('data:image/png;base64,AAAB')
    }
    if (result.action !== 'generate') throw Error('Expected an editable diagram')
    const before = compileAiDraft(result.diagramType, result.spec).document
    const receipt = before.nodes.find(({ label }) => label === '打印回执')!
    const editProvider = provider()
    const edited = aiChatAnswerSchema.parse(await generateWithAi({
      ...request, prompt: '只把「打印回执」改成「领取回执」，其他不用改。', newAttachmentCount: 0,
      current: { title: before.title, kind: 'usecase', canvas: { document: before, selected: [] }, pending: true, unpublished: true },
    }, config, signal(), editProvider))
    expect(editProvider).not.toHaveBeenCalled()
    if (edited.action !== 'edit') throw Error('Expected a local edit')
    const after = buildLocalEdit(before, edited.operations as Parameters<typeof buildLocalEdit>[1]).document
    expect(after.nodes).toEqual(before.nodes.map((node) => node.id === receipt.id ? { ...node, label: '领取回执' } : node))
    expect(after.edges).toEqual(before.edges)
  })

  it('keeps a usable preview if the second pass is unavailable or proposes an invalid edge', async () => {
    for (const second of [new Response(null, { status: 429 }), {
      changes: [{ op: 'set', path: ['relations', 1, 'target'], value: 'not-in-the-figure' }], notes: [],
    }]) {
      const result = await generateWithAi({ ...request, prompt: '' }, config, signal(), provider(generated, second))
      expect(result).toMatchObject({ action: 'generate', spec: firstDraft, referenceWarnings: [expect.stringContaining('复核未完成')] })
    }
  })

  it('lets the model ask which subfigure to redraw before the review pass', async () => {
    const call = provider({ action: 'question', message: '你想复现上半部分的时序图，还是下半部分的用例图？' })
    await expect(generateWithAi(request, config, signal(), call)).resolves.toMatchObject({ action: 'question' })
    expect(call).toHaveBeenCalledOnce()
  })

  it('uses the same visual review for Chen underlines and other corrections', async () => {
    const spec = {
      title: '设备 E-R 图', notation: 'chen', relationships: [],
      entities: [{ id: 'asset', name: '设备', attributes: [{ name: '设备编号' }, { name: '备用编号' }] }],
    }
    const call = provider({ action: 'generate', diagramType: 'er', spec }, {
      changes: [{ op: 'set', path: ['entities', 0, 'attributes', 0, 'key'], value: 'pk' }],
      notes: ['设备的备用编号下方看不清。'],
    })
    const result = await generateWithAi(request, config, signal(), call)
    expect(result).toMatchObject({ action: 'generate', spec: { entities: [{ attributes: [
      { name: '设备编号', key: 'pk' }, { name: '备用编号' },
    ] }] }, referenceWarnings: ['设备的备用编号下方看不清。'] })
    expect(call).toHaveBeenCalledTimes(2)
  })
})
