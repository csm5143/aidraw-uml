import { z } from 'zod'
import { chenCardinalities } from '../core/er'
import type { Diagram } from '../core/model'
import { END, validateActivity, type ActivitySpec, type ActivityStep } from './activity-spec'
import { ER_LIMITS, type validateErDraft } from './er-draft'
import { attributeGroupSchema, inspectAttributeGroups } from './chen-attribute-source'

const term = z.string().trim().min(1).max(36)
const evidence = z.string().trim().min(2).max(180)
const count = z.enum(chenCardinalities)
const draftCheckSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('retry'), evidence, attempt: term, failed: term, pending: term, resumed: term }),
  z.object({ kind: z.literal('gate'), evidence, decision: term, block: term, effect: term }),
  z.object({
    kind: z.literal('link'),
    evidence,
    left: term,
    right: term,
    name: term,
    leftCount: count.optional(),
    rightCount: count.optional(),
  }),
  z.object({ kind: z.literal('bridge'), evidence, record: term, first: term, second: term }),
  z.object({ kind: z.literal('branch'), evidence, guard: term, target: term }),
])
export const draftChecksSchema = z.array(z.union([draftCheckSchema, attributeGroupSchema])).max(12)
export const modelChecksSchema = z
  .array(z.unknown())
  .max(12)
  .transform((items) =>
    items.flatMap((item) => {
      const parsed = draftCheckSchema.safeParse(item)
      return parsed.success ? [parsed.data] : []
    }),
  )
export type DraftChecks = z.infer<typeof draftChecksSchema>
type FlowCheck = Extract<DraftChecks[number], { kind: 'retry' | 'gate' }>
type LinkCheck = Extract<DraftChecks[number], { kind: 'link' }>
const normal = (s: string) => s.normalize('NFKC').replace(/[\s「」“”‘’、,，。；;？！?!]/gu, '')

export function sourcedDraftChecks(checks: DraftChecks, kind: string, sources: string[]) {
  const originals = sources.map(normal)
  return checks.filter((c): c is z.infer<typeof draftCheckSchema> => {
    if (c.kind === 'attributes' || c.kind === 'branch') return false // Rebuild from user text.
    const quote = normal(c.evidence)
    if (quote.length < 2 || !originals.some((s) => s.includes(quote))) return false
    if (c.kind === 'gate')
      return (
        kind === 'activity' &&
        /后续|历史|失效|作废|过期|撤回|撤销|注销|删除|吊销|旧版|陈旧|再次生效|以后|后来的|stale|revoked|expired/iu.test(
          quote,
        )
      )
    if (c.kind === 'retry') return kind === 'activity' && /重试|重发|重新提交|再试|retry/iu.test(quote)
    const names = c.kind === 'bridge' ? [c.record, c.first, c.second] : [c.left, c.right]
    // Prose can shorten a compound entity name. Require a meaningful part of each name
    // in the evidence as well as its full name somewhere in the task or source.
    return (
      kind === 'er' &&
      new Set(names).size === names.length &&
      names.every(
        (name) =>
          originals.some((s) => s.includes(normal(name))) &&
          (quote.includes(normal(name)) ||
            Array.from(normal(name).matchAll(/(?=(..))/gu)).some((m) => quote.includes(m[1]))),
      )
    )
  })
}

// Single-figure calls can use the section that actually contains the requested caption. The planner
// reads the whole attachment. Keep uncategorized sources intact and carry cited rules across sections.
export function figureSource(text: string, title: string, quotes: string[], task = '') {
  if (text.length < 5000) return text
  const caption = /^图\s*\d+(?:[.．-]\d+)+\s*\S/u
  if (!caption.test(title)) return text
  const lines = text.split(/\r?\n/u)
  const matches = lines.flatMap((line, index) => (normal(line) === normal(title) ? [index] : []))
  if (matches.length !== 1) return text
  const at = matches[0]
  const heading = /^\s*\d+(?:\.\d+){1,3}\s+\S/u
  let start = at
  while (start > 0 && !heading.test(lines[start])) start--
  if (!heading.test(lines[start])) return text
  let end = at + 1
  while (end < lines.length && !heading.test(lines[end]) && !/^第.{1,6}章\s/u.test(lines[end])) end++
  const section = lines.slice(start, end).join('\n').trim()
  if (section.length < 100 || section.length > text.length / 2) return text
  const rest = quotes.filter((q) => text.includes(q) && !section.includes(q))
  for (const [ref] of task.matchAll(/\b\d+(?:\.\d+){2,}\b/gu)) {
    const head = lines.findIndex(
      (line) =>
        line.trim().startsWith(ref) &&
        heading.test(line) &&
        /^\s/u.test(line.trim().slice(ref.length)) &&
        !/\d$/u.test(line.trim()),
    )
    if (head < 0 || (head >= start && head < end)) continue
    let tail = head + 1
    while (tail < lines.length && !heading.test(lines[tail]) && !/^第.{1,6}章\s/u.test(lines[tail])) tail++
    rest.push(lines.slice(head, tail).join('\n'))
  }
  return [section, ...new Set(rest)].join('\n')
}

