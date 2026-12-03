import { z } from 'zod'
import { canConnect } from '../core/uml'
import { DraftValidationError, schemaDiagnostics, type AiDiagnostic } from './ai-diagnostic'

export const STATE_LIMITS = { states: 20, transitions: 40 }
const id = z.string().trim().min(1).max(100)
const name = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine((value) => !/[\r\n]/.test(value), '名称需要单行')
const action = z.string().trim().max(180).default('')
const state = z
  .object({
    id,
    kind: z.literal('state'),
    name,
    entry: action,
    do: action,
    exit: action,
  })
  .strict()
const initial = z.object({ id, kind: z.literal('stateInitial') }).strict()
const final = z.object({ id, kind: z.literal('stateFinal') }).strict()
const choice = z
  .object({
    id,
    kind: z.literal('choice'),
    name: name.refine((value) => value.length <= 12, '选择节点名称最多 12 字').optional(),
  })
  .strict()
const transition = z
  .object({
    source: id,
    target: id,
    trigger: action,
    guard: action,
    effect: action,
  })
  .strict()
export const stateSpecSchema = z
  .object({
    specVersion: z.literal(1),
    diagramType: z.literal('state'),
    title: name,
    states: z
      .array(z.discriminatedUnion('kind', [state, initial, final, choice]))
      .min(2)
      .max(STATE_LIMITS.states),
    transitions: z.array(transition).min(1).max(STATE_LIMITS.transitions),
    assumptions: z.array(z.string().trim().min(1).max(300)).max(10).default([]),
  })
  .strict()
export type StateSpec = z.output<typeof stateSpecSchema>

export function validateStateSpec(input: unknown): StateSpec {
  const result = stateSpecSchema.safeParse(input)
  if (!result.success) throw new DraftValidationError(schemaDiagnostics(input, result.error.issues, '状态图'))
  const spec = result.data
  const states = new Map(spec.states.map((node) => [node.id, node]))
  if (states.size !== spec.states.length) {
    const index = spec.states.findIndex((node, i) => spec.states.findIndex(({ id }) => node.id === id) !== i)
    throw new DraftValidationError([{ code: 'state.duplicate-id', path: ['states', index, 'id'],
      message: '状态或伪状态的 id 重复。', expected: '唯一状态 ID', actual: spec.states[index].id }])
  }
  const starts = spec.states.filter((n) => n.kind === 'stateInitial')
  if (starts.length !== 1) throw new DraftValidationError([{ code: 'state.initial-count', path: ['states'],
    message: '单区域状态图需要且仅需要一个初始节点。', expected: 1, actual: starts.length }])
  if (!spec.states.some((n) => n.kind === 'state')) throw new DraftValidationError([{
    code: 'state.no-business-state', path: ['states'], message: '请至少填写一个业务状态。', expected: '至少一个普通状态', actual: 0,
  }])
  const outgoing = new Map(spec.states.map(({ id }) => [id, [] as StateSpec['transitions']]))
  const incoming = new Set<string>()
  const issues: AiDiagnostic[] = []
  for (const [i, edge] of spec.transitions.entries()) {
    const from = states.get(edge.source),
      to = states.get(edge.target)
    const where = `第 ${i + 1} 条转移`
    const fieldIssue = (field: 'source' | 'target' | 'trigger' | 'guard', code: string, message: string, expected: string) =>
      issues.push({ code, path: ['transitions', i, field], message: `${where}${code === 'state.unknown-endpoint' ? '' : '：'}${message}`,
        expected, actual: edge[field], relatedIds: [edge.source, edge.target], repair: 'set' })
    if (!from || !to) {
      if (!from) fieldIssue('source', 'state.unknown-endpoint', '引用了不存在的状态。', '已定义的源状态 ID')
      if (!to) fieldIssue('target', 'state.unknown-endpoint', '引用了不存在的状态。', '已定义的目标状态 ID')
      continue
    }
    if (!canConnect('state', from.kind, to.kind, 'transition', from === to)) {
      // A forbidden transition may need to be removed or reinterpreted. Do not guess a new endpoint.
      issues.push({ code: 'state.invalid-direction', path: ['transitions', i],
        message: `${where}：${from.kind === 'stateFinal' ? '最终节点不能有出线。' : to.kind === 'stateInitial' ? '初始节点不能有入线。' : '自转移需要普通状态。'}`,
        expected: '符合状态图规则的转移方向', actual: `${from.kind} → ${to.kind}`, relatedIds: [from.id, to.id] })
      continue
    }
    if ((from.kind === 'stateInitial' || from.kind === 'choice') && edge.trigger)
      fieldIssue('trigger', 'state.forbidden-trigger', from.kind === 'stateInitial' ? '初始转移的触发和条件请留空。' : '触发请留空。', '')
    if (from.kind === 'stateInitial' && edge.guard)
      fieldIssue('guard', 'state.forbidden-guard', '初始转移的条件应留空。', '')
    if (from.kind === 'choice' && !edge.guard)
      fieldIssue('guard', 'state.missing-guard', '选择节点的出线需要条件。', '有题面依据的分支条件')
    outgoing.get(from.id)!.push(edge)
    incoming.add(to.id)
  }
  if (issues.length) throw new DraftValidationError(issues)
  if (outgoing.get(starts[0].id)!.length !== 1) throw new DraftValidationError([{
    code: 'state.initial-outgoing', path: ['transitions'], message: '初始节点需要恰好一条出线。',
    expected: 1, actual: outgoing.get(starts[0].id)!.length, relatedIds: [starts[0].id],
  }])
  for (const n of spec.states) {
    if (n.kind !== 'choice') continue
    const edges = outgoing.get(n.id)!
    if (!incoming.has(n.id) || edges.length < 2)
      throw new DraftValidationError([{ code: 'state.choice-arity', path: ['transitions'],
        message: `选择节点「${n.name ?? n.id}」需要至少一条入线和两条条件出线。`,
        expected: '至少一条入线和两条出线', actual: `${incoming.has(n.id) ? '有' : '无'}入线、${edges.length} 条出线`, relatedIds: [n.id] }])
    const guards = edges.map((edge) => (/^else$/i.test(edge.guard) ? 'else' : edge.guard))
    if (new Set(guards).size !== guards.length)
      throw new DraftValidationError([{ code: 'state.duplicate-guard', path: ['transitions'],
        message: `选择节点「${n.name ?? n.id}」的出线条件不能重复。`, expected: '不同的分支条件', relatedIds: [n.id] }])
  }
  return spec
}
