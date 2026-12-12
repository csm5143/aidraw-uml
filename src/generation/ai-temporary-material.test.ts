import { expect, it } from 'vitest'
import { readOnlyConversationMode } from '../../server/diagram-prompts'
import type { AiTurn } from '../persistence/ai-history'
import { recallAiRules, recallAiTemporaryMaterial, selectAiHistory } from './ai-chat-context'
import { aiMemoryBatchSchema, explicitRuleText, planMemoryBatch, withoutExpiredMemory } from './ai-memory'
import { projectTemporaryBrief, retainedMaterialText, temporaryMaterial, temporaryRoutingText } from './ai-temporary-material'

const marker = '临时票据ZX-458'
const body = '只供试读：必须按' + marker + '命名。'
const receipt =
  '临时材料检查。以下材料只用于本轮，请不修改图纸、不记录为绘图规则，只回复「本轮临时材料已阅」。\n\n' + body
const durable = '确认规则：必须保留复核泳道。'
const lookup = '请回查上一轮的临时材料，告诉我票据编码。'
const user = (id: number, text: string, scopeId = 'current'): AiTurn => ({ id, role: 'user', text, scopeId })
const assistant = (id: number, text: string, question = false): AiTurn =>
  ({ id, role: 'assistant', text, scopeId: 'current', ...(question && { question }) })
const replay = (turns: AiTurn[]): AiTurn[] => JSON.parse(JSON.stringify(turns))

it('routes an explicit temporary receipt from its instruction, rather than graph commands in its body', () => {
  expect(temporaryMaterial(receipt)?.body).toBe(body)
  expect(temporaryRoutingText(receipt)).toBe('')
  expect(readOnlyConversationMode(receipt)).toBe('reply')
  expect(temporaryRoutingText('请修改图纸。' + receipt)).toContain('请修改图纸')
  expect(temporaryMaterial('请解释这句话：「例子。以下材料只用于本轮：」\n\n' + body)).toBeUndefined()
  expect(temporaryMaterial('以下材料见附件，我本轮只改名称。\n\n' + body)).toBeUndefined()
})

it('keeps raw messages locally while excluding expired text and replies from both history and compaction', () => {
  const turns = replay([
    user(0, durable), assistant(1, '收到。'), user(2, receipt), assistant(3, '已保存' + marker),
    ...Array.from({ length: 16 }, (_, i) => user(i + 4, '保留业务步骤 ' + i)),
  ])
  expect(turns[2].text).toBe(receipt)
  expect(JSON.stringify(selectAiHistory(turns.slice(0, 4), 'current'))).not.toContain(marker)
  for (const pressure of [false, true]) {
    const batch = planMemoryBatch(turns, -1, pressure)
    expect(batch?.some(({ text }) => text === durable)).toBe(true)
    expect(JSON.stringify(batch)).not.toContain(marker)
  }
})

it('keeps an outstanding question with its source, then retires only the temporary text after the answer', () => {
  const prompt = '以下材料只用于本轮：\n\n' + body
  const asked = assistant(1, '这份材料对应哪个状态？', true)
  const turns = replay([user(0, prompt), asked])
  const pending = selectAiHistory(turns, 'current', '待验收', -1, true)
  expect(pending).toEqual([
    { id: 0, role: 'user', text: prompt }, { id: 1, role: 'assistant', text: asked.text },
  ])
  const answered = [...turns, user(2, '对应待验收。')]
  expect(selectAiHistory(answered, 'current', '', -1, true).map(({ id }) => id)).toEqual([1, 2])
  expect(recallAiRules(answered, ['current'], '沿用先前的规则')?.map(({ id }) => id)).toEqual([1, 2])
})

it('retains a lasting rule before the temporary block and cleans only stale derived memory', () => {
  const raw = durable + '\n' + receipt
  const manual = '补充课设规则：保留复核泳道。\n' + receipt
  expect(explicitRuleText(manual)).toBe('保留复核泳道。\n临时材料检查。')
  const turns = replay([user(1, raw)])
  const kept = retainedMaterialText(raw)
  expect(kept).toContain(durable)
  expect(kept).not.toContain(marker)
  expect(recallAiRules(turns, ['current'], '按之前确认的规则改这张图')?.[0].text).toBe(kept)
  expect(withoutExpiredMemory({ through: 1, entries: [
    { id: 'expired', kind: 'constraint', scopeId: 'current', text: body, sourceTurnId: 1 },
    { id: 'actual', kind: 'constraint', scopeId: 'current', text: '必须保留复核泳道。', sourceTurnId: 1 },
    { id: 'confirmed', kind: 'constraint', scopeId: 'current', text: '用户手动纠正', sourceTurnId: 1, confirmed: true },
  ] }, turns)?.entries.map(({ id }) => id)).toEqual(['actual', 'confirmed'])
  expect(projectTemporaryBrief('项目要求\n' + raw + '\n其它要求', turns)).toBe('项目要求\n' + kept + '\n其它要求')
  expect(projectTemporaryBrief('项目要求\n' + raw.slice(0, -4), turns)).toBe('项目要求\n' + kept)
})

it('looks up a scoped original only on request and does not reintroduce the model quote', () => {
  const local = receipt + '长原文。'.repeat(600)
  const turns = replay([
    user(1, local), assistant(2, '已阅。'), user(3, receipt.replace(marker, '隔壁图'), 'sibling'),
    user(4, lookup), assistant(5, '已找到：' + marker),
  ])
  expect(recallAiTemporaryMaterial(turns, 'current', '解释这张图')).toBeUndefined()
  expect(recallAiTemporaryMaterial(turns, 'third', lookup)).toBeUndefined()
  const lookupBatch = aiMemoryBatchSchema.parse(recallAiTemporaryMaterial(turns, 'current', lookup))
  expect(lookupBatch[0]).toMatchObject({ id: 1, scopeId: 'current', excerpt: true })
  expect(lookupBatch[0].text).toHaveLength(1200)
  expect(lookupBatch[0].text).toContain(marker)
  expect(JSON.stringify(selectAiHistory(turns, 'current'))).not.toContain(marker)
})
