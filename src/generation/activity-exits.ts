import { z } from 'zod'
import { ACTIVITY_LIMITS, END, type ActivitySpec, type ActivityStep } from './activity-spec'

// Only simple conditional exits are compiled locally. Other branches stay in the normal activity draft.
export const activityExitsSchema = z.array(z.object({
  condition: z.string().trim().min(1).max(ACTIVITY_LIMITS.guard),
  actor: z.string().trim().min(1).max(ACTIVITY_LIMITS.role),
  action: z.string().trim().min(1).max(ACTIVITY_LIMITS.action),
}).strict()).max(6)
export type ActivityExit = z.infer<typeof activityExitsSchema>[number]
const amountsIn = (text: string) => text.match(/\d+(?:\.\d+)?(?:小时|分钟|秒|天|日|个月|年|元|次|%|％)?/gu) ?? []

export function sourcedActivityExits(exits: ActivityExit[], sources: string[]) {
  const clauses = sources.flatMap(text => text.split(/[。！？；;\n]/u))
  const verified = new Map<string, ActivityExit>()
  for (const rule of exits) {
    const verb = rule.action.split(/[，,。；;]/u)[0].replace(/并(?:结束|终止)(?:流程|活动)?$/u, '')
    if (!verb) continue
    const matches = new Map<string, ActivityExit>()
    for (const clause of clauses) {
      const at = clause.indexOf(rule.actor, 1)
      if (at < 0 || /例如|假设|不必|无需|禁止/u.test(clause)) continue
      const when = /^([^，,：:]+?)(?:[，,]|则)\s*(?:由)?$/u.exec(clause.slice(0, at).trim())
      const condition = when?.[1].trim()
      if (!condition || condition.length > ACTIVITY_LIMITS.guard) continue
      const outcome = clause.slice(at + rule.actor.length).trim()
      const end = /^([^，,。；;]+?)([，,][^，,。；;]{0,12}(?:进入|转为|置为)[「“]?[\p{L}\d]{1,18}[」”]?)?[，,]?(?:并|后|即|直接)?(?:结束|终止)(?:流程|活动)?$/u.exec(outcome)
      if (!end) continue
      if (!(verb === end[1] || (end[1].length >= 2 && verb.startsWith(end[1])))) continue
      const action = end[1] + (end[2] ?? '')
      if (action.length > ACTIVITY_LIMITS.action) continue
      // The planner nominates the clause. Use its exact predicate and outcome from the document.
      // Reject a mismatched quantity even if the same actor performs the same action elsewhere.
      const amounts = amountsIn(rule.condition)
      const originalAmounts = new Set(amountsIn(condition))
      if ((condition.includes(rule.condition) || amounts.length > 0) &&
          amounts.every(amount => originalAmounts.has(amount)))
        matches.set(condition + action, { ...rule, condition, action })
    }
    if (matches.size === 1) {
      const [match] = matches.values()
      verified.set(JSON.stringify([match.condition, match.actor, match.action]), match)
    }
  }
  return [...verified.values()]
}

function findExitAnchor(base: ActivitySpec, condition: string, proposed: unknown) {
  const byId = new Map(base.steps.map(step => [step.id, step]))
  const anchor = typeof proposed === 'string' ? byId.get(proposed) : undefined
  // A clock that starts with an event is active only after that event, also on re-entry.
  const event = /^(?:自|从)(?:每次|每轮|本次)?(.+?)(?:之时起|时起|之日起|起)/u.exec(condition)?.[1]
  if (!event || event.length < 2) return anchor
  const starts = base.steps.filter(step => step.kind === 'action' && step.label.includes(event))
  if (!starts.length) return anchor
  const startIds = new Set(starts.map(step => step.id))
  const paths = starts.map(start => {
    const path = new Set<string>()
    const visited = new Set<string>()
    let step = start.kind === 'action' ? byId.get(start.next) : undefined
    while (step && !visited.has(step.id)) {
      visited.add(step.id)
      // An explicit state change immediately following the trigger completes that transition.
      // Put the gate after it, so both normal and exceptional paths enter the state.
      const entersState = step.kind === 'action' && /(?:进入|转入|置为|转为|回到)/u.test(step.label)
      if (path.size || !entersState) path.add(step.id)
      if (step.kind === 'decision') break
      step = byId.get(step.next)
    }
    return path
  })
  const common = [...paths[0]].filter(id => !startIds.has(id) && paths.every(path => path.has(id)))
  return anchor && common.includes(anchor.id) ? anchor : byId.get(common[0])
}

