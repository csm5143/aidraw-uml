import { crossesNode } from '../core/checks'
import { emptyDiagram, makeEdge, makeNode, validateDiagram, type DiagramNode } from '../core/model'
import { contentSize } from '../core/notation'
import { wrapLabel } from '../core/text'
import { inspectUml } from '../core/uml-checks'
import { routeOrthogonal } from '../core/orthogonal-layout'
import { validateStateSpec, type StateSpec } from './state-spec'
import type { Candidate } from './compile'

function levelsOf(spec: StateSpec) {
  const start = spec.states.find(({ kind }) => kind === 'stateInitial')!
  const next = new Map(spec.states.map(({ id }) => [id, [] as string[]]))
  for (const edge of spec.transitions) next.get(edge.source)!.push(edge.target)
  const levels = new Map([[start.id, 0]])
  const visited = [start.id]
  for (const id of visited) {
    for (const target of next.get(id)!) {
      if (levels.has(target)) continue
      levels.set(target, levels.get(id)! + 1)
      visited.push(target)
    }
  }
  const endLevel = 1 + Math.max(...levels.values())
  for (const node of spec.states) {
    if (node.kind !== 'stateFinal' || !levels.has(node.id)) continue
    const incoming = spec.transitions.filter(({ target }) => target === node.id)
    const predecessor = incoming.length === 1 ? levels.get(incoming[0].source) : undefined
    levels.set(node.id, predecessor === undefined ? endLevel : predecessor + 1)
  }
  return { levels, unreachableLevel: endLevel + 1 }
}

export function compileState(input: unknown, alignIncoming = false): Candidate {
  const spec = validateStateSpec(input)
  const doc = emptyDiagram('state')
  doc.title = spec.title
  const { levels, unreachableLevel } = levelsOf(spec)
  const nodes = new Map<string, DiagramNode>()
  const rows = new Map<number, DiagramNode[]>()
  for (const state of spec.states) {
    const n = makeNode(state.kind, { x: 0, y: 0 })
    if (state.kind === 'state') {
      n.label = state.name
      n.behavior = { entry: state.entry, do: state.do, exit: state.exit }
      const length = Math.max(
        ...[n.label, ...Object.values(n.behavior)]
          .flatMap((line) => line.split('\n'))
          .map((line) => line.length),
      )
      n.width = Math.max(174, Math.min(348, 12 * length + 42))
      const titleHeight = wrapLabel(n.label, n.width - 24, n.style.fontSize).length * 22
      n.height = Math.max(92, titleHeight + 36, contentSize(n).height)
    } else if (state.kind === 'choice') {
      n.label = state.name ?? ''
      n.width = Math.max(70, Math.ceil((n.label.length * n.style.fontSize + 12) / 0.6))
      n.height = Math.max(58, Math.ceil(n.width / 2.8))
    }
    nodes.set(state.id, n)
    const row = levels.get(state.id) ?? unreachableLevel
    if (!rows.has(row)) rows.set(row, [])
    rows.get(row)!.push(n)
    doc.nodes.push(n)
  }

  const gapX = 204,
    gapY = 126
  const cellWidth = Math.max(...doc.nodes.map((n) => n.width)) + gapX
  const bands = new Set<number>()
  const gutters = [56]
  const maxColumns = Math.min(3, Math.max(...Array.from(rows.values(), (row) => row.length)))
  const center = 128 + (cellWidth * maxColumns) / 2
  const placed = new Set<DiagramNode>()
  let y = 120
  for (const [, group] of [...rows].sort(([a], [b]) => a - b)) {
    const preferredX = (node: DiagramNode) => {
      const parents = spec.transitions.flatMap(({ source, target }) => {
        const from = nodes.get(source)!
        return nodes.get(target) === node && placed.has(from) ? [from.x + from.width / 2] : []
      })
      return parents.length ? parents.reduce((total, x) => total + x, 0) / parents.length : center
    }
    const level = alignIncoming ? group.toSorted((a, b) => preferredX(a) - preferredX(b)) : group
    for (let i = 0; i < level.length; i += maxColumns) {
      const row = level.slice(i, i + maxColumns)
      row.forEach((n, col) => {
        n.x = center + (col - (row.length - 1) / 2) * cellWidth - n.width / 2
        n.y = y
        placed.add(n)
      })
      for (let col = 0; col <= row.length; col++) bands.add(center + (col - row.length / 2) * cellWidth)
      y += Math.max(...row.map((n) => n.height)) + gapY
      gutters.push(y - gapY / 2)
    }
  }

  doc.edges = spec.transitions.map(({ source, target, trigger, guard, effect }) => ({
    ...makeEdge(nodes.get(source)!.id, nodes.get(target)!.id, 'transition'),
    ...(trigger ? { trigger } : {}),
    ...(guard ? { guard } : {}),
    ...(effect ? { effect } : {}),
  }))
  const { fallbacks, crowdedLabels } = routeOrthogonal(
    doc,
    [...bands].sort((a, b) => a - b),
    gutters,
  )
  const document = validateDiagram(doc)
  const warnings = [
    ...spec.assumptions.map((assumption) => `待确认：${assumption}`),
    ...inspectUml(document)
      .filter((issue) => issue.code !== 'flow.unreachable')
      .map(({ message }) => message),
  ]
  const unreachable = spec.states
    .filter((node) => !levels.has(node.id))
    .map((node) => ('name' in node && node.name ? node.name : node.id))
  if (unreachable.length) warnings.push(`从初始节点无法到达：${unreachable.join('、')}。`)
  if (fallbacks || document.edges.some((edge) => crossesNode(document, edge)))
    warnings.push('部分转移需要手动调整路径，请核对是否穿过其他状态。')
  if (crowdedLabels) warnings.push('部分转移标注空间不足，保存后可拖动调整。')
  return { document, warnings: [...new Set(warnings)] }
}
