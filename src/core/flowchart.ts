import type { Diagram, Issue, NodeKind } from './model'

export const flowchartNames = [
  '普通流程图',
  '一般流程图',
  '标准流程图',
  '业务流程图',
  '工作流程图',
  '程序流程图',
  '流程图',
] as const
export const flowchartShapeKinds = [
  'flowStart',
  'rectangle',
  'flowDiamond',
  'flowData',
  'flowEnd',
  'manualInput',
  'trapezoid',
  'preparation',
  'subprocess',
  'document',
  'database',
  'delay',
  'flowConnector',
  'offPage',
] as const satisfies readonly NodeKind[]

export const isFlowchartShape = (kind: NodeKind) =>
  (flowchartShapeKinds as readonly NodeKind[]).includes(kind)

export function canConnectFlowchart(source: NodeKind, target: NodeKind, self: boolean) {
  return (
    !self &&
    source !== 'flowEnd' &&
    target !== 'flowStart' &&
    isFlowchartShape(source) &&
    isFlowchartShape(target)
  )
}

type FlowchartGraph = {
  nodes: ReadonlyArray<Pick<Diagram['nodes'][number], 'id' | 'kind' | 'label'>>
  edges: ReadonlyArray<
    Pick<Diagram['edges'][number], 'source' | 'target' | 'kind' | 'label' | 'pendingRelation'>
  >
}

export function inspectFlowchart(doc: FlowchartGraph): Issue[] {
  const shapes = doc.nodes.filter(({ kind }) => isFlowchartShape(kind))
  if (!shapes.length) return []
  const flow = doc.edges.filter(({ kind, pendingRelation }) => kind === 'flowArrow' && !pendingRelation)
  const outgoing = new Map(shapes.map(({ id }) => [id, [] as typeof flow]))
  const incoming = new Map(shapes.map(({ id }) => [id, [] as typeof flow]))
  for (const edge of flow) {
    outgoing.get(edge.source)?.push(edge)
    incoming.get(edge.target)?.push(edge)
  }
  const issues: Issue[] = []
  const add = (code: string, id: string, message: string) =>
    issues.push({ code: 'flowchart.' + code, id, ids: [id], severity: 'warning', message })
  const isConnector = (kind: NodeKind) => kind === 'flowConnector' || kind === 'offPage'
  const entry = shapes.filter(
    ({ id, kind }) =>
      kind === 'flowStart' || (isConnector(kind) && !incoming.get(id)!.length && outgoing.get(id)!.length),
  )
  const exit = shapes.filter(
    ({ id, kind }) =>
      kind === 'flowEnd' || (isConnector(kind) && !outgoing.get(id)!.length && incoming.get(id)!.length),
  )
  if (!entry.length) add('no-start', shapes[0].id, '流程需有开始节点或接入点。')
  if (!exit.length) add('no-end', shapes.at(-1)!.id, '流程需有结束节点或续接点。')
  const walk = (roots: string[], toward: 'source' | 'target') => {
    const seen = new Set(roots)
    for (const id of seen)
      for (const edge of (toward === 'target' ? outgoing : incoming).get(id) ?? []) seen.add(edge[toward])
    return seen
  }
  const reached = walk(
    entry.map(({ id }) => id),
    'target',
  )
  const exits = walk(
    exit.map(({ id }) => id),
    'source',
  )
  for (const { id, kind, label } of shapes) {
    const next = outgoing.get(id)!
    if (entry.length && !reached.has(id)) {
      add('unreachable', id, `「${label}」不能从任何开始节点到达。`)
      continue
    }
    if (kind === 'flowDiamond') {
      if (next.length < 2) add('decision-branches', id, `「${label}」至少需要两个分支。`)
      else {
        const labels = next.map(({ label }) => label?.trim().toLowerCase() ?? '')
        if (labels.some((name) => !name) || new Set(labels).size !== labels.length)
          add('branch-labels', id, `「${label}」的分支条件需要有文字且互不重复。`)
      }
    } else if (next.length > 1) {
      add('multiple-exits', id, `「${label}」存在多个去向，请用判断图形标明分支条件。`)
    }
    if (exit.length && reached.has(id) && !exits.has(id))
      add('no-exit', id, `「${label}」之后没有可达的结束节点或续接点。`)
  }
  return issues
}