// If the plan omitted a check but explicitly retained the rule in its prose, keep its original
// evidence actionable. Require the same subject in this task to avoid importing a sibling's rules.
export function sourceFlowChecks(checks: z.infer<typeof draftCheckSchema>[], task: string, sources: string[]) {
  const result = [...checks]
  for (const source of sources)
    for (const evidence of source.split(/[。；;\n]/u).map((s) => s.trim())) {
      if (evidence.length < 8 || evidence.length > 180 || result.length >= 12) continue
      const failed = evidence.match(/(?:网络|连接|传输|通信)(?:失败|中断|断开)|断网/u)?.[0]
      const resumed = evidence.match(/恢复(?:连接|通信|网络)|(?:连接|网络)恢复|重连/u)?.[0]
      const operation = evidence.match(/待(提交|发送|上传|传输)/u)?.[1]
      if (
        !result.some((c) => c.kind === 'retry') &&
        failed &&
        resumed &&
        operation &&
        task.includes(failed) &&
        /重试|重发/.test(task) &&
        /保留/.test(evidence) &&
        /重试|重发/.test(evidence)
      )
        result.push({
          kind: 'retry',
          evidence,
          attempt: operation,
          failed,
          pending: evidence.match(/保留待.{1,10}?(?:内容|请求|数据|文件|变更)/u)?.[0] ?? '保留',
          resumed,
        })
      const proof = evidence.match(/(?:删除|撤销|吊销|作废)(?:证据|标记|凭据|记录)/u)?.[0]
      const stale = evidence.match(/旧版本|过期版本|陈旧版本/u)?.[0]
      const effect = evidence.match(/(?:再次|重新)(写回|写入|生效)/u)?.[1]
      if (
        !result.some((c) => c.kind === 'gate') &&
        proof &&
        stale &&
        effect &&
        task.includes(proof) &&
        /避免|防止|阻止|不得|不能/u.test(evidence)
      )
        result.push({ kind: 'gate', evidence, decision: proof, block: stale, effect })
    }
  return result
}

export function sourceActivityBranches(sources: string[]): DraftChecks {
  const result = new Map<string, Extract<DraftChecks[number], { kind: 'branch' }>>()
  for (const source of sources) {
    for (const sentence of source.split(/[。；;\r\n]/u)) {
      const evidence = sentence.trim()
      if (/例如|假设|不画|无需|省略/u.test(evidence)) continue
      // Read a destination only when the same clause explicitly gives its condition.
      const branch = /(?:^|[，,])\s*(?:如果|若|当)?\s*([^，,：:「」]{1,36}?)\s*(?:分支\s*(?:必须|应)?\s*[:：→]|(?:时|后)?[，,]?\s*(?:则|就|便|必须|直接|立即))\s*(结束(?:流程|本次操作)?|(?:返回|回到|跳转到|转到|转入|进入)\s*[「“]([^」”]+)[」”])/u.exec(evidence)
      if (!branch) continue
      const guard = branch[1].replace(/^(?:任一|任何)/u, '').trim()
      const row = draftCheckSchema.safeParse({ kind: 'branch', evidence, guard, target: branch[3] ?? END })
      if (row.success && row.data.kind === 'branch' && !result.has(normal(guard)))
        result.set(normal(guard), row.data)
    }
  }
  return [...result.values()].slice(0, 12)
}

