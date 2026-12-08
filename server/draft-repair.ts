import { z } from 'zod'
import { DraftValidationError, own, type AiDiagnostic } from '../src/generation/ai-diagnostic'

const value = z.union([z.string().max(1000), z.number().finite(), z.boolean(), z.null()])
const fixesSchema = z
  .object({
    fixes: z
      .array(z.object({ issue: z.number().int().positive(), value: value.optional() }).strict())
      .min(1)
      .max(12),
  })
  .strict()

const editable = {
  activity: { steps: ['roleId', 'label'] },
  state: {
    states: ['name', 'entry', 'do', 'exit'],
    transitions: ['source', 'target', 'trigger', 'guard', 'effect'],
  },
  dfd: { nodes: ['name', 'number'], flows: ['source', 'target', 'name'] },
} as const
type RepairKind = keyof typeof editable
const reserved = new Set(['__proto__', 'prototype', 'constructor'])
const record = (input: unknown): input is Record<string, unknown> =>
  !!input && typeof input === 'object' && !Array.isArray(input)

export function canRepairDraft(kind: unknown): kind is RepairKind {
  return kind === 'activity' || kind === 'state' || kind === 'dfd'
}

function allow(kind: RepairKind, issue: AiDiagnostic) {
  const { path, repair } = issue
  if (!path.length || path.some((key) => typeof key === 'string' && reserved.has(key))) return false
  if (repair === 'remove') return typeof path.at(-1) === 'string'
  if (repair !== 'set') return false
  if (path.length === 1) return path[0] === 'title'
  const [collection, row, field] = path
  const fields = typeof collection === 'string' && own(editable[kind], collection)
  return (
    path.length === 3 &&
    typeof row === 'number' &&
    typeof field === 'string' &&
    Array.isArray(fields) &&
    fields.includes(field)
  )
}

export type DraftRepair = NonNullable<ReturnType<typeof planDraftRepair>>

export function planDraftRepair(kind: RepairKind, baseline: unknown, issues: AiDiagnostic[]) {
  if (
    !record(baseline) ||
    !issues.length ||
    issues.length > 12 ||
    !issues.every((issue) => allow(kind, issue)) ||
    Buffer.byteLength(JSON.stringify(baseline)) > 24 * 1024
  )
    return
  const paths = new Set(issues.map(({ path }) => JSON.stringify(path)))
  if (paths.size !== issues.length) return
  return { kind, baseline, issues }
}

export function repairDescription(plan: DraftRepair) {
  return JSON.stringify({
    draftRepair: plan.kind,
    issues: plan.issues.map((issue, i) => ({ issue: i + 1, ...issue })),
    draft: plan.baseline,
  })
}

const rejected = () =>
  new DraftValidationError([
    {
      code: 'repair.out-of-scope',
      path: [],
      message: '修补方案超出了允许修改的字段，原草稿没有被这份方案覆盖。',
    },
  ])

export function applyDraftRepair(plan: DraftRepair, reply: unknown) {
  const parsed = fixesSchema.safeParse(reply)
  if (!parsed.success) throw rejected()
  const result = structuredClone(plan.baseline)
  const seen = new Set<number>()
  let changed = false
  for (const fix of parsed.data.fixes) {
    const issue = plan.issues[fix.issue - 1]
    if (!issue || seen.has(fix.issue) || !allow(plan.kind, issue)) throw rejected()
    seen.add(fix.issue)
    const parent = issue.path.slice(0, -1).reduce<unknown>((value, key) => own(value, key), result)
    const key = issue.path.at(-1)
    if (!record(parent) || typeof key !== 'string') throw rejected()
    if (issue.repair === 'remove') {
      if (fix.value !== undefined || !Object.hasOwn(parent, key)) throw rejected()
      delete parent[key]
      changed = true
    } else {
      if (fix.value === undefined) throw rejected()
      if (issue.expected === '' && fix.value !== '') throw rejected()
      changed ||= !Object.is(own(parent, key), fix.value)
      parent[key] = fix.value
    }
  }
  if (!changed)
    throw new DraftValidationError([
      {
        code: 'repair.no-change',
        path: [],
        message: '修补方案没有改变任何故障字段。',
      },
    ])
  return result
}
