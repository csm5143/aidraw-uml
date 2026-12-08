import { z } from 'zod'
import { crossesNode } from '../core/checks'
import { canConnectFlowchart, flowchartShapeKinds, inspectFlowchart } from '../core/flowchart'
import { emptyDiagram, makeEdge, makeNode, validateDiagram, type DiagramNode } from '../core/model'
import { inspectRouteCaptions, routeOrthogonal } from '../core/orthogonal-layout'
import { activityDecisionSize, wrapLabel } from '../core/text'
import { routePoints } from './ai-route-checks'
import type { Candidate } from './compile'

export const FLOWCHART_LIMITS = { nodes: 40, links: 64 }
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,50}$/u)
const name = z.string().trim().min(1).max(80)
const flowchartSchema = z
  .object({
    diagramType: z.literal('flowchart').default('flowchart'),
    specVersion: z.literal(1).default(1),
    title: name,
    orientation: z.enum(['topDown', 'leftRight']).default('topDown'),
    nodes: z
      .array(z.object({ id, kind: z.enum(flowchartShapeKinds), name: name.max(44) }).strict())
      .min(2)
      .max(FLOWCHART_LIMITS.nodes),
    links: z
      .array(z.object({ source: id, target: id, label: name.max(24).optional() }).strict())
      .min(1)
      .max(FLOWCHART_LIMITS.links),
  })
  .strict()
  .superRefine(({ nodes, links }, ctx) => {
    const byId = new Map(nodes.map((node) => [node.id, node]))
    const issue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message })
    if (byId.size !== nodes.length) {
      issue(['nodes'], '每个流程节点需要唯一的 id。')
      return
    }
    const used = new Set<string>()
    let invalid = false
    for (const [i, { source, target, label }] of links.entries()) {
      const a = byId.get(source),
        b = byId.get(target)
      if (!a || !b || !canConnectFlowchart(a.kind, b.kind, a === b)) {
        issue(['links', i], '箭头必须连接两个已有节点。开始只能作为起点，结束只能作为终点。')
        invalid = true
      }
      const key = JSON.stringify([source, target, label?.toLowerCase()])
      if (used.has(key)) {
        issue(['links', i], '不能重复同一条流程箭头。')
        invalid = true
      }
      used.add(key)
    }
    if (invalid) return
    const graph = {
      nodes: nodes.map(({ id, kind, name }) => ({ id, kind, label: name })),
      edges: links.map((link) => ({ ...link, kind: 'flowArrow' as const })),
    }
    for (const problem of inspectFlowchart(graph))
      issue(['nodes', nodes.findIndex(({ id }) => id === problem.id)], problem.message)
  })

export const validateFlowchart = (input: unknown) => flowchartSchema.parse(input)
type FlowchartSpec = ReturnType<typeof validateFlowchart>

function makeStep({ kind, name }: FlowchartSpec['nodes'][number], compact: boolean) {
  const node = makeNode(kind, { x: 0, y: 0 })
  node.label = name
  node.style.fontSize = 17
  if (kind === 'flowDiamond') {
    while (node.width < 276 && wrapLabel(name, node.width * 0.57, node.style.fontSize).length > 1)
      node.width += 2
    return Object.assign(node, activityDecisionSize(node, 276))
  }
  if (compact && kind !== 'flowConnector' && kind !== 'offPage') {
    const ink = Array.from(name).reduce((width, char) => width + (char.codePointAt(0)! <= 255 ? 10 : 17), 0)
    node.width = Math.max(108, Math.min(node.width, Math.ceil((ink + 4) / 1.44) * 2))
  }
  const caption = (width: number) => wrapLabel(name, width * 0.7, node.style.fontSize).length
  if (caption(node.width) > 1 && kind !== 'flowConnector') node.width = Math.max(node.width, 192)
  node.height = Math.max(node.height, 24 + caption(node.width) * 22)
  return node
}

