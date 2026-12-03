import { z } from 'zod'
import { inspectDrawing } from '../core/checks'
import type { Diagram } from '../core/model'
import { buildLocalEdit, localOperationsSchema } from './ai-local-edit'
import { inspectAiRoutes } from './ai-route-checks'
import { inspectCourseworkCoverage, type CourseworkRequirements } from './coursework-coverage'

export const critiqueAnswerSchema = z
  .object({
    action: z.literal('critique'),
    message: z.string().trim().min(1).max(650),
    findings: z
      .array(
        z
          .object({
            title: z.string().trim().min(1).max(120),
            detail: z.string().trim().min(1).max(360),
            severity: z.enum(['warning', 'info']),
            cells: z.array(z.string().min(1).max(100)).max(8),
            evidence: z.string().trim().min(1).max(180).optional(),
            operations: z.unknown().optional(),
            origin: z.enum(['drawing', 'model']).optional(),
          })
          .strict(),
      )
      .max(16),
  })
  .strict()

export type CritiqueAnswer = z.infer<typeof critiqueAnswerSchema>
export type CritiqueRecord = {
  documentId: string
  title: string
  revision: number
  previewTurnId?: number
  findings: CritiqueAnswer['findings']
}

export function asksForCritique(prompt: string) {
  if (/^(?:请\s*)?(?:只检查|只核对|仅检查|仅核对|先检查|先核对)[，,。！!\s]*(?:不要改|别改|不修改|先别改)?[。！!\s]*$/u.test(prompt.trim()))
    return true
  return (
    /(?:检查|审查|评审|核对|看看|看下|找找|挑挑|有问题吗|有没有问题|对不对|合理吗)/u.test(prompt) &&
    /(?:图|画布|流程|走线|这条线|连线|节点|转移|消息|分支|毛病|问题|不对|不合理)/u.test(prompt) &&
    (/只检查|仅检查|不要改|别改|先检查|先看/u.test(prompt) ||
      !/[，,。]\s*(?:顺便|然后|再)?\s*(?:把|将|给|改|加上|删掉)/u.test(prompt)) &&
    !/(?:怎么|如何)(?:画|生成|绘制)|(?:检查|看看)(?:附件|文件|材料)(?:里|中|的)?[，。]?$/u.test(prompt)
  )
}

export const wantsSelectionCritique = (prompt: string) => /选中|所选|这条(?:线|连线|消息|转移)|这个节点/u.test(prompt)

export function selectionOf(doc: Diagram, selected: string[]) {
  const known = new Set([...doc.nodes, ...doc.edges].map(({ id }) => id))
  return selected.filter((id) => known.has(id))
}

export const allowsCritiqueSuggestions = (prompt: string) =>
  !/(?:不要|不用|不需要|别|无需|禁止|不必|先不)(?:再)?\s*(?:给出|提供|提出|推荐|给|提|附)?\s*(?:任何)?\s*(?:(?:修改|改动|修复|优化)\s*)?(?:建议|方案)/u.test(prompt)

export function localCritique(doc: Diagram, selected: ReadonlySet<string> = new Set()) {
  const structural: CritiqueAnswer['findings'] = inspectDrawing(doc).map(
    ({ message, severity, id, ids }) => ({
      title: message.slice(0, 120),
      detail: message.slice(0, 360),
      cells: [...new Set((ids ?? [id]).filter(Boolean))].slice(0, 8),
      severity: severity === 'info' ? 'info' : 'warning',
      origin: 'drawing',
    }),
  )
  const routes: CritiqueAnswer['findings'] = inspectAiRoutes(doc).map(({ kind, ids, lines }) => ({
    title: kind,
    detail: lines.join(' / ').slice(0, 360),
    cells: ids,
    origin: 'drawing',
    severity: 'info',
    ...(kind !== '连线交叉' &&
    doc.diagramType !== 'sequence' &&
    doc.edges
      .filter(({ id }) => ids.includes(id))
      .every((edge) => edge.kind !== 'freeLine' && edge.source !== edge.target)
      ? { operations: [{ type: 'separateLines', ids }] }
      : {}),
  }))
  return [...structural, ...routes]
    .filter(({ cells }) => !selected.size || cells.some((id) => selected.has(id)))
    .slice(0, 10)
}

