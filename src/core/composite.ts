import { z } from 'zod'
import type { Diagram, DiagramEdge, DiagramNode, NodeKind, Point, RelationKind } from './model'
import { absolutePosition } from './positions'

export const COMPOSITE_PORT_SIZE = 16
export const compositeKinds = ['compositeFrame', 'compositePart', 'compositePort'] as const
export const compositeConnectors = ['assemblyConnector', 'delegationConnector'] as const
export const compositeSides = ['left', 'right', 'top', 'bottom'] as const
export const compositePortSchema = z
  .object({
    side: z.enum(compositeSides),
    offset: z.number().min(0.1).max(0.9),
  })
  .strict()

export const isCompositeOwner = (kind: NodeKind) => kind === 'compositeFrame' || kind === 'compositePart'
export const isCompositeConnector = (kind: RelationKind) =>
  kind === 'assemblyConnector' || kind === 'delegationConnector'

export function compositePortPosition(port: NonNullable<DiagramNode['port']>, owner: DiagramNode) {
  const half = COMPOSITE_PORT_SIZE / 2
  return {
    x: (port.side === 'left' ? 0 : port.side === 'right' ? owner.width : owner.width * port.offset) - half,
    y: (port.side === 'top' ? 0 : port.side === 'bottom' ? owner.height : owner.height * port.offset) - half,
  }
}

export function syncCompositePorts(doc: Diagram) {
  for (const node of doc.nodes) {
    if (!node.port) continue
    const owner = doc.nodes.find((item) => item.id === node.parentId)
    if (owner && isCompositeOwner(owner.kind)) Object.assign(node, compositePortPosition(node.port, owner))
  }
}

export function placeCompositePort(doc: Diagram, node: DiagramNode, point: Point, preferred?: string) {
  const center = { x: point.x + node.width / 2, y: point.y + node.height / 2 }
  const candidates = doc.nodes
    .filter((owner) => isCompositeOwner(owner.kind))
    .flatMap((owner) => {
      if ((node.parentId || preferred) && owner.id !== (node.parentId || preferred)) return []
      const origin = absolutePosition(owner, doc.nodes)
      const x = center.x - origin.x,
        y = center.y - origin.y
      const nearby = doc.nodes.filter(
        (peer) => peer.id !== node.id && peer.parentId === owner.id && peer.port,
      )
      const sides = compositeSides.flatMap((side) => {
        const raw = side === 'left' || side === 'right' ? y / owner.height : x / owner.width
        const offset = Math.round(Math.min(0.9, Math.max(0.1, raw)) * 1000) / 1000
        return [offset, 0.2, 0.35, 0.5, 0.65, 0.8].flatMap((value) => {
          const port = { side, offset: value }
          const at = compositePortPosition(port, owner)
          if (nearby.some((peer) => portsOverlap(at, compositePortPosition(peer.port!, owner)))) return []
          return [
            { owner, port, distance: Math.hypot(x - at.x - node.width / 2, y - at.y - node.height / 2) },
          ]
        })
      })
      return sides.filter((candidate) => node.parentId || owner.id === preferred || candidate.distance < 64)
    })
    .sort((a, b) => a.distance - b.distance)
  if (!candidates.length) throw Error('请选中外框或部件，或把端口拖到它的边框附近。')
  const { owner, port } = candidates[0]
  node.parentId = owner.id
  node.port = port
  Object.assign(node, compositePortPosition(port, owner))
}

const portsOverlap = (a: Point, b: Point) =>
  Math.abs(a.x - b.x) < COMPOSITE_PORT_SIZE && Math.abs(a.y - b.y) < COMPOSITE_PORT_SIZE

export function canConnectComposite(doc: Diagram, edge: Pick<DiagramEdge, 'kind' | 'source' | 'target'>) {
  const describe = (id: string) => {
    const node = doc.nodes.find((item) => item.id === id)
    if (!node) return
    if (node.kind === 'compositePart') return { frame: node.parentId, part: node.id }
    if (node.kind !== 'compositePort') return
    const parent = doc.nodes.find((item) => item.id === node.parentId)
    if (parent?.kind === 'compositeFrame') return { frame: parent.id, part: undefined }
    if (parent?.kind === 'compositePart') return { frame: parent.parentId, part: parent.id }
  }
  const source = describe(edge.source),
    target = describe(edge.target)
  if (!source?.frame || source.frame !== target?.frame || edge.source === edge.target) return false
  return edge.kind === 'assemblyConnector'
    ? !!source.part && !!target.part && source.part !== target.part
    : !!source.part !== !!target.part
}

export function validateComposite(doc: Diagram) {
  if (
    doc.diagramType === 'composite' &&
    doc.nodes.filter((node) => node.kind === 'compositeFrame').length > 1
  )
    throw Error('一张组合结构图只展开一个外层组件。')
  const ports = new Map<string, Point[]>()
  for (const node of doc.nodes) {
    if (
      (node.kind === 'compositePort') !== !!node.port ||
      (node.kind === 'compositePart') !== (node.partType !== undefined)
    )
      throw Error('部件或端口数据与图元不匹配。')
    if (
      node.port &&
      (node.width !== COMPOSITE_PORT_SIZE || node.height !== COMPOSITE_PORT_SIZE || !node.parentId)
    )
      throw Error('端口须附着在外框或部件边框上。')
    if (node.port && node.parentId) {
      const peers = ports.get(node.parentId) ?? []
      if (peers.some((peer) => portsOverlap(peer, node))) throw Error('端口位置重叠，请拉开间距。')
      peers.push(node)
      ports.set(node.parentId, peers)
    }
  }
  const connectors = new Set<string>()
  for (const edge of doc.edges)
    if (isCompositeConnector(edge.kind)) {
      if (!canConnectComposite(doc, edge))
        throw Error(
          edge.kind === 'assemblyConnector'
            ? '组装连接需要同一外框内的两个不同部件。'
            : '委派连接需要同一外框的边界端口与内部部件。',
        )
      const key = JSON.stringify([edge.kind, [edge.source, edge.target].sort()])
      if (connectors.has(key)) throw Error('同一对端点之间已有这条连接。')
      connectors.add(key)
    }
}
