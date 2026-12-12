import { z } from 'zod'
import type { AiTurn } from '../persistence/ai-history'
import { projectTemporaryTurns, retainedMaterialText, temporaryMaterial } from './ai-temporary-material'

const turnId = z.number().int().nonnegative().safe()
const identifier = z.string().min(1).max(100)
const kind = z.enum(['rule', 'constraint', 'open'])
const fact = z.string().trim().min(1).max(180)
const maxEntries = 48
const maxBatch = 16
const batchBudget = 4400
const turnsKept = 6

export const aiMemoryEntrySchema = z
  .object({ id: identifier, kind, scopeId: identifier.optional(), text: fact, sourceTurnId: turnId,
    quote: z.string().max(120).optional(), confirmed: z.literal(true).optional() })
  .strict()
export type AiMemoryEntry = z.infer<typeof aiMemoryEntrySchema>
export const ruleRevisionSchema = z.object({
  retired: z.string().trim().min(1).max(1000),
  scopeId: identifier.optional(),
  sourceTurnId: turnId.optional(),
}).strict()
export type RuleRevision = z.infer<typeof ruleRevisionSchema>

export function explicitRuleText(text: string) {
  return /^(?:(?:补充|新增)课设规则|已纠正规则)\s*[:：]\s*([\s\S]+)$/u.exec(temporaryMaterial(text)?.before || text)?.[1]?.trim()
}

export function filterRuleHistory<T extends { id?: number; text: string; role: 'user' | 'assistant'; scopeId?: string }>(
  turns: T[], revisions: RuleRevision[], historyWithoutScope = false,
) {
  const removedIds = new Set(revisions.map(({ sourceTurnId }) => sourceTurnId).filter((id) => id !== undefined))
  return turns.filter(({ id, role, scopeId, text }) => {
    if (id !== undefined && removedIds.has(id)) return false
    if (role !== 'user') return true
    const explicit = explicitRuleText(text)
    const value = explicit ?? (historyWithoutScope ? text : undefined)
    return !value || !revisions.some((rule) =>
      (historyWithoutScope || rule.scopeId === scopeId) && clean(rule.retired) === clean(value),
    )
  })
}

export const aiMemorySchema = z
  .object({ through: turnId, entries: z.array(aiMemoryEntrySchema).max(maxEntries) })
  .strict()
  .refine(({ through, entries }) => entries.every(({ sourceTurnId }) => sourceTurnId <= through))
  .refine(({ entries }) => new Set(entries.map(({ id }) => id)).size === entries.length)
export type AiMemory = z.infer<typeof aiMemorySchema>

export function filterRetiredMemory(memory: AiMemory | undefined, revisions: RuleRevision[]) {
  if (!memory || !revisions.length) return memory
  return { ...memory, entries: memory.entries.filter((entry) => !revisions.some((rule) =>
    (rule.scopeId === entry.scopeId && clean(rule.retired) === clean(entry.text)),
  )) }
}

export const aiMemoryBatchSchema = z
  .array(
    z
      .object({
        id: turnId,
        role: z.enum(['user', 'assistant']),
        text: z.string().min(1).max(1200),
        scopeId: identifier.optional(),
        question: z.literal(true).optional(),
        excerpt: z.literal(true).optional(),
      })
      .strict(),
  )
  .min(1)
  .max(maxBatch)
  .refine((turns) => turns.every(({ id }, i) => !i || id > turns[i - 1].id))
  .refine((turns) => turns.reduce((total, turn) => total + turn.text.length, 0) <= batchBudget)
export type AiMemoryBatch = z.infer<typeof aiMemoryBatchSchema>

const evidence = { turn: turnId, quote: z.string().trim().min(1).max(120) }
export const aiMemoryChangesSchema = z
  .object({
    changes: z
      .array(
        z.discriminatedUnion('op', [
          z
            .object({
              op: z.literal('keep'),
              kind,
              text: fact,
              ...evidence,
              replaces: z.array(identifier).max(4).optional(),
            })
            .strict(),
          z.object({ op: z.literal('forget'), id: identifier, ...evidence }).strict(),
        ]),
      )
      .max(16),
  })
  .strict()
export type AiMemoryChanges = z.infer<typeof aiMemoryChangesSchema>

const clean = (text: string) => text.replace(/\s+/gu, ' ').trim()

export function withoutExpiredMemory(memory: AiMemory | undefined, turns: AiTurn[]) {
  if (!memory?.entries.some(({ confirmed }) => !confirmed)) return memory
  const expired = new Map(turns.flatMap(({ id, role, text }) =>
    role === 'user' && temporaryMaterial(text) ? [[id, clean(retainedMaterialText(text))]] : []))
  return expired.size ? { ...memory, entries: memory.entries.filter(({ confirmed, sourceTurnId, text }) => {
    const retained = expired.get(sourceTurnId)
    return confirmed || retained === undefined || retained.includes(clean(text))
  }) } : memory
}

export function planMemoryBatch(turns: AiTurn[], through = -1, forContextPressure = false): AiMemoryBatch | undefined {
  const relevant: AiMemoryBatch = projectTemporaryTurns(turns).flatMap(({ id, role, text, scopeId, question }) =>
    clean(text) && !explicitRuleText(text) && (role === 'user' || !/^已(?:生成|准备|应用|保存|更新)/u.test(text))
      ? [
          {
            id,
            role,
            text: clean(text).slice(0, 1200),
            scopeId,
            ...(question && { question: true as const }),
          },
        ]
      : [],
  )
  let end = Math.max(0, relevant.length - turnsKept)
  if (relevant[end - 1]?.question && relevant[end]?.role === 'user') end--
  const eligible = relevant.slice(0, end).filter(({ id }) => id > through)
  const weight = eligible.reduce((total, { text }) => total + text.length, 0)
  if (!forContextPressure && eligible.length < 12 && weight < 2400) return
  let length = 0
  let stop = 0
  while (stop < eligible.length && stop < maxBatch && length + eligible[stop].text.length <= batchBudget)
    length += eligible[stop++].text.length
  if (eligible[stop - 1]?.question && eligible[stop]?.role === 'user') stop--
  const batch = eligible.slice(0, stop)
  return batch.length ? batch : undefined
}

