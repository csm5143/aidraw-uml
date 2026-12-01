import { z } from 'zod'
import { canConnect } from '../core/uml'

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
  if (!result.success) {
    const issue = result.error.issues[0]
    const field = issue.path
      .map((part) => (typeof part === 'number' ? `[${part + 1}]` : part))
      .join(' ')
      .trim()
    const message =
      issue.code === 'unrecognized_keys'
        ? `不支持字段 ${issue.keys.join('、')}`
        : issue.code === 'too_big'
          ? `最多允许 ${issue.maximum} 项或字符`
          : issue.code === 'too_small'
            ? '缺少内容或项目数量不足'
            : issue.code === 'custom'
              ? issue.message
              : '缺少必填字段或值的格式不正确'
    throw Error(`${field || '状态图结构'}：${message}。`)
  }
  const spec = result.data
  const states = new Map(spec.states.map((node) => [node.id, node]))
  if (states.size !== spec.states.length) throw Error('状态或伪状态的 id 重复。')
  const starts = spec.states.filter((n) => n.kind === 'stateInitial')
  if (starts.length !== 1) throw Error('单区域状态图需要且仅需要一个初始节点。')
  if (!spec.states.some((n) => n.kind === 'state')) throw Error('请至少填写一个业务状态。')
  const outgoing = new Map(spec.states.map(({ id }) => [id, [] as StateSpec['transitions']]))
  const incoming = new Set<string>()
  for (const [i, edge] of spec.transitions.entries()) {
    const from = states.get(edge.source),
      to = states.get(edge.target)
    const where = `第 ${i + 1} 条转移`
    if (!from || !to) throw Error(`${where}引用了不存在的状态。`)
    if (!canConnect('state', from.kind, to.kind, 'transition', from === to)) {
      if (from.kind === 'stateFinal') throw Error(`${where}：最终节点不能有出线。`)
      if (to.kind === 'stateInitial') throw Error(`${where}：初始节点不能有入线。`)
      throw Error(`${where}：自转移需要普通状态。`)
    }
    if (from.kind === 'stateInitial' && (edge.trigger || edge.guard))
      throw Error(`${where}：本起稿的初始转移可填写效果，触发和条件请留空。`)
    if (from.kind === 'choice' && (edge.trigger || !edge.guard))
      throw Error(`${where}：选择节点的出线需要条件，触发请留空。`)
    outgoing.get(from.id)!.push(edge)
    incoming.add(to.id)
  }
  if (outgoing.get(starts[0].id)!.length !== 1) throw Error('初始节点需要恰好一条出线。')
  for (const n of spec.states) {
    if (n.kind !== 'choice') continue
    const edges = outgoing.get(n.id)!
    if (!incoming.has(n.id) || edges.length < 2)
      throw Error(`选择节点「${n.name ?? n.id}」需要至少一条入线和两条条件出线。`)
    const guards = edges.map((edge) => (/^else$/i.test(edge.guard) ? 'else' : edge.guard))
    if (new Set(guards).size !== guards.length)
      throw Error(`选择节点「${n.name ?? n.id}」的出线条件不能重复。`)
  }
  return spec
}
