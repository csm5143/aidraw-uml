import { expect, it } from 'vitest'
import type { AiTurn } from '../persistence/ai-history'
import { selectAiHistory } from './ai-chat-context'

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