const nextIds = (s: FlowStep) => (s.kind === 'action' ? [s.next] : s.branches.map((b) => b.target))
const has = (label: string, part: string) => normal(label).includes(normal(part))
const blockedAction = /^(?:拒绝|阻止|拦截|忽略|禁止|不予|不允许|跳过|丢弃|驳回)/u
const negative = /^(?:仍未|尚未|没有|未|无|不|否)/u
function guardMatches(guard: string, word: string) {
  return has(guard, word) && (!negative.test(guard) || negative.test(word))
}
function failedAttempt(label: string, guard: string, word: string) {
  return word.split(/或者|或/u).filter(Boolean).some(condition => {
    if (guardMatches(guard, condition)) return true
    const subject = condition.match(/^(.+?)(?:失败|中断|异常|未成功)$/u)?.[1]
    if (!subject || !has(label, subject)) return false
    return /^(?:失败|中断|异常|未成功)$/u.test(guard) ||
      (guard === '是' && has(label.replace(/是否/u, ''), condition))
  })
}
function restored(label: string, guard: string, word: string) {
  if (guardMatches(guard, word)) return true
  if (negative.test(guard)) return false
  return (
    /恢复|重连|连通/u.test(word) &&
    /恢复|重连|连通/u.test(label) &&
    (/^(?:是|已恢复|已重连|已连通)$/u.test(guard) || /恢复|重连|连通/u.test(guard))
  )
}

// A rejection or reply is not the protected side effect. Resolve that planner error only when
// there is one state-changing action in the same lane as the evidence decision.
export function bindFlowEffects(spec: ActivitySpec, checks: DraftChecks): DraftChecks {
  return checks.map((c) => {
    if (c.kind !== 'gate') return c
    const decisions = spec.steps.filter((s) => s.kind === 'decision')
    const proof = c.evidence.match(/(?:删除|撤销|吊销|作废)(?:证据|标记|凭据|记录)/u)?.[0]
    const exact = decisions.filter((s) => has(s.label, c.decision))
    const possible = exact.length ? exact : decisions.filter((s) => proof && has(s.label, proof))
    const gate = possible.length === 1 ? possible[0] : undefined
    if (gate?.kind !== 'decision') return c
    const marker = c.block.match(/旧版本|已吊销|已撤回|已过期|已失效/u)?.[0]
    const guards =
      marker && !gate.branches.some((b) => guardMatches(b.guard, c.block))
        ? gate.branches.filter((b) => guardMatches(b.guard, marker))
        : []
    const rejected = gate.branches.filter(
      (b) =>
        !negative.test(b.guard) &&
        spec.steps.some(
          (s) =>
            s.id === b.target &&
            blockedAction.test(s.label) &&
            (has(s.label, c.block) || (marker && has(s.label, marker))),
        ),
    )
    const block = gate.branches.some((b) => guardMatches(b.guard, c.block))
      ? c.block
      : guards.length === 1
        ? guards[0].guard
        : rejected.length === 1
          ? rejected[0].guard
          : c.block
    const bound = { ...c, decision: gate.label, block }
    const denied = gate.branches.filter((b) => guardMatches(b.guard, bound.block)).map((b) => b.target)
    if (
      !blockedAction.test(c.effect) &&
      !/^(?:返回|响应|提示)/u.test(c.effect) &&
      spec.steps.some((s) => s.kind === 'action' && has(s.label, c.effect) && !denied.includes(s.id))
    )
      return bound
    const writes = spec.steps.filter(
      (s) =>
        s.kind === 'action' &&
        s.roleId === gate.roleId &&
        !denied.includes(s.id) &&
        /^(?:在?事务(?:中|内)?.*?)?(?:合并|写入|发放|放行|授予|签发|执行写入)/u.test(s.label),
    )
    return writes.length === 1 ? { ...bound, effect: writes[0].label } : bound
  })
}
type FlowStep = Pick<ActivityStep, 'id' | 'label'> &
  ({ kind: 'action'; next: string } | { kind: 'decision'; branches: { guard: string; target: string }[] })
