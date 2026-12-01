import { z } from 'zod'
import { crossesNode } from '../core/checks'
import { emptyDiagram, makeEdge, makeNode, validateDiagram } from '../core/model'
import { packageContentHeight, packageRelations, validatePackageMerges } from '../core/package-notation'
import { routeOrthogonal } from '../core/orthogonal-layout'
import { layoutNested, type NestedRows } from './nested-layout'
import type { Candidate } from './compile'

export const PACKAGE_LIMITS = { packages: 24, relations: 36, depth: 4 }
const id = z.string().regex(/^[A-Za-z0-9_-]{1,32}$/)
const name = z.string().trim().min(1).max(100)
const schema = z
  .object({
    specVersion: z.literal(1).optional(),
    diagramType: z.literal('package').optional(),
    title: name,
    packages: z
      .array(z.object({ id, name, parent: id.optional() }).strict())
      .min(1)
      .max(PACKAGE_LIMITS.packages),
    relations: z
      .array(
        z
          .object({
            kind: z.enum(packageRelations),
            source: id,
            target: id,
            label: name.optional(),
          })
          .strict(),
      )
      .max(PACKAGE_LIMITS.relations),
    assumptions: z.array(z.string().trim().min(1).max(180)).max(6).optional(),
  })
  .strict()

export function validatePackageDraft(input: unknown) {
  const result = schema.safeParse(input)
  if (!result.success) {
    const issue = result.error.issues[0]
    throw Error(`包图结构不正确：${issue.path.join('.') || '图稿'} · ${issue.message}`)
  }
  const spec = result.data
  const nodes = new Map(spec.packages.map((item) => [item.id, item]))
  if (nodes.size !== spec.packages.length) throw Error('包图有重复的包编号。')
  const names = new Set<string>()
  for (const item of spec.packages) {
    const nameKey = JSON.stringify([item.parent, item.name])
    if (names.has(nameKey)) throw Error(`同一个父包下有重复的包名「${item.name}」。`)
    names.add(nameKey)
    const visited = new Set([item.id])
    for (let parent = item.parent; parent; parent = nodes.get(parent)?.parent) {
      if (!nodes.has(parent)) throw Error(`「${item.name}」的父包不存在。`)
      if (visited.has(parent)) throw Error('包不能循环嵌套。')
      visited.add(parent)
      if (visited.size > PACKAGE_LIMITS.depth) throw Error('包的嵌套层级过多，请简化。')
    }
  }
  const relations = spec.relations.filter((edge, index, all) => {
    if (!nodes.has(edge.source) || !nodes.has(edge.target)) throw Error('包关系引用了不存在的端点。')
    if (edge.source === edge.target) throw Error('包不能与自身建立关系。')
    return (
      all.findIndex((e) => e.kind === edge.kind && e.source === edge.source && e.target === edge.target) ===
      index
    )
  })
  validatePackageMerges(
    spec.packages.map(({ id, parent }) => ({ id, parentId: parent })),
    relations,
  )
  return { ...spec, relations }
}

type Spec = ReturnType<typeof validatePackageDraft>
export function compilePackage(
  spec: Spec,
  columns: number,
  reverse = false,
  childColumns = 2,
  plan?: NestedRows,
): Candidate {
  const doc = emptyDiagram('package')
  doc.title = spec.title
  const nodes = new Map(
    spec.packages.map(({ id, name }) => {
      const node = makeNode('package', { x: 0, y: 0 })
      node.label = name
      node.width = Math.min(314, Math.max(172, name.length * 10 + 30))
      node.height = Math.max(94, packageContentHeight(node))
      return [id, node] as const
    }),
  )
  const gutters = layoutNested(spec.packages, nodes, columns, reverse, { x: 100, y: 94 }, childColumns, plan)
  doc.nodes = [...nodes.values()]
  doc.edges = spec.relations.map(({ kind, source, target, label }) => ({
    ...makeEdge(nodes.get(source)!.id, nodes.get(target)!.id, kind),
    ...(label && { label }),
  }))
  if (reverse && childColumns !== 2) doc.edges.reverse()
  const { fallbacks, crowdedLabels } = routeOrthogonal(doc, gutters.columns, gutters.rows)
  if (reverse && childColumns !== 2) doc.edges.reverse()
  const warnings = (spec.assumptions ?? []).map((value) => `待确认：${value}`)
  if (fallbacks || doc.edges.some((edge) => crossesNode(doc, edge)))
    warnings.push('部分包关系可能经过其他包，请核对路径。')
  if (crowdedLabels) warnings.push('部分包关系标注空间不足，可手动调整。')
  return { document: validateDiagram(doc), warnings }
}
