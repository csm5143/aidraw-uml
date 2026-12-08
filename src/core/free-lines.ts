import { absolutePosition, attachmentPoint } from './geometry'
import type { Diagram, DiagramEdge, Point, UmlRelationKind } from './model'

export type FreeLineStyle = NonNullable<DiagramEdge['lineStyle']>
export type FreeLinePreset = { name: string; routing: DiagramEdge['routing']; style: FreeLineStyle }
export type PaletteLine = FreeLinePreset | UmlRelationKind | 'erAuto'

export type LineDirection = 'forward' | 'both' | 'none'

export function directedLineStyle(direction: LineDirection, pattern: FreeLineStyle['pattern'] = 'solid'): FreeLineStyle {
  return {
    pattern,
    start: direction === 'both' ? 'open' : 'none',
    end: direction === 'none' ? 'none' : 'open',
  }
}

const solid: FreeLineStyle = { pattern: 'solid', start: 'none', end: 'none' }
export const freeLinePresets: FreeLinePreset[] = [
  { name: '直线', routing: 'straight', style: solid },
  { name: '单箭头', routing: 'straight', style: { ...solid, end: 'solid' } },
  { name: '双箭头', routing: 'straight', style: { ...solid, start: 'solid', end: 'solid' } },
  { name: '虚线', routing: 'straight', style: { ...solid, pattern: 'dashed' } },
  { name: '虚线箭头', routing: 'straight', style: { ...solid, pattern: 'dashed', end: 'open' } },
  { name: '点线', routing: 'straight', style: { ...solid, pattern: 'dotted' } },
  { name: '直角折线', routing: 'orthogonal', style: solid },
  { name: '直角箭头', routing: 'orthogonal', style: { ...solid, end: 'solid' } },
  { name: '曲线箭头', routing: 'curve', style: { ...solid, end: 'open' } },
]

export function freeLinePoints(doc: Diagram, edge: DiagramEdge): Point[] {
  const source = doc.nodes.find((n) => n.id === edge.source)
  const target = doc.nodes.find((n) => n.id === edge.target)
  const center = (n: NonNullable<typeof source>) => {
    const p = absolutePosition(n, doc.nodes)
    return { x: p.x + n.width / 2, y: p.y + n.height / 2 }
  }
  const start =
    edge.sourcePoint ??
    attachmentPoint(
      source!,
      edge.sourceAnchor,
      edge.vertices[0] ?? edge.targetPoint ?? center(target!),
      doc.nodes,
    )
  const end =
    edge.targetPoint ??
    attachmentPoint(
      target!,
      edge.targetAnchor,
      edge.vertices.at(-1) ?? edge.sourcePoint ?? center(source!),
      doc.nodes,
    )
  if (edge.routing === 'orthogonal' && !edge.vertices.length && start.x !== end.x && start.y !== end.y) {
    const x = (start.x + end.x) / 2
    return [start, { x, y: start.y }, { x, y: end.y }, end]
  }
  return [start, ...edge.vertices, end]
}
