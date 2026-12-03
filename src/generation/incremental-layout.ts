import { type Diagram, type DiagramNode, worldPosition } from '../core/model'
import { wrapLabel } from '../core/text'
import { dimensions } from './layout'
const intersects = (
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
  padding = 0,
) =>
  a.x < b.x + b.width + padding &&
  a.x + a.width + padding > b.x &&
  a.y < b.y + b.height + padding &&
  a.y + a.height + padding > b.y
export function placeNewNodes(base: Diagram, doc: Diagram, boundaryId: string | undefined, added: Set<string>) {
  if (boundaryId === undefined) {
    const retained = doc.nodes.filter(({ id }) => !added.has(id))
    let y = Math.max(60, ...retained.map((n) => n.y + n.height + 48))
    for (const node of doc.nodes.filter(({ id }) => added.has(id))) {
      const peers = retained.filter(({ kind }) => kind === node.kind)
      const x = peers.length ? Math.min(...peers.map((n) => n.x)) : node.kind === 'actor' ? 50 : 310
      Object.assign(node, dimensions(node.label, node.kind === 'actor'), { x, y })
      y += node.height + 48
    }
    return
  }
  const boundary = doc.nodes.find((n) => n.id === boundaryId)!,
    original = base.nodes.find((n) => n.id === boundaryId)!
  const oldCases = doc.nodes.filter((n) => n.kind === 'usecase' && !added.has(n.id)),
    cases = doc.nodes.filter((n) => n.kind === 'usecase' && added.has(n.id))
  const titleBottom = Math.max(
    64,
    24 +
      (wrapLabel(boundary.label, boundary.width - 20, boundary.style.fontSize).length *
        boundary.style.fontSize *
        1.35) /
        2 +
      24,
  )
  let x = 24,
    y = Math.max(titleBottom, ...oldCases.map((n) => n.y + n.height + 40)),
    rowHeight = 0
  for (const n of cases) {
    Object.assign(n, dimensions(n.label), { parentId: boundaryId })
    if (n.width > boundary.width - 48) throw Error('边界过窄，请先扩大系统边界后重新读取当前图')
    if (x + n.width > boundary.width - 24) {
      x = 24
      y += rowHeight + 40
      rowHeight = 0
    }
    Object.assign(n, { x, y })
    x += n.width + 40
    rowHeight = Math.max(rowHeight, n.height)
  }
  if (cases.length) {
    const required = Math.max(boundary.height, ...cases.map((n) => n.y + n.height + 24))
    if (required > boundary.height && boundary.locked)
      throw Error('新增用例需要增高边界，请先解锁并调整边界后重新读取')
    if (required > 12000) throw Error('新增区域超过图形尺寸上限，请减少新增内容')
    boundary.height = required
    if (
      doc.nodes.some(
        (n) => n.kind === 'actor' && !added.has(n.id) && intersects(boundary, n) && !intersects(original, n),
      )
    )
      throw Error('边界增高会覆盖原参与者，请先调整画布后重新读取')
  }
  let actorY = Math.max(
    boundary.y,
    ...doc.nodes.filter((n) => n.kind === 'actor' && !added.has(n.id)).map((n) => n.y + n.height + 40),
  )
  for (const n of doc.nodes.filter((n) => n.kind === 'actor' && added.has(n.id))) {
    Object.assign(n, dimensions(n.label, true))
    n.x = boundary.x - 64 - n.width
    n.y = actorY
    actorY += n.height + 40
  }
  for (const n of doc.nodes.filter((n) => added.has(n.id))) {
    const bounds = (a: DiagramNode) => ({ ...worldPosition(a, doc.nodes), width: a.width, height: a.height })
    if (
      doc.nodes.some(
        (other) => other.id !== n.id && other.id !== boundaryId && intersects(bounds(n), bounds(other), 16),
      )
    )
      throw Error('新增图形与已有内容冲突，请先调整画布后重新读取')
  }
}
