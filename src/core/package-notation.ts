import type { DiagramNode } from './model'
import { wrapLabel } from './text'

export const packageRelations = ['dependency', 'packageImport', 'packageAccess', 'packageMerge'] as const
export const PACKAGE_INSET = 18
export const packageTabWidth = (width: number) => Math.min(440, Math.floor(width * 0.76))
export const packageTabLabel = (node: { kind?: string; label?: string }) =>
  node.kind === 'profileFrame' ? `«profile» ${node.label ?? ''}` : (node.label ?? '')
export function packageTabHeight(
  node: Pick<DiagramNode, 'width'> & Partial<Pick<DiagramNode, 'kind' | 'label' | 'style'>>,
) {
  const font = node.style?.fontSize ?? 14
  const lines = wrapLabel(packageTabLabel(node), Math.max(20, packageTabWidth(node.width) - 18), font).length
  return Math.max(26, Math.ceil(lines * font * 1.4 + 8))
}
export const packageContentHeight = (node: DiagramNode) =>
  packageTabHeight(node) +
  Math.max(
    34,
    Math.ceil(
      wrapLabel(node.label, node.width - 24, node.style.fontSize).length * node.style.fontSize * 1.4 + 16,
    ),
  )

export function validatePackageMerges(
  nodes: { id: string; parentId?: string }[],
  edges: { kind: string; source: string; target: string }[],
) {
  const merges = edges.filter((edge) => edge.kind === 'packageMerge')
  if (!merges.length) return
  const parents = new Map(nodes.map((node) => [node.id, node.parentId]))
  const contains = (ancestor: string, child: string) => {
    const seen = new Set<string>()
    for (let id = parents.get(child); id && !seen.has(id); id = parents.get(id)) {
      if (id === ancestor) return true
      seen.add(id)
    }
    return false
  }
  const connections = new Map<string, string[]>()
  for (const { source, target } of merges) {
    if (contains(source, target) || contains(target, source)) throw Error('父包和子包之间不能使用 «merge»。')
    connections.set(source, [...(connections.get(source) ?? []), target])
  }
  const visited = new Set<string>()
  const visiting = new Set<string>()
  const visit = (id: string) => {
    if (visiting.has(id)) throw Error('包合并关系不能形成循环。')
    if (visited.has(id)) return
    visiting.add(id)
    for (const target of connections.get(id) ?? []) visit(target)
    visiting.delete(id)
    visited.add(id)
  }
  for (const id of connections.keys()) visit(id)
}
