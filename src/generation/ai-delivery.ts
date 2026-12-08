import type { Diagram } from '../core/model'
import { erMissingCardinalityWarning, inspectEr } from '../core/er'
import type { AiCollectionBatch, AiCollectionTask, DeliveryDecision } from './ai-collection'
import { inspectDelivery, type CrossDiagramRow } from './ai-cross-review'
import type { Candidate } from './compile'
import {
  inspectCourseworkCoverage,
  previewCourseworkFill,
  type CourseworkRequirements,
} from './coursework-coverage'
import { savedDraftCheckWarnings, type DraftChecks } from './draft-checks'
import { localEditBaseError } from './ai-local-edit'
import { reviewAiDraftPaper } from './ai-draft'

function businessIssues(doc: Diagram, requirements: CourseworkRequirements, checks: DraftChecks) {
  return new Set([
    ...inspectCourseworkCoverage(doc, requirements).map(({ index }) => 'requirement-' + index),
    ...savedDraftCheckWarnings(doc, checks),
  ])
}

function improvesDraft(
  before: Diagram,
  after: Diagram,
  requirements: CourseworkRequirements,
  checks: DraftChecks,
) {
  const prior = businessIssues(before, requirements, checks)
  const next = businessIssues(after, requirements, checks)
  if (next.size >= prior.size || [...next].some((issue) => !prior.has(issue))) return false
  const key = (p: ReturnType<typeof inspectDelivery>[number]) => JSON.stringify([p.title, p.cells.toSorted()])
  const known = new Set(inspectDelivery(before).map(key))
  return inspectDelivery(after).every((p) => known.has(key(p)))
}

export function filledCandidate(before: Candidate, patch: Candidate): Candidate {
  const warnings = new Set([...before.warnings, ...patch.warnings])
  if (warnings.has(erMissingCardinalityWarning) &&
      !inspectEr(patch.document).some(issue => issue.code === 'er.unspecified-cardinality'))
    warnings.delete(erMissingCardinalityWarning)
  return { document: patch.document, warnings: [...warnings] }
}

export function prepareFirstDraft(
  candidate: Candidate,
  requirements: CourseworkRequirements = [],
  checks: DraftChecks = [],
) {
  for (const { index, operations } of inspectCourseworkCoverage(candidate.document, requirements)) {
    if (!operations) continue
    try {
      const patch = previewCourseworkFill(candidate.document, requirements, index)
      if (improvesDraft(candidate.document, patch.document, requirements, checks))
        candidate = filledCandidate(candidate, patch)
    } catch {
      // The original draft and its unresolved requirement remain available.
    }
  }
  return reviewAiDraftPaper(candidate)
}

export function deliveryQuestion(row: CrossDiagramRow): DeliveryDecision | undefined {
  if (row.status === 'change' && row.candidate)
    return {
      diagramId: row.base.id,
      proposal: { base: row.base, candidate: row.candidate },
      question: `「${row.base.title}」：${row.reason.replace(/[。；\s]+$/u, '')}。要按这个建议修改吗？`,
    }
  const question = row.question || (/[？?]$/u.test(row.reason) ? row.reason : undefined)
  if (row.status === 'review' && question && !row.repairHint)
    return { diagramId: row.base.id, question: `「${row.base.title}」：${question}` }
}

export function releaseFirstPreview(task: AiCollectionTask): AiCollectionTask {
  return task.preparingPreview ? { ...task, preparingPreview: undefined } : task
}

export function finishBackgroundDelivery(
  batch: AiCollectionBatch,
  rows?: CrossDiagramRow[],
  question?: string,
): AiCollectionBatch {
  const decisions: DeliveryDecision[] = question ? [{ question }] : []
  const tasks = batch.tasks.map((task): AiCollectionTask => {
    const row = rows?.find((r) => r.base.id === (task.diagramId ?? task.candidate?.document.id))
    const published = releaseFirstPreview(task)
    if (!row || (task.candidate && localEditBaseError(task.candidate.document, row.base))) return published
    if (
      row.candidate &&
      task.preparingPreview &&
      !task.diagramId &&
      task.candidate &&
      row.evidence &&
      improvesDraft(row.base, row.candidate.document, task.coverageRequirements ?? [], task.draftChecks ?? [])
    ) {
      return { ...published, candidate: reviewAiDraftPaper(filledCandidate(task.candidate, row.candidate)) }
    }
    // A speculative fix in a fresh draft is only a note. A previously published
    // diagram needs permission, even when the proposed edit passes every check.
    const decision =
      row.candidate && task.preparingPreview && !task.diagramId ? undefined : deliveryQuestion(row)
    if (decision) decisions.push(decision)
    return { ...published, deliveryNote: row.reason }
  })
  return { ...batch, tasks, decisions, delivery: rows || question ? 'checked' : 'unavailable' }
}

export function deliveryReplyIntent(text: string) {
  const phrase = text.trim().replace(/[。！!，,\s]+/gu, '')
  if (
    /^(?:这张(?:图)?|暂时|这次)?(?:不改了?|不需要|不用(?:改|修改)?了?|不要(?:改|修改)?|先不改|保留(?:现状|原样|原图)|保持原样|跳过|算了|取消)(?:吧)?$/u.test(
      phrase,
    )
  )
    return 'skip'
  if (
    /^(?:(?:好的?|可以)[，,]?)?(?:好[的啊]?|可以|行|同意|确认|是的?|改|直接改|应用|(?:就)?(?:按|照)(?:你说的|这个建议|建议|这个方案)(?:改|修改|来))(?:吧)?$/u.test(
      phrase,
    )
  )
    return 'accept'
  return 'answer'
}
