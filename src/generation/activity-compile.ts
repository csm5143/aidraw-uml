import { crossesNode } from '../core/checks'
import { emptyDiagram, makeEdge, makeNode, newId, validateDiagram, type DiagramNode } from '../core/model'
import { SWIMLANE } from '../core/swimlanes'
import { wrapLabel } from '../core/text'
import { END, validateActivity } from './activity-spec'
import { guardWidth, routeActivity } from './activity-layout'
import type { Candidate } from './compile'

const START = '$start'
const COLUMN = 288

export function compileActivity(input: unknown, separateEndings = false): Candidate {
  const result = validateActivity(input)
  if (!result.spec) throw Error(result.problems[0]?.message ?? '流程结构不完整')
  const { spec } = result
  const d = emptyDiagram('activity')
  d.title = spec.title
  const group = spec.mode === 'lanes' ? makeNode('swimlaneGroup', { x: 40, y: 40 }) : undefined
  if (group) {
    d.schemaVersion = 4
    group.label = d.title
    group.lanes = spec.roles.map(({ id, name }) => {
      const labels = spec.steps.flatMap((step) =>
        step.kind === 'decision' && step.roleId === id
          ? step.branches.map(({ guard }) => guardWidth(guard))
          : [],
      )
      // Reserve room alongside a centered vertical branch while clearing the lane border.
      return { id: newId(), name, width: Math.max(COLUMN, ...labels.map((width) => 2 * (width + 16))) }
    })
    group.width = group.lanes.reduce((width, lane) => width + lane.width, 0)
    d.nodes.push(group)
  }
  const inputEdges = [
    { from: START, to: spec.steps[0].id },
    ...spec.steps.flatMap((step): { from: string; to: string; guard?: string; branch?: number }[] =>
      step.kind === 'action'
        ? [{ from: step.id, to: step.next }]
        : step.branches.map((b, branch) => ({ from: step.id, to: b.target, guard: b.guard, branch })),
    ),
  ] as { from: string; to: string; guard?: string; branch?: number }[]
  const endings = inputEdges.filter((e) => e.to === END)
  const localEndings = separateEndings && endings.length > 1
  if (localEndings) endings.forEach((edge, index) => (edge.to = `${END}:${index}`))
  const column = new Map<string, number>()
  const order = new Map(spec.steps.map((s, i) => [s.id, i]))
  const paired = new Set<string>()
  if (group)
    spec.steps.forEach((s) =>
      column.set(
        s.id,
        spec.roles.findIndex((r) => r.id === s.roleId),
      ),
    )
  for (const [i, s] of spec.steps.entries()) {
    if (s.kind !== 'decision') continue
    const [a, b] = s.branches.map((branch) => order.get(branch.target) ?? -1)
    if (a > i && b > i) {
      if (!group) {
        if (!column.has(s.branches[0].target)) column.set(s.branches[0].target, -1)
        if (!column.has(s.branches[1].target)) column.set(s.branches[1].target, 1)
      }
      const [earlier, later] = [a, b].sort((x, y) => x - y)
      if (
        later === earlier + 1 &&
        column.get(spec.steps[earlier].id) !== column.get(spec.steps[later].id) &&
        !inputEdges.some((edge) => edge.from === spec.steps[earlier].id && edge.to === spec.steps[later].id)
      )
        paired.add(spec.steps[earlier].id)
    }
  }
  column.set(START, column.get(spec.steps[0].id) ?? 0)
  for (const edge of endings) {
    if (!column.has(edge.to)) column.set(edge.to, localEndings || group ? (column.get(edge.from) ?? 0) : 0)
  }
  const origin = group ? 0 : 40 - Math.min(0, ...column.values()) * COLUMN
  const position = (node: DiagramNode, key: string, y: number) => {
    const col = column.get(key) ?? 0
    const lanes = group?.lanes
    const left = lanes ? lanes.slice(0, col).reduce((x, lane) => x + lane.width, 0) : col * COLUMN
    node.x = origin + left + ((lanes?.[col].width ?? COLUMN) - node.width) / 2
    node.y = y
    if (group) {
      node.parentId = group.id
      node.laneId = group.lanes![col].id
    }
    d.nodes.push(node)
  }
  const symbols = [
    { key: START, node: makeNode('initial', { x: 0, y: 0 }) },
    ...spec.steps.map((s) => {
      const node = makeNode(s.kind, { x: 0, y: 0 })
      node.label = s.label
      node.width = s.kind === 'action' ? 192 : 164
      if (s.kind === 'decision') {
        node.height = 94
        // Keep short Chinese questions together where the lane has room.
        while (node.width < 246 && wrapLabel(s.label, node.width * 0.6, node.style.fontSize).length > 1)
          node.width += 2
      } else
        node.height = Math.max(56, 18 + wrapLabel(s.label, node.width - 20, node.style.fontSize).length * 20)
      return { key: s.id, node }
    }),
  ]
  if (localEndings) {
    for (const { from, to } of endings) {
      const next = symbols.findIndex((s) => s.key === from) + 1
      symbols.splice(next, 0, { key: to, node: makeNode('activityFinal', { x: 0, y: 0 }) })
    }
    paired.clear()
  } else symbols.push({ key: END, node: makeNode('activityFinal', { x: 0, y: 0 }) })
  const nodes = new Map(symbols.map((s) => [s.key, s.node]))
  const merges = new Map<string, DiagramNode>()
  let y = group ? SWIMLANE.header + 32 : 40
  for (let i = 0; i < symbols.length; i++) {
    const batch = [symbols[i]]
    if (paired.has(symbols[i].key) && !paired.has(symbols[i + 1]?.key)) batch.push(symbols[++i])
    let bottom = y
    for (const { key, node } of batch) {
      let top = y
      if (inputEdges.filter((e) => e.to === key).length > 1) {
        const merge = makeNode('merge', { x: 0, y: 0 })
        merge.width = merge.height = 38
        position(merge, key, top)
        top += 72
        merges.set(key, merge)
      }
      position(node, key, top)
      bottom = Math.max(bottom, top + node.height)
    }
    y = bottom + 66
  }
  if (group) group.height = y - 26
  const branchSides = new Map<string, 'left' | 'right' | 'bottom'>()
  for (const { from, to, guard, branch } of inputEdges) {
    const a = nodes.get(from)!,
      b = merges.get(to) ?? nodes.get(to)!
    const e = makeEdge(a.id, b.id, 'controlFlow')
    if (guard !== undefined) {
      e.guard = guard
      const ax = a.x + a.width / 2,
        bx = b.x + b.width / 2
      branchSides.set(
        e.id,
        ax === bx ? (b.y > a.y ? 'bottom' : branch ? 'right' : 'left') : bx < ax ? 'left' : 'right',
      )
    }
    d.edges.push(e)
  }
  for (const [key, merge] of merges) d.edges.push(makeEdge(merge.id, nodes.get(key)!.id, 'controlFlow'))
  const route = routeActivity(d, branchSides)
  const document = validateDiagram(d)
  const warnings: string[] = []
  if (route.fallback || document.edges.some((e) => crossesNode(document, e)))
    warnings.push('部分连线可能穿过其他图形，保存后可调整折点。')
  if (route.labelCrowded || route.labelOutside) warnings.push('部分条件标注的空间较窄，保存后可拖动标注。')
  return { document, warnings }
}
