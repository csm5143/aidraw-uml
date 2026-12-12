import { describe, expect, it } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import { EditorEngine } from '../core/editor'
import { emptyDiagram, makeEdge, makeNode } from '../core/model'
import type { AiTurn } from '../persistence/ai-history'
import { aiChatRequestSchema } from './ai-chat'
import { filterElementReferences, resolveRecentElement } from './ai-element-reference'
import { applyLocalEdit, buildLocalEdit, describeChanges } from './ai-local-edit'

const graph = {
  ...emptyDiagram('state'),
  nodes: [
    { ...makeNode('state', { x: 50, y: 30 }), id: 'check', label: '待核对' },
    { ...makeNode('state', { x: 320, y: 30 }), id: 'supplement', label: '待补录' },
    { ...makeNode('state', { x: 320, y: 200 }), id: 'done', label: '已确认' },
  ],
  edges: [
    { ...makeEdge('check', 'supplement', 'transition'), id: 'missing', trigger: '核对完成', guard: '材料缺失' },
    { ...makeEdge('check', 'done', 'transition'), id: 'complete', trigger: '核对完成', guard: '材料齐全' },
  ],
}
const command = '把你刚才提到的那条连线的守卫条件改成「缺少必填材料」。'
const read = (elementRefs: string[]): AiTurn => ({
  id: 1, role: 'assistant', text: '材料缺失时进入待补录。', scopeId: graph.id, elementRefs,
})
const request = {
  mode: 'chat' as const, prompt: command, history: [], attachments: [],
  current: { title: graph.title, kind: 'state' as const, canvas: { document: graph, selected: ['missing'] }, elementTarget: 'missing' },
}
const config = { baseUrl: 'https://api.deepseek.com', apiKey: 'test', model: 'deepseek-flash' }
const modelReply = (result: unknown) => Response.json({
  choices: [{ message: { content: JSON.stringify(result) }, finish_reason: 'stop' }],
})

describe('references to recent drawing elements', () => {
  it('anchors a mentioned edge instead of the previously selected edge or a mentioned node', () => {
    expect(resolveRecentElement(graph, command, read(['supplement', 'missing']), false, ['complete']))
      .toEqual({ action: 'target', id: 'missing', prompt: command })
    expect(filterElementReferences(graph, ['other-graph', 'missing', 'missing'])).toEqual(['missing'])
    expect(aiChatRequestSchema.safeParse({ ...request, current: { ...request.current, elementTarget: 'missing-id' } }).success).toBe(false)
  })

  it('recovers the described edge when the model omits IDs and asks about undistinguished parallels', () => {
    const other = { ...graph.edges[0], id: 'another', trigger: '复核完成', guard: '附件过期' }
    const parallel = { ...graph, edges: [...graph.edges, other] }
    const briefing = { ...read([]), elementRefs: undefined, text: '这条连线的起点是「待核对」，终点是「待补录」，守卫条件是「材料缺失」。' }
    expect(resolveRecentElement(parallel, command, briefing, false, [])).toMatchObject({ action: 'target', id: 'missing' })
    expect(resolveRecentElement(parallel, command, { ...briefing, text: '连线从「待核对」指向「待补录」。' }, false, []))
      .toMatchObject({ action: 'question', clarification: { candidates: ['missing', 'another'] } })
  })

  it('asks once about competing edges and can resume the original command with just a choice', () => {
    const question = resolveRecentElement(graph, command, read(['missing', 'complete']), false, [])
    expect(question?.action).toBe('question')
    if (question?.action !== 'question') return
    expect(question.question).toContain('待补录')
    expect(question.question).toContain('已确认')
    const turn = { ...read([]), question: true, elementClarification: question.clarification }
    expect(resolveRecentElement(graph, '第二条', turn, false, [])).toEqual({ action: 'target', id: 'complete', prompt: command })
    expect(resolveRecentElement(graph, '材料缺失', turn, false, [])).toEqual({ action: 'target', id: 'missing', prompt: command })
    const reordered = { ...graph, edges: graph.edges.toReversed() }
    expect(resolveRecentElement(reordered, '第二条', turn, false, [])).toMatchObject({ action: 'target', id: 'complete' })
    expect(resolveRecentElement({ ...graph, edges: graph.edges.slice(0, 1) }, '第二条', turn, false, []))
      .toMatchObject({ action: 'question' })
    expect(resolveRecentElement(graph, '请解释当前图', turn, false, [])).toBeUndefined()
  })

  it('never adopts references from another diagram or interferes with explicitly selected edits', () => {
    expect(resolveRecentElement(graph, command, { ...read(['missing']), scopeId: 'other' }, false, ['complete']))
      .toMatchObject({ action: 'question', clarification: { candidates: [] } })
    expect(resolveRecentElement(graph, '请把选中的这条线改成「新名称」。', read(['missing']), true, ['complete']))
      .toBeUndefined()
    expect(resolveRecentElement(graph, '请解释刚才提到的连线。先别改图。', read(['missing']), false, []))
      .toBeUndefined()
  })

  it('cumulates changes in a preview and applies the base-to-candidate difference in one undoable edit', () => {
    const engine = new EditorEngine(graph)
    const base = engine.getSnapshot().document
    const first = buildLocalEdit(base, [{ type: 'editRelation', id: 'missing', fields: { guard: '缺少必填材料' } }], base, { keepLabelPositions: true })
    const oldPreviewMessage = read(first.changes.map(({ id }) => id))
    expect(resolveRecentElement(first.document, '再把触发事件改成「复核完成」。', oldPreviewMessage, true, []))
      .toMatchObject({ action: 'target', id: 'missing' })
    const combined = buildLocalEdit(first.document, [{ type: 'editRelation', id: 'missing', fields: { trigger: '复核完成' } }], base, { keepLabelPositions: true })
    expect(describeChanges(first.document, combined.document).map(({ id }) => id)).toEqual(['missing'])
    expect(engine.getSnapshot().document).toEqual(base)
    expect(applyLocalEdit(engine, base, combined)).toBe(true)
    expect(engine.getSnapshot().document.nodes).toEqual(base.nodes)
    expect(engine.getSnapshot().document.edges).toEqual([
      { ...base.edges[0], guard: '缺少必填材料', trigger: '复核完成' }, base.edges[1],
    ])
    engine.undo()
    expect(engine.getSnapshot().document.edges).toEqual(base.edges)
  })

  it('collects only real IDs from the read-only reply and rejects model operations outside the resolved target', async () => {
    const readRequest = {
      ...request, prompt: '请解释当前图中材料缺失的连线。',
      current: { ...request.current, elementTarget: undefined },
    }
    const signal = new AbortController().signal
    const result = await generateWithAi(readRequest, config, signal, async () =>
      modelReply({ action: 'reply', message: '材料缺失时进入待补录。', elementRefs: ['missing', 'fake', 'missing'] }))
    expect(result).toEqual({ action: 'reply', message: '材料缺失时进入待补录。', elementRefs: ['missing'] })

    let calls = 0
    const edit = await generateWithAi(request, config, signal, async (_url, options) => {
      const messages = JSON.parse(String(options?.body)).messages as Array<{ content: string }>
      expect(messages[0].content).toContain('current.elementTarget')
      expect(JSON.parse(messages[1].content).current.elementTarget).toBe('missing')
      return modelReply({ action: 'edit', operations: [{ type: 'editRelation', id: ++calls === 1 ? 'complete' : 'missing',
        fields: { guard: '缺少必填材料' } }] })
    })
    expect(calls).toBe(2)
    expect(edit).toMatchObject({ action: 'edit', operations: [{ id: 'missing' }] })
  })
})
