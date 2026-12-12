import type { AiTurn } from '../persistence/ai-history'
import { aiMemoryBatchSchema, explicitRuleText, filterRuleHistory, type AiMemory, type AiMemoryBatch, type RuleRevision } from './ai-memory'
import { asksForTemporaryMaterial, noDrawingChange, projectTemporaryTurns, temporaryMaterial } from './ai-temporary-material'

const retain =
  /(?:保留|不(?:要|用|能|允许)|别(?:动|改|删)|必须|务必|只(?:画|改)|仅(?:画|改)|(?:规则|条件)[：:]|先.+再)/u
const normalize = (value: string) => value.replace(/\s+/gu, ' ').trim()
const asksForPastRules =
  /(?:之前|前面|先前|原先|此前|上次|刚才|已确认|已经确认|先前确认|说过|定过|约定过|原来的|原有的).{0,12}(?:规则|要求|约定|条件|分支|口径)|(?:按|照|沿用|遵循).{0,8}(?:原规则|原要求|老规矩)/u
const confirmsRule = /^(?:确认规则|已确认规则|已纠正规则)\s*[:：]|^(?:请)?记住(?:这条|以下|这个)?(?:规则|要求)\s*[:：]/u

// Retrieve only bounded, verbatim evidence from the local transcript. A summary
// can point at a source, but never becomes an authority to read another drawing.
export function recallAiRules(
  turns: AiTurn[], scopes: string[], prompt: string, memory?: AiMemory, revisions: RuleRevision[] = [],
): AiMemoryBatch | undefined {
  if (!asksForPastRules.test(prompt)) return
  const active = new Set(filterRuleHistory(turns, revisions).map(({ id }) => id))
  const rememberedSources = new Set(memory?.entries
    .filter(({ kind, scopeId }) => kind !== 'open' && (!scopeId || scopes.includes(scopeId)))
    .map(({ sourceTurnId }) => sourceTurnId))
  const candidates = projectTemporaryTurns(turns).flatMap((turn, index) => {
    const { id, role, text, scopeId } = turn
    if (role !== 'user' || !active.has(id) || (scopeId && !scopes.includes(scopeId)) || text.length > 1200 ||
        !text.trim() || normalize(text) === normalize(prompt) ||
        (explicitRuleText(text) && !scopeId)) return []
    const previous = turns[index - 1]
    const question = previous?.role === 'assistant' && previous.question && previous.scopeId === scopeId && active.has(previous.id) &&
      previous.text.trim() && previous.text.length <= 1200 ? previous : undefined
    const material = temporaryMaterial(turns[index].text)
    const allowedText = material ? material.before + (material.receipt ? '' : material.directive) : text
    const priority = confirmsRule.test(allowedText) ? 3 : rememberedSources.has(id) ? 2 : question || retain.test(allowedText) ? 1 : 0
    return priority ? [{ turn, question, priority }] : []
  })
  candidates.sort((a, b) => b.priority - a.priority ||
    Number(!!b.turn.scopeId) - Number(!!a.turn.scopeId) || b.turn.id - a.turn.id)
  const sources: AiMemoryBatch = []
  const seen = new Set<string>()
  let available = 3600
  for (const { turn, question } of candidates) {
    const evidence = question ? [question, turn] : [turn]
    const cost = evidence.reduce((total, source) => total + source.text.length, 0)
    const key = normalize(turn.text)
    if (cost > available || seen.has(key) || sources.length + evidence.length > 6) continue
    available -= cost
    seen.add(key)
    sources.push(...evidence.map(({ id, role, text, scopeId, question }) =>
      ({ id, role, text, scopeId, ...(question && { question: true as const }) })))
  }
  return sources.length ? sources.sort((a, b) => a.id - b.id) : undefined
}

export function recallAiTemporaryMaterial(
  turns: AiTurn[], scopeId: string | undefined, prompt: string,
): AiMemoryBatch | undefined {
  if (!asksForTemporaryMaterial(prompt)) return
  for (let index = turns.length - 1; index >= 0; index--) {
    const turn = turns[index]
    if (turn.role !== 'user' || turn.scopeId !== scopeId) continue
    const material = temporaryMaterial(turn.text)
    if (!material) continue
    return [{ id: turn.id, role: 'user', scopeId, text: material.body.slice(0, 1200),
      ...(material.body.length > 1200 && { excerpt: true as const }) }]
  }
}

