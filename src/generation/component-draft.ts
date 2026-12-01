import { z } from 'zod'
import { crossesNode } from '../core/checks'
import { emptyDiagram, makeEdge, makeNode, validateDiagram } from '../core/model'
import { contentSize } from '../core/notation'
import { canConnect } from '../core/uml'
import { routeOrthogonal } from '../core/orthogonal-layout'
import type { Candidate } from './compile'
import { layoutNested, type NestedRows } from './nested-layout'

export const COMPONENT_LIMITS = { nodes: 20, relations: 32, groups: 6 }
const id = z.string().regex(/^[A-Za-z0-9_-]{1,32}$/)
const title = z.string().trim().min(1).max(100)
const schema = z
  .object({
    specVersion: z.literal(1).optional(),
    diagramType: z.literal('component').optional(),
    title,
    groups: z
      .array(z.object({ id, name: title }).strict())
      .max(COMPONENT_LIMITS.groups)
      .optional(),
    nodes: z
      .array(
        z
          .object({ id, kind: z.enum(['component', 'interface']), name: title, parent: id.optional() })
          .strict(),
      )
      .min(1)
      .max(COMPONENT_LIMITS.nodes),
    relations: z
      .array(
        z
          .object({
            kind: z.enum(['dependency', 'realization', 'usage']),
            source: id,
            target: id,
            label: title.optional(),
          })
          .strict(),
      )
      .max(COMPONENT_LIMITS.relations),
  })
  .strict()

export function validateComponentDraft(input: unknown) {
  const parsed = schema.safeParse(input)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    throw Error(`组件图结构不正确：${issue.path.join('.') || '图稿'} · ${issue.message}`)
  }
  const spec = parsed.data
  const nodes = new Map(spec.nodes.map((node) => [node.id, node]))
  const groups = new Set(spec.groups?.map((group) => group.id))
  if (new Set([...nodes.keys(), ...groups]).size !== spec.nodes.length + (spec.groups?.length ?? 0))
    throw Error('组件图有重复的图元或分组编号。')
  for (const node of spec.nodes)
    if (node.parent && !groups.has(node.parent)) throw Error(`「${node.name}」所属分组不存在。`)
  if (!spec.nodes.some((node) => node.kind === 'component')) throw Error('组件图至少需要一个组件。')
  const seen = new Set<string>()
  const relations = spec.relations.filter((edge) => {
    const from = nodes.get(edge.source),
      to = nodes.get(edge.target)
    if (!from || !to) throw Error(`关系引用了不存在的端点：${edge.source} → ${edge.target}。`)
    if (!canConnect('component', from.kind, to.kind, edge.kind, from === to))
      throw Error(
        `「${from.name}」→「${to.name}」方向或类型无效。依赖从依赖方指向被依赖的组件或接口；实现和使用从组件指向接口。`,
      )
    const key = JSON.stringify([edge.kind, edge.source, edge.target])
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  return { ...spec, relations }
}

type Spec = ReturnType<typeof validateComponentDraft>

export function compileComponent(
  spec: Spec,
  columns: number,
  order = spec.nodes,
  slots?: ReadonlyMap<string, { column: number; row: number }>,
  reverseRoutes = false,
  plan?: NestedRows,
): Candidate {
  const doc = emptyDiagram('component')
  doc.title = spec.title
  const origin = 100,
    cellWidth = 364,
    cellHeight = 290
  const byKey = new Map(
    order.map(({ id, kind, name }, index) => {
      const { column, row } = slots?.get(id) ?? { column: index % columns, row: Math.floor(index / columns) }
      const node = makeNode(kind, {
        x: origin + column * cellWidth,
        y: origin + row * cellHeight,
      })
      node.label = name
      const width = Math.ceil(
        Array.from(name).reduce((sum, char) => sum + (/^[\x00-\xff]$/.test(char) ? 8 : 14), 0),
      )
      node.width = Math.min(244, Math.max(172, width + 32))
      node.height =
        kind === 'interface' ? Math.max(90, contentSize(node).height) : Math.max(76, contentSize(node).height)
      return [id, node] as const
    }),
  )
  const groups = spec.groups ?? []
  for (const group of groups) {
    const frame = makeNode('groupFrame', { x: 0, y: 0 })
    frame.label = group.name
    byKey.set(group.id, frame)
  }
  const parents = new Map(order.map(({ id, parent }) => [id, parent]))
  const compactGroup = (id: string) =>
    spec.relations.some(({ source, target }) => parents.get(source) === id && parents.get(target) === id)
      ? 1
      : 4
  const nested = groups.length
    ? layoutNested(
        [...groups, ...order],
        byKey,
        columns,
        false,
        { x: 72, y: 64 },
        plan ? compactGroup : 2,
        plan,
      )
    : undefined
  doc.nodes = [...byKey.values()]
  doc.edges = spec.relations.map(({ source, target, kind, label }) => ({
    ...makeEdge(byKey.get(source)!.id, byKey.get(target)!.id, kind),
    ...(label && { label }),
  }))
  const rows = slots
    ? Math.max(...[...slots.values()].map(({ row }) => row)) + 1
    : Math.ceil(doc.nodes.length / columns)
  const x = nested?.columns ?? Array.from({ length: columns + 1 }, (_, i) => origin - 60 + i * cellWidth)
  const y = nested?.rows ?? Array.from({ length: rows + 1 }, (_, i) => origin - 44 + i * cellHeight)
  if (reverseRoutes) doc.edges.reverse()
  const { fallbacks, crowdedLabels } = routeOrthogonal(doc, x, y)
  if (reverseRoutes) doc.edges.reverse()
  const warnings = []
  if (fallbacks || doc.edges.some((edge) => crossesNode(doc, edge)))
    warnings.push('部分关系可能经过其他图形，请核对路径。')
  if (crowdedLabels) warnings.push('部分关系名称没有足够的排版空间，可在画布上调整标注。')
  return { document: validateDiagram(doc), warnings }
}
