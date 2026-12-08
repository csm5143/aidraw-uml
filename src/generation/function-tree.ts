import { z } from 'zod'
import { presetAnchor } from '../core/geometry'
import {
  emptyDiagram,
  makeEdge,
  makeNode,
  validateDiagram,
  type DiagramNode,
  type Point,
} from '../core/model'
import { verticalLabelRows, wrapLabel } from '../core/text'
import type { Candidate } from './compile'

export const functionTreeNames = [
  '功能结构图',
  '功能层次图',
  '功能模块图',
  '功能模块结构图',
  '功能分解图',
  '总体功能框架图',
  '功能框架图',
] as const
export const FUNCTION_TREE_LIMITS = { functions: 72, depth: 5, name: 32 }
const id = z.string().trim().min(1).max(64)
const name = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\r\n]+$/u)
const functionsSchema = z
  .object({ id, name: name(FUNCTION_TREE_LIMITS.name), parent: id.optional() })
  .strict()
type FunctionItem = z.infer<typeof functionsSchema>

export const functionTreeSchema = z
  .object({
    specVersion: z.literal(1),
    diagramType: z.literal('functionTree'),
    title: name(100),
    root: name(100),
    orientation: z.enum(['topDown', 'leftRight']).optional(),
    functions: z.array(functionsSchema).min(1).max(FUNCTION_TREE_LIMITS.functions),
  })
  .strict()
  .superRefine(({ functions }, context) => {
    const parents = new Map(functions.map(({ id, parent }) => [id, parent]))
    const seenIds = new Set<string>()
    for (const [index, item] of functions.entries()) {
      const issue = (field: 'id' | 'parent', message: string) =>
        context.addIssue({ code: 'custom', path: ['functions', index, field], message })
      if (seenIds.has(item.id)) issue('id', '功能编号重复。')
      seenIds.add(item.id)
      const ancestors = new Set([item.id])
      let parent = item.parent
      while (parent !== undefined) {
        if (!parents.has(parent) || ancestors.has(parent)) {
          issue('parent', '上级功能不存在或构成循环。')
          break
        }
        ancestors.add(parent)
        parent = parents.get(parent)
      }
      if (ancestors.size > FUNCTION_TREE_LIMITS.depth) issue('parent', '功能层级过深。')
    }
  })

export function validateFunctionTree(input: unknown) {
  return functionTreeSchema.parse(input)
}

type Branch = { node: DiagramNode; width: number; children: Branch[] }
const moduleWidth = 46
const siblingGap = 16
const groupGap = 34
const levelGap = 80

export function compileFunctionTree(input: unknown): Candidate {
  const { title, root, functions, orientation } = validateFunctionTree(input)
  const sideways = orientation === 'leftRight'
  const doc = emptyDiagram('functionTree')
  doc.title = title
  const byParent = new Map<string | undefined, FunctionItem[]>()
  for (const item of functions) {
    const siblings = byParent.get(item.parent) ?? []
    siblings.push(item)
    byParent.set(item.parent, siblings)
  }
  const heights: number[] = []
  const gap = (children: Branch[]) =>
    children.some(({ children }) => children.length) ? groupGap : siblingGap
  const span = (children: Branch[]) =>
    children.reduce((sum, { width }) => sum + width, 0) + gap(children) * Math.max(0, children.length - 1)
  const build = (label: string, depth: number, key?: string): Branch => {
    const node = makeNode(depth ? 'functionModule' : 'functionRoot', { x: 0, y: 0 })
    node.label = label
    node.style.fontSize = depth ? 20 : 26
    node.width = sideways ? (depth ? 210 : 256) :
      depth ? moduleWidth : Math.min(700, Math.max(248, Array.from(label).length * 26 + 36))
    if (sideways && depth) node.functionTextHorizontal = true
    const rows = depth && !sideways ? verticalLabelRows(label) : wrapLabel(label, node.width - 16, node.style.fontSize)
    const height = Math.ceil(rows.length * node.style.fontSize * 1.4 + (depth ? 24 : 28))
    node.height = height
    heights[depth] = Math.max(heights[depth] ?? 0, sideways ? node.width : height)
    const children = (byParent.get(key) ?? []).map(({ id, name }) => build(name, depth + 1, id))
    return { node, children, width: Math.max(sideways ? height : node.width, span(children)) }
  }
  const tree = build(root, 0)
  const rows = heights.reduce<number[]>((ys, height, i) => [...ys, ys[i] + height + levelGap], [0])
  const connect = (from: DiagramNode | Point, to: DiagramNode | Point) => {
    const edge = makeEdge('id' in from ? from.id : '', 'id' in to ? to.id : '', 'freeLine')
    edge.lineStyle = { pattern: 'solid', start: 'none', end: 'none' }
    if ('id' in from) edge.sourceAnchor = presetAnchor(sideways ? 'right' : 'bottom')
    else edge.sourcePoint = from
    if ('id' in to) edge.targetAnchor = presetAnchor(sideways ? 'left' : 'top')
    else edge.targetPoint = to
    doc.edges.push(edge)
  }
  const center = (node: DiagramNode) => sideways ? node.y + node.height / 2 : node.x + node.width / 2
  const place = ({ node, children, width }: Branch, x: number, depth: number) => {
    if (sideways) Object.assign(node, { x: rows[depth], y: x + (width - node.height) / 2, width: heights[depth] })
    else Object.assign(node, { x: x + (width - node.width) / 2, y: rows[depth], height: heights[depth] })
    doc.nodes.push(node)
    const childGap = gap(children)
    let left = x + (width - span(children)) / 2
    for (const child of children) {
      place(child, left, depth + 1)
      left += child.width + childGap
    }
    if (children.length === 1) connect(node, children[0].node)
    if (children.length < 2) return
    const line = (sideways ? node.x + node.width : node.y + node.height) + levelGap / 2
    const point = (offset: number): Point => sideways ? { x: line, y: offset } : { x: offset, y: line }
    connect(node, point(center(node)))
    connect(point(center(children[0].node)), point(center(children.at(-1)!.node)))
    for (const child of children) connect(point(center(child.node)), child.node)
  }
  place(tree, 0, 0)
  return { document: validateDiagram(doc), warnings: [] }
}
