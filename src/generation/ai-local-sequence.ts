import { messageBottom, messageRange, openSequenceGap, SEQUENCE } from '../core/constraints'
import type { Diagram, DiagramEdge, DiagramNode } from '../core/model'
import { wrapLabel } from '../core/text'
import { isSequenceRelation, specialRoute } from '../core/uml'

export type SequenceBranch = { fragment: string; operand: 'first' | 'second' }
type Order = { reference: string; side: 'before' | 'after' }
type Position = { order?: Order; branch?: SequenceBranch | null; previous?: DiagramEdge }

const center = (node: DiagramNode) => node.x + node.width / 2
const split = (node: DiagramNode) => node.y + node.fragment!.divider
const bottom = (node: DiagramNode) => node.y + node.height
const hasSecond = (node: DiagramNode) => ['alt', 'par'].includes(node.fragment!.operator)
const frames = (doc: Diagram) => doc.nodes.filter((node) => node.fragment)

export function sequenceMessages(doc: Diagram) {
  return doc.edges
    .filter((edge) => isSequenceRelation(edge.kind) && edge.messageY !== undefined)
    .toSorted((a, b) => a.messageY! - b.messageY! || a.id.localeCompare(b.id))
}

export function sequenceBranches(doc: Diagram, edge: DiagramEdge) {
  if (edge.messageY === undefined || !isSequenceRelation(edge.kind)) return []
  const endpoints = doc.nodes.filter((node) => [edge.source, edge.target].includes(node.id))
  return frames(doc).flatMap((node) => {
    const y = edge.messageY!
    return y < node.y ||
      y >= bottom(node) ||
      endpoints.some((end) => center(end) < node.x || center(end) > node.x + node.width)
      ? []
      : [
          {
            fragment: node.id,
            operand: hasSecond(node) && y >= split(node) ? ('second' as const) : ('first' as const),
          },
        ]
  })
}

export function sequenceGuard(doc: Diagram, branch: SequenceBranch) {
  const fragment = doc.nodes.find(({ id }) => id === branch.fragment)?.fragment
  return branch.operand === 'second' ? fragment?.elseGuard : fragment?.guard
}

const sameBranch = (a: SequenceBranch, b: SequenceBranch) =>
  a.fragment === b.fragment && a.operand === b.operand
const sameScope = (a: SequenceBranch[], b: SequenceBranch[]) =>
  a.length === b.length && a.every((branch) => b.some((other) => sameBranch(branch, other)))

function operandBounds(node: DiagramNode, operand: SequenceBranch['operand']) {
  if (operand === 'second') {
    if (!hasSecond(node)) throw Error('该组合片段没有第二个分支。')
    const lines = wrapLabel(`[${node.fragment!.elseGuard}]`, node.width - 20, node.style.fontSize)
    return { start: split(node) + 22 + lines.length * 20, end: bottom(node) }
  }
  const lines = wrapLabel(`[${node.fragment!.guard}]`, node.width - 100, node.style.fontSize)
  return {
    start: node.y + Math.max(42, 26 + lines.length * 20),
    end: hasSecond(node) ? split(node) : bottom(node),
  }
}

function labelSize(edge: DiagramEdge) {
  const fontSize = edge.appearance?.fontSize ?? 12
  const lines = wrapLabel(edge.label ?? '', edge.labelWrapWidth ?? 260, fontSize)
  return {
    width: Math.max(...lines.map((line) => textWidth(line, fontSize))),
    height: fontSize + (lines.length - 1) * fontSize * 17 / 12,
  }
}

const textWidth = (text: string, size: number) =>
  Array.from(text).reduce((sum, char) => sum + (/^[\x00-\xff]$/.test(char) ? size * 0.58 : size), 0)

