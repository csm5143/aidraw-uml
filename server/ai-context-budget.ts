type InputMessage = {
  role?: string
  content: string | ReadonlyArray<{ type: 'text'; text: string } | { type: 'image_url' }>
}

const activeInputBudget = 16_000
const contextMargin = 512

export function parseContextWindow(value: string | undefined) {
  if (!value || !/^\d+$/u.test(value.trim())) return undefined
  const tokens = Number(value)
  return Number.isSafeInteger(tokens) && tokens >= 8192 ? tokens : undefined
}

export function reservedOutputTokens(compact: boolean, reasoning: boolean) {
  return compact ? 1600 : reasoning ? 8000 : 4500
}

export function maxActiveInput(contextWindow?: number) {
  return contextWindow ? contextWindow - reservedOutputTokens(false, false) - contextMargin : Infinity
}

export function compactionThreshold(contextWindow?: number) {
  return Math.min(activeInputBudget, Math.floor(maxActiveInput(contextWindow) * 0.8))
}

function textTokens(text: string) {
  // CJK and other non-ASCII symbols may occupy multiple tokens; ASCII word runs usually tokenize together.
  let tokens = 0
  for (const part of text.matchAll(/[a-zA-Z0-9]+|[ \t]+|[^a-zA-Z0-9 \t]/gu)) {
    const value = part[0]
    tokens += value.charCodeAt(0) > 127 ? (value.length > 1 ? 2 : 1) : Math.ceil(value.length / 4)
  }
  return tokens
}

export function activeContextTokens(messages: readonly InputMessage[]) {
  // Vision tokenization is provider-specific. Use a bounded estimate per image, independent of encoded bytes.
  return 3 + messages.reduce((total, { content }) =>
    total + 5 + (typeof content === 'string' ? textTokens(content) : content.reduce(
      (sum, part) => sum + (part.type === 'text' ? textTokens(part.text) : 2048), 0,
    )), 0)
}


// Estimate the portions of the actual model payload independently. Provider
// usage remains the source of truth for total billable context.
export function estimateInputContext(messages: readonly InputMessage[]) {
  const context = { instructions: 0, history: 0, diagram: 0, evidence: 0, latest: 0, images: 0, other: 0 }
  const classify = (key: string): keyof typeof context => {
    if (/^(?:history|turns|previousRequest)$/u.test(key)) return 'history'
    if (/^(?:current|crossDiagram|preview|draft|.*Reference)$/u.test(key)) return 'diagram'
    if (/^(?:files|sources|rules|brief|memory|entries|recalledUserEvidence|retiredRules|activityExits|draftChecks|attributeGroups|fieldTables|collectionReplies)$/u.test(key)) return 'evidence'
    return /^(?:prompt|latestMessage)$/u.test(key) ? 'latest' : 'other'
  }
  const count = (text: string, role: string | undefined, firstUserMessage: boolean) => {
    if (role === 'system') {
      context.instructions += textTokens(text)
      return
    }
    if (!firstUserMessage) {
      context.other += textTokens(text)
      return
    }
    let data: unknown
    try { data = JSON.parse(text) } catch { /* A plain-text generation prompt. */ }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      context.latest += textTokens(text)
      return
    }
    for (const [key, value] of Object.entries(data)) {
      if (key === 'coursework' && value && typeof value === 'object' && !Array.isArray(value)) {
        for (const [field, item] of Object.entries(value))
          context[classify(field)] += textTokens(JSON.stringify(item))
      } else context[classify(key)] += textTokens(JSON.stringify(value))
    }
  }
  let seenUser = false
  for (const { content, role } of messages) {
    const firstUserMessage = role === 'user' && !seenUser
    if (typeof content === 'string') count(content, role, firstUserMessage)
    else for (const part of content) {
      if (part.type === 'image_url') context.images += 2048
      else count(part.text, role, firstUserMessage)
    }
    if (role === 'user') seenUser = true
  }
  return context
}