export function flowCheckWarnings(spec: { steps: FlowStep[] }, checks: DraftChecks) {
  const steps = new Map(spec.steps.map((s) => [s.id, s]))
  const reaches = (start: string, target: string, stop?: string) => {
    const queue = new Set([start])
    for (const id of queue) {
      if (id === stop) continue
      if (id === target) return true
      const step = steps.get(id)
      if (step) for (const next of nextIds(step)) queue.add(next)
    }
    return false
  }
  const actions = (word: string) => spec.steps.filter((s) => s.kind === 'action' && has(s.label, word))
  const branches = (word: string, mode: 'guard' | 'resumed' | 'failed' = 'guard') =>
    spec.steps.flatMap((s) =>
      s.kind === 'decision'
        ? s.branches
            .filter((b) =>
              mode === 'resumed'
                ? restored(s.label, b.guard, word)
                : mode === 'failed'
                  ? failedAttempt(s.label, b.guard, word)
                  : guardMatches(b.guard, word),
            )
            .map((b) => ({ step: s, branch: b }))
        : [],
    )
  function issue(c: FlowCheck) {
    if (c.kind === 'gate') {
      const effects = actions(c.effect)
      const verified =
        !blockedAction.test(c.effect) &&
        !/^(返回|响应|提示)/u.test(c.effect) &&
        effects.length &&
        branches(c.block).some(
          ({ step, branch }) =>
            has(step.label, c.decision) &&
            effects.every(
              (e) => !reaches(spec.steps[0].id, e.id, step.id) && !reaches(branch.target, e.id, step.id),
            ) &&
            step.branches.some((b) => b !== branch && effects.some((e) => reaches(b.target, e.id, step.id))),
        )
      if (!verified)
        return `核对「${c.decision}」：所有执行「${c.effect}」的路径都须先判断；「${c.block}」分支不能执行它。`
    } else {
      const pending = actions(c.pending)
      const verified = actions(c.attempt).some(
        (a) =>
          a.kind === 'action' &&
          branches(c.failed, 'failed').some(
            ({ step, branch }) =>
              a.next === step.id &&
              pending.some(
                (p) =>
                  reaches(branch.target, p.id, a.id) &&
                  !reaches(branch.target, a.id, p.id) &&
                  branches(c.resumed, 'resumed').some(
                    (r) =>
                      reaches(p.id, r.step.id, a.id) &&
                      reaches(r.branch.target, a.id, p.id) &&
                      !reaches(p.id, a.id, r.step.id) &&
                      r.step.branches
                        .filter((b) => b !== r.branch)
                        .every((b) => !reaches(b.target, a.id, r.step.id)),
                  ),
              ),
          ),
      )
      if (!verified)
        return `核对「${c.attempt}」后的「${c.failed}」分支，应经过「${c.pending}」，在「${c.resumed}」时回到原操作。`
    }
  }
  return checks.flatMap((c) => {
    if (c.kind === 'retry' || c.kind === 'gate') return issue(c) ?? []
    if (c.kind !== 'branch') return []
    const matches = branches(c.guard, 'failed')
    if (matches.length && matches.every(({ branch }) =>
      c.target === END ? branch.target === END : steps.has(branch.target) && has(steps.get(branch.target)!.label, c.target),
    )) return []
    return '明确分支「' + c.guard + '」应' + (c.target === END ? '结束流程。' : '转到「' + c.target + '」。')
  })
}