export function applyMemoryChanges(
  previous: AiMemory | undefined,
  batch: AiMemoryBatch,
  proposals: AiMemoryChanges,
) {
  const through = batch.at(-1)!.id
  const byId = new Map(previous?.entries.map((entry) => [entry.id, entry]))
  const sources = new Map(batch.map((turn) => [turn.id, turn]))
  const ordered = proposals.changes
    .map((change, index) => ({ change, index }))
    .sort((a, b) => a.change.turn - b.change.turn)
  for (const { change, index } of ordered) {
    const source = sources.get(change.turn)
    if (!source || !clean(source.text).includes(clean(change.quote))) throw Error('记忆条目没有可核对的原话')
    if (source.role !== 'user' && !(change.op === 'keep' && change.kind === 'open' && source.question))
      throw Error('没有用户确认，不能写入规则')
    const mayReplace = (old: AiMemoryEntry) =>
      source.role === 'user' &&
      old.sourceTurnId < source.id &&
      old.scopeId === source.scopeId
    if (change.op === 'forget') {
      const old = byId.get(change.id)
      if (old?.confirmed) continue
      if (!old || !mayReplace(old)) throw Error('无法撤回该记忆条目')
      byId.delete(old.id)
      continue
    }
    const scopeId = source.scopeId
    if (change.kind === 'constraint' && !scopeId) throw Error('单图记忆缺少图纸')
    const replacements = (change.replaces ?? []).flatMap((id) => {
      const old = byId.get(id)
      if (old?.confirmed) return []
      if (!old || !mayReplace(old) || (old.kind !== 'open' && old.scopeId !== scopeId))
        throw Error('记忆更新不在原条目的范围内')
      return [old]
    })
    const duplicate = Array.from(byId.values()).find(
      (old) => old.kind === change.kind && old.scopeId === scopeId && clean(old.text) === clean(change.text),
    )
    if (duplicate?.confirmed || (change.replaces ?? []).some((id) => byId.get(id)?.confirmed)) continue
    const id = duplicate?.id ?? replacements[0]?.id ?? `m${source.id}-${index}`
    for (const old of replacements) byId.delete(old.id)
    byId.set(id, { id, kind: change.kind, scopeId, text: change.text, sourceTurnId: source.id, quote: change.quote })
  }
  const entries = Array.from(byId.values())
    .sort((a, b) => Number(!!b.confirmed) - Number(!!a.confirmed) || Number(a.kind === 'open') - Number(b.kind === 'open') || b.sourceTurnId - a.sourceTurnId)
    .slice(0, maxEntries)
  return { through, entries } satisfies AiMemory
}

// Old checkpoints stored every rule at conversation scope, even when the user
// stated it on a drawing. Recover its scope from the original transcript.
export function restoreMemoryScopes(memory: AiMemory | undefined, turns: AiTurn[]) {
  if (!memory?.entries.some((entry) => entry.kind === 'rule' && !entry.scopeId)) return memory
  const scopes = new Map(turns.filter(({ role }) => role === 'user').map(({ id, scopeId }) => [id, scopeId]))
  return {
    ...memory,
    entries: memory.entries.map((entry) => {
      if (entry.scopeId || entry.kind !== 'rule') return entry
      const scopeId = scopes.get(entry.sourceTurnId)
      return scopeId ? { ...entry, scopeId } : entry
    }),
  }
}

export function remapMemoryScope(memory: AiMemory | undefined, from?: string, to?: string) {
  if (!memory || !from || !to || from === to) return memory
  return {
    ...memory,
    entries: remapRuleScope(memory.entries, from, to),
  }
}

export function remapRuleScope<T extends { scopeId?: string }>(entries: T[], from?: string, to?: string) {
  if (!from || !to || from === to) return entries
  return entries.map((entry) => entry.scopeId === from ? { ...entry, scopeId: to } : entry)
}

export function selectAiMemories(memory: AiMemory | undefined, scopes: string[], prompt: string) {
  const terms = new Set(prompt.toLowerCase().match(/[a-z0-9]{2,}/gu) ?? [])
  // Matching adjacent Han characters is more selective than matching one character.
  for (const match of prompt.matchAll(/(?=([\p{Script=Han}]{2}))\p{Script=Han}/gu)) terms.add(match[1])
  const score = ({ text, kind }: AiMemoryEntry) => {
    const search = text.toLowerCase()
    return (kind === 'open' ? 0 : 2) + Array.from(terms).filter((term) => search.includes(term)).length
  }
  const eligible = (memory?.entries ?? []).filter(({ scopeId }) => !scopeId || scopes.includes(scopeId))
  eligible.sort((a, b) => Number(!!b.confirmed) - Number(!!a.confirmed) || score(b) - score(a) || b.sourceTurnId - a.sourceTurnId)
  const chosen: AiMemoryEntry[] = []
  let budget = 2200
  for (const entry of eligible) {
    budget -= entry.text.length + 75
    if (budget < 0 || chosen.length >= 16) break
    chosen.push(entry)
  }
  return chosen.sort((a, b) => a.sourceTurnId - b.sourceTurnId)
}
