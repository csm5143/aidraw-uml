import type { AiAttachment, aiChatAnswerSchema } from './ai-chat'
import { describeSceneChecks, inspectCollectionScene } from './collection-scene'
import type { Diagram } from '../core/model'
import { erMissingCardinalityWarning, inspectEr } from '../core/er'
import { awaitsCollectionReply, collectionCoverageIssues, type AiCollectionBatch, type AiCollectionTask, type DeliveryDecision } from './ai-collection'
import { automaticDeliveryFindings, inspectDelivery, type CrossDiagramRow } from './ai-cross-review'
import type { Candidate } from './compile'
import {
  courseworkRequirementKey,
  inspectCourseworkCoverage,
  previewCourseworkFill,
  readCourseworkRequirements,
  type CourseworkRequirements,
} from './coursework-coverage'
import { figureSource, savedDraftCheckWarnings, type DraftChecks } from './draft-checks'
import { localEditBaseError } from './ai-local-edit'
import { compileAiDraft, reviewAiDraftPaper } from './ai-draft'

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

function fillFirstDraft(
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
  return candidate
}

export function prepareFirstDraft(
  candidate: Candidate,
  requirements: CourseworkRequirements = [],
  checks: DraftChecks = [],
) {
  return reviewAiDraftPaper(fillFirstDraft(candidate, requirements, checks))
}

export function collectionTaskPrompt(task: AiCollectionTask, feedback?: string) {
  const scene = describeSceneChecks(task.sceneChecks)
  return [
    '画「' + task.title + '」。\n' + task.requirements,
    scene.length && '本图需要呈现：' + scene.join('；'),
    ['activity', 'flowchart', 'sequence'].includes(task.kind) && scene.length &&
      '用检查项的短语标识对应步骤和条件。用明确的分支表达可跳过的操作，单独的可选时序调用用 opt；场景边界只表达状态，不执行下一场景的动作。',
    feedback && '请按这一张图的范围重新起稿。' + feedback + '正文已明确的终点和角色按上述内容绘制；命名细节沿用这些短语。',
  ].filter(Boolean).join('\n')
}

export async function generateCollectionTask(
  task: AiCollectionTask,
  request: (feedback?: string) => Promise<ReturnType<typeof aiChatAnswerSchema.parse>>,
  signal: AbortSignal,
): Promise<AiCollectionTask> {
  const result = { ...task, error: undefined, needsInfo: undefined }
  let feedback: string | undefined
  for (let attempt = 0; attempt < 2; attempt++) {
    signal.throwIfAborted()
    const answer = await request(feedback)
    signal.throwIfAborted()
    if (answer.action === 'question') {
      const waiting = { ...result, needsInfo: answer.message }
      if (!awaitsCollectionReply(waiting)) throw Error('模型未说明还缺什么资料，请重试这张图。')
      return waiting
    }
    if (answer.action !== 'generate') throw Error('AI 没有返回这张图的草稿。')
    if (answer.diagramType !== task.kind) {
      feedback = '请使用本任务指定的图种 ' + task.kind + '。'
      continue
    }
    const draft = fillFirstDraft(
      compileAiDraft(answer.diagramType, answer.spec, { repairLayout: true, deferPaperReview: true }),
      answer.coverageRequirements,
      answer.draftChecks,
    )
    const missing = inspectCollectionScene(draft.document, task.sceneChecks)
    if (missing.length) {
      feedback = '场景「' + task.title + '」缺少或画错：' + describeSceneChecks(missing).join('；') + '。'
      continue
    }
    const candidate = reviewAiDraftPaper(draft)
    candidate.document.title = task.title
    return { ...result, preparingPreview: true, draftChecks: answer.draftChecks,
      coverageWarnings: answer.coverageWarnings, coverageRequirements: answer.coverageRequirements,
      candidate: { ...candidate, warnings: [...candidate.warnings, ...(answer.coverageWarnings ?? [])] } }
  }
  throw Error(feedback + '可重试这张图。')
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

// Local warnings already carry a task. Preserve the wider comparison when the material
// explicitly connects drawings or when user-confirmed rules can change several of them.
const crossDrawingReference = /跨图|图间|跨(?:多|两|三)张图|(?:两张图|多张图|各图|各张图|所有图|全套图|整套(?:课设)?图)[^。！？；\n]{0,24}(?:同步|一致|共用|共享|统一|冲突|比对|对照|对应)|\bcross[- ]diagram|\bacross (?:all |the |these )?diagrams\b/iu

function deliveryBrief(brief: string, taskTitles: string[], selected: Set<string>) {
  const lines = brief.split(/\r?\n/u)
  const titleOf = (line: string) => /^\s*\d+[.．、)）]\s*[「“《]([^」”》]+)[」”》]/u.exec(line)?.[1]
  const titles = lines.map(titleOf)
  if (new Set(taskTitles).size !== taskTitles.length ||
      taskTitles.some((title) => titles.filter((item) => item === title).length !== 1)) return brief
  // Only remove a standalone list item. A following paragraph may continue it.
  return lines.filter((line, index) => {
    const title = titles[index]
    return !title || !taskTitles.includes(title) || selected.has(title) ||
      (!!lines[index + 1]?.trim() && !titles[index + 1]) ||
      taskTitles.some((other) => other !== title && line.includes(other))
  }).join('\n')
}

