import { z } from 'zod'
import { relationSchema } from '../core/model'

export const GENERATION_LIMITS = { actors: 6, usecases: 18, relations: 40, responseBytes: 131072 }
const name = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine((s) => s.split('\n').length <= 8)
const item = z.object({ id: z.string().min(1).max(100), name }).strict()
export const useCaseSpecSchema = z
  .object({
    specVersion: z.literal(1),
    title: name.refine((s) => !/[\r\n]/.test(s)),
    systemBoundary: z.boolean().optional(),
    actors: z
      .array(item.extend({ name: name.refine((s) => !/[\r\n]/.test(s)) }))
      .min(1)
      .max(GENERATION_LIMITS.actors),
    usecases: z.array(item).min(1).max(GENERATION_LIMITS.usecases),
    relations: z
      .array(z.object({ kind: relationSchema, source: z.string(), target: z.string() }).strict())
      .max(GENERATION_LIMITS.relations),
    assumptions: z.array(z.string().trim().min(1).max(300)).max(10),
  })
  .strict()
export type UseCaseSpec = z.infer<typeof useCaseSpecSchema>
export type SpecItem = UseCaseSpec['actors'][number]
export type SpecRelation = UseCaseSpec['relations'][number]

export function validateSpec(input: unknown): UseCaseSpec {
  const result = useCaseSpecSchema.safeParse(input)
  if (!result.success) {
    const issue = result.error.issues[0],
      field = issue.path[0]
    const names: Record<string, string> = {
      title: '系统名称',
      actors: '参与者',
      usecases: '用例',
      relations: '关系',
      assumptions: '待确认说明',
    }
    const label = `${names[String(field)] ?? '结构'}${typeof issue.path[1] === 'number' ? ` ${issue.path[1] + 1}` : ''}`
    const value =
      typeof input === 'object' && input !== null
        ? (input as Record<string, unknown>)[String(field)]
        : undefined
    if (field === 'title' || issue.path[2] === 'name')
      throw new Error(
        `${field === 'title' ? label : `${label}名称`}不能为空且最多 100 字符；系统名称和参与者不支持换行，用例最多 8 行`,
      )
    if (field === 'actors' && Array.isArray(value))
      throw new Error('参与者数量应为 1～6 个，且每项必须有合法编号和名称')
    if (field === 'usecases' && Array.isArray(value))
      throw new Error('用例数量应为 1～18 个，且每项必须有合法编号和名称')
    if (field === 'assumptions')
      throw new Error(`${label}不能为空，最多 10 项，每项最多 300 字符；不需要的说明可直接删除`)
    if (field === 'relations')
      throw new Error(`${label}格式不正确，最多 40 条；类型仅支持关联、包含、扩展或泛化`)
    throw new Error('结构格式不正确，请使用 UseCaseSpec v1，不能添加坐标、样式或其他字段')
  }
  const spec = result.data
  const kinds = new Map<string, 'actor' | 'usecase'>()
  for (const [kind, items] of [
    ['actor', spec.actors],
    ['usecase', spec.usecases],
  ] as const) {
    for (const item of items) {
      if (kinds.has(item.id)) throw new Error(`结构编号重复：${item.id}`)
      kinds.set(item.id, kind)
    }
  }
  for (const [index, r] of spec.relations.entries()) {
    const a = kinds.get(r.source),
      b = kinds.get(r.target),
      prefix = `第 ${index + 1} 条关系`
    if (!a || !b) throw new Error(`${prefix}引用了不存在的参与者或用例`)
    if (r.source === r.target) throw new Error(`${prefix}不能连接到自身`)
    if (r.kind === 'association' && (a !== 'actor' || b !== 'usecase'))
      throw new Error(`${prefix}的关联应从参与者连接到用例`)
    if ((r.kind === 'include' || r.kind === 'extend') && (a !== 'usecase' || b !== 'usecase'))
      throw new Error(`${prefix}的包含/扩展只能连接两个用例`)
    if (r.kind === 'generalization' && a !== b) throw new Error(`${prefix}的泛化只能连接同类图形`)
  }
  const visiting = new Set<string>(),
    done = new Set<string>()
  const visit = (id: string): boolean => {
    if (visiting.has(id)) return true
    if (done.has(id)) return false
    visiting.add(id)
    if (
      spec.relations
        .filter((r) => r.kind === 'generalization' && r.source === id)
        .some((r) => visit(r.target))
    )
      return true
    visiting.delete(id)
    done.add(id)
    return false
  }
  if ([...kinds.keys()].some(visit)) throw Error('泛化不能形成循环，请保持由具体指向一般的继承结构')
  return spec
}

export function decodeSpec(text: string): UseCaseSpec {
  if (new TextEncoder().encode(text).length > GENERATION_LIMITS.responseBytes)
    throw new Error('结构文件过大，请缩小到 128 KiB 以内')
  const trimmed = text.trim(),
    fence = /^```(?:json)?\s*\n([\s\S]*?)\n```$/i.exec(trimmed)
  let data: unknown
  try {
    data = JSON.parse(fence ? fence[1] : trimmed)
  } catch {
    throw new Error('无法读取结构，请提供完整 JSON 或单个 JSON 代码块')
  }
  return validateSpec(data)
}

export function inspectSpec(spec: UseCaseSpec): string[] {
  const messages: string[] = []
  for (const items of [spec.actors, spec.usecases]) {
    const seen = new Set<string>()
    for (const item of items) {
      if (seen.has(item.name)) messages.push(`「${item.name}」存在同名项，请核对是否为不同对象`)
      seen.add(item.name)
      if (!spec.relations.some((r) => r.source === item.id || r.target === item.id))
        messages.push(`「${item.name}」尚未连接关系`)
    }
  }
  const seen = new Set<string>()
  for (const r of spec.relations) {
    const key = `${r.kind}:${r.source}:${r.target}`
    if (seen.has(key)) messages.push('存在同类型、同方向的重复关系，请核对')
    seen.add(key)
  }
  // A cycle is a review hint, not an excuse to silently rewrite the user's model.
  for (const kind of ['include', 'extend', 'generalization'] as const) {
    const visiting = new Set<string>(),
      done = new Set<string>()
    const visit = (id: string): boolean => {
      if (visiting.has(id)) return true
      if (done.has(id)) return false
      visiting.add(id)
      const cycle = spec.relations
        .filter((r) => r.kind === kind && r.source === id)
        .some((r) => visit(r.target))
      visiting.delete(id)
      done.add(id)
      return cycle
    }
    if ([...spec.actors, ...spec.usecases].some((n) => visit(n.id)))
      messages.push(`${kind} 存在循环关系，请核对业务含义`)
  }
  return [...new Set([...messages, ...spec.assumptions.map((a) => `待确认：${a}`)])]
}

export function emptySpec(): UseCaseSpec {
  return {
    specVersion: 1,
    title: '',
    actors: [{ id: 'a1', name: '' }],
    usecases: [{ id: 'u1', name: '' }],
    relations: [],
    assumptions: [],
  }
}
