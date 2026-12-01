export const structuredDraftKinds = ['class', 'sequence', 'state'] as const
export type StructuredDraftKind = (typeof structuredDraftKinds)[number]
export type StructuredDraftForm = { text: string; createdId?: string }

export function readDraftJson(text: string, diagramName: string): unknown {
  const limit = 128 * 1024
  if (text.length > limit || new TextEncoder().encode(text).length > limit)
    throw Error(`${diagramName}结构超过 128 KiB，请拆成较小的图纸。`)
  const trimmed = text.trim()
  const fenced = /^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*$/i.exec(trimmed)
  try {
    return JSON.parse(fenced?.[1] ?? trimmed)
  } catch {
    throw Error('JSON 格式有误，请粘贴完整 JSON 或单个 JSON 代码块。')
  }
}
