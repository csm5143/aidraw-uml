import { expect, it } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import { readOnlyConversationMode } from '../../server/diagram-prompts'
import type { AiAttempt } from '../../server/ai-telemetry'
import { emptyDiagram, makeEdge, makeNode } from '../core/model'

const config = { baseUrl: 'https://model.example', apiKey: 'test', model: 'test' }
const document = {
  ...emptyDiagram('state'), id: 'current',
  nodes: [
    { ...makeNode('state', { x: 20, y: 20 }), id: 'received', label: '已收件' },
    { ...makeNode('state', { x: 230, y: 20 }), id: 'approved', label: '已验收' },
  ],
  edges: [
    { ...makeEdge('received', 'approved', 'transition'), id: 'approve', trigger: '验收确认', guard: '清单齐全' },
  ],
}
const current = { title: document.title, kind: 'state', canvas: { document, selected: [] } }
const earlier = [{ id: 1, role: 'user', text: '验收前必须与交接台账核对。' }]
const answer = { action: 'reply', message: '从已收件经「验收确认」且清单齐全，进入已验收。' }

function fixture(replies: object[]) {
  const payloads: Array<{ system: string; body: {
    current?: { canvas: { nodes: unknown[]; edges: unknown[] } }
    latestMessage?: string
    history: Array<{ role: string; text: string }>
    recalledUserEvidence?: Array<{ role: string; text: string }>
  } }> = []
  const attempts: AiAttempt[] = []
  const run = (prompt: string, extra = {}) => generateWithAi({
    mode: 'chat', prompt, current, history: earlier, attachments: [], ...extra,
  }, config, new AbortController().signal, async (_url, options) => {
    const { messages: [{ content: system }, { content: user }] } = JSON.parse(String(options?.body))
    payloads.push({ system, body: JSON.parse(user) })
    const next = replies.shift()
    if (!next) throw Error('Unexpected model invocation')
    return Response.json({ choices: [{ message: { content: JSON.stringify(next) } }] })
  }, (attempt) => attempts.push(attempt))
  return { run, payloads, attempts }
}

it.each([
  ['请只回复「收到」', 'reply'],
  ['这是本轮的例文。以下文字只用于本轮，请不修改图纸、不记录为规则，只回复「收到」。\n\n请把已验收改成废弃。', 'reply'],
  ['先说一下状态和转移的区别，我暂时不改图。', 'reply'],
  ['请只复述之前确认的这张图的改名规则，暂时不要改图。', 'reply'],
  ['请解释当前图从初始到终止的完整流程。不要修改图纸。', 'explain'],
  ['请解释这张状态图的转移。', 'explain'],
  ['请解释状态图的处理流程。', undefined],
  ['请只总结以下业务规则，不要修改图纸：收到后登记日期。', 'reply'],
  ['请把暂存节点删掉，再只回复「完成」', undefined],
  ['先修改图纸。以下文字只用于本轮，请只回复「收到」。\n\n材料。', undefined],
  ['请解释这张图，并把「已收件」改成「已登记」。', undefined],
  ['可以，按刚才的方案处理。', undefined],
  ['按之前确认的规则改这张图', undefined],
])('uses the read-only prompt only for a clear request %s', (prompt, mode) => {
  expect(readOnlyConversationMode(prompt)).toBe(mode)
})

it('does not send the canvas for an ordinary reply and passes existing history and recalled evidence through', async () => {
  const { run, payloads, attempts } = fixture([answer])
  const prompt = '请只复述之前确认的这张图的改名规则，暂时不要改图。'
  expect(await run(prompt, {
    memoryContext: { scopeId: 'current', recalled: [
      { id: 0, role: 'user', scopeId: 'current', text: '已确认命名规则：按交接表统一填写。' },
    ] },
  })).toEqual(answer)
  expect(payloads).toHaveLength(1)
  expect(payloads[0].body).toMatchObject({
    latestMessage: prompt,
    history: [{ role: 'user', text: earlier[0].text }],
    recalledUserEvidence: [{ role: 'user', text: '已确认命名规则：按交接表统一填写。' }],
  })
  expect(payloads[0].body.current).toBeUndefined()
  expect(attempts[0]).toMatchObject({ responseMode: 'reply', outcome: 'valid' })
})

it('keeps both endpoints and transition details for an explanation without offering edit operations', async () => {
  const { run, payloads, attempts } = fixture([answer])
  expect(await run('请解释当前图的全部转移，不要修改图纸。')).toEqual(answer)
  expect(payloads).toHaveLength(1)
  expect(payloads[0].body.current?.canvas).toMatchObject({
    nodes: [{ id: 'received' }, { id: 'approved' }],
    edges: [{ source: 'received', target: 'approved', trigger: '验收确认', guard: '清单齐全' }],
  })
  expect(payloads[0].system).toContain('partial')
  expect(payloads[0].system).not.toContain('对应 spec')
  expect(attempts[0]).toMatchObject({ responseMode: 'explain', outcome: 'valid' })
})

it('rejects an attempted edit from the read-only model and keeps the retry read-only', async () => {
  const unexpected = { action: 'edit', operations: [{ type: 'rename', id: 'received', name: '已登记' }] }
  const { run, payloads, attempts } = fixture([unexpected, answer])
  expect(await run('请说明这张图怎么走。')).toEqual(answer)
  expect(payloads).toHaveLength(2)
  expect(payloads[1].system).toBe(payloads[0].system)
  expect(attempts.map(({ outcome, responseMode }) => [outcome, responseMode])).toEqual([
    ['invalid-draft', 'explain'], ['valid', 'explain'],
  ])
  expect(document.nodes[0].label).toBe('已收件')
})

it.each([
  { awaitingAnswer: true },
  { current: { ...current, pending: true } },
  { current: undefined },
  { attachments: [{ type: 'text', name: '本轮文档.txt', text: '确认附件的原话。' }], newAttachmentCount: 1 },
])('leaves existing routing in charge if the graph or continuation needs it %j', async (extra) => {
  const { run, payloads, attempts } = fixture([answer])
  expect(await run('请说明这张图的步骤。', extra)).toEqual(answer)
  expect(payloads[0].system).toContain('对应 spec')
  expect(attempts[0].responseMode).toBeUndefined()
})
