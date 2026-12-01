import type { AiTurn } from '../persistence/ai-history'

const retain =
  /(?:保留|不(?:要|用|能|允许)|别(?:动|改|删)|必须|务必|只(?:画|改)|仅(?:画|改)|(?:规则|条件)[：:]|先.+再)/u
const normalize = (value: string) => value.replace(/\s+/gu, ' ').trim()

// Keep recent exchanges verbatim. Use spare slots for earlier answers and constraints
// from the same drawing, without treating assistant suggestions as confirmed rules.
export function selectAiHistory(
  turns: AiTurn[],
  scopeId?: string,
  latest = '',
  through = -1,
  withIds = false,
) {
  const relevant = turns.filter((turn) => turn.id > through && (!turn.scopeId || turn.scopeId === scopeId))
  const previous = new Map(turns.map(({ id }, index) => [id, turns[index - 1]]))
  const selected = new Set(relevant.slice(-6).map(({ id }) => id))
  const firstRecent = relevant.at(-6)
  const preceding = relevant.at(-7)
  if (firstRecent?.role === 'user' && preceding?.question && previous.get(firstRecent.id) === preceding)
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
      previous.get(answer.id) === question &&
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