function deliveryTaskFiles(task: AiCollectionTask, issues: string[], files: AiAttachment[]) {
  const evidence = [...(task.draftChecks ?? []), ...(task.sceneChecks ?? [])].map((check) => check.evidence)
  const cited = issues.flatMap((issue) =>
    Array.from(issue.matchAll(/题面「([^」]+)」/gu), ([, quote]) => quote.replace(/^[.…]+|[.…]+$/gu, ''))).filter(Boolean)
  const targetRequirements = new Set((task.coverageRequirements ?? []).map(courseworkRequirementKey))
  return files.map((file) => {
    if (file.type !== 'text' || task.activityExits?.length) return file
    const text = figureSource(file.text, task.title, [...evidence, ...cited], task.requirements)
    if (text.length >= file.text.length) return file
    const retained = new Set(readCourseworkRequirements(task.kind, [text]).map(courseworkRequirementKey))
    const lostRule = readCourseworkRequirements(task.kind, [file.text]).map(courseworkRequirementKey)
      .some((key) => targetRequirements.has(key) && !retained.has(key))
    return lostRule ? file : { ...file, text }
  })
}

type DeliveryFinding = { task: AiCollectionTask; issues: string[] }
type BackgroundDeliveryScope = {
  tasks: AiCollectionTask[]
  files: AiAttachment[]
  findings: DeliveryFinding[]
  focused: boolean
  brief?: string
  rowEvidence?: Map<string, string[]>
}

export function backgroundDeliveryScope(
  batch: AiCollectionBatch,
  files: AiAttachment[],
  rules: string[],
): BackgroundDeliveryScope {
  const findings = batch.tasks
    .map((task) => ({ task, issues: collectionCoverageIssues(task) }))
    .filter(({ issues }) => issues.length > 0)
  const full = { tasks: batch.tasks, files, findings, focused: false }
  const source = batch.source
  const tasks = findings.map(({ task }) => task)
  if (
    !source || !tasks.length || tasks.length === batch.tasks.length ||
    rules.length || batch.rules?.length ||
    files.some((file) => file.type === 'image') ||
    batch.tasks.some((task) => (!tasks.includes(task) && task.supplement) ||
      task.supplement?.files.some((file) => file.type === 'image'))
  ) return full

  const taskTitles = batch.tasks.map(({ title }) => title)
  const inputs = findings.flatMap(({ task, issues }) => [
    task.requirements, ...issues,
    ...(task.supplement?.replies.map(({ answer }) => answer) ?? []),
    ...(task.supplement?.files.flatMap((file) => file.type === 'text' ? [file.text] : []) ?? []),
  ])
  const referencesOtherDrawing = findings.some(({ task, issues }) =>
    taskTitles.some((title) => title !== task.title && [task.requirements, ...issues,
      ...(task.supplement?.replies.map(({ answer }) => answer) ?? []),
    ].some((text) => text.includes(title))))
  const sharedEvidence = [source.brief, batch.facts,
    ...files.flatMap((file) => file.type === 'text' ? [file.text] : []), ...inputs]
  if (referencesOtherDrawing || sharedEvidence.some((text) =>
    crossDrawingReference.test(text) || text.split(/[。！？；\n]/u).some((clause) =>
      /一致|对应|相同|同步|核对|对照|共享|校验|兼容|沿用|复用|引用/u.test(clause) &&
      taskTitles.filter((title) => clause.includes(title)).length > 1))) return full

  const perTask = findings.map(({ task, issues }) => deliveryTaskFiles(task, issues, files))
  const excerpts = files.map((file, index) => {
    if (file.type !== 'text') return file
    const parts = [...new Set(perTask.flatMap((sources) => sources[index].type === 'text' ? [sources[index].text] : []))]
    const combined = parts.filter((part) => !parts.some((other) => other !== part && other.includes(part))).join('\n')
    return !combined || combined.length >= file.text.length ? file : { ...file, text: combined }
  })
  return {
    tasks, files: excerpts, findings, focused: true,
    brief: deliveryBrief(source.brief, taskTitles, new Set(tasks.map(({ title }) => title))),
    rowEvidence: new Map(tasks.map((task, index) => [
      task.candidate!.document.id,
      [deliveryBrief(source.brief, taskTitles, new Set([task.title])),
        ...perTask[index].flatMap((file) => file.type === 'text' ? [file.text] : [])],
    ])),
  }
}

export function groundBackgroundDelivery(
  rows: CrossDiagramRow[],
  shared: string[],
  supplements: Record<string, string>,
  rowEvidence?: Map<string, string[]>,
) {
  return rows.flatMap((row) => {
    const id = row.base.id
    return automaticDeliveryFindings([row], [
      ...(rowEvidence?.get(id) ?? shared),
      supplements[id] ?? '',
    ])
  })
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
      !inspectCollectionScene(row.candidate.document, task.sceneChecks).length &&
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