export const ruleRevisionText =
  /^(?:已纠正|更正|撤回|撤销|废弃)(?:规则|约定)|^已撤回一条规则|(?:撤回|撤销|取消|废弃|作废|停用).{0,14}(?:命名|名称|改名|规则|约定)|(?:命名规则|先前规则|之前的?规则|原来的?规则).{0,14}(?:撤回|撤销|取消|废弃|作废|不用|更改|调整)|(?:命名|名称|名字).{0,12}(?:以后|今后|统一|改成|改用|不再)/u

export const previousDiscussionLead = /^(?:请\s*)?(?:接着|沿用|根据|结合|基于|承接|参考)\s*(?:(?:你|我|我们)(?:刚才|先前|之前|前面|上一轮|上轮)|刚才|前面|先前|之前|上一轮|上轮|上次)(?:的)?(?:分析|解释|讨论|结论|回答|说明|对照)[，,：:\s]+\s*/u
const discussionReference =
  /(?:延续|接着|继续|沿用).{0,12}(?:分析|解释|方案|比较|对照|讨论|回答|结论)|(?:刚才|先前|前面|上(?:一)?轮|上一条|前文|之前|你说的|上面).{0,16}(?:分析|解释|方案|比较|对照|讨论|回答|结论|建议|例子|说法|哪一条|哪一步|哪一项)|(?:你的|你刚).{0,8}(?:分析|解释|方案|结论|建议)|前面提到|上文提到|第[一二三四五六七八九十\d]+[条点项]/u

export function refersToPreviousDiscussion(prompt: string) {
  return previousDiscussionLead.test(prompt.trimStart()) || discussionReference.test(prompt)
}

// The browser has the original scoped transcript, including confirmations older
// than the recent-history window and questions hidden behind a checkpoint.
export function collectTaskHistory(turns: AiTurn[], scopeId: string, prompt = '', revisions: RuleRevision[] = []) {
  const laterUserScopes = new Set<string | undefined>()
  const selected = new Set<number>()
  const projected = projectTemporaryTurns(turns, true)
  const active = new Set(filterRuleHistory(turns, revisions).map(({ id }) => id))
  const forDrawing = ({ id, scopeId: scope }: AiTurn) => active.has(id) && (!scope || scope === scopeId)
  const citesDiscussion = refersToPreviousDiscussion(prompt)
  const quotes = citesDiscussion ? [...prompt.matchAll(/[「“]([^」”\n]{4,120})[」”]/gu)].map((match) => match[1]) : []
  const quoted = projected.findLastIndex((turn) => turn.role === 'assistant' && forDrawing(turn) &&
    quotes.some((quote) => turn.text.includes(quote)))
  const previousDiscussion = quoted >= 0 ? quoted : citesDiscussion && /刚才|上(?:一)?轮|上一条|上次/u.test(prompt)
    ? projected.findLastIndex((turn) => turn.role === 'assistant' && forDrawing(turn) && !turn.question &&
      turn.text.length > 30 && !/^已(?:生成|准备|应用|保存|更新)/u.test(turn.text))
    : -1
  const discussionIds = new Set<number>()
  if (previousDiscussion >= 0) {
    const analysis = projected[previousDiscussion]
    discussionIds.add(analysis.id)
    const preceding = projected[previousDiscussion - 1]
    if (preceding?.role === 'user' && preceding.scopeId === analysis.scopeId &&
        forDrawing(preceding) && preceding.text.trim())
      discussionIds.add(preceding.id)
    for (const id of discussionIds) selected.add(id)
  }
  let blocked: true | undefined
  for (let index = projected.length - 1; index >= 0; index--) {
    const turn = projected[index]
    if (!forDrawing(turn)) continue
    if (turn.role === 'user') {
      laterUserScopes.add(turn.scopeId)
      const text = turn.text.trim()
      const prior = projected[index - 1]
      const answersQuestion = prior?.question && prior.scopeId === turn.scopeId && forDrawing(prior)
      const reading = /^(?:请(?:你|帮我)?\s*|帮我\s*)?(?:(?:先|只|仅|简要)\s*){0,2}(?:解释|说明|讲解|描述|总结|复述)/u.test(text)
      const restriction = reading && !/以后|今后|始终|一直|任意时候|长期|每次|后续/u.test(text)
        ? text.replace(noDrawingChange, '') : text
      if (!text || (!answersQuestion && !confirmsRule.test(text) && !ruleRevisionText.test(text) && !retain.test(restriction)))
        continue
      selected.add(turn.id)
      if (answersQuestion) selected.add(prior.id)
      continue
    }
    if (turn.question && !laterUserScopes.has(turn.scopeId)) {
      selected.add(turn.id)
      blocked = true
      const prior = projected[index - 1]
      if (prior?.role === 'user' && prior.scopeId === turn.scopeId && forDrawing(prior)) selected.add(prior.id)
    }
  }
  const candidates = projected.filter(({ id, text }) => selected.has(id) && text.trim())
  const toSource = ({ id, role, text, scopeId, question }: AiTurn) => {
    const quote = projected[quoted]?.id === id ? quotes.find((part) => text.includes(part)) : undefined
    const start = quote && text.length > 1200 ? Math.max(0, text.indexOf(quote) - 240) : 0
    return {
      id, role, text: quote ? text.slice(start, start + 1200) : text, scopeId,
      ...(question && { question: true as const }),
      ...(quote && text.length > 1200 && { excerpt: true as const }),
    }
  }
  const parsed = aiMemoryBatchSchema.safeParse(candidates.map(toSource))
  if (parsed.success) return { sources: parsed.data, blocked }
  // A full-history request is safer when the protected evidence exceeds the
  // budget. Include the newest corrections and pending questions with it.
  if (!candidates.length) return {}
  const sources: AiMemoryBatch = []
  for (const turn of candidates.toReversed()) {
    if (!discussionIds.has(turn.id) && !ruleRevisionText.test(turn.text) && !turn.question && !confirmsRule.test(turn.text))
      continue
    const source = toSource(turn)
    const bounded = { ...source, text: source.text.slice(0, 1200),
      ...(source.text.length > 1200 && { excerpt: true as const }) }
    if (aiMemoryBatchSchema.safeParse([bounded, ...sources]).success) sources.unshift(bounded)
  }
  return { sources: sources.length ? sources : undefined, blocked: true as const }
}

