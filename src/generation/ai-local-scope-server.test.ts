import { expect, it } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import type { AiAttempt } from '../../server/ai-telemetry'
import { emptyDiagram, makeEdge, makeNode } from '../core/model'
import { buildLocalEdit } from './ai-local-edit'

const config = { baseUrl: 'https://model.example', apiKey: 'test', model: 'test' }
const prompt = '按之前确认的规则改这张图'
const oldName = '待整理'
const newName = '待人工整理'
const rule = {
  id: 1, role: 'user' as const, scopeId: 'test-drawing',
  text: '确认规则：以后我说「' + prompt + '」时，请只把「' + oldName + '」改名为「' + newName + '」。这条规则仅适用于当前图。请先记住，暂时不要修改图纸。',
}
const operation = { type: 'rename', id: 'chosen', name: newName }

function setup(selected = ['chosen']) {
  const nodes = [
    { ...makeNode('state', { x: 0, y: 50 }), id: 'chosen', label: oldName },
    { ...makeNode('state', { x: 230, y: 50 }), id: 'adjacent', label: '待归档' },
    { ...makeNode('state', { x: 450, y: 50 }), id: 'another', label: '已归档' },
  ]
  const edges = [
    { ...makeEdge('chosen', 'adjacent', 'transition'), id: 'first', trigger: '整理完毕' },
    { ...makeEdge('adjacent', 'another', 'transition'), id: 'second', trigger: '归档完毕' },
  ]
  const document = { ...emptyDiagram('state'), id: rule.scopeId, nodes, edges }
  const input = {
    mode: 'chat', prompt, attachments: [], history: [],
    current: { title: document.title, kind: 'state', canvas: { document, selected } },
    memoryContext: { scopeId: document.id, recalled: [rule] },
  }
  const attempts: AiAttempt[] = []
  const messages: Array<{ system: string; data: {
    current: { canvas: { nodes: { id: string }[]; edges: { id: string }[] } }
    recalledUserEvidence?: { text: string }[]
  } }> = []
  const run = (replies: object[], request: unknown = input) => generateWithAi(
    request, config, new AbortController().signal,
    async (_url, options) => {
      const { messages: [{ content: system }, { content }] } = JSON.parse(String(options?.body))
      messages.push({ system, data: JSON.parse(content) })
      const response = replies.shift()
      if (!response) throw Error('Unexpected model invocation')
      return Response.json({ choices: [{ message: { content: JSON.stringify(response) } }],
        usage: { prompt_tokens: 225, completion_tokens: 24 } })
    },
    (attempt) => attempts.push(attempt),
  )
  return { run, input, document, messages, attempts }
}

it('uses one narrow call with the scoped original rule and applies the operation to the full drawing', async () => {
  const { run, document, messages, attempts } = setup()
  const result = await run([{ action: 'edit', operations: [operation] }])
  expect(result).toMatchObject({ action: 'edit', operations: [operation] })
  expect(messages).toHaveLength(1)
  expect(messages[0].data.current.canvas.nodes.map(({ id }) => id)).toEqual(['chosen', 'adjacent'])
  expect(messages[0].data.current.canvas.edges.map(({ id }) => id)).toEqual(['first'])
  expect(messages[0].data.recalledUserEvidence).toEqual([{ role: 'user', text: rule.text }])
  expect(attempts[0]).toMatchObject({ phase: 'initial', contextScope: 'selection', outcome: 'valid', inputTokens: 225 })
  expect(attempts[0].inputContext?.instructions).toBeGreaterThan(0)
  const edited = buildLocalEdit(document, 'operations' in result ? result.operations : [])
  expect(edited.changes.map(({ id }) => id)).toEqual(['chosen'])
  expect(edited.document.edges).toEqual(document.edges)
})

it('keeps the same focus after an out-of-scope operation and rejects a different value on retry', async () => {
  const { run, attempts, messages } = setup()
  await expect(run([
    { action: 'edit', operations: [{ ...operation, id: 'another' }] },
    { action: 'edit', operations: [{ ...operation, name: '无关的标题' }] },
  ])).rejects.toThrow()
  expect(messages).toHaveLength(2)
  expect(messages[1].data.current.canvas.nodes).toHaveLength(2)
  expect(attempts.map(({ contextScope }) => contextScope)).toEqual(['selection', 'selection'])
})

it('takes the full route directly for unselected or recently revised rules', async () => {
  const unselected = setup([])
  const question = { action: 'question', message: '要调整哪一个节点？' }
  expect(await unselected.run([question])).toEqual(question)
  expect(unselected.attempts.map(({ contextScope }) => contextScope)).toEqual(['full'])
  const changed = setup()
  expect(await changed.run([question], { ...changed.input, history: [
    { id: 3, role: 'user', text: '之前的命名规则撤销，名称以后统一用待复核。' },
  ] })).toEqual(question)
  expect(changed.attempts.map(({ contextScope }) => contextScope)).toEqual(['full'])
})

it('gives the model the requested guard field and keeps the event during a selected transition edit', async () => {
  const { run, input, document, messages } = setup(['first'])
  const operations = [{ type: 'editRelation', id: 'first', fields: { guard: '复核通过' } }]
  const answer = await run([{ action: 'edit', operations }], {
    ...input, prompt: '请把选中的转移的守卫条件改为「复核通过」', memoryContext: undefined,
  })
  expect(answer).toMatchObject({ action: 'edit', operations })
  expect(messages[0].system).toContain('"fields":{"guard":"新文字"}')
  const preview = buildLocalEdit(document, operations)
  expect(preview.document.edges[0]).toMatchObject({ trigger: '整理完毕', guard: '复核通过' })
  expect(preview.document.edges[1]).toEqual(document.edges[1])
})