// Only rewrite a uniquely identified edge. Ambiguous paths stay visible to delivery review.
export function completeFlowChecks(spec: ActivitySpec, checks: DraftChecks): ActivitySpec {
  let steps = spec.steps
  for (const c of checks) {
    if (c.kind === 'branch') {
      if (!flowCheckWarnings({ steps }, [c]).length) continue
      const matches = steps.flatMap((step) =>
        step.kind === 'decision'
          ? step.branches.filter((branch) => failedAttempt(step.label, branch.guard, c.guard))
              .map((branch) => ({ step, branch }))
          : [],
      )
      const targets = steps.filter((step) => has(step.label, c.target))
      const target = c.target === END ? END : targets.length === 1 ? targets[0].id : undefined
      if (matches.length !== 1 || !target) continue
      const [{ step, branch }] = matches
      if (step.id === target || step.branches.some((other) => other !== branch && other.target === target)) continue
      const amended = steps.map((current) =>
        current !== step ? current : {
          ...step, branches: step.branches.map((item) => item === branch ? { ...item, target } : item) as typeof step.branches,
        },
      )
      if (validateActivity({ ...spec, steps: amended }).spec) steps = amended
      continue
    }
    if (c.kind !== 'retry' && c.kind !== 'gate') continue
    if (!flowCheckWarnings({ steps }, [c]).length && c.kind === 'gate') continue
    const unique = (items: ActivityStep[]) => (items.length === 1 ? items[0] : undefined)
    if (c.kind === 'retry') {
      const pending = unique(steps.filter((s) => s.kind === 'action' && has(s.label, c.pending)))
      const attempt = unique(steps.filter((s) => s.kind === 'action' && has(s.label, c.attempt)))
      if (pending?.kind !== 'action' || attempt?.kind !== 'action') continue
      const result = unique(
        steps.filter(
          (s) =>
            s.kind === 'decision' &&
            s.branches.some((b) => failedAttempt(s.label, b.guard, c.failed) && b.target === pending.id),
        ),
      )
      if (result?.kind === 'decision' && result.id !== attempt.next) {
        const prior = steps.filter((s) => nextIds(s).includes(result.id))
        const success = result.branches.find((b) => b.target !== pending.id)
        if (
          success &&
          result !== steps[0] &&
          prior.length <= 1 &&
          prior.every((s) => s.kind === 'action') &&
          ![pending.id, '$end'].includes(attempt.next)
        ) {
          // A detached or late transport result belongs to the attempt. Continue on its original
          // success path at the old location, retaining the pending and resume branches verbatim.
          const moved = steps.map((s): ActivityStep => {
            if (s === attempt) return { ...attempt, next: result.id }
            if (s === result)
              return {
                ...result,
                branches: result.branches.map((b) =>
                  b === success ? { ...b, target: attempt.next } : b,
                ) as typeof result.branches,
              }
            return s === prior[0] && s.kind === 'action' ? { ...s, next: success.target } : s
          })
          if (!flowCheckWarnings({ steps: moved }, [c]).length) steps = moved
        }
      }
      const wait = steps.find((s) => s.id === pending.next)
      if (
        wait?.kind !== 'decision' ||
        !wait.branches.some((b) => restored(wait.label, b.guard, c.resumed) && b.target === attempt.id)
      )
        continue
      if (wait.branches.some((b) => b.target === wait.id))
        steps = steps.map((s) =>
          s !== wait
            ? s
            : {
                ...s,
                branches: s.branches.map((b) =>
                  b.target === s.id ? { ...b, target: pending.id } : b,
                ) as typeof s.branches,
              },
        )
    } else {
      const gate = unique(steps.filter((s) => s.kind === 'decision' && has(s.label, c.decision)))
      if (gate?.kind !== 'decision') continue
      const block = gate.branches.filter((b) => guardMatches(b.guard, c.block))
      if (block.length !== 1) continue
      const reject = steps.find((s) => s.id === block[0].target)
      const effect = unique(steps.filter((s) => s.kind === 'action' && has(s.label, c.effect)))
      if (effect?.kind !== 'action' || blockedAction.test(c.effect) || /^(返回|响应|提示)/u.test(c.effect))
        continue
      const allow = gate.branches.find((b) => b !== block[0])
      if (
        allow &&
        effect.next === gate.id &&
        steps[0] !== effect &&
        steps[0] !== gate &&
        steps.filter((s) => nextIds(s).includes(gate.id)).length === 1 &&
        ![gate.id, effect.id].includes(allow.target) &&
        ![gate.id, effect.id].includes(block[0].target)
      ) {
        // The veto was placed immediately after the write. Move the write onto the allowed edge.
        const redirect = (id: string) => (id === effect.id ? gate.id : id)
        const moved = steps.map((s): ActivityStep => {
          if (s === effect) return { ...effect, next: allow.target }
          if (s === gate)
            return {
              ...gate,
              branches: gate.branches.map((b) =>
                b === allow ? { ...b, target: effect.id } : b,
              ) as typeof gate.branches,
            }
          if (!nextIds(s).includes(effect.id)) return s
          return s.kind === 'action'
            ? { ...s, next: redirect(s.next) }
            : {
                ...s,
                branches: s.branches.map((b) => ({ ...b, target: redirect(b.target) })) as typeof s.branches,
              }
        })
        if (!flowCheckWarnings({ steps: moved }, [c]).length) steps = moved
        continue
      }
      if (
        reject?.kind !== 'action' ||
        reject.next !== effect.id ||
        !blockedAction.test(reject.label) ||
        !gate.branches.some((b) => b !== block[0] && b.target === effect.id) ||
        steps.reduce((n, s) => n + nextIds(s).filter((id) => id === reject.id).length, 0) !== 1
      )
        continue
      // A shared reply can still return the current version. Never report a successful write on rejection.
      const reply = steps.find((s) => s.id === effect.next)
      if (
        effect.next !== '$end' &&
        !(
          reply?.kind === 'action' &&
          /^(?:返回|响应)(?:当前|现有|已有)?(?:版本|状态|结果)$/u.test(reply.label)
        )
      )
        continue
      steps = steps.map((s) => (s === reject ? { ...reject, next: effect.next } : s))
    }
  }
  return steps === spec.steps ? spec : { ...spec, steps }
}

