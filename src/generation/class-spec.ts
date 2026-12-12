import { z } from 'zod'
import { classNavigabilitySchema } from '../core/model'
import { canConnect } from '../core/uml'
import { readDraftJson } from './structured-draft'

export const CLASS_LIMITS = { classifiers: 20, relations: 48, members: 60 }

const id = z.string().trim().min(1).max(100)
const name = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .refine((s) => !/[\r\n]/.test(s), '请使用单行名称')
const visibility = z.enum(['+', '-', '#', '~'])
const member = {
  name,
  type: z.string().trim().max(120).default(''),
  static: z.boolean().optional(),
}
const classifier = z
  .object({
    id,
    kind: z.enum(['class', 'interface']),
    name,
    abstract: z.boolean().default(false),
    attributes: z
      .array(z.object({ ...member, visibility: visibility.default('-') }).strict())
      .max(CLASS_LIMITS.members)
      .default([]),
    operations: z
      .array(
        z
          .object({
            ...member,
            visibility: visibility.default('+'),
            parameters: z.string().trim().max(300).default(''),
            abstract: z.boolean().optional(),
          })
          .strict(),
      )
      .max(CLASS_LIMITS.members)
      .default([]),
  })
  .strict()
const relation = z
  .object({
    kind: z.enum([
      'association',
      'dependency',
      'generalization',
      'realization',
      'aggregation',
      'composition',
    ]),
    source: id,
    target: id,
    label: z.string().trim().max(300).optional(),
    navigability: classNavigabilitySchema.optional(),
    sourceRole: z.string().trim().min(1).max(100).optional(),
    targetRole: z.string().trim().min(1).max(100).optional(),
    sourceMultiplicity: z.string().trim().min(1).max(40).optional(),
    targetMultiplicity: z.string().trim().min(1).max(40).optional(),
    wholeEnd: z.enum(['source', 'target']).optional(),
  })
  .strict()

export const classSpecSchema = z
  .object({
    specVersion: z.literal(1),
    diagramType: z.literal('class'),
    title: name,
    classifiers: z.array(classifier).min(1).max(CLASS_LIMITS.classifiers),
    relations: z.array(relation).max(CLASS_LIMITS.relations),
    assumptions: z.array(z.string().trim().min(1).max(300)).max(10).default([]),
  })
  .strict()
export type ClassSpec = z.output<typeof classSpecSchema>

export function classRanks(spec: ClassSpec) {
  const parents = new Map(spec.classifiers.map((node) => [node.id, [] as string[]]))
  for (const edge of spec.relations)
    if (edge.kind === 'generalization' || edge.kind === 'realization')
      parents.get(edge.source)!.push(edge.target)
  const resolved = new Map<string, number>()
  const active = new Set<string>()
  function rank(key: string): number {
    const known = resolved.get(key)
    if (known !== undefined) return known
    if (active.has(key)) throw Error('继承关系不能形成循环，请核对 generalization 的方向。')
    active.add(key)
    const depth = Math.max(0, ...parents.get(key)!.map((parent) => rank(parent) + 1))
    active.delete(key)
    resolved.set(key, depth)
    return depth
  }
  for (const { id } of spec.classifiers) rank(id)
  return resolved
}

function upperMultiplicity(value: string) {
  if (value === '*') return Infinity
  const parts = /^(\d+)(?:\.\.(\d+|\*))?$/.exec(value)
  if (!parts) return undefined
  const low = BigInt(parts[1])
  const high = parts[2] === '*' ? Infinity : BigInt(parts[2] ?? parts[1])
  return high >= low ? high : undefined
}

export function validateClassSpec(input: unknown): ClassSpec {
  const result = classSpecSchema.safeParse(input)
  if (!result.success) {
    const issue = result.error.issues[0]
    const path = issue.path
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
    throw Error(`${path || '类图结构'}：${message}。`)
  }
  const spec = result.data
  const nodes = new Map(spec.classifiers.map((node) => [node.id, node]))
  if (nodes.size !== spec.classifiers.length) throw Error('类或接口的 id 重复，请给每个图形一个不同的编号。')
  for (const [index, r] of spec.relations.entries()) {
    const where = `第 ${index + 1} 条关系`
    const a = nodes.get(r.source),
      b = nodes.get(r.target)
    if (!a || !b) throw Error(`${where}引用了不存在的类或接口。`)
    if (!canConnect('class', a.kind, b.kind, r.kind, a === b)) {
      const message =
        r.kind === 'realization'
          ? '实现应从类指向接口'
          : r.kind === 'generalization'
            ? '泛化应从具体类指向不同的父类，或从子接口指向父接口'
            : '该关系不能连接到自身'
      throw Error(`${where}：${message}。`)
    }
    const hasWhole = r.kind === 'aggregation' || r.kind === 'composition'
    if (hasWhole !== (r.wholeEnd !== undefined))
      throw Error(`${where}：聚合或组合必须用 wholeEnd 指定整体端，其他关系无需填写。`)
    if (r.navigability !== undefined && r.kind !== 'association')
      throw Error(`${where}：可导航方向用于普通关联。`)
    const association = hasWhole || r.kind === 'association'
    for (const end of ['source', 'target'] as const) {
      const value = r[`${end}Multiplicity`]
      if (!association && (value !== undefined || r[`${end}Role`] !== undefined))
        throw Error(`${where}：端点角色和多重性用于关联、聚合或组合。`)
      if (value === undefined) continue
      const high = upperMultiplicity(value)
      const label = end === 'source' ? '起点' : '终点'
      if (high === undefined) throw Error(`${where}的${label}多重性无效，请使用 1、0..1 或 0..* 等格式。`)
      if (r.kind === 'composition' && r.wholeEnd === end && high > 1)
        throw Error(`${where}的组合整体端最多为 1。`)
    }
  }
  classRanks(spec)
  return spec
}

export function readClassSpec(text: string): unknown {
  return readDraftJson(text, '类图')
}