function placeSteps(spec: FlowchartSpec, models: Map<string, DiagramNode>) {
  const outgoing = new Map(spec.nodes.map(({ id }) => [id, [] as string[]]))
  const incoming = new Set(spec.links.map(({ target }) => target))
  for (const { source, target } of spec.links) outgoing.get(source)!.push(target)
  const visitOrder: string[] = []
  const active = new Set<string>()
  const preferred = new Map<string, number>()
  const backLinks = new Map<string, Set<string>>()
  const roots = spec.nodes.filter(({ id }) => !incoming.has(id))
  const branchColumn = (column: number, index: number) =>
    index === 0 ? column : column + (index % 2 ? 1 : -1) * Math.ceil(index / 2)
  const visit = (id: string, column: number) => {
    preferred.set(id, column)
    active.add(id)
    let fork = 0
    for (const next of outgoing.get(id)!) {
      if (active.has(next)) {
        const loops = backLinks.get(id) ?? new Set<string>()
        loops.add(next)
        backLinks.set(id, loops)
        continue
      }
      if (!preferred.has(next)) visit(next, branchColumn(column, fork))
      fork++
    }
    active.delete(id)
    visitOrder.push(id)
  }
  roots.forEach(({ id }, i) => visit(id, i))
  const ranks = new Map(spec.nodes.map(({ id }) => [id, 0]))
  for (const id of visitOrder.reverse()) {
    for (const next of outgoing.get(id)!) {
      if (backLinks.get(id)?.has(next)) continue
      ranks.set(next, Math.max(ranks.get(next)!, ranks.get(id)! + 1))
    }
  }
  const bands: string[][] = Array.from({ length: 1 + Math.max(...ranks.values()) }, () => [])
  for (const { id } of spec.nodes) bands[ranks.get(id)!].push(id)

  const vertical = spec.orientation === 'topDown'
  const along = vertical ? 'height' : 'width'
  const across = vertical ? 'width' : 'height'
  const axis = vertical ? 'y' : 'x'
  const lateral = vertical ? 'x' : 'y'
  const columnWidth = Math.max(...Array.from(models.values(), (node) => node[across])) + 72
  let position = 48
  for (const band of bands) {
    if (!band.length) continue
    const size = Math.max(...band.map((id) => models.get(id)![along]))
    const occupied = new Set<number>()
    band.sort((a, b) => Math.abs(preferred.get(a)!) - Math.abs(preferred.get(b)!))
    for (const id of band) {
      const node = models.get(id)!
      const ideal = preferred.get(id)!
      let column = ideal
      for (let offset = 1; occupied.has(column); offset++) column = branchColumn(ideal, offset)
      occupied.add(column)
      node[axis] = Math.round(position + (size - node[along]) / 2)
      node[lateral] = Math.round(column * columnWidth - node[across] / 2)
    }
    position += size + 50
  }
  const left = Math.min(...Array.from(models.values(), ({ x }) => x))
  const top = Math.min(...Array.from(models.values(), ({ y }) => y))
  for (const node of models.values()) {
    node.x += 48 - left
    node.y += 48 - top
  }
  return { ranks, backLinks }
}

export function compileFlowchart(input: unknown): Candidate {
  const spec = validateFlowchart(input)
  const document = emptyDiagram('flowchart')
  document.title = spec.title
  const models = new Map(
    spec.nodes.map((entry) => [entry.id, makeStep(entry, spec.orientation === 'leftRight')]),
  )
  const { ranks, backLinks } = placeSteps(spec, models)
  document.nodes = [...models.values()]
  const returns = ({ source, target }: FlowchartSpec['links'][number]) =>
    Number(backLinks.get(source)?.has(target) ?? false)
  const span = ({ source, target }: FlowchartSpec['links'][number]) =>
    Math.abs(ranks.get(source)! - ranks.get(target)!)
  document.edges = spec.links
    .toSorted((a, b) => returns(a) - returns(b) || span(a) - span(b))
    .map(({ source, target, label }) => ({
      ...makeEdge(models.get(source)!.id, models.get(target)!.id, 'flowArrow'),
      ...(label && { label, labelWrapWidth: 132, appearance: { fontSize: 15 } }),
    }))
  const { fallbacks } = routeOrthogonal(
    document,
    document.nodes.flatMap(({ x, width }) => [x - 34, x + width + 34]),
    document.nodes.flatMap(({ y, height }) => [y - 34, y + height + 34]),
    undefined,
    document.nodes.length <= 22,
  )
  const warnings: string[] = []
  if (fallbacks || document.edges.some((edge) => crossesNode(document, edge)))
    warnings.push('部分箭头附近空间不足，可在预览中调整路径。')
  const paths = new Map(document.edges.map((edge) => [edge.id, routePoints(document, edge)]))
  for (const conflict of inspectRouteCaptions(document, paths))
    inspectRouteCaptions(document, paths, conflict)
  if (inspectRouteCaptions(document, paths).length)
    warnings.push('部分分支标注附近空间不足，请在预览中核对。')
  return { document: validateDiagram(document), warnings }
}