// Merges and the initial marker have no business effect; follow them to the next actual step.
export function savedFlowCheckWarnings(doc: Diagram, checks: DraftChecks) {
  if (doc.diagramType !== 'activity' || !checks.some((c) => c.kind === 'retry' || c.kind === 'gate' || c.kind === 'branch'))
    return []
  const nodes = new Map(doc.nodes.map((n) => [n.id, n]))
  const outgoing = (id: string) => doc.edges.filter((e) => e.source === id && e.kind === 'controlFlow')
  const next = (id: string) => {
    const seen = new Set<string>()
    while (!seen.has(id)) {
      seen.add(id)
      const kind = nodes.get(id)?.kind
      if (kind === 'activityFinal' || kind === 'flowFinal') return END
      if (kind !== 'merge' && kind !== 'initial') break
      const edges = outgoing(id)
      if (edges.length !== 1) break
      id = edges[0].target
    }
    return id
  }
  const initial = doc.nodes.find((n) => n.kind === 'initial')
  const steps = doc.nodes.flatMap((n): FlowStep[] => {
    const edges = outgoing(n.id)
    if (n.kind === 'decision')
      return [
        {
          id: n.id,
          label: n.label,
          kind: 'decision',
          branches: edges.map((e) => ({ guard: e.guard ?? '', target: next(e.target) })),
        },
      ]
    if (n.kind !== 'action') return []
    return [
      { id: n.id, label: n.label, kind: 'action', next: edges.length === 1 ? next(edges[0].target) : '$end' },
    ]
  })
  if (initial) steps.unshift({ id: initial.id, kind: 'action', label: '', next: next(initial.id) })
  return steps.length ? flowCheckWarnings({ steps }, checks) : []
}

