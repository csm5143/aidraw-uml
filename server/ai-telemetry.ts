import { appendFile, mkdir, readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'

const dateName = /^\d{4}-\d{2}-\d{2}\.jsonl$/u
const metricLabel = /^[a-z][\w.-]{0,63}$/iu
const label = (value: string | undefined) => (value && metricLabel.test(value) ? value : 'unknown')
const duration = z.number().finite().nonnegative()
const tokens = z.number().int().nonnegative().nullable()
const tokenEstimate = z.number().int().nonnegative()
const inputContext = z.object({
  instructions: tokenEstimate, history: tokenEstimate, diagram: tokenEstimate,
  evidence: tokenEstimate, latest: tokenEstimate, images: tokenEstimate, other: tokenEstimate,
})
const metricAttempt = z.object({
  ms: duration,
  inputTokens: tokens,
  outputTokens: tokens,
  outcome: z.enum(['valid', 'question', 'invalid-draft', 'provider-error']),
  phase: z.enum(['initial', 'repair', 'final-repair', 'reasoned-repair', 'compact', 'er-key-review', 'image-review', 'art-plan', 'art-detail', 'art-review']),
  compactTrigger: z.enum(['token-budget', 'backlog']).optional(),
  estimatedInputTokens: tokenEstimate.optional(),
  inputContext: inputContext.optional(),
  contextScope: z.enum(['selection', 'full', 'expanded']).optional(),
  responseMode: z.enum(['reply', 'explain']).optional(),
  historyScope: z.enum(['task', 'full']).optional(),
  finishReason: z.enum(['stop', 'length', 'other']).optional(),
  responseRecovery: z.enum(['envelope', 'control-characters']).optional(),
  jsonErrorOffset: tokenEstimate.optional(),
  retryCause: z.enum(['format', 'context']).optional(),
  errorCodes: z.array(z.string().regex(metricLabel)).optional(),
  repairMode: z.enum(['patch', 'full']).optional(),
})
const requestMetric = z.object({
  intent: z.string().regex(metricLabel),
  diagram: z.string().regex(metricLabel),
  status: z.number().int().min(100).max(599),
  outcome: z.enum(['success', 'question', 'fallback', 'failed', 'cancelled']),
  ms: duration,
  attempts: z.array(metricAttempt),
  failureCode: z.string().regex(metricLabel).optional(),
})
const storedMetric = requestMetric.extend({ version: z.literal(1) })
export type AiAttempt = z.infer<typeof metricAttempt>
export type AiRequestMetric = z.infer<typeof requestMetric>
export const isRepairAttempt = ({ phase }: Pick<AiAttempt, 'phase'>) =>
  phase === 'repair' || phase === 'final-repair' || phase === 'reasoned-repair'

export async function recordAiMetric(directory: string, event: AiRequestMetric) {
  const at = new Date().toISOString()
  const row = {
    at,
    version: 1,
    intent: label(event.intent),
    diagram: label(event.diagram),
    status: event.status,
    outcome: event.outcome,
    ms: event.ms,
    failureCode: event.failureCode && label(event.failureCode),
    attempts: event.attempts.map(
      ({ phase, outcome, ms, inputTokens, outputTokens, repairMode, errorCodes, compactTrigger, estimatedInputTokens,
        inputContext, contextScope, responseMode, historyScope, finishReason, responseRecovery, jsonErrorOffset, retryCause }) => ({
        phase,
        outcome,
        ms,
        inputTokens,
        outputTokens,
        repairMode,
        compactTrigger,
        estimatedInputTokens,
        inputContext: inputContext && {
          instructions: inputContext.instructions,
          history: inputContext.history,
          diagram: inputContext.diagram,
          evidence: inputContext.evidence,
          latest: inputContext.latest,
          images: inputContext.images,
          other: inputContext.other,
        },
        contextScope,
        responseMode,
        historyScope,
        finishReason,
        responseRecovery,
        jsonErrorOffset,
        retryCause,
        errorCodes: errorCodes?.map(label),
      }),
    ),
  }
  await mkdir(directory, { recursive: true })
  await appendFile(join(directory, at.slice(0, 10) + '.jsonl'), JSON.stringify(row) + '\n', { mode: 0o600 })
}

export function summarizeAiMetrics(rows: AiRequestMetric[]) {
  const rate = (passed: number, total: number) => ({ passed, total, rate: total ? passed / total : null })
  const counts = (values: string[]) => {
    const grouped = new Map<string, number>()
    for (const value of values) grouped.set(value, (grouped.get(value) ?? 0) + 1)
    return Object.fromEntries([...grouped.entries()].sort(([a], [b]) => a.localeCompare(b)))
  }
  const attempts = rows.flatMap((row) => row.attempts)
  const initial = attempts.filter(({ phase }) => phase === 'initial')
  const repairs = rows.filter(({ attempts }) => attempts.some(isRepairAttempt))
  const patches = attempts.filter(({ repairMode }) => repairMode === 'patch')
  const timing = rows.map(({ ms }) => ms).sort((a, b) => a - b)
  return {
    requests: rows.length,
    outcomes: counts(rows.map(({ outcome }) => outcome)),
    firstPass: rate(initial.filter(({ outcome }) => outcome === 'valid').length, initial.length),
    repairRecovery: rate(repairs.filter(({ outcome, attempts }) =>
      outcome === 'success' && attempts.some((attempt) => isRepairAttempt(attempt) && attempt.outcome === 'valid'),
    ).length, repairs.length),
    patchValidation: rate(patches.filter(({ outcome }) => outcome === 'valid').length, patches.length),
    attemptOutcomes: counts(attempts.map(({ outcome }) => outcome)),
    contextScopes: counts(attempts.flatMap(({ contextScope }) => contextScope ? [contextScope] : [])),
    attemptErrors: counts(attempts.flatMap(({ errorCodes }) => errorCodes ?? [])),
    requestErrors: counts(rows.flatMap(({ failureCode }) => (failureCode ? [failureCode] : []))),
    byIntent: counts(rows.map(({ intent }) => intent)),
    byDiagram: counts(rows.map(({ diagram }) => diagram)),
    p95Ms: timing[Math.ceil(timing.length * 0.95) - 1] ?? null,
    tokens: {
      input: attempts.reduce((sum, { inputTokens }) => sum + (inputTokens ?? 0), 0),
      output: attempts.reduce((sum, { outputTokens }) => sum + (outputTokens ?? 0), 0),
      attemptsWithUsage: attempts.filter(
        ({ inputTokens, outputTokens }) => inputTokens !== null && outputTokens !== null,
      ).length,
      totalAttempts: attempts.length,
    },
  }
}

export async function readAiMetrics(directory: string) {
  const names = await readdir(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  const rows: AiRequestMetric[] = []
  for (const name of names.filter((file) => dateName.test(file)).sort()) {
    const text = await readFile(join(directory, name), 'utf8')
    for (const line of text.split('\n')) {
      if (!line.trim()) continue
      try {
        const row = storedMetric.safeParse(JSON.parse(line))
        if (row.success) rows.push(row.data)
      } catch {
        // A partial last line after a stopped process need not prevent reading the rest.
      }
    }
  }
  return rows
}