// Keep recent exchanges verbatim. Use spare slots for earlier answers and constraints
// from the same drawing, without treating assistant suggestions as confirmed rules.
export function selectAiHistory(
  turns: AiTurn[],
  scopeId?: string,
  latest = '',
  through = -1,
  withIds = false,
) {
  const relevant = projectTemporaryTurns(turns, true)
    .filter((turn) => turn.text.trim() && turn.id > through && (!turn.scopeId || turn.scopeId === scopeId))
  const previous = new Map(turns.map(({ id }, index) => [id, turns[index - 1]]))
  const selected = new Set(relevant.slice(-6).map(({ id }) => id))
  const firstRecent = relevant.at(-6)
  const preceding = relevant.at(-7)
  if (firstRecent?.role === 'user' && preceding?.question && previous.get(firstRecent.id)?.id === preceding.id)
    selected.add(preceding.id)
  const seen = new Set([normalize(latest), ...relevant.slice(-6).map(({ text }) => normalize(text))])
  for (let i = relevant.length - 7; i >= 0 && selected.size < 10; i--) {
    const answer = relevant[i]
    const question = relevant[i - 1]
    const value = normalize(answer.text)
    if (answer.role !== 'user' || !value || seen.has(value) || answer.scopeId !== scopeId) continue
    if (
      question?.question &&
      question.scopeId === scopeId &&
      previous.get(answer.id)?.id === question.id &&
      selected.size <= 8
    ) {
      selected.add(question.id)
    } else if (!retain.test(value) || /^(?:补充|新增)课设规则\s*[:：]/u.test(value)) continue
    selected.add(answer.id)
    seen.add(value)
  }
  for (let i = relevant.length - 7; i >= 0 && selected.size < 10; i--) selected.add(relevant[i].id)
  return relevant
    .filter(({ id }) => selected.has(id))
    .map(({ id, role, text }) => ({ role, text: text.slice(0, 1200), ...(withIds && { id }) }))
}