type ErSpec = ReturnType<typeof validateErDraft>
// Recover explicit statements in the cited text when the plan only paraphrased them.
// Resolve a shortened noun only if it identifies one of this draft's entities uniquely.
export function sourceErLinks(spec: ErSpec, checks: DraftChecks, sources: string[]): DraftChecks {
  const result = [...checks]
  const names = spec.entities.map((e) => e.name)
  const entity = (phrase: string, pool = names) => {
    const exact = pool
      .filter((n) => phrase.includes(n))
      .filter((n, _, all) => !all.some((m) => m !== n && m.includes(n)))
    if (exact.length) return exact.length === 1 ? exact[0] : undefined
    const fragments = pool.filter((n) =>
      Array.from(n.matchAll(/(?=(..))/gu)).some((m) => phrase.includes(m[1])),
    )
    return fragments.length === 1 ? fragments[0] : undefined
  }
  const knownName = (phrase: string) => {
    const name = phrase.trim().replace(/^[「“]|[」”]$/gu, '')
    return names.find((value) => normal(value) === normal(name)) ??
      (/^[「“][^」”]+[」”]$/u.test(phrase.trim()) ? name : undefined)
  }
  const addPair = (evidence: string, left?: string, right?: string, counts?: string, listedName?: string) => {
    if (!left || !right || normal(left) === normal(right)) return
    const id = (name: string) => spec.entities.find((item) => item.name === name)?.id
    const pair = spec.relationships.filter(({ participants }) =>
      participants.length === 2 && [left, right].every((side) => participants.some((p) => p.entity === id(side))),
    )
    const name = listedName ?? (pair.length === 1 ? pair[0].name : '关联')
    if (result.some((item) => item.kind === 'link' && item.evidence === evidence)) return
    const [leftCount, rightCount] = counts?.split(':') ?? []
    result.push({
      kind: 'link', left, right, name, evidence,
      leftCount: count.safeParse(leftCount).data, rightCount: count.safeParse(rightCount).data,
    })
  }
  for (const text of sources)
    for (const evidence of text.split(/[。；;\n]/u).map((s) => s.trim())) {
      if (evidence.length < 5 || evidence.length > 180 || result.length >= 12) continue
      for (const raw of evidence.split(/[，,]/u)) {
        const clause = raw.trim().normalize('NFKC')
        if (/例如|假设|猜测|未确认|未明确|未确定|不画|不要|没有|排除/u.test(clause)) continue
        const pair = /^(.{1,36}?)(?:与|和|及|—|↔)(.{1,36}?)(?:之间)?\s*(?:为|是|明确(?:为|是)?|存在|有|的)?\s*(多对多|一对多|多对一|一对一|[1MN*]\s*[:：]\s*[1MN*])(?:的)?(?:关系|联系)?$/iu.exec(clause)
        if (pair) {
          const counts: Record<string, string> = { 多对多: 'M:N', 一对多: '1:N', 多对一: 'N:1', 一对一: '1:1' }
          addPair(raw.trim(), knownName(pair[1]), knownName(pair[2]), counts[pair[3]] ?? pair[3].replace(/\s+/gu, '').toUpperCase())
          continue
        }
        const named = /^(.{1,36}?)(?:与|和|及|—|↔)(.{1,36}?)(?:之间)?(?:有|存在|通过)\s*[「“]([^」”]{1,36})[」”](?:相连|连接|联系|关系)$/u.exec(clause)
        if (named) {
          addPair(raw.trim(), knownName(named[1]), knownName(named[2]), undefined, named[3])
          continue
        }
        const split = /^一[个张条笔份项](.{1,42}?)(?:可(?:以)?|能|会)(?:拆分为?|拆成|分成?)多[个张条笔份项](.{1,36})$/u.exec(clause)
        const multiple = /^(?:每|一)[个张条笔份项](.{1,36}?)(?:可(?:以)?|能)?(?:有|对应|包含|关联|生成)多[个张条笔份项](.{1,36})$/u.exec(clause)
        if (split) {
          const left = names.filter((name) => normal(split[1]).startsWith(normal(name)))
          const matches = left.filter((n) => !left.some((other) => other !== n && other.startsWith(n)))
          addPair(raw.trim(), matches.length === 1 ? matches[0] : undefined, knownName(split[2]), '1:N')
        } else if (multiple) {
          // Counting the results per owner does not determine the number of owners per result.
          addPair(raw.trim(), knownName(multiple[1]), knownName(multiple[2]), ':N')
        }
      }
      const bridge =
        /([^，,]+?)(?:之间)?(?:通过|借助|经由)([^，,]+?)(?:形成|构成|实现|建立)(?:了)?多对多/u.exec(evidence)
      if (bridge) {
        const sides = bridge[1].split(/与|和|及|、/u).map((s) => entity(s))
        const record = entity(
          bridge[2],
          names.filter((n) => !sides.includes(n)),
        )
        if (
          record &&
          sides.length === 2 &&
          sides[0] &&
          sides[1] &&
          sides[0] !== sides[1] &&
          !result.some((c) => c.kind === 'bridge' && c.record === record)
        )
          result.push({ kind: 'bridge', first: sides[0], second: sides[1], record, evidence })
      }
      const clauses = evidence.split(/[，,]/u)
      for (const clause of clauses) {
        const optional = /(.+?)(?:可以|可)(对应|产生|生成|签发|出具)(?:一[份张条个项枚]|唯一)(.+)/u.exec(
          clause,
        )
        if (!optional || !/成功|合格|获准|通过|完成|后/u.test(optional[1])) continue
        const left = entity(optional[1]),
          right = entity(optional[3])
        if (!left || !right || left === right) continue
        const matched = result.filter(
          (c) => c.kind === 'link' && [c.left, c.right].includes(left) && [c.left, c.right].includes(right),
        )
        if (!matched.length)
          result.push({
            kind: 'link',
            left,
            right,
            name: optional[2],
            leftCount: '1',
            rightCount: '0..1',
            evidence: clause.trim(),
          })
        else if (
          matched.length === 1 &&
          matched[0].kind === 'link' &&
          evidence.includes(matched[0].evidence.replace(/[。；]$/u, ''))
        ) {
          const link = matched[0]
          result[result.indexOf(link)] = {
            ...link,
            leftCount: link.left === left ? '1' : '0..1',
            rightCount: link.right === right ? '0..1' : '1',
          }
        }
      }
    }
  return result.slice(0, 12)
}
type ErGraph = {
  entities: Pick<ErSpec['entities'][number], 'id' | 'name'>[]
  relationships: ErSpec['relationships']
  notation?: ErSpec['notation']
}

