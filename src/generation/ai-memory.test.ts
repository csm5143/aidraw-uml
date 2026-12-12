import { describe, expect, it } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import type { AiTurn } from '../persistence/ai-history'
import { selectAiHistory } from './ai-chat-context'
import {
  aiMemoryBatchSchema,
  aiMemorySchema,
  applyMemoryChanges,
  filterRuleHistory,
  planMemoryBatch,
  remapMemoryScope,
  remapRuleScope,
  restoreMemoryScopes,
  selectAiMemories,
  type AiMemory,
} from './ai-memory'

const config = { baseUrl: 'https://model.example', apiKey: 'fake', model: 'test' }
const complete = (content: object) =>
  Response.json({ choices: [{ message: { content: JSON.stringify(content) } }] })
const reply = { action: 'reply', message: '已核对流程。' }

describe('AI memory', () => {
  it('offers a smaller old prefix under pressure without splitting a question and its answer', () => {
    const turns: AiTurn[] = Array.from({ length: 9 }, (_, id) =>
      ({ id, role: 'user', text: '一条简短的消息' }))
    turns[2] = { id: 2, role: 'assistant', question: true, text: '还有其他要求吗？' }
    expect(planMemoryBatch(turns)).toBeUndefined()
    expect(planMemoryBatch(turns, -1, true)?.map(({ id }) => id)).toEqual([0, 1])
    expect(planMemoryBatch(turns, 1, true)).toBeUndefined()
  })

  it('restores the original scope of legacy global rules and rejects withdrawal from another diagram', () => {
    const legacy: AiMemory = { through: 4, entries: [
      { id: 'old', kind: 'rule', text: '请保留人工复核', sourceTurnId: 3 },
      { id: 'global', kind: 'rule', text: '黑白风格', sourceTurnId: 4 },
    ] }
    const restored = restoreMemoryScopes(legacy, [
      { id: 3, role: 'user', scopeId: 'original', text: '请保留人工复核' },
      { id: 4, role: 'user', text: '黑白风格' },
    ])
    expect(selectAiMemories(restored, ['other'], '').map(({ id }) => id)).toEqual(['global'])
    const batch = [{ id: 5, role: 'user' as const, scopeId: 'other', text: '撤回人工复核' }]
    expect(() => applyMemoryChanges(restored, batch, {
      changes: [{ op: 'forget', id: 'old', quote: batch[0].text, turn: 5 }],
    })).toThrow('无法撤回该记忆条目')
  })
  it('does not send withdrawn corrections for compaction after a drawing is saved', async () => {
    const text = '未通过验收时关闭工单'
    const sorted: AiTurn[] = [
      { id: 3, role: 'user', scopeId: 'saved', text: `已纠正规则：${text}` },
      { id: 4, role: 'user', scopeId: 'other', text: `已纠正规则：${text}` },
      { id: 5, role: 'user', scopeId: 'saved', text: '已撤回一条规则。' },
      { id: 6, role: 'user', scopeId: 'saved', text: `已纠正规则：${text}` },
    ]
    const retiredRules = remapRuleScope([{ scopeId: 'preview', retired: text, sourceTurnId: 2 }], 'preview', 'saved')
    expect(filterRuleHistory(sorted, retiredRules)).toEqual(sorted.slice(1, 3))
    const answer = await generateWithAi({
      mode: 'chat', prompt: '看下报修进度', attachments: [], retiredRules,
      history: [{ id: 3, role: 'user', text: sorted[0].text }],
      memoryContext: {
        scopeId: 'saved',
        checkpoint: { through: 2, entries: [
          { id: 'retired', kind: 'constraint', scopeId: 'saved', text, sourceTurnId: 2 },
          { id: 'sibling', kind: 'constraint', scopeId: 'saved', text: '保留维修记录', sourceTurnId: 2 },
        ] },
        batch: sorted.map(({ id, role, scopeId, text }) => ({ id, role, scopeId, text })),
      },
    }, config, new AbortController().signal, async (_url, options) => {
      const data = JSON.parse(String(options?.body))
      const input = JSON.parse(data.messages[1].content)
      if (input.turns) {
        expect(input.entries).toMatchObject([{ id: 'sibling' }])
        expect(input.turns.map(({ id }: { id: number }) => id)).toEqual([4, 5])
        return complete({ changes: [{ op: 'keep', kind: 'constraint', text, turn: 4, quote: text }] })
      }
      expect(input.history).toEqual([])
      expect(input.memory).toEqual([{ kind: 'constraint', text: '保留维修记录' }])
      return complete(reply)
    })
    expect(answer).toMatchObject({ memoryCheckpoint: { through: 6, entries: [{ scopeId: 'other', text }, { id: 'sibling' }] } })
  })

  it('keeps a user-confirmed correction pinned and prevents the retired source turn going back into context', async () => {
    const retired = { retired: '验收失败直接关闭', sourceTurnId: 1 }
    const turns: AiTurn[] = [
      { id: 1, role: 'user', text: '验收失败直接关闭' },
      { id: 2, role: 'user', text: '补充课设规则：验收失败直接关闭' },
      { id: 3, role: 'user', text: '验收失败时退回维修' },
    ]
    expect(filterRuleHistory(turns, [retired])).toEqual([turns[2]])
    const checkpoint: AiMemory = { through: 3, entries: [
      { id: 'old', kind: 'rule', text: retired.retired, sourceTurnId: 1 },
      { id: 'kept', kind: 'rule', text: turns[2].text, sourceTurnId: 3, confirmed: true, quote: turns[2].text },
    ] }
    const batch = [{ id: 4, role: 'user' as const, text: '看下验收流程' }]
    const result = applyMemoryChanges(checkpoint, batch, {
      changes: [{ op: 'forget', id: 'kept', quote: batch[0].text, turn: 4 }],
    })
    expect(result.entries.find(({ id }) => id === 'kept')).toEqual(checkpoint.entries[1])
    await generateWithAi({
      mode: 'chat', prompt: '沿用已确认的规则解释这张流程', history: turns.slice(0, 2).map(({ id, role, text }) => ({ id, role, text })),
      memoryContext: { checkpoint }, retiredRules: [retired], attachments: [],
      coursework: { rules: [retired.retired, turns[2].text], drawings: [] },
    }, config, new AbortController().signal, async (_url, options) => {
      const data = JSON.parse(String(options?.body))
      const context = JSON.parse(data.messages[1].content)
      expect(context.history).toHaveLength(0)
      expect(context.memory).toBeUndefined()
      expect(context.coursework.rules).toEqual([turns[2].text])
      expect(data.messages[1].content.split(turns[2].text)).toHaveLength(2)
      expect(context.retiredRules).toEqual([{ text: retired.retired }])
      expect(data.messages[0].content).toContain('不能继续应用')
      return complete(reply)
    })
  })

  it('compacts 30 exchanges incrementally, replaces a correction, and scopes drawing constraints', async () => {
    const oldRule = '审核失败退回学生补填'
    const newRule = '审核失败退回原提交人'
    const constraint = '活动图一直保留学生泳道在最左侧'
    const other = '时序图一直保留系统生命线在左侧'
    const turns: AiTurn[] = []
    let checkpoint: AiMemory | undefined
    const compacted: number[] = []
    const modelContext: Array<{ history: unknown[]; memory?: { text: string }[] }> = []
    for (let step = 0; step < 30; step++) {
      const text =
        ({ 0: oldRule, 1: constraint, 2: other, 11: newRule } as Record<number, string>)[step] ??
        `解释细节 ${step}`
      const prompt = step === 29 ? '画新的状态图' : text
      const scope = step === 29 ? 'state' : step === 2 ? 'sequence' : 'activity'
      const batch = planMemoryBatch(turns, checkpoint?.through)
      const call: typeof fetch = async (_url, options) => {
        const payload = JSON.parse(String(options?.body))
        const context = JSON.parse(payload.messages[1].content)
        if (context.turns) {
          expect(payload.response_format.type).toBe('json_object')
          expect(payload.messages[0].content).toMatch(/json/iu)
          const parsed = aiMemoryBatchSchema.parse(context.turns)
          compacted.push(...parsed.map(({ id }) => id))
          const previous = context.entries as NonNullable<typeof checkpoint>['entries']
          return complete({
            changes: parsed.flatMap(({ id, role, text }) => {
              if (role !== 'user' || ![oldRule, newRule, constraint, other].includes(text)) return []
              return [
                {
                  op: 'keep',
                  kind: [oldRule, newRule].includes(text) ? 'rule' : 'constraint',
                  text,
                  turn: id,
                  quote: text,
                  ...(text === newRule && {
                    replaces: previous.filter((entry) => entry.text === oldRule).map(({ id }) => id),
                  }),
                },
              ]
            }),
          })
        }
        modelContext.push(context)
        // A question is valid for the focused new-diagram path.
        return complete(step === 29 ? { question: '画哪个对象的状态？' } : reply)
      }
      const result = await generateWithAi(
        {
          mode: 'chat',
          prompt,
          history: selectAiHistory(turns, scope, prompt, checkpoint?.through, !!batch),
          attachments: [],
          ...(batch || checkpoint ? { memoryContext: { batch, checkpoint, scopeId: scope } } : {}),
        },
        { ...config, baseUrl: 'https://api.deepseek.com' },
        new AbortController().signal,
        call,
      )
      if ('memoryCheckpoint' in result) checkpoint = aiMemorySchema.parse(result.memoryCheckpoint)
      turns.push(
        { id: step * 2, role: 'user', scopeId: scope, text: prompt },
        {
          id: step * 2 + 1,
          role: 'assistant',
          scopeId: scope,
          text: reply.message,
        },
      )
    }
    expect(compacted.length).toBeGreaterThan(24)
    expect(new Set(compacted).size).toBe(compacted.length)
    expect(modelContext).toHaveLength(30)
    expect(modelContext.slice(0, 8).every(({ memory }) => !memory)).toBe(true)
    expect(modelContext.every(({ history }) => history.length <= 10)).toBe(true)
    expect(modelContext.at(-1)!.memory).toBeUndefined()
    const restored = aiMemorySchema.parse(JSON.parse(JSON.stringify(checkpoint)))
    expect(
      selectAiMemories(remapMemoryScope(restored, 'activity', 'saved'), ['saved'], '泳道').map(
        ({ text }) => text,
      ),
    ).toEqual([constraint, newRule])
    expect(selectAiMemories(restored, ['sequence'], '').map(({ text }) => text)).toEqual([other])
    expect(JSON.stringify(modelContext.at(-1))).not.toContain(oldRule)
  })

  it('keeps drawing with the last checkpoint if compaction quotes an assistant suggestion as a confirmed rule', async () => {
    let calls = 0
    const call: typeof fetch = async (_url, options) => {
      const payload = JSON.parse(String(options?.body))
      const context = JSON.parse(payload.messages[1].content)
      if (++calls === 1)
        return complete({
          changes: [
            {
              op: 'keep',
              kind: 'rule',
              text: '建议自动派单',
              quote: '建议自动派单',
              turn: 2,
            },
          ],
        })
      expect(context.memory).toEqual([{ kind: 'rule', text: '必须先审核' }])
      expect(context.history).toEqual([{ role: 'user', text: '人工确认后再派单' }])
      return complete(reply)
    }
    const result = await generateWithAi(
      {
        mode: 'chat',
        prompt: '现在有哪些规则？',
        history: [],
        attachments: [],
        memoryContext: {
          checkpoint: {
            through: 1,
            entries: [{ id: 'm1', kind: 'rule', text: '必须先审核', sourceTurnId: 1 }],
          },
          batch: [
            { id: 2, role: 'assistant', text: '建议自动派单' },
            { id: 3, role: 'user', text: '人工确认后再派单' },
          ],
        },
      },
      config,
      new AbortController().signal,
      call,
    )
    expect(result).toEqual({ ...reply, memoryCompactionFailed: true })
    expect(calls).toBe(2)
  })
})
