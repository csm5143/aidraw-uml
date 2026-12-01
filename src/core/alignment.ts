import { worldPosition, type Diagram, type DiagramNode } from './model'

export const alignmentModes = [
  'left',
  'center',
  'right',
  'top',
  'middle',
  'bottom',
  'distribute',
  'distributeX',
] as const
export type AlignmentMode = (typeof alignmentModes)[number]

export function alignNodes(doc: Diagram, nodes: DiagramNode[], mode: AlignmentMode) {
  const positions = nodes.map((node) => ({ node, ...worldPosition(node, doc.nodes) }))
  if (mode === 'distribute' || mode === 'distributeX') {
    const axis = mode === 'distributeX' ? 'x' : 'y'
    const size = axis === 'x' ? 'width' : 'height'
    const ordered = positions.toSorted((a, b) => a[axis] - b[axis])
    const first = ordered[0],
      last = ordered.at(-1)!
    const span = last[axis] + last.node[size] - first[axis]
    const gap = (span - ordered.reduce((sum, p) => sum + p.node[size], 0)) / (ordered.length - 1)
    if (gap < -0.001) throw Error('图形之间空间不足，请先拉开首尾图形再等距分布')
    let cursor = first[axis]
    for (const p of ordered) {
      p.node[axis] += cursor - p[axis]
      cursor += p.node[size] + Math.max(0, gap)
    }
    return
  }

  const axis = mode === 'left' || mode === 'center' || mode === 'right' ? 'x' : 'y'
  const size = axis === 'x' ? 'width' : 'height'
  const minimum = Math.min(...positions.map((p) => p[axis]))
  const maximum = Math.max(...positions.map((p) => p[axis] + p.node[size]))
  for (const p of positions) {
    const target =
      mode === 'left' || mode === 'top'
        ? minimum
        : mode === 'right' || mode === 'bottom'
          ? maximum - p.node[size]
          : (minimum + maximum - p.node[size]) / 2
    p.node[axis] += target - p[axis]
  }
}