function inspectErLinks(spec: ErGraph, checks: DraftChecks) {
  const relationships = [...spec.relationships]
  const warnings: string[] = []
  const gaps: string[] = []
  const uniqueEntity = (name: string) => {
    const matches = spec.entities.filter((e) => normal(e.name) === normal(name))
    return matches.length === 1 ? matches[0].id : undefined
  }
  const convertCount = (value?: LinkCheck['leftCount']) =>
    spec.notation === 'crow' && (value === 'M' || value === 'N') ? '*' : value
  const links = checks.flatMap((c): LinkCheck[] =>
    c.kind === 'link'
      ? [c]
      : c.kind === 'bridge'
        ? [c.first, c.second].map((owner) => ({
            kind: 'link',
            evidence: c.evidence,
            left: owner,
            right: c.record,
            name: '归属' + owner,
            leftCount: '1',
            rightCount: 'N',
          }))
        : [],
  )
  for (const c of links) {
    const left = uniqueEntity(c.left),
      right = uniqueEntity(c.right)
    const peers = links.filter(
      (other) =>
        other !== c &&
        [other.left, other.right].includes(c.left) &&
        [other.left, other.right].includes(c.right),
    )
    const conflict = peers.some((other) => other.name !== c.name)
    const incompatible = peers.some(
      (other) =>
        other.name === c.name &&
        [
          [c.leftCount, other.left === c.left ? other.leftCount : other.rightCount],
          [c.rightCount, other.right === c.right ? other.rightCount : other.leftCount],
        ].some(([a, b]) => a && b && a !== b),
    )
    const matching = relationships.filter(
      (r) =>
        r.participants.length === 2 &&
        [left, right].every((id) => r.participants.some((p) => p.entity === id)),
    )
    const relation =
      matching.find((r) => normal(r.name) === normal(c.name)) ??
      (matching.length === 1 && !conflict ? matching[0] : undefined)
    const message = `核对「${c.left}」与「${c.right}」的「${c.name}」联系及实体端基数。`
    if (
      !left ||
      !right ||
      incompatible ||
      (!relation && (matching.length || conflict || relationships.length >= ER_LIMITS.relationships))
    ) {
      warnings.push(message)
      continue
    }
    if (!relation) {
      gaps.push(message)
      relationships.push({
        name: c.name,
        attributes: [],
        participants: [
          { entity: left, cardinality: convertCount(c.leftCount) },
          { entity: right, cardinality: convertCount(c.rightCount) },
        ],
      })
    } else {
      const participants = relation.participants.map((p) => {
        const expected = convertCount(p.entity === left ? c.leftCount : c.rightCount)
        if (
          !expected ||
          expected === p.cardinality ||
          (/^[MN*]$/u.test(expected) && p.cardinality && /[MN*]$/u.test(p.cardinality))
        )
          return p
        return { ...p, cardinality: expected }
      })
      if (participants.some((p, i) => p !== relation.participants[i])) {
        gaps.push(message)
        relationships[relationships.indexOf(relation)] = { ...relation, participants }
      }
    }
  }
  return { relationships, warnings, gaps }
}

export function completeErLinks(spec: ErSpec, checks: DraftChecks) {
  const { relationships, warnings } = inspectErLinks(spec, checks)
  return { spec: { ...spec, relationships }, warnings }
}

export function savedDraftCheckWarnings(doc: Diagram, checks: DraftChecks) {
  if (doc.diagramType !== 'er') return savedFlowCheckWarnings(doc, checks)
  const fields = inspectAttributeGroups(doc, checks.filter(c => c.kind === 'attributes'))
  if (!checks.length) return fields
  const crow = doc.nodes.some((n) => n.kind === 'erTable')
  const entities = doc.nodes.filter((n) => n.kind === (crow ? 'erTable' : 'erEntity')).map((n) => ({ id: n.id, name: n.label }))
  const relationships = doc.nodes
    .filter((n) => n.kind === 'erRelationship')
    .map((n) => ({
      name: n.label,
      attributes: [],
      participants: doc.edges
        .filter((e) => e.kind === 'erParticipation' && (e.source === n.id || e.target === n.id))
        .map((e) => {
          const entityFirst = e.target === n.id
          const value = (entityFirst ? e.sourceMultiplicity : e.targetMultiplicity)?.toUpperCase()
          return { entity: entityFirst ? e.source : e.target, cardinality: count.safeParse(value).data }
        }),
    }))
  const crowLinks = doc.edges.filter((edge) => edge.kind === 'erForeignKey').map((edge) => ({
    name: edge.label ?? '',
    attributes: [],
    participants: [
      { entity: edge.source, cardinality: count.safeParse(edge.sourceMultiplicity).data },
      { entity: edge.target, cardinality: count.safeParse(edge.targetMultiplicity).data },
    ],
  }))
  const { warnings, gaps } = inspectErLinks({ entities, relationships: crow ? crowLinks : relationships, notation: crow ? 'crow' : 'chen' }, checks)
  return [...new Set([...fields, ...warnings, ...gaps])]
}
