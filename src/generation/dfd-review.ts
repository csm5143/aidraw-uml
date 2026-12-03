import { z } from 'zod'
import { dfdNotationSchema, requestedDfdNotation } from '../core/dfd'
import {
  assertDfdDraft,
  dfdDraftFlowSchema,
  dfdDraftNodeSchema,
  DFD_LIMITS,
  listedDfdFlowLines,
} from './dfd-draft'

export type DfdReviewSource = { name: string; text: string }
const quote = z.string().trim().min(2).max(240)
const evidence = z.object({ source: z.number().int().nonnegative(), quote }).strict()
const confirmedEvidence = evidence.extend({ name: z.string().min(1).max(180) })
const question = z.string().trim().min(1).max(240)
const questionDetails = z.object({ text: question, evidence }).strict()
const base = z.object({
  title: z.string().trim().min(1).max(100),
  level: z.enum(['context', 'level1']),
  notation: dfdNotationSchema.optional(),
  nodes: z.array(dfdDraftNodeSchema).max(DFD_LIMITS.nodes),
})
const extracted = base
  .extend({
    flows: z.array(dfdDraftFlowSchema.extend({ evidence })).max(DFD_LIMITS.flows),
    questions: z.array(questionDetails).max(5),
  })
  .strict()
export const dfdFlowReviewSchema = base
  .extend({
    flows: z
      .array(
        dfdDraftFlowSchema.extend({
          evidence: confirmedEvidence.optional(),
          edited: z.literal(true).optional(),
        }),
      )
      .max(DFD_LIMITS.flows),
    questions: z
      .array(questionDetails.extend({ answer: z.string().max(400), evidence: confirmedEvidence }))
      .max(5),
  })
  .strict()
export type DfdFlowReview = z.output<typeof dfdFlowReviewSchema>

export function explicitlyWantsDfdReview(prompt: string) {
  const command = prompt.split(/\r?\n/u, 1)[0].slice(0, 100)
  return (
    /^(?:请(?:你|帮我)?\s*|帮我\s*)?(?:(?:先|只|仅)\s*)?(?:提取|整理|核对|确认|列出)/u.test(command) &&
    /数据流\s*清单/u.test(command)
  )
}

export function shouldReviewDfdNarrative(prompt: string, sources: DfdReviewSource[]) {
  if (/直接(?:绘制|画|生成)|跳过(?:数据流)?清单|先不(?:核对|列清单)/u.test(prompt.slice(0, 100))) return false
  if (
    explicitlyWantsDfdReview(prompt) ||
    /先(?:整理|核对|确认|列出)(?:数据流)?清单/u.test(prompt.slice(0, 100))
  )
    return true
  if (sources.some(({ text }) => listedDfdFlowLines(text).length >= 2)) return false
  return sources.some(({ text }) => text.length >= 150)
}

export function verifyDfdFlowReview(
  input: unknown,
  sources: DfdReviewSource[],
  prompt: string,
  level?: 'context' | 'level1',
): DfdFlowReview {
  const parsed = extracted.safeParse(input)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    throw Error(`数据流清单的 ${issue.path.join('.') || '结构'} 无效。`)
  }
  const { flows, questions, nodes, ...head } = parsed.data
  const ids = new Set(nodes.map(({ id }) => id))
  if (ids.size !== nodes.length) throw Error('清单图元 ID 重复。')
  if (!flows.length && !questions.length) throw Error('请列出可确认的数据流或说明需要用户补充的关键信息。')
  if (level && parsed.data.level !== level) throw Error(`清单应使用 level=${level}。`)
  const normalized = (text: string) => text.replace(/\s+/gu, ' ').trim()
  const seen = new Set<string>()
  const confirmEvidence = (item: z.output<typeof evidence>, subject: string) => {
    const source = sources[item.source]
    if (!source || !normalized(source.text).includes(normalized(item.quote)))
      throw Error(`「${subject}」的引用找不到原句，请使用材料中确实存在的原句。`)
    return { ...item, name: source.name }
  }
  const questionScopes = new Set<string>()
  return {
    ...head,
    notation: requestedDfdNotation(prompt) ?? head.notation,
    nodes,
    flows: flows.map((flow) => {
      if (!ids.has(flow.source) || !ids.has(flow.target))
        throw Error(`数据流「${flow.name}」引用了不存在的端点。`)
      const key = JSON.stringify([flow.source, flow.target, flow.name.normalize('NFKC')])
      if (seen.has(key)) throw Error(`数据流「${flow.name}」重复。`)
      seen.add(key)
      return { ...flow, evidence: confirmEvidence(flow.evidence, flow.name) }
    }),
    questions: questions.map(({ text, evidence }) => {
      const citation = confirmEvidence(evidence, text)
      const key = JSON.stringify([citation.source, normalized(citation.quote)])
      if (questionScopes.has(key)) throw Error('同一处疑点请合并为一个问题。')
      questionScopes.add(key)
      return { text, evidence: citation, answer: '' }
    }),
  }
}

export function confirmDfdFlowReview(review: DfdFlowReview) {
  const unanswered = review.questions.findIndex(({ answer }) => !answer.trim())
  if (unanswered >= 0) throw Error(`请先处理第 ${unanswered + 1} 个待确认问题，并把需要绘制的流补入清单。`)
  const result = dfdFlowReviewSchema.safeParse(review)
  if (!result.success) {
    const [section, index, field] = result.error.issues[0].path
    if (section === 'flows') throw Error(`请填写第 ${Number(index) + 1} 条数据流的起点、终点和名称。`)
    if (section === 'nodes')
      throw Error(`请检查端点 ${Number(index) + 1} 的${field === 'number' ? '编号' : '名称和类型'}。`)
    throw Error('请检查清单的图名和层级。')
  }
  const { questions: _, flows, ...head } = result.data
  return assertDfdDraft({
    ...head,
    flows: flows.map(({ source, target, name }) => ({ source, target, name })),
  })
}
