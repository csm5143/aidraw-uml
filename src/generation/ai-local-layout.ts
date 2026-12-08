import { z } from 'zod'
import { alignmentModes, alignNodes } from '../core/alignment'
import { insertSequenceGap, SEQUENCE } from '../core/constraints'
import { clone, translateInternalPaths, worldPosition, type Diagram, type DiagramNode } from '../core/model'
import { fitsLane, isContainer, laneBounds, SWIMLANE } from '../core/swimlanes'
import { edgeCaption } from '../core/uml'
import { rerouteMovedNestedLinks } from '../core/nested-routing'
import { routeSpacing } from '../core/route-spacing'
import { activityDecisionSize } from '../core/text'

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

export function placeInsertedLaneSteps(
  before: Diagram,
  doc: Diagram,
  positioned: ReadonlySet<string>,
  assignedLanes: ReadonlySet<string>,
) {
  const existing = new Set(before.nodes.map(({ id }) => id))
  const flows = doc.edges.filter(({ kind }) => kind === 'controlFlow')
  // Place the new decision before positioning the action on its side branch.
  const inserted = doc.nodes.filter(node => !existing.has(node.id) && !positioned.has(node.id))
  for (const node of inserted.toSorted((a, b) => Number(b.kind === 'decision') - Number(a.kind === 'decision'))) {
    if (node.kind !== 'action' && node.kind !== 'decision') continue
    const incoming = flows.filter(({ target }) => target === node.id)
    const outgoing = flows.filter(({ source }) => source === node.id)
    if (incoming.length !== 1 || (node.kind === 'action' && outgoing.length !== 1)) continue
    const [{ source }] = incoming
    const replaced = before.edges.filter(
      (edge) =>
        edge.kind === 'controlFlow' &&
        edge.source === source &&
        outgoing.some(({ target }) => target === edge.target) &&
        !flows.some((flow) => flow.source === source && flow.target === edge.target),
    )
    const a = doc.nodes.find(({ id }) => id === source)
    const sideBranch = node.kind === 'action' && a?.kind === 'decision' && !existing.has(a.id) &&
      existing.has(outgoing[0].target)
    const target = replaced.length === 1 ? replaced[0].target : sideBranch ? outgoing[0].target : undefined
    if (!target) continue
    const b = doc.nodes.find(({ id }) => id === target)
    const group = doc.nodes.find(({ id, lanes }) => id === a?.parentId && lanes)
    if (!group || !a || !b || b.parentId !== group.id) continue
    const sameLane = a.laneId && a.laneId === b.laneId ? a.laneId : undefined
    const referencedLane = node.parentId === group.id ? node.laneId : undefined
    // An addNode reference locates the edit. Only moveToLane explicitly assigns ownership.
    const laneId = assignedLanes.has(node.id)
      ? referencedLane
      : node.kind === 'decision'
        ? (sameLane ?? referencedLane ?? a.laneId)
        : (referencedLane ?? sameLane)
    if (!laneId) continue
    const lane = laneBounds(group, laneId)
    const step = { ...node, parentId: group.id, laneId }
    if (step.kind === 'decision')
      Object.assign(step, activityDecisionSize(step, lane.width - 2 * SWIMLANE.padding))
    if (
      node.kind === 'decision' &&
      a.laneId === laneId &&
      b.laneId === laneId &&
      (b.kind === 'activityFinal' || b.kind === 'flowFinal') &&
      flows.filter((edge) => edge.target === b.id).length === 1 &&
      !positioned.has(b.id) &&
      !positioned.has(group.id) &&
      !b.locked &&
      !group.locked
    ) {
      const x = a.x + (a.width - step.width) / 2
      const y = a.y + a.height + 2 * routeSpacing
      const endY = Math.max(b.y, y + step.height + 2 * routeSpacing)
      const height = Math.max(
        group.height,
        endY + b.height + Math.max(SWIMLANE.padding, group.height - b.y - b.height),
      )
      const nextGroup = { ...group, height }
      const neighbors = doc.nodes.filter(
        (other) => other !== node && other !== b && other.parentId === group.id,
      )
      const candidate = { ...step, x, y }
      const end = { ...b, y: endY }
      const growsIntoNeighbor =
        height > group.height &&
        doc.nodes.some(
          (other) =>
            !other.parentId &&
            other !== group &&
            other.x < group.x + group.width &&
            other.x + other.width > group.x &&
            other.y < group.y + height &&
            other.y + other.height > group.y + group.height,
        )
      if (
        !growsIntoNeighbor &&
        fitsLane(step, nextGroup, laneId, candidate) &&
        fitsLane(b, nextGroup, laneId, end) &&
        neighbors.every((other) => !overlap(doc, other, candidate) && !overlap(doc, other, end))
      ) {
        Object.assign(node, candidate)
        b.y = endY
        group.height = height
        continue
      }
    }
    const sameAsSource = a.laneId === laneId,
      sameAsTarget = b.laneId === laneId
    const centerY = (step: DiagramNode) => step.y + step.height / 2
    const left = lane.x + SWIMLANE.padding
    const right = lane.x + lane.width - SWIMLANE.padding - step.width
    const aligned = sameAsTarget ? b : sameAsSource ? a : undefined
    const x = Math.max(
      left,
      Math.min(
        right,
        aligned ? aligned.x + (aligned.width - step.width) / 2 : lane.x + (lane.width - step.width) / 2,
      ),
    )
    const down = centerY(a) <= centerY(b)
    const [upper, lower] = down ? [a, b] : [b, a]
    const minY =
      upper.laneId === laneId ? upper.y + upper.height + routeSpacing : centerY(upper) - step.height / 2
    const maxY =
      lower.laneId === laneId ? lower.y - routeSpacing - step.height : centerY(lower) - step.height / 2
    const preferred =
      (sameAsSource === sameAsTarget ? (centerY(a) + centerY(b)) / 2 : centerY(sameAsTarget ? a : b)) -
      step.height / 2
    const clamp = (y: number) => Math.max(minY, Math.min(maxY, y))
    const obstacles = doc.nodes.filter(
      (other) =>
        other !== node &&
        other.parentId === group.id &&
        x < other.x + other.width + routeSpacing &&
        x + step.width + routeSpacing > other.x,
    )
    const rows = [
      clamp(preferred),
      minY,
      maxY,
      ...obstacles.flatMap((other) => [
        other.y - step.height - routeSpacing,
        other.y + other.height + routeSpacing,
      ]),
    ]
    const y = rows
      .sort((p, q) => Math.abs(p - preferred) - Math.abs(q - preferred))
      .find(
        (row) =>
          row >= minY &&
          row <= maxY &&
          fitsLane(step, group, laneId, { x, y: row }) &&
          obstacles.every(
            (other) =>
              row >= other.y + other.height + routeSpacing || row + step.height + routeSpacing <= other.y,
          ),
      )
    if (y !== undefined) Object.assign(node, step, { x, y })
  }
}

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
