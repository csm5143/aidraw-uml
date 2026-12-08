import { z } from 'zod'

export const ACTIVITY_LIMITS = {
  roles: 5,
  steps: 22,
  title: 60,
  role: 14,
  action: 36,
  decision: 24,
  guard: 18,
}
export const END = '$end'
export const NEXT = '$next'
const key = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/, '编号无效')
const line =
  z
    .string()
    .trim()
    .min(1, '请填写内容')
    .regex(/^[^\r\n]*$/, '请写在同一行')
const text = (max: number) => line.max(max, `最多 ${max} 个字符`)
const target = z.union([key, z.literal(END)])
const common = { id: key, roleId: key.optional() }
const branch = z.object({ guard: text(ACTIVITY_LIMITS.guard), target }).strict()
export const activityStructureSchema = z
  .object({
    specVersion: z.literal(1),
    title: text(ACTIVITY_LIMITS.title),
    mode: z.enum(['plain', 'lanes']),
    roles: z
      .array(z.object({ id: key, name: text(ACTIVITY_LIMITS.role) }).strict())
      .max(ACTIVITY_LIMITS.roles),
    steps: z
      .array(
        z.discriminatedUnion('kind', [
          z
            .object({
              ...common,
              kind: z.literal('action'),
              label: line,
              next: target,
            })
            .strict(),
          z
            .object({
              ...common,
              kind: z.literal('decision'),
              label: line,
              branches: z.tuple([branch, branch]),
            })
            .strict(),
        ]),
      )
      .min(1, '请至少添加一个步骤')
      .max(ACTIVITY_LIMITS.steps, `活动步骤超过 ${ACTIVITY_LIMITS.steps} 步`),
  })
  .strict()

export type ActivitySpec = z.infer<typeof activityStructureSchema>
export type ActivityStep = ActivitySpec['steps'][number]
export type ActivityDraft = ActivitySpec
export type ActivityForm = {
  draft: ActivityDraft
  createdId?: string
  pastedText?: string
  sourceLines?: Record<string, number>
}
type Problem = { field: string; message: string }
type Validation = { spec: ActivitySpec; problems?: never } | { spec?: never; problems: Problem[] }
export const emptyActivity = (): ActivityDraft => ({
  specVersion: 1,
  title: '',
  mode: 'plain',
  roles: [],
  steps: [{ id: 'first', kind: 'action', label: '', next: NEXT }],
})

export function validateActivity(input: unknown): Validation {
  const decoded = activityStructureSchema.safeParse(input)
  if (!decoded.success)
    return {
      problems: decoded.error.issues.map(({ path, message }) => {
        const field = path.join('.')
        return {
          field,
          message: field.endsWith('.target') || field.endsWith('.next') ? '请选择去向' : message,
        }
      }),
    }
  const spec = decoded.data
  const problems: Problem[] = []
  const add = (field: string, message: string) => problems.push({ field, message })
  const ids = new Set<string>()
  const roleIds = new Set<string>()
  const roleNames = new Set<string>()
  if (spec.mode === 'lanes' && !spec.roles.length) add('roles', '请添加至少一个责任方')
  spec.roles.forEach((role, i) => {
    if (roleIds.has(role.id) || roleNames.has(role.name)) add(`roles.${i}.name`, '责任方不能重复')
    roleIds.add(role.id)
    roleNames.add(role.name)
  })
  spec.steps.forEach((step, i) => {
    if (ids.has(step.id)) add(`steps.${i}.label`, '步骤编号重复')
    ids.add(step.id)
  })
  const graph = new Map<string, string[]>()
  for (const [i, step] of spec.steps.entries()) {
    const field = `steps.${i}`
    if (spec.mode === 'lanes' && !roleIds.has(step.roleId ?? ''))
      add(field + '.roleId', '请选择该步骤的责任方')
    const destinations = step.kind === 'action' ? [step.next] : step.branches.map((b) => b.target)
    destinations.forEach((id, j) => {
      const f = field + (step.kind === 'action' ? '.next' : `.branches.${j}.target`)
      if (id === step.id) add(f, '不能连回本步骤，请选择其他步骤')
      else if (id !== END && !ids.has(id)) add(f, '去向不存在，请重新选择')
    })
    if (step.kind === 'decision') {
      if (step.branches[0].target === step.branches[1].target)
        add(field + '.branches.1.target', '两条分支需通往不同的步骤')
      if (step.branches[0].guard.toLowerCase() === step.branches[1].guard.toLowerCase())
        add(field + '.branches.1.guard', '两条分支的条件不能相同')
    }
    graph.set(step.id, destinations)
  }
  const validReferences = !problems.length
  spec.steps.forEach((step, i) => {
    const limit = ACTIVITY_LIMITS[step.kind]
    if (step.label.length > limit) add(`steps.${i}.label`, `最多 ${limit} 个字符`)
  })
  if (!validReferences) return { problems }

  const reachable = new Set([spec.steps[0].id])
  for (const id of reachable) for (const next of graph.get(id) ?? []) reachable.add(next)
  const terminates = new Set([END])
  // Reverse reachability also permits retry loops with a way out.
  for (let pass = 0; pass < spec.steps.length; pass++)
    for (const [id, outgoing] of graph) if (outgoing.some((next) => terminates.has(next))) terminates.add(id)
  spec.steps.forEach((step, i) => {
    if (!reachable.has(step.id)) add(`steps.${i}.label`, '从流程开始无法到达这一步，请检查前置步骤的去向')
    else if (!terminates.has(step.id)) add(`steps.${i}.label`, '从这一步无法走到流程结束，请检查分支或循环')
  })
  return problems.length ? { problems } : { spec }
}

export function validateActivityDraft(draft: ActivityDraft): Validation {
  return validateActivity({
    ...draft,
    roles: draft.mode === 'lanes' ? draft.roles : [],
    steps: draft.steps.map((step, i) => {
      const { roleId, ...rest } = step
      const effective = draft.mode === 'lanes' && roleId ? { ...rest, roleId } : rest
      return effective.kind === 'action' && effective.next === NEXT
        ? { ...effective, next: draft.steps[i + 1]?.id ?? END }
        : effective
    }),
  })
}

export function removeActivityStep(draft: ActivityDraft, id: string): ActivityDraft {
  return {
    ...draft,
    steps: draft.steps
      .filter((step) => step.id !== id)
      .map((step) =>
        step.kind === 'action'
          ? step.next === id
            ? { ...step, next: '' }
            : step
          : {
              ...step,
              branches: step.branches.map((b) =>
                b.target === id ? { ...b, target: '' } : b,
              ) as typeof step.branches,
            },
      ),
  }
}
