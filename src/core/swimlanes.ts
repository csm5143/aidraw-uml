import { nodeDiagramType } from './uml'
import { isNestedContainer } from './containment'
import {
  clone,
  newId,
  translateInternalPaths,
  worldPosition,
  type Diagram,
  type DiagramNode,
  type Point,
} from './model'

export const SWIMLANE = { header: 80, padding: 16, minimumWidth: 180, minimumHeight: 240, maximumColumns: 8 }
export const isContainer = (n: Pick<DiagramNode, 'kind'>) =>
  n.kind === 'boundary' || n.kind === 'swimlaneGroup' || isNestedContainer(n.kind)
export function laneBounds(group: DiagramNode, laneId: string) {
  let x = 0
  for (const lane of group.lanes ?? []) {
    if (lane.id === laneId)
      return { x, width: lane.width, y: SWIMLANE.header, height: group.height - SWIMLANE.header }
    x += lane.width
  }
  throw Error('找不到所属泳道列')
}
export function laneMinimumWidth(doc: Diagram, group: DiagramNode, laneId: string) {
  const bounds = laneBounds(group, laneId)
  return Math.max(
    SWIMLANE.minimumWidth,
    ...doc.nodes
      .filter((n) => n.parentId === group.id && n.laneId === laneId)
      .map((n) => n.x - bounds.x + n.width + SWIMLANE.padding),
  )
}
export function groupMinimumHeight(doc: Diagram, group: DiagramNode) {
  return Math.max(
    SWIMLANE.minimumHeight,
    ...doc.nodes.filter((n) => n.parentId === group.id).map((n) => n.y + n.height + SWIMLANE.padding),
  )
}
export function fitsLane(node: DiagramNode, group: DiagramNode, laneId: string, p: Point) {
  const b = laneBounds(group, laneId),
    pad = SWIMLANE.padding
  return (
    p.x >= b.x + pad - 0.001 &&
    p.y >= SWIMLANE.header + pad - 0.001 &&
    p.x + node.width <= b.x + b.width - pad + 0.001 &&
    p.y + node.height <= group.height - pad + 0.001
  )
}
export function detachLaneNode(doc: Diagram, node: DiagramNode) {
  const p = worldPosition(node, doc.nodes)
  delete node.parentId
  delete node.laneId
  Object.assign(node, p)
}
export function validateSwimlanes(doc: Diagram) {
  if (doc.schemaVersion === 4 && doc.diagramType !== 'activity') throw Error('v4 当前仅用于活动图')
  const groups = doc.nodes.filter((n) => n.kind === 'swimlaneGroup')
  for (const n of doc.nodes) {
    if ((n.kind === 'swimlaneGroup') !== !!n.lanes) throw Error('泳道列数据与图元不匹配')
    if ((n.lanes || n.laneId) && doc.schemaVersion !== 4 && doc.schemaVersion !== 5)
      throw Error('泳道需要 v4 活动图格式')
    if (n.kind === 'swimlaneGroup') {
      if (n.parentId || n.laneId) throw Error('泳道组不支持嵌套')
      if (new Set(n.lanes!.map((l) => l.id)).size !== n.lanes!.length) throw Error('泳道列编号重复')
      if (Math.abs(n.width - n.lanes!.reduce((sum, l) => sum + l.width, 0)) > 0.001)
        throw Error('泳道总宽度必须等于各列之和')
      if (n.height < SWIMLANE.minimumHeight) throw Error('泳道高度不足')
    } else if (doc.diagramType === 'activity' || n.laneId) {
      if (nodeDiagramType(n.kind) !== 'activity' || !!n.parentId !== !!n.laneId)
        throw Error('泳道父级与列归属必须同时存在')
      if (n.parentId) {
        const g = groups.find((g) => g.id === n.parentId)
        if (!g || !fitsLane(n, g, n.laneId!, n)) throw Error('泳道需要完整容纳内部图形，请调整列宽或位置')
      }
    } else if (n.laneId) throw Error('此图种不支持泳道归属')
  }
  for (let i = 0; i < groups.length; i++)
    for (let j = i + 1; j < groups.length; j++) {
      const a = groups[i],
        b = groups[j]
      if (a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y)
        throw Error('泳道组不能重叠，请移动到空白处')
    }
}
export function changeLane(
  doc: Diagram,
  groupId: string,
  change: { add?: boolean; id?: string; name?: string; width?: number; shift?: number; remove?: boolean },
) {
  const before = clone(doc),
    g = doc.nodes.find((n) => n.id === groupId && n.lanes)
  if (!g) throw Error('找不到泳道组')
  const geometry = change.add || change.width !== undefined || change.shift !== undefined || change.remove
  if (g.locked && geometry) throw Error('请先解锁泳道组')
  const oldOffsets = new Map(g.lanes!.map((l) => [l.id, laneBounds(g, l.id).x]))
  const lane = g.lanes!.find((l) => l.id === change.id)
  if (change.add) {
    if (g.lanes!.length >= SWIMLANE.maximumColumns) throw Error('每组最多 8 列')
    g.lanes!.push({ id: newId(), name: '新责任方', width: 260 })
  } else {
    if (!lane) throw Error('找不到泳道列')
    if (change.name !== undefined) lane.name = change.name.trim()
    if (change.width !== undefined) {
      if (change.width < laneMinimumWidth(doc, g, lane.id)) throw Error('列宽不足以容纳已有图形')
      lane.width = change.width
    }
    if (change.shift !== undefined) {
      const index = g.lanes!.indexOf(lane),
        target = index + change.shift
      if (target < 0 || target >= g.lanes!.length) return
      ;[g.lanes![index], g.lanes![target]] = [g.lanes![target], g.lanes![index]]
    }
    if (change.remove) {
      if (g.lanes!.length === 1) throw Error('请保留至少一列，或删除泳道组并保留内容')
      for (const n of doc.nodes.filter((n) => n.parentId === g.id && n.laneId === lane.id))
        detachLaneNode(doc, n)
      g.lanes = g.lanes!.filter((l) => l.id !== lane.id)
    }
  }
  g.width = g.lanes!.reduce((sum, l) => sum + l.width, 0)
  for (const n of doc.nodes.filter((n) => n.parentId === g.id)) {
    const dx = laneBounds(g, n.laneId!).x - oldOffsets.get(n.laneId!)!
    if (dx && n.locked) throw Error('调整会移动锁定成员，请先解锁相关图形')
    n.x += dx
  }
  translateInternalPaths(before, doc)
}
export function assignLane(doc: Diagram, nodeId: string, groupId?: string, laneId?: string) {
  const n = doc.nodes.find((n) => n.id === nodeId)
  if (!n || n.kind === 'swimlaneGroup' || nodeDiagramType(n.kind) !== 'activity')
    throw Error('请选择活动节点')
  if (n.locked) throw Error('请先解锁图形')
  const before = clone(doc)
  if (!groupId) detachLaneNode(doc, n)
  else {
    const g = doc.nodes.find((n) => n.id === groupId && n.lanes)
    if (!g || !laneId) throw Error('请选择泳道列')
    const world = worldPosition(n, doc.nodes)
    const oldGroup = doc.nodes.find((g) => g.id === n.parentId)
    const offset = oldGroup && n.laneId ? n.x - laneBounds(oldGroup, n.laneId).x : SWIMLANE.padding
    n.x = laneBounds(g, laneId).x + offset
    n.y = oldGroup ? n.y : world.y - g.y
    if (n.y < SWIMLANE.header + SWIMLANE.padding) n.y = SWIMLANE.header + SWIMLANE.padding
    n.parentId = g.id
    n.laneId = laneId
    if (doc.diagramType === 'activity') doc.schemaVersion = 4
  }
  translateInternalPaths(before, doc)
}
// Called once at mouseup; X6 geometry is a preview, never a source of membership.
export function resolveLaneDrop(before: Diagram, doc: Diagram, ids: string[]) {
  if (doc.diagramType !== 'activity' && doc.diagramType !== 'free') return
  const moving = ids
    .map((id) => doc.nodes.find((n) => n.id === id))
    .filter(
      (n): n is DiagramNode =>
        !!n &&
        n.kind !== 'swimlaneGroup' &&
        nodeDiagramType(n.kind) === 'activity' &&
        !ids.includes(n.parentId ?? ''),
    )
  if (!moving.length) return
  const candidates = moving.map((n) => {
    const p = worldPosition(n, doc.nodes),
      center = { x: p.x + n.width / 2, y: p.y + n.height / 2 }
    const g = doc.nodes.find(
      (g) =>
        g.lanes &&
        center.x >= g.x &&
        center.x <= g.x + g.width &&
        center.y >= g.y &&
        center.y <= g.y + g.height,
    )
    const lane = g?.lanes!.find((l) => {
      const b = laneBounds(g, l.id)
      return center.x >= g.x + b.x && center.x < g.x + b.x + b.width
    })
    return { n, p, g, lane }
  })
  const changed = candidates.some(({ n, g, lane }) => n.parentId !== g?.id || n.laneId !== lane?.id)
  if (changed && moving.length > 1) {
    const old = new Set(
      moving.map((n) => {
        const was = before.nodes.find((a) => a.id === n.id)!
        return `${was.parentId ?? ''}/${was.laneId ?? ''}`
      }),
    )
    const targets = new Set(candidates.map((c) => `${c.g?.id ?? ''}/${c.lane?.id ?? ''}`))
    if (old.size > 1 || targets.size > 1) throw Error('请将同一泳道中的图形分批移动到同一目标列')
  }
  for (const { n, p, g, lane } of candidates) {
    if (g && (!lane || !fitsLane(n, g, lane.id, { x: p.x - g.x, y: p.y - g.y })))
      throw Error('目标泳道放不下图形，请调整列宽或位置')
    if (g && lane) {
      n.parentId = g.id
      n.laneId = lane.id
      n.x = p.x - g.x
      n.y = p.y - g.y
      if (doc.diagramType === 'activity') doc.schemaVersion = 4
    } else {
      delete n.parentId
      delete n.laneId
      Object.assign(n, p)
    }
  }
}
