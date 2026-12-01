import { isContainer } from '../core/swimlanes'
import { clone, validateDiagram, worldPosition, type Diagram } from '../core/model'
import { freeLinePoints } from '../core/free-lines'
export function selectionDocument(doc: Diagram, selection: string[]): Diagram {
  const ids = new Set(selection),
    nodes = new Set(doc.nodes.filter((n) => ids.has(n.id)).map((n) => n.id))
  let changed = true
  while (changed) {
    changed = false
    for (const n of doc.nodes)
      if (n.parentId && nodes.has(n.parentId) && !nodes.has(n.id)) {
        nodes.add(n.id)
        changed = true
      }
  }
  const hasBoundary = doc.nodes.some((n) => ids.has(n.id) && isContainer(n))
  const edges = doc.edges.filter(
    (e) => ids.has(e.id) || (hasBoundary && nodes.has(e.source) && nodes.has(e.target)),
  )
  if (edges.some((e) => e.kind !== 'freeLine' && (!nodes.has(e.source) || !nodes.has(e.target))))
    throw Error('选区包含连线时，请同时选中它的两个端点图形')
  if (!nodes.size && !edges.length) throw Error('请先选中要导出的图形或连线')
  if (doc.nodes.some((node) => node.port && nodes.has(node.id) && !nodes.has(node.parentId ?? '')))
    throw Error('请同时选中端口所属的边框再导出。')
  return validateDiagram({
    ...clone(doc),
    nodes: doc.nodes
      .filter((n) => nodes.has(n.id))
      .map((n) => {
        const copy = clone(n)
        if (copy.parentId && !nodes.has(copy.parentId)) {
          Object.assign(copy, worldPosition(n, doc.nodes))
          delete copy.parentId
          delete copy.laneId
        }
        return copy
      }),
    edges: edges.map((edge) => {
      const copy = clone(edge)
      if (edge.kind === 'freeLine') {
        const points = freeLinePoints(doc, edge)
        if (!nodes.has(edge.source))
          Object.assign(copy, { source: '', sourcePoint: points[0], sourceAnchor: { mode: 'auto' } })
        if (!nodes.has(edge.target))
          Object.assign(copy, { target: '', targetPoint: points.at(-1), targetAnchor: { mode: 'auto' } })
      }
      return copy
    }),
  })
}