function alignSequenceCaption(doc: Diagram, edge: DiagramEdge) {
  if (!edge.label?.trim() || edge.source === edge.target) return
  const [start, end] = specialRoute(doc, edge)!
  const left = Math.min(start.x, end.x)
  const right = Math.max(start.x, end.x)
  const breaks = [
    left,
    ...doc.nodes
      .filter(
        (node) =>
          node.kind === 'lifeline' &&
          center(node) > left &&
          center(node) < right &&
          node.id !== edge.source &&
          node.id !== edge.target,
      )
      .map(center)
      .sort((a, b) => a - b),
    right,
  ]
  if (breaks.length === 2) return
  const target = start.x + (end.x - start.x) * edge.labelPosition.distance
  const clearance = labelSize(edge).width / 2 + 14
  const candidates = breaks.slice(1).flatMap((b, index) => {
    const lo = breaks[index] + clearance
    const hi = b - clearance
    return lo <= hi ? [Math.max(lo, Math.min(hi, target))] : []
  })
  const closest = candidates.toSorted((a, b) => Math.abs(a - target) - Math.abs(b - target))[0]
  if (closest !== undefined)
    edge.labelPosition = { ...edge.labelPosition, distance: (closest - start.x) / (end.x - start.x) }
}

export function sequenceCaptionConflicts(doc: Diagram) {
  const lifelines = doc.nodes.filter(({ kind }) => kind === 'lifeline')
  return sequenceMessages(doc)
    .filter((edge) => edge.label?.trim() && edge.source !== edge.target)
    .filter((edge) => {
      const [a, b] = specialRoute(doc, edge)!
      const x = a.x + (b.x - a.x) * edge.labelPosition.distance
      const y = edge.messageY! + Math.sign(b.x - a.x) * edge.labelPosition.offset
      const label = labelSize(edge)
      return lifelines.some(
        (node) =>
          node.id !== edge.source &&
          node.id !== edge.target &&
          Math.abs(center(node) - x) < label.width / 2 + 3 &&
          y + label.height / 2 > node.y + SEQUENCE.header &&
          y - label.height / 2 < bottom(node),
      )
    })
    .map(({ id, label }) => ({ id, label: label! }))
}

