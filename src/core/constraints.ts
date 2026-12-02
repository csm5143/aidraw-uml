import type { Diagram, DiagramEdge, DiagramNode } from './model'

export const SEQUENCE = { header: 72, margin: 12, selfHeight: 28, gap: 48, maximumHeight: 12000 }
export function messageBottom(edge: Pick<DiagramEdge, 'source' | 'target' | 'messageY'>) {
  return (edge.messageY ?? 100) + (edge.source === edge.target ? SEQUENCE.selfHeight : 0)
}
export function messageRange(doc: Diagram, edge: Pick<DiagramEdge, 'source' | 'target'>) {
  const a = doc.nodes.find((n) => n.id === edge.source),
    b = doc.nodes.find((n) => n.id === edge.target)
  if (!a || !b || a.kind !== 'lifeline' || b.kind !== 'lifeline') throw Error('消息端点必须是现有生命线')
  return {
    min: Math.max(a.y, b.y) + SEQUENCE.header,
    max:
      Math.min(a.y + a.height, b.y + b.height) - SEQUENCE.margin - (a.id === b.id ? SEQUENCE.selfHeight : 0),
  }
}
export function activationRange(node: DiagramNode) {
  return { min: 60, max: Math.min(node.height - SEQUENCE.margin, 11980), maximumStart: 11000, minimumEnd: 80 }
}
export function dividerRange(node: DiagramNode) {
  return { min: 60, max: Math.min(11000, node.height - 32) }
}
export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

export function insertSequenceGap(doc: Diagram, edgeId: string, gap = SEQUENCE.gap) {
  const selected = doc.edges.find((e) => e.id === edgeId)
  if (selected?.messageY === undefined || !Number.isFinite(gap) || gap <= 0)
    throw Error('请选择消息并提供有效间隔')
  openSequenceGap(doc, messageBottom(selected), gap, selected.id, false)
}

export function openSequenceGap(doc: Diagram, cut: number, gap: number, exclude: string, inclusive = true) {
  const messages = doc.edges.filter((e) => e.messageY !== undefined && e.id !== exclude)
  const shifts = (y: number) => y > cut || (inclusive && y === cut)
  if (messages.some((e) => e.source === e.target && !shifts(e.messageY!) && messageBottom(e) > cut))
    throw Error('切线经过另一个自调用，请选择其后的消息')
  for (const n of doc.nodes) {
    if (n.activations)
      for (const a of n.activations) {
        const start = n.y + a.start,
          end = n.y + a.end
        if (shifts(end) || start >= cut) {
          if (n.locked) throw Error('空隙涉及锁定的激活区，请先解锁生命线')
          if (start >= cut) a.start += gap
          a.end += gap
        }
      }
    if (n.fragment && shifts(n.y + n.height)) {
      if (n.locked) throw Error('空隙涉及锁定片段，请先解锁')
      if (n.y >= cut) n.y += gap
      else {
        if (!inclusive && cut < n.y + 40) throw Error('切线经过片段标题，请选择内容区中的消息')
        n.height += gap
        if (n.y + n.fragment.divider >= cut) n.fragment.divider += gap
      }
    }
  }
  for (const e of messages) if (shifts(e.messageY!)) e.messageY! += gap
  for (const n of doc.nodes.filter((n) => n.kind === 'lifeline')) {
    const bottom = Math.max(
      n.y + n.height,
      ...messages
        .filter((e) => e.source === n.id || e.target === n.id)
        .map((e) => e.messageY! + SEQUENCE.margin + (e.source === e.target ? SEQUENCE.selfHeight : 0)),
      ...(n.activations ?? []).map((a) => n.y + a.end + SEQUENCE.margin),
    )
    if (bottom > n.y + n.height) {
      if (n.locked) throw Error('需要延长锁定的生命线，请先解锁')
      n.height = bottom - n.y
    }
  }
}
