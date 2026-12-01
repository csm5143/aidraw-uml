import type { DiagramNode, Point } from './model'

export function absolutePosition(node: DiagramNode, nodes: DiagramNode[], seen = new Set<string>()): Point {
  if (seen.has(node.id)) throw new Error('图形不能循环嵌套')
  seen.add(node.id)
  if (!node.parentId) return { x: node.x, y: node.y }
  const parent = nodes.find((n) => n.id === node.parentId)
  if (!parent) throw new Error('找不到图形的父级节点')
  const p = absolutePosition(parent, nodes, seen)
  return { x: p.x + node.x, y: p.y + node.y }
}
