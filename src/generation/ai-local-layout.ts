import { z } from 'zod'
import { alignmentModes, alignNodes } from '../core/alignment'
import { insertSequenceGap, SEQUENCE } from '../core/constraints'
import { clone, translateInternalPaths, worldPosition, type Diagram, type DiagramNode } from '../core/model'
import { isContainer } from '../core/swimlanes'
import { edgeCaption } from '../core/uml'
import { rerouteMovedNestedLinks } from '../core/nested-routing'

const id = z.string().min(1).max(100)
const nodeIds = z.array(id).min(1).max(40)
const nudge = z.number().int().min(-240).max(240)
const align = z.object({ type: z.literal('alignNodes'), ids: nodeIds, mode: z.enum(alignmentModes) }).strict()
const move = z.object({ type: z.literal('nudgeNodes'), ids: nodeIds, dx: nudge, dy: nudge }).strict()
const label = z
  .object({
    type: z.literal('positionLabel'),
    id,
    percent: z.number().min(0).max(100).optional(),
    offset: z.number().min(-300).max(300).optional(),
  })
  .strict()
const gap = z
  .object({
    type: z.literal('insertMessageGap'),
    id,
    pixels: z.number().int().min(12).max(240).optional(),
  })
  .strict()

export const layoutOperations = [align, move, label, gap] as const
type LayoutOperation = z.infer<(typeof layoutOperations)[number]>

const isOutline = (n: DiagramNode) => isContainer(n) || n.kind === 'groupFrame' || n.kind === 'fragment'

function box(doc: Diagram, n: DiagramNode) {
  const { x, y } = worldPosition(n, doc.nodes)
  return { x, y, right: x + n.width, bottom: y + (n.kind === 'lifeline' ? SEQUENCE.header : n.height) }
}

function overlap(doc: Diagram, a: DiagramNode, b: DiagramNode) {
  const p = box(doc, a),
    q = box(doc, b)
  return (
    Math.min(p.right, q.right) - Math.max(p.x, q.x) > 0.01 &&
    Math.min(p.bottom, q.bottom) - Math.max(p.y, q.y) > 0.01
  )
}

function moveNodes(doc: Diagram, op: Extract<LayoutOperation, { type: 'alignNodes' | 'nudgeNodes' }>) {
  const ids = new Set(op.ids)
  const nodes = doc.nodes.filter((n) => ids.has(n.id))
  if (nodes.length !== ids.size) throw Error('有一个待调整的图形已不存在。')
  const ancestorInSelection = (n: DiagramNode) => {
    let parent = n.parentId
    while (parent) {
      if (ids.has(parent)) return true
      parent = doc.nodes.find((node) => node.id === parent)?.parentId
    }
    return false
  }
  const indirectlyMoved = doc.nodes.filter(ancestorInSelection)
  if ([...nodes, ...indirectlyMoved].some((n) => n.locked))
    throw Error('布局调整涉及已锁定的图形，请缩小选区或先解锁。')
  const roots = nodes.filter((n) => !ancestorInSelection(n))
  if (roots.some((n) => n.kind === 'fragment')) throw Error('请选中片段内的消息，通过调整消息间距来留白。')
  if (op.type === 'alignNodes') {
    const distribute = op.mode.startsWith('distribute')
    if (roots.length < (distribute ? 3 : 2))
      throw Error(distribute ? '等距分布至少需要三个独立图形。' : '对齐至少需要两个独立图形。')
  }
  const before = clone(doc)
  if (op.type === 'alignNodes') alignNodes(doc, roots, op.mode)
  else
    for (const n of roots) {
      n.x += op.dx
      n.y += op.dy
    }
  const oldNodes = new Map(before.nodes.map((n) => [n.id, n]))
  for (const n of [...roots, ...indirectlyMoved]) {
    const original = oldNodes.get(n.id)!
    const initial = box(before, original),
      next = box(doc, n)
    if (next.x === initial.x && next.y === initial.y) continue
    if (n.kind === 'lifeline' && n.y !== original.y)
      throw Error('生命线只支持左右微移或水平等距分布。消息间距可单独调整。')
    if (isOutline(n)) continue
    const colliding = doc.nodes.find(
      (other) =>
        other.id !== n.id &&
        !isOutline(other) &&
        overlap(doc, n, other) &&
        !overlap(before, original, oldNodes.get(other.id)!),
    )
    if (colliding)
      throw Error(
        `调整会让「${n.label || n.kind}」和「${colliding.label || colliding.kind}」重叠，请缩短移动距离或缩小选区。`,
      )
  }
  translateInternalPaths(before, doc)
  rerouteMovedNestedLinks(before, doc)
}

export function applyLayoutOperation(doc: Diagram, op: LayoutOperation) {
  if (op.type === 'alignNodes' || op.type === 'nudgeNodes') {
    moveNodes(doc, op)
    return
  }
  const edge = doc.edges.find((e) => e.id === op.id)
  if (!edge) throw Error('找不到要调整的连线。')
  if (op.type === 'insertMessageGap') {
    insertSequenceGap(doc, edge.id, op.pixels)
    return
  }
  if (!edgeCaption(edge).trim()) throw Error('这条线没有可调整位置的文字。')
  if (op.percent !== undefined) edge.labelPosition.distance = op.percent / 100
  if (op.offset !== undefined) edge.labelPosition.offset = op.offset
}