export function applyActivityExits(base: ActivitySpec, exits: ActivityExit[], anchors: unknown) {
  let spec = base
  const warnings: string[] = []
  const ids = new Set([...base.roles, ...base.steps].map(item => item.id))
  let serial = 0
  const newId = () => {
    let id: string
    do { id = 'exit_' + ++serial } while (ids.has(id))
    ids.add(id)
    return id
  }
  for (const [i, { condition, actor, action }] of exits.entries()) {
    const anchor = findExitAnchor(base, condition, Array.isArray(anchors) ? anchors[i] : undefined)
    const verb = action.split(/[，,]/u)[0]
    const existing = spec.steps.filter(step => step.kind === 'action' && step.label.includes(verb))
    const role = spec.roles.find(item => item.name === actor)
    const problem = `请核对例外分支的入口与去向：${condition}时由${actor}${action}并结束。`
    if (!anchor || (spec.mode === 'lanes' && !role && spec.roles.length >= ACTIVITY_LIMITS.roles)) {
      warnings.push(problem)
      continue
    }
    // A provider may already have drawn the branch. Keep the gate and use it on every entry to the anchor.
    let gate = spec.steps.find(step => step.kind === 'decision' &&
      step.branches.some(b => b.target === anchor.id) && step.branches.some(b => existing.some(a =>
        a.id === b.target && a.kind === 'action' && a.next === END && (spec.mode === 'plain' || a.roleId === role?.id) &&
        (b.guard === condition || (step.label.includes(condition) && /^(是|成立|满足|true|yes)$/iu.test(b.guard))))))
    let additions: ActivityStep[] = []
    let roles = spec.roles
    let reusedId: string | undefined
    if (!gate) {
      const label = spec.mode === 'lanes' ? action : actor + action
      const lone = existing.length === 1 ? existing[0] : undefined
      // Some first drafts include the nominated action without a single incoming edge.
      // Reuse it only when the actor, action and terminal destination agree with the source.
      if (lone?.kind === 'action' && lone.next === END && lone.id !== spec.steps[0].id &&
          spec.steps.filter(s => s.id === lone.id).length === 1 &&
          (spec.mode === 'plain' || (role && lone.roleId === role.id)) &&
          [label, spec.mode === 'lanes' ? verb : actor + verb].includes(lone.label) &&
          !spec.steps.some(s => s.kind === 'action' ? s.next === lone.id : s.branches.some(b => b.target === lone.id)))
        reusedId = lone.id
      if ((existing.length && !reusedId) || spec.steps.length + (reusedId ? 1 : 2) > ACTIVITY_LIMITS.steps ||
          label.length > ACTIVITY_LIMITS.action || anchor.id === reusedId) {
        warnings.push(problem)
        continue
      }
      const roleId = spec.mode === 'lanes' ? role?.id ?? newId() : undefined
      if (roleId && !role) roles = [...roles, { id: roleId, name: actor }]
      const endAction: ActivityStep = { id: reusedId ?? newId(), kind: 'action', roleId, label, next: END }
      gate = { id: newId(), kind: 'decision', roleId,
        label: condition.length <= ACTIVITY_LIMITS.decision ? condition : '是否满足结束条件',
        branches: [{ guard: condition, target: endAction.id }, { guard: '否则', target: anchor.id }] }
      additions = [gate, endAction]
    }
    const entry = gate
    const redirect = (target: string) => target === anchor.id ? entry.id : target
    const ordered = spec.steps.filter(step => step.id !== reusedId).flatMap(step =>
      step.id === anchor.id ? [...additions, step] : [step])
    // The first step is also an implicit incoming edge.
    if (spec.steps[0].id === anchor.id && ordered[0].id !== entry.id)
      ordered.unshift(...ordered.splice(ordered.findIndex(step => step.id === entry.id), 1))
    const steps = ordered.map((step): ActivityStep => {
      if (step.id === entry.id) return step
      return step.kind === 'action' ? { ...step, next: redirect(step.next) } : {
        ...step, branches: step.branches.map(b => ({ ...b, target: redirect(b.target) })) as typeof step.branches,
      }
    })
    spec = { ...spec, roles, steps }
  }
  return { spec, warnings }
}
