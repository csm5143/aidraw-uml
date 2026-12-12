import { readDraftJson } from './structured-draft'

export class AiResponseJsonError extends Error {
  constructor(
    readonly reason: 'capacity' | 'invalid-json',
    message: string,
    readonly position?: number,
  ) {
    super(message)
  }
}

const knownPrefix = /^(?:以下是[ \t]*JSON[ \t]*[：:]|Here is the JSON:)[ \t]*(?:\r?\n)?/iu
const knownSuffix = /\r?\n[ \t]*(?:以上为说明。|End of response\.)$/iu
const fencedJson = /^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*$/iu
const whitespaceEscapes: Readonly<Record<string, string>> = { '\t': '\\t', '\r': '\\r', '\n': '\\n' }

function escapeLiteralStringWhitespace(json: string) {
  // Consume an existing escape as a pair. A backslash followed by literal
  // whitespace remains invalid, since its intended value is ambiguous.
  return json.replace(/"(?:[^"\\]|\\[\s\S])*"/gu, (string) =>
    string.replace(/\\[\s\S]|[\t\r\n]/gu, (token) => whitespaceEscapes[token] ?? token))
}

function invalidJson(position?: number) {
  return new AiResponseJsonError('invalid-json', '模型返回的 JSON 格式有误。', position)
}

// Only used after a successful strict parse. A string immediately followed
// by a colon in valid JSON is a key, and each nested object has its own keys.
function hasDuplicateKeys(json: string) {
  const objects: Set<string>[] = []
  for (const [token, rawKey, colon] of json.matchAll(/("(?:[^"\\]|\\[\s\S])*")([ \t\r\n]*:)?|[{}]/gu)) {
    if (token === '{') objects.push(new Set())
    else if (token === '}') objects.pop()
    else if (colon) {
      const key: string = JSON.parse(rawKey)
      const keys = objects.at(-1)!
      if (keys.has(key)) return true
      keys.add(key)
    }
  }
  return false
}

export function readAiResponseJson(text: string): { payload: unknown; recovered?: 'envelope' | 'control-characters' } {
  try {
    return { payload: readDraftJson(text, 'AI') }
  } catch (error) {
    if (error instanceof Error && error.message.includes('128 KiB'))
      throw new AiResponseJsonError('capacity', error.message)
  }

  const trimmed = text.trim()
  // Recover only known boundary text and lossless string escaping.
  const unwrapped = trimmed.replace(knownPrefix, '').replace(knownSuffix, '').trim()
  const hadWrapper = unwrapped !== trimmed
  const input = fencedJson.exec(unwrapped)?.[1] ?? unwrapped
  const json = escapeLiteralStringWhitespace(input)
  const hadLiteralWhitespace = json !== input
  let payload: unknown
  try {
    payload = JSON.parse(json)
  } catch (error) {
    // Native SyntaxError messages can quote private input. Keep only the
    // numeric offset, measured from the start of the payload being parsed.
    const offset = error instanceof SyntaxError ? /\bposition (\d+)\b/u.exec(error.message)?.[1] : undefined
    throw invalidJson(offset === undefined ? undefined : Number(offset))
  }
  if ((!hadWrapper && !hadLiteralWhitespace) || !payload || typeof payload !== 'object' || Array.isArray(payload) || hasDuplicateKeys(json))
    throw invalidJson()
  return { payload, recovered: hadLiteralWhitespace ? 'control-characters' : 'envelope' }
}
