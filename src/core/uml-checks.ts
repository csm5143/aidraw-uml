import type { Diagram, Issue } from './model'
import { edgeCaption, edgeDiagramType, nodeDiagramType, umlDiagramTypes } from './uml'
import { wrapLabel } from './text'

export function inspectUml(doc: Diagram): Issue[] {
  if (doc.nodes.some((n) => n.kind === 'freehand' || n.kind === 'vectorPath'))
    doc = { ...doc, nodes: doc.nodes.filter((n) => n.kind !== 'freehand' && n.kind !== 'vectorPath') }
  if (doc.diagramType === 'free')
    return umlDiagramTypes.flatMap((diagramType) => {
      if (diagramType === 'component') {
        const edges = doc.edges.filter((edge) => edgeDiagramType(doc, edge) === 'component')
        const linked = new Set(edges.flatMap((edge) => [edge.source, edge.target]))
        const nodes = doc.nodes.filter((node) => node.kind === 'component' || linked.has(node.id))
        return inspectUml({ ...doc, diagramType, nodes, edges })
      }
      const nodes = doc.nodes.filter((node) => nodeDiagramType(node.kind) === diagramType)
      const ids = new Set(nodes.map((node) => node.id))
      const edges = doc.edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target))
      return inspectUml({ ...doc, diagramType, nodes, edges })
    })
  const issues: Issue[] = []
  const edges = doc.edges.filter((edge) => !edge.pendingRelation)
  const add = (code: string, ids: string[], message: string, severity: Issue['severity'] = 'warning') => {
    if (ids.length) issues.push({ code, ids, id: ids[0], severity, message })
  }
  const outgoing = (id: string) => edges.filter((e) => e.source === id)
  const incoming = (id: string) => edges.filter((e) => e.target === id)
  if (doc.diagramType === 'profile') {
    for (const node of doc.nodes) {
      if (node.kind !== 'profileStereotype') continue
      if (!node.parentId) add('profile.missing-package', [node.id], '构造型尚未放入轮廓包。')
      if (!outgoing(node.id).some((edge) => edge.kind === 'profileExtension'))
        add('profile.missing-extension', [node.id], '构造型尚未连接到所扩展的 UML 元类。')
    }
  }
  if (doc.diagramType === 'component') {
    const seen = new Map<string, string>()
    for (const edge of edges) {
      const key = JSON.stringify([edge.kind, edge.source, edge.target, edgeCaption(edge).trim()])
      const first = seen.get(key)
      if (first) add('component.duplicate-relation', [edge.id, first], '这两个图形之间有重复的组件关系。')
      else seen.set(key, edge.id)
    }
  }
  if (doc.diagramType === 'class') {
    for (const n of doc.nodes) {
      const c = n.classifier!
      const attrs = c.attributes.map((m) => m.name.trim())
      if (new Set(attrs).size !== attrs.length)
        add('class.duplicate-attribute', [n.id], `「${n.label}」有同名属性，请核对`)
      const ops = c.operations.map((m) =>
        JSON.stringify([m.name.trim(), (m.parameters ?? '').replace(/\s+/g, '')]),
      )
      if (new Set(ops).size !== ops.length)
        add('class.duplicate-operation', [n.id], `「${n.label}」有同名且参数文本相同的操作，请核对重载`)
    }
    for (const e of doc.edges) {
      for (const key of ['sourceMultiplicity', 'targetMultiplicity'] as const) {
        const text = e[key]?.trim()
        if (text && !/^(?:\*|\d+)(?:\.\.(?:\*|\d+))?$/.test(text))
          add(
            `class.${key}`,
            [e.id],
            '多重性不在常见格式中，请核对（如 0..1、1、0..*）；这只是辅助提示',
            'info',
          )
        else if (text?.includes('..')) {
          const [a, b] = text.split('..')
          if (a === '*' || (b !== '*' && Number(a) > Number(b)))
            add(`class.${key}.range`, [e.id], '多重性范围可能倒置，请核对')
        }
      }
    }
  }
  if (doc.diagramType === 'activity' || doc.diagramType === 'state') {
    const activity = doc.diagramType === 'activity',
      initial = doc.nodes.filter((n) => n.kind === (activity ? 'initial' : 'stateInitial'))
    if (!activity && initial.length > 1)
      add(
        'state.multiple-initial',
        initial.map((n) => n.id),
        '当前平面区域有多个初始节点，请核对区域划分',
      )
    for (const n of doc.nodes) {
      const ins = incoming(n.id),
        outs = outgoing(n.id)
      if (['initial', 'stateInitial'].includes(n.kind) && !outs.length)
        add('flow.initial-unused', [n.id], '初始节点尚未连接后续内容')
      if (['decision', 'fork'].includes(n.kind) && (ins.length !== 1 || outs.length < 2))
        add('flow.split-degree', [n.id], '当前分支节点通常需要一条进入和至少两条出去的控制线，请核对')
      if (n.kind === 'choice' && (!ins.length || outs.length < 2))
        add('flow.split-degree', [n.id], '选择节点需要至少一条入线和两条出线，请核对')
      if (['merge', 'join'].includes(n.kind) && (ins.length < 2 || outs.length !== 1))
        add('flow.merge-degree', [n.id], '当前合并/汇合节点通常需要至少两条进入和一条出去的控制线，请核对')
      if (['decision', 'choice'].includes(n.kind) && outs.some((e) => !e.guard?.trim()))
        add(
          'flow.missing-guard',
          [n.id, ...outs.filter((e) => !e.guard?.trim()).map((e) => e.id)],
          '有选择分支未写条件，请核对是否需要补充',
        )
      if (['stateInitial'].includes(n.kind) && outs.length > 1)
        add('state.initial-branch', [n.id, ...outs.map((e) => e.id)], '初始伪状态有多个出去的转移，请核对')
      if (
        ['merge', 'join', 'fork', 'decision', 'choice', 'activityFinal', 'flowFinal', 'stateFinal'].includes(
          n.kind,
        ) &&
        !ins.length &&
        !outs.length
      )
        add('flow.isolated-symbol', [n.id], '有孤立的控制或终止节点')
    }
    if (initial.length) {
      const reached = new Set(initial.map((n) => n.id)),
        queue = [...reached]
      const adj = new Map<string, string[]>()
      for (const e of edges) adj.set(e.source, [...(adj.get(e.source) ?? []), e.target])
      for (let i = 0; i < queue.length; i++)
        for (const id of adj.get(queue[i]) ?? [])
          if (!reached.has(id)) {
            reached.add(id)
            queue.push(id)
          }
      const unreachable = doc.nodes
        .filter((n) => n.kind !== 'swimlaneGroup' && !reached.has(n.id))
        .map((n) => n.id)
      add(
        'flow.unreachable',
        unreachable,
        `有 ${unreachable.length} 个节点未能从当前初始节点到达，请核对草图是否完整`,
        'info',
      )
    }
  }
  for (const g of doc.nodes.filter((n) => n.lanes)) {
    const names = g.lanes!.map((l) => l.name)
    if (new Set(names).size !== names.length)
      add('activity.duplicate-lane', [g.id], '泳道列存在同名责任方，请核对', 'info')
  }
  if (doc.diagramType === 'sequence') {
    const sorted = edges.toSorted((a, b) => a.messageY! - b.messageY! || a.id.localeCompare(b.id))
    for (let i = 1; i < sorted.length; i++) {
      const a = sorted[i - 1],
        b = sorted[i]
      const span = (e: typeof a) => {
        const xs = doc.nodes
          .filter((n) => n.id === e.source || n.id === e.target)
          .map((n) => n.x + n.width / 2)
        return [Math.min(...xs), Math.max(...xs) + (e.source === e.target ? 52 : 0)]
      }
      const x = span(a),
        y = span(b)
      if (
        b.messageY! - a.messageY! < 22 + (a.source === a.target ? 28 : 0) &&
        Math.max(x[0], y[0]) <= Math.min(x[1], y[1])
      )
        add('sequence.message-spacing', [a.id, b.id], '相邻消息或文字可能重叠，可拖动或留出一行空隙', 'info')
    }
    for (const n of doc.nodes) {
      const acts = n.activations?.toSorted((a, b) => a.start - b.start) ?? []
      if (acts.some((a, i) => i > 0 && a.start < Math.max(...acts.slice(0, i).map((a) => a.end))))
        add('sequence.activation-overlap', [n.id], '激活区存在重叠；当前不表达嵌套层级，请核对显示', 'info')
      if (n.fragment) {
        if (!n.fragment.guard.trim())
          add('sequence.fragment-guard', [n.id], '组合片段未写条件，请结合场景核对', 'info')
        if (['alt', 'par'].includes(n.fragment.operator) && !n.fragment.elseGuard.trim())
          add('sequence.fragment-second', [n.id], '组合片段第二分支条件为空，请核对', 'info')
      }
    }
  }
  for (const e of doc.edges)
    if (wrapLabel(edgeCaption(e), 260, 12).length > 2)
      add('drawing.long-edge-label', [e.id], '关系文字较长，请核对与相邻内容的间距', 'info')
  return issues
}
