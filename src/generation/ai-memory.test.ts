import { describe, expect, it } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import type { AiTurn } from '../persistence/ai-history'
import { selectAiHistory } from './ai-chat-context'
import {
  aiMemoryBatchSchema,
  aiMemorySchema,
  planMemoryBatch,
  remapMemoryScope,
  selectAiMemories,
  type AiMemory,
} from './ai-memory'

const config = { baseUrl: 'https://model.example', apiKey: 'fake', model: 'test' }
const complete = (content: object) =>
  Response.json({ choices: [{ message: { content: JSON.stringify(content) } }] })
const reply = { action: 'reply', message: '已核对流程。' }

describe('AI memory', () => {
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
    const finalTexts = modelContext.at(-1)!.memory!.map(({ text }) => text)
    expect(finalTexts).toEqual([newRule])
    const restored = aiMemorySchema.parse(JSON.parse(JSON.stringify(checkpoint)))
    expect(
      selectAiMemories(remapMemoryScope(restored, 'activity', 'saved'), ['saved'], '泳道').map(
        ({ text }) => text,
      ),
    ).toEqual([constraint, newRule])
    expect(selectAiMemories(restored, ['sequence'], '').map(({ text }) => text)).toEqual([other, newRule])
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
    expect(result).toEqual(reply)
    expect(calls).toBe(2)
  })
})
