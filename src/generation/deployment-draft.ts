import { z } from 'zod'
import { canDeployInside, deploymentHeader, deploymentKinds, isDeploymentTarget } from '../core/deployment'
import { crossesNode } from '../core/checks'
import { emptyDiagram, makeEdge, makeNode, validateDiagram } from '../core/model'
import { canConnect } from '../core/uml'
import { routeOrthogonal } from '../core/orthogonal-layout'
import type { Candidate } from './compile'
import { layoutNested } from './nested-layout'

export const DEPLOYMENT_LIMITS = { nodes: 20, relations: 32, depth: 4 }
const id = z.string().regex(/^[A-Za-z0-9_-]{1,32}$/)
const name = z.string().trim().min(1).max(100)
const schema = z
  .object({
    specVersion: z.literal(1).optional(),
    diagramType: z.literal('deployment').optional(),
    title: name,
    nodes: z
      .array(z.object({ id, kind: z.enum(deploymentKinds), name, parent: id.optional() }).strict())
      .min(1)
      .max(DEPLOYMENT_LIMITS.nodes),
    relations: z
      .array(
        z
          .object({
            kind: z.enum(['communicationPath', 'deploy']),
            source: id,
            target: id,
            label: name.optional(),
          })
          .strict(),
      )
      .max(DEPLOYMENT_LIMITS.relations),
  })
  .strict()

export function validateDeploymentDraft(input: unknown) {
  const result = schema.safeParse(input)
  if (!result.success) {
    const issue = result.error.issues[0]
    throw Error(`部署图结构不正确：${issue.path.join('.') || '图稿'} · ${issue.message}`)
  }
  const spec = result.data
  const nodes = new Map(spec.nodes.map((node) => [node.id, node]))
  if (nodes.size !== spec.nodes.length) throw Error('部署图有重复图元编号。')
  if (!spec.nodes.some((node) => isDeploymentTarget(node.kind))) throw Error('部署图至少需要一个部署节点。')
  for (const n of spec.nodes) {
    const seen = new Set([n.id])
    let child = n
    while (child.parent) {
      if (seen.has(child.parent)) throw Error('部署节点不能循环嵌套。')
      const parent = nodes.get(child.parent)
      if (!parent || !canDeployInside(child.kind, parent.kind))
        throw Error(`「${child.name}」没有合法的部署父级。`)
      seen.add(parent.id)
      if (seen.size > DEPLOYMENT_LIMITS.depth) throw Error('部署节点嵌套层级过多，请简化。')
      child = parent
    }
  }
  const seen = new Set<string>()
  const relations = spec.relations.filter((edge) => {
    const source = nodes.get(edge.source),
      target = nodes.get(edge.target)
    if (!source || !target) throw Error('部署图关系引用了不存在的端点。')
    if (!canConnect('deployment', source.kind, target.kind, edge.kind, source === target))
      throw Error('通信路径只连接两个不同节点；«deploy» 由产物指向部署目标。')
    if (edge.kind === 'deploy' && source.parent === target.id) return false
    const ends = edge.kind === 'communicationPath' ? [source.id, target.id].sort() : [source.id, target.id]
    const key = JSON.stringify([edge.kind, ends, edge.kind === 'communicationPath' ? (edge.label ?? '') : ''])
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  return { ...spec, relations }
}

type Spec = ReturnType<typeof validateDeploymentDraft>
export function compileDeployment(spec: Spec, columns: number, reverse = false, hubId?: string): Candidate {
  const doc = emptyDiagram('deployment')
  doc.title = spec.title
  const nodes = new Map(
    spec.nodes.map((n) => {
      const shape = makeNode(n.kind, { x: 0, y: 0 })
      shape.label = n.name
      const target = isDeploymentTarget(n.kind)
      shape.width = target ? 236 : 164
      shape.height = target
        ? Math.max(176, deploymentHeader(shape) + 90)
        : Math.max(70, deploymentHeader(shape))
      return [n.id, shape] as const
    }),
  )
  const grid = layoutNested(spec.nodes, nodes, columns, reverse)
  const gutters = hubId ? placeHub(spec, nodes, hubId) : grid
  doc.nodes = [...nodes.values()]
  doc.edges = spec.relations.map(({ kind, source, target, label }) => ({
    ...makeEdge(nodes.get(source)!.id, nodes.get(target)!.id, kind),
    ...(label && { label }),
  }))
  const { fallbacks, crowdedLabels } = routeOrthogonal(doc, gutters.columns, gutters.rows)
  const warnings = []
  if (fallbacks || doc.edges.some((edge) => crossesNode(doc, edge)))
    warnings.push('部分部署关系可能经过其他图形，请核对路径。')
  if (crowdedLabels) warnings.push('部分通信或部署标签空间不足，可在画布上调整标注。')
  const unplaced = doc.nodes.filter(
    (n) =>
      n.kind === 'artifact' &&
      !n.parentId &&
      !doc.edges.some((e) => e.kind === 'deploy' && e.source === n.id),
  )
  if (unplaced.length) warnings.push(`未明确部署位置：${unplaced.map((n) => n.label).join('、')}。`)
  return { document: validateDiagram(doc), warnings }
}

function placeHub(spec: Spec, nodes: ReadonlyMap<string, ReturnType<typeof makeNode>>, hubId: string) {
  const hub = nodes.get(hubId)!
  const leaves = spec.nodes
    .filter((node) => !node.parent && node.id !== hubId)
    .map((node) => nodes.get(node.id)!)
  const sides = [leaves.slice(0, Math.floor(leaves.length / 2)), leaves.slice(Math.floor(leaves.length / 2))]
  const gap = 132
  const sideHeight = (side: typeof leaves) =>
    side.reduce((sum, node) => sum + node.height, 0) + gap * (side.length - 1)
  const height = Math.max(hub.height, ...sides.map(sideHeight))
  const columns = [100, 100 + Math.max(...sides[0].map((node) => node.width)) + gap]
  columns.push(columns[1] + hub.width + gap)
  Object.assign(hub, { x: columns[1], y: 100 + Math.round((height - hub.height) / 2) })
  const rows = [hub.y - gap / 2]
  sides.forEach((side, index) => {
    let y = 100 + Math.round((height - sideHeight(side)) / 2)
    for (const node of side) {
      Object.assign(node, { x: index === 0 ? columns[1] - gap - node.width : columns[2], y })
      rows.push(y - gap / 2)
      y += node.height + gap
    }
    rows.push(y - gap / 2)
  })
  return {
    columns: [
      ...columns.map((x) => x - gap / 2),
      columns[2] + Math.max(...sides[1].map((node) => node.width)) + gap / 2,
    ],
    rows,
  }
}