export function positionSequenceMessage(
  doc: Diagram,
  edge: DiagramEdge,
  { order, branch, previous }: Position,
) {
  const others = sequenceMessages(doc).filter(({ id }) => id !== edge.id)
  const scopes = new Map(others.map((other) => [other.id, sequenceBranches(doc, other)]))
  const oldScope = previous ? sequenceBranches(doc, previous) : []
  const reference = order ? others.find(({ id }) => id === order.reference) : undefined
  if (order && !reference) throw Error('参考消息不存在，或与要移动的消息相同。')
  const referenceScope = reference && scopes.get(reference.id)!
  const target = branch && frames(doc).find(({ id }) => id === branch.fragment)
  if (branch && !target) throw Error('指定的组合片段不存在。')
  if (
    referenceScope &&
    branch !== undefined &&
    (branch ? !referenceScope.some((item) => sameBranch(item, branch)) : referenceScope.length > 0)
  )
    throw Error('参考消息不在指定分支内，请核对分支条件。')
  const scope = referenceScope ?? (branch === undefined ? oldScope : branch ? [branch] : [])
  if (previous && branch === undefined && !sameScope(oldScope, scope))
    throw Error('此次移动会跨越组合片段或分支，请先确认目标分支。')

  const { min } = messageRange(doc, edge)
  const source = doc.nodes.find(({ id }) => id === edge.source)!
  const destination = doc.nodes.find(({ id }) => id === edge.target)!
  const self = source === destination
  const label = labelSize(edge)
  if (
    !previous ||
    previous.label !== edge.label ||
    previous.source !== edge.source ||
    previous.target !== edge.target
  )
    edge.labelPosition = {
      distance: previous?.labelPosition.distance ?? 0.5,
      offset: self
        ? -(label.width / 2 + 13)
        : (center(source) > center(destination) ? 1 : -1) *
          (previous && previous.label === edge.label && previous.source !== previous.target
            ? Math.abs(previous.labelPosition.offset) : label.height / 2 + 9),
    }

  let lower = min
  let upper = Infinity
  const anchorY = reference?.messageY ?? (branch === undefined ? previous?.messageY : undefined)
  for (const node of frames(doc)) {
    const operand = scope.find(({ fragment }) => fragment === node.id)?.operand
    if (operand) {
      const left = [source, destination].toSorted((a, b) => center(a) - center(b))[0]
      let x = left.x >= node.x ? node.x : left.x - 26
      const guardWidth = textWidth(`[${node.fragment!.guard}]`, node.style.fontSize)
      if (x < node.x && guardWidth <= 180) x = Math.min(x, center(left) - 88 - guardWidth - 12)
      const right = Math.max(
        node.x + node.width,
        source.x + source.width,
        destination.x + destination.width,
        self ? center(source) + 52 + label.width + 26 : 0,
      )
      if (x !== node.x || right !== node.x + node.width) {
        if (node.locked) throw Error('需要扩展锁定的组合片段，请先解锁。')
        node.width = right - x
        node.x = x
      }
      const { start, end } = operandBounds(node, operand)
      lower = Math.max(lower, start + label.height + 18)
      upper = Math.min(upper, end)
    } else if (anchorY !== undefined) {
      // Keep the slot on the reference's side of any frame or divider it passes.
      if ([source, destination].some((node) => center(node) < node.x || center(node) > node.x + node.width))
        continue
      if (anchorY < node.y) upper = Math.min(upper, node.y)
      else if (anchorY >= bottom(node)) lower = Math.max(lower, bottom(node) + label.height + 18)
      else throw Error('消息位置与组合片段范围不明确，请核对分支与生命线。')
    } else if (!branch) lower = Math.max(lower, bottom(node) + label.height + 18)
  }

  const slot = reference
    ? others.indexOf(reference) + Number(order!.side === 'after')
    : others.findIndex((other) => other.messageY! >= (anchorY ?? upper))
  const index = slot < 0 ? others.length : slot
  const before = others[index - 1]
  const after = others[index]
  const clearance = (next: DiagramEdge) => Math.max(24, labelSize(next).height / 2 +
    (next.source === next.target ? 0 : Math.abs(next.labelPosition.offset)) + 4)
  if (before) lower = Math.max(lower, messageBottom(before) + clearance(edge))
  const loop = self ? SEQUENCE.selfHeight : 0
  const nextY = after?.messageY ?? Infinity
  const frameClearance = 6
  const high = Math.min(upper - loop - frameClearance, nextY - loop - (after ? clearance(after) : 0))
  edge.messageY =
    previous?.messageY !== undefined && previous.messageY >= lower && previous.messageY <= high
      ? previous.messageY
      : Math.ceil(lower)
  if (edge.messageY > high) {
    const cut = Math.min(nextY, upper)
    const latestBottom = edge.messageY + loop
    const gap = Math.max(after ? latestBottom + clearance(after) - nextY : 0, latestBottom + frameClearance - upper)
    openSequenceGap(doc, cut, Math.ceil(gap), edge.id)
  }
  extendSequenceLifelines(doc, [edge])
  alignSequenceCaption(doc, edge)
  if (
    !sameScope(sequenceBranches(doc, edge), scope) ||
    others.some((other) => !sameScope(sequenceBranches(doc, other), scopes.get(other.id)!))
  )
    throw Error('改动会改变其他分支的范围，或消息无法完整放入目标分支。请明确分支和生命线。')
}

export function extendSequenceLifelines(doc: Diagram, messages: DiagramEdge[]) {
  for (const node of doc.nodes.filter(({ kind }) => kind === 'lifeline')) {
    const end = Math.max(
      bottom(node),
      ...messages
        .filter((edge) => [edge.source, edge.target].includes(node.id))
        .map(messageBottom)
        .map((y) => y + SEQUENCE.margin),
    )
    if (end === bottom(node)) continue
    if (node.locked) throw Error('需要延长锁定的生命线，请先解锁。')
    if (end - node.y > SEQUENCE.maximumHeight) throw Error('时序图超出高度上限，请拆分场景。')
    node.height = end - node.y
  }
}