export function validateCritique(
  doc: Diagram,
  answer: CritiqueAnswer,
  sources: string[],
  selected: string[] = [],
  allowSuggestions = true,
  requirements: CourseworkRequirements = [],
): CritiqueAnswer {
  const known = new Set([...doc.nodes, ...doc.edges].map(({ id }) => id))
  const selectedSet = new Set(selected)
  const normalize = (text: string) => text.replace(/\s+/gu, ' ').trim()
  const evidenceSources = sources.map(normalize)
  const sanitize = (finding: CritiqueAnswer['findings'][number], origin: 'drawing' | 'model') => {
    // A claimed reference must point into the exact reviewed canvas.
    const cells = [...new Set(finding.cells.filter((id) => known.has(id)))]
    if (finding.cells.length && !cells.length) return
    if (selectedSet.size && !cells.some((id) => selectedSet.has(id))) return
    const quote = normalize(finding.evidence ?? '')
    const dfdModelFinding = doc.diagramType === 'dfd' && origin === 'model'
    const dfdQuestion = dfdModelFinding && /[？?]$/u.test(finding.title)
    const source = !dfdQuestion && quote.length >= 4 && evidenceSources.some((text) => text.includes(quote))
    if (dfdModelFinding && !dfdQuestion && !source) return
    const parsed = localOperationsSchema.safeParse(finding.operations)
    let operations: unknown
    if (allowSuggestions && parsed.success && cells.length && (origin === 'drawing' || source)) {
      try {
        const anchored = new Set(cells)
        const editable = (id: string) => anchored.has(id) && (!selectedSet.size || selectedSet.has(id))
        const scoped = parsed.data.every((op) => {
          if (op.type === 'addRelation')
            return (
              editable(op.source) &&
              editable(op.target) &&
              (!op.order || anchored.has(op.order.reference)) &&
              (!op.branch || anchored.has(op.branch.fragment))
            )
          if (op.type === 'reconnect')
            return editable(op.id) && [op.source, op.target, op.provider].every((id) => !id || anchored.has(id))
          if (op.type === 'rename') {
            const entity = doc.nodes.find(({ id }) => id === op.id)?.dfdEntityId
            if (entity && doc.nodes.some(({ dfdEntityId, id }) => dfdEntityId === entity && !editable(id))) return false
          }
          if (!['rename', 'editRelation', 'stateBehavior', 'editFragment', 'separateLines'].includes(op.type))
            return false
          if ('id' in op && !editable(op.id)) return false
          if ('ids' in op && !op.ids.every(editable)) return false
          return true
        })
        if (scoped && buildLocalEdit(doc, parsed.data).changes.length) operations = parsed.data
      } catch {
        // Findings can still be read and located when the suggested edit fails local validation.
      }
    }
    return {
      title: finding.title,
      detail: dfdQuestion ? finding.title : finding.detail,
      severity: dfdQuestion ? 'info' : finding.severity,
      cells,
      origin,
      ...(source && { evidence: finding.evidence }),
      ...(operations !== undefined && { operations }),
    }
  }
  const seen = new Set<string>()
  const coverage: CritiqueAnswer['findings'] = inspectCourseworkCoverage(doc, requirements)
    .filter(({ cells }) => !selectedSet.size || cells.some((id) => selectedSet.has(id)))
    .slice(0, 8).map(({ message, cells, operations }) => {
      let validated: unknown
      if (allowSuggestions && operations && (!selectedSet.size || cells.every((id) => selectedSet.has(id)))) {
        try {
          if (buildLocalEdit(doc, operations).changes.length) validated = operations
        } catch {
          // Keep the requirement visible when a local edit would violate diagram constraints.
        }
      }
      return { title: message.slice(0, 120), detail: message, severity: 'warning', origin: 'drawing', cells: cells.slice(0, 8), operations: validated }
    })
  const findings = [
    ...coverage,
    ...localCritique(doc, selectedSet).map((finding) => sanitize(finding, 'drawing')),
    ...answer.findings.map((finding) => sanitize(finding, 'model')),
  ]
    .flatMap((finding) => {
      if (!finding) return []
      const key = JSON.stringify([finding.title, [...finding.cells].sort()])
      if (seen.has(key)) return []
      seen.add(key)
      return [finding]
    })
    .slice(0, 16)
  return { ...answer, findings }
}
