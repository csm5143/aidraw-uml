import { expect, it } from 'vitest'
import type { AiTurn } from '../persistence/ai-history'
import { recallAiRules, selectAiHistory } from './ai-chat-context'
import { aiMemoryBatchSchema, filterRuleHistory } from './ai-memory'

it('retains early user answers and constraints in a bounded long chat, isolated to the target diagram', () => {
  const turns: AiTurn[] = [
    { id: 0, role: 'assistant', scopeId: 'activity', text: '审核不通过后去哪？', question: true },
    { id: 1, role: 'user', scopeId: 'activity', text: '退回学生补填' },
    { id: 2, role: 'user', scopeId: 'activity', text: '保留超时提醒' },
    { id: 3, role: 'assistant', scopeId: 'activity', text: '建议超时后自动派单' },
    { id: 4, role: 'user', scopeId: 'sequence', text: '不要添加超时提醒' },
    ...Array.from(
      { length: 36 },
      (_, index): AiTurn => ({
        id: 5 + index,
        role: index % 2 ? 'assistant' : 'user',
        scopeId: 'activity',
        text: '普通消息 ' + index,
      }),
    ),
  ]
  const focused = selectAiHistory(turns, 'activity', '把派单改名为分派')
  expect(focused).toHaveLength(10)
  expect(focused.slice(0, 3).map(({ text }) => text)).toEqual([
    '审核不通过后去哪？',
    '退回学生补填',
    '保留超时提醒',
  ])
  expect(focused.at(-1)?.text).toBe('普通消息 35')
  expect(focused.map(({ text }) => text)).not.toContain('不要添加超时提醒')
  expect(focused.map(({ text }) => text)).not.toContain('建议超时后自动派单')
  expect(selectAiHistory(turns, 'sequence')).toEqual([{ role: 'user', text: '不要添加超时提醒' }])
})


it('recalls source text after a reload without reviving retired rules or reading another drawing', () => {
  const original = '确认规则：只把“待核对”改成“待人工复核”。'
  const turns: AiTurn[] = [
    { id: 0, role: 'user', scopeId: 'current', text: '确认规则：旧用语为待复核。' },
    { id: 1, role: 'user', scopeId: 'sibling', text: '确认规则：把“待核对”改成“已取消”。' },
    { id: 2, role: 'user', scopeId: 'current', text: original },
    { id: 3, role: 'assistant', scopeId: 'current', question: true, text: '是否调整驳回路径？' },
    { id: 4, role: 'user', scopeId: 'current', text: '不用，还是退回填报。' },
    { id: 5, role: 'assistant', scopeId: 'current', text: '建议更改所有节点。' },
    ...Array.from({ length: 20 }, (_, i): AiTurn =>
      ({ id: i + 6, role: 'user', scopeId: 'current', text: '例行查看图纸 ' + i })),
  ]
  const restored: AiTurn[] = JSON.parse(JSON.stringify(turns))
  const revisions = [{ sourceTurnId: 0, scopeId: 'current', retired: '旧用语为待复核。' }]
  const active = filterRuleHistory(restored, revisions)
  const prompt = '按之前确认的规则改这张图'
  expect(selectAiHistory(active, 'current', prompt, 18).every(({ text }) => text !== original)).toBe(true)
  const recalled = aiMemoryBatchSchema.parse(recallAiRules(restored, ['current'], prompt, undefined, revisions))
  expect(recalled.map(({ id, text }) => [id, text])).toEqual([
    [2, original], [3, '是否调整驳回路径？'], [4, '不用，还是退回填报。'],
  ])
  expect(recallAiRules(active, ['current'], '看下现在的图')).toBeUndefined()
})


it('does not treat the user message after a withdrawn answer as a new answer to the old question', () => {
  const turns: AiTurn[] = [
    { id: 0, role: 'assistant', scopeId: 'a', text: '是否合并两个节点？', question: true },
    { id: 1, role: 'user', scopeId: 'a', text: '是，合并。' },
    { id: 2, role: 'user', scopeId: 'a', text: '另外，保持画布比例。' },
  ]
  expect(recallAiRules(turns, ['a'], '按之前确认的规则改这张图', undefined, [
    { scopeId: 'a', sourceTurnId: 1, retired: '是，合并。' },
  ])).toBeUndefined()
})
