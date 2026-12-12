import { schematicShapeKinds, commonShapeKinds, isCommonAnnotation, isCommonShape, isGroupingFrame } from './common-shapes'
import { messageRange, activationRange, dividerRange } from './constraints'
import { flowchartShapeKinds, canConnectFlowchart } from './flowchart'
import { contentSize } from './notation'
import { deploymentKinds, isDeploymentKind, isDeploymentTarget } from './deployment'
import { packageRelations, validatePackageMerges } from './package-notation'
import { communicationCaption, validateCommunicationEdges } from './communication'
import { compositeKinds, compositeConnectors, validateComposite } from './composite'
import { profileKinds, validateProfile } from './profile'
import { canConnectEr, erKinds, erRelations, inferErRelation, isErRelation, validateErDocument } from './er'
import { canConnectDfd, dfdKinds } from './dfd'
import type {
  Diagram,
  DiagramNode,
  DiagramEdge,
  DiagramType,
  UmlDiagramType,
  NodeKind,
  RelationKind,
  RelationTool,
  UmlRelationKind,
  Point,
} from './model'
const umlDefinitions: Record<UmlDiagramType, { name: string; nodes: NodeKind[]; relations: RelationKind[] }> =
  {
    usecase: {
      name: '用例图',
      nodes: ['actor', 'usecase', 'boundary'],
      relations: ['association', 'include', 'extend', 'generalization'],
    },
    class: {
      name: '类图',
      nodes: ['class', 'interface'],
      relations: ['association', 'dependency', 'generalization', 'realization', 'aggregation', 'composition'],
    },
    object: { name: '对象图', nodes: ['objectInstance'], relations: ['objectLink'] },
    communication: { name: '通信图', nodes: ['actor', 'communicationParticipant'], relations: ['communicationLink'] },
    activity: {
      name: '活动图',
      nodes: [
        'action',
        'activityObject',
        'initial',
        'decision',
        'merge',
        'fork',
        'join',
        'activityFinal',
        'flowFinal',
        'swimlaneGroup',
      ],
      relations: ['controlFlow', 'objectFlow'],
    },
    flowchart: { name: '普通流程图', nodes: [...flowchartShapeKinds], relations: ['flowArrow'] },
    state: {
      name: '状态图',
      nodes: ['state', 'stateInitial', 'stateFinal', 'choice'],
      relations: ['transition'],
    },
    sequence: { name: '时序图', nodes: ['lifeline', 'fragment'], relations: ['sync', 'async', 'reply'] },
    component: {
      name: '组件图',
      nodes: ['component', 'interface', 'groupFrame', 'titledFrame'],
      relations: ['dependency', 'realization', 'usage'],
    },
    composite: { name: '组合结构图', nodes: [...compositeKinds], relations: [...compositeConnectors] },
    deployment: { name: '部署图', nodes: [...deploymentKinds], relations: ['communicationPath', 'deploy'] },
    package: { name: '包图', nodes: ['package'], relations: [...packageRelations] },
    profile: { name: '轮廓图', nodes: [...profileKinds], relations: ['profileExtension'] },
    er: { name: 'E-R 图', nodes: [...erKinds], relations: [...erRelations] },
    dfd: { name: '数据流图', nodes: [...dfdKinds], relations: ['dfdFlow'] },
    functionTree: { name: '功能结构图', nodes: ['functionRoot', 'functionModule'], relations: ['freeLine'] },
    architecture: { name: '系统架构图', nodes: ['architectureLayer', 'architectureBox'], relations: ['freeLine'] },
    schematic: { name: '通用示意图', nodes: [...schematicShapeKinds, 'titledFrame', 'groupFrame'], relations: ['freeLine'] },
  }
export const umlDiagramTypes = Object.keys(umlDefinitions) as UmlDiagramType[]
export const annotationKinds: NodeKind[] = ['text', 'textbox']
export const isTextAnnotation = (kind: NodeKind) =>
  kind === 'umlNote' || annotationKinds.includes(kind) || isCommonAnnotation(kind)
export const diagramDefinitions = {
  ...umlDefinitions,
  free: {
    name: '自由画布',
    nodes: [
      ...new Set([...umlDiagramTypes.flatMap((type) => umlDefinitions[type].nodes), ...annotationKinds, ...commonShapeKinds]),
    ],
    relations: [
      ...new Set<RelationKind>([
        ...umlDiagramTypes.flatMap((type) => umlDefinitions[type].relations),
        'freeLine',
      ]),
    ],
  },
}
export function relationTools(type: DiagramType): RelationTool[] {
  return [...new Set(diagramDefinitions[type].relations.map((kind) => isErRelation(kind) ? 'erAuto' as const : kind))]
}

export function resolveDrawnRelation(type: DiagramType, tool: RelationTool, source?: NodeKind, target?: NodeKind, self = false) {
  if (tool === 'erAuto') return inferErRelation(source, target, self)
  // The generic canvas starts with an association tool, even when it contains E-R shapes.
  if (type === 'free' && tool === 'association') return inferErRelation(source, target, self) ?? tool
  return tool
}
export function nodeDiagramType(kind: NodeKind): DiagramType {
  if (isGroupingFrame(kind)) return 'free'
  if (kind === 'flowStart' || kind === 'flowEnd' || kind === 'flowConnector') return 'flowchart'
  return umlDiagramTypes.find((type) => type !== 'schematic' && type !== 'flowchart' && umlDefinitions[type].nodes.includes(kind)) ?? 'free'
}
export const isSequenceRelation = (kind: RelationKind) => umlDefinitions.sequence.relations.includes(kind)
export function edgeDiagramType(doc: Diagram, edge: DiagramEdge): DiagramType {
  if (edge.kind === 'freeLine') return 'free'
  if (doc.diagramType !== 'free') return doc.diagramType
  if (edge.kind === 'communicationLink') return 'communication'
  if (edge.kind === 'flowArrow') return 'flowchart'
  const a = doc.nodes.find((node) => node.id === edge.source)
  const b = doc.nodes.find((node) => node.id === edge.target)
  if (!a || !b) return 'free'
  if (a.kind === 'package' || b.kind === 'package') return 'package'
  if (a.kind === 'component' || b.kind === 'component') return 'component'
  if (isDeploymentKind(a.kind) || isDeploymentKind(b.kind)) return 'deployment'
  const type = nodeDiagramType(a.kind)
  return type === nodeDiagramType(b.kind) ? type : 'free'
}
export const symbolKinds = new Set<NodeKind>([
  'initial',
  'activityFinal',
  'flowFinal',
  'stateInitial',
  'stateFinal',
  'fork',
  'join',
  'merge',
  'decision',
  'choice',
  'fragment',
  'swimlaneGroup',
])
export const circleKinds = new Set<NodeKind>([
  'erAttribute',
  'initial',
  'activityFinal',
  'flowFinal',
  'stateInitial',
  'stateFinal',
  'usecase',
  'ellipse',
  'circle',
  'flowConnector',
])
export const diamondKinds = new Set<NodeKind>(['decision', 'merge', 'choice', 'flowDiamond', 'erRelationship'])
export function canConnect(
  type: DiagramType,
  a: NodeKind,
  b: NodeKind,
  kind: RelationKind,
  self = false,
): boolean {
  if (a === 'freehand' || b === 'freehand' || a === 'vectorPath' || b === 'vectorPath') return false
  if (kind === 'flowArrow') return (type === 'flowchart' || type === 'free') && canConnectFlowchart(a, b, self)
  if (type === 'free') {
    if (kind === 'freeLine') return !self
    if (kind === 'communicationLink') return canConnect('communication', a, b, kind, self)
    if (a === 'package' || b === 'package') return canConnect('package', a, b, kind, self)
    if (a === 'component' || b === 'component') return canConnect('component', a, b, kind, self)
    if (isDeploymentKind(a) || isDeploymentKind(b)) return canConnect('deployment', a, b, kind, self)
    const from = nodeDiagramType(a)
    const to = nodeDiagramType(b)
    if (from === 'free' || to === 'free')
      return (
        kind === 'association' &&
        !self &&
        (from !== 'free' || isCommonShape(a)) &&
        (to !== 'free' || isCommonShape(b))
      )
    if (from === to) return canConnect(from, a, b, kind, self)
    return (
      kind === 'association' &&
      a !== 'boundary' &&
      b !== 'boundary' &&
      a !== 'swimlaneGroup' &&
      b !== 'swimlaneGroup'
    )
  }
  if (
    !diagramDefinitions[type].relations.includes(kind) ||
    !diagramDefinitions[type].nodes.includes(a) ||
    !diagramDefinitions[type].nodes.includes(b)
  )
    return false
  if (type === 'schematic') return !self && !isGroupingFrame(a) && !isGroupingFrame(b)
  if (type === 'architecture' || type === 'functionTree') return !self
  if (type === 'usecase')
    return (
      !self &&
      a !== 'boundary' &&
      b !== 'boundary' &&
      (kind === 'association'
        ? a !== b && [a, b].includes('actor') && [a, b].includes('usecase')
        : kind === 'generalization'
          ? a === b
          : a === 'usecase' && b === 'usecase')
    )
  if (type === 'class')
    return kind === 'realization'
      ? a === 'class' && b === 'interface'
      : kind === 'generalization'
        ? a === b && !self
        : self
          ? kind === 'association'
          : true
  if (type === 'profile') return !self && a === 'profileStereotype' && b === 'profileMetaclass'
  if (type === 'er') return canConnectEr(a, b, kind, self)
  if (type === 'dfd') return canConnectDfd(a, b, self)
  if (type === 'object' || type === 'communication') return !self
  if (type === 'composite')
    return (
      !self &&
      a !== 'compositeFrame' &&
      b !== 'compositeFrame' &&
      (kind === 'assemblyConnector' || a === 'compositePort' || b === 'compositePort')
    )
  if (type === 'component')
    return (
      !self &&
      (kind === 'dependency'
        ? !isGroupingFrame(a) && !isGroupingFrame(b)
        : a === 'component' && b === 'interface')
    )
  if (type === 'deployment')
    return !self && isDeploymentTarget(b) && (kind === 'deploy' ? a === 'artifact' : isDeploymentTarget(a))
  if (type === 'package') return !self && a === 'package' && b === 'package'
  if (type === 'activity') {
    if (kind === 'objectFlow') {
      const endpoints: NodeKind[] = ['action', 'activityObject', 'decision', 'merge', 'fork', 'join']
      return !self && endpoints.includes(a) && endpoints.includes(b)
    }
    return (
      a !== 'swimlaneGroup' &&
      b !== 'swimlaneGroup' &&
      a !== 'activityObject' &&
      b !== 'activityObject' &&
      !self &&
      !['activityFinal', 'flowFinal'].includes(a) &&
      b !== 'initial'
    )
  }
  if (type === 'state') return a !== 'stateFinal' && b !== 'stateInitial' && (!self || a === 'state')
  return a === 'lifeline' && b === 'lifeline'
}
export function canAttachRelation(
  type: DiagramType,
  kind: UmlRelationKind | 'erAuto',
  source?: NodeKind,
  target?: NodeKind,
  self = false,
) {
  const definition = diagramDefinitions[type]
  if (kind === 'erAuto') {
    if (type !== 'er' && type !== 'free') return false
    if (source && target) return !!inferErRelation(source, target, self)
    return [source, target].every((end) => !end || erKinds.some((node) => node === end))
  }
  if (!definition.relations.includes(kind)) return false
  if (source && target) return canConnect(type, source, target, kind, self)
  if (!source && !target) return true
  return definition.nodes.some((node) => canConnect(type, source ?? node, target ?? node, kind))
}
export function validateUmlDocument(doc: Diagram) {
  const dfdEntities = new Map<string, DiagramNode>()
  const def = diagramDefinitions[doc.diagramType]
  if ((doc.dfdLevel || doc.dfdContext) && doc.diagramType !== 'dfd') throw Error('数据流图层级与图种不符。')
  if (doc.dfdLevel === 'subprocess' && !doc.dfdContext?.parentNumber)
    throw Error('加工分解图需要关联父加工。')
  if (doc.dfdContext && doc.dfdLevel !== (doc.dfdContext.parentNumber ? 'subprocess' : 'level1'))
    throw Error('数据流图层级与上级边界不符。')
  if ((doc.schemaVersion === 5) !== (doc.diagramType === 'free')) throw Error('自由画布需要 v5 源文件')
  if (doc.schemaVersion === 2 && doc.diagramType !== 'usecase') throw Error('此图种需要 v3 源文件')
  for (const n of doc.nodes) {
    if (
      n.classifier ||
      n.instance ||
      n.behavior ||
      n.kind === 'component' ||
      n.kind === 'compositePart' ||
      n.kind === 'compositeFrame' ||
      n.kind === 'package' ||
      n.kind === 'profileFrame' ||
      n.kind === 'profileMetaclass' ||
      n.stereotype ||
      n.kind === 'erTable' ||
      n.kind === 'architectureLayer' ||
      n.kind === 'architectureBox' ||
      isDeploymentKind(n.kind)
    ) {
      const size = contentSize(n)
      if (n.height < size.height) throw Error('图形高度不足以显示完整内容')
    }
    if (n.kind !== 'freehand' && !(n.kind === 'vectorPath' && doc.diagramType === 'free') &&
      !isTextAnnotation(n.kind) && !def.nodes.includes(n.kind))
      throw Error('图元与图纸类型不一致')
    if ((n.kind === 'gridTable') !== !!n.tableCells) throw Error('通用表格的单元格数据无效')
    if (n.href && n.kind !== 'hyperlink') throw Error('网址只能用于链接文字')
    if (n.kind === 'gridTable') {
      const size = contentSize(n)
      if (n.width < size.width || n.height < size.height) throw Error('表格尺寸不足以显示单元格内容')
    }
    if (n.dfdNumber && n.kind !== 'dfdProcess' && n.kind !== 'dfdStore') throw Error('数据流图编号只能用于处理或存储。')
    if (n.dfdNotation && n.kind !== 'dfdProcess' && n.kind !== 'dfdStore') throw Error('数据流图记法只能用于处理或存储。')
    if (n.dfdBoundaryProcess && (doc.dfdLevel !== 'subprocess' || n.kind !== 'dfdExternal'))
      throw Error('父图加工只能作为子图中的边界端点。')
    if (n.dfdEntityId) {
      if (n.kind !== 'dfdExternal') throw Error('只有外部实体可以在多处显示。')
      const previous = dfdEntities.get(n.dfdEntityId)
      if (previous && (previous.label !== n.label || previous.dfdBoundaryProcess !== n.dfdBoundaryProcess))
        throw Error('同一外部实体的显示名称和角色应一致。')
      dfdEntities.set(n.dfdEntityId, n)
    }
    if (
      doc.diagramType !== 'usecase' &&
      doc.diagramType !== 'activity' &&
      doc.diagramType !== 'component' &&
      doc.diagramType !== 'composite' &&
      doc.diagramType !== 'profile' &&
      doc.diagramType !== 'architecture' &&
      doc.diagramType !== 'schematic' &&
      doc.diagramType !== 'deployment' &&
      doc.diagramType !== 'package' &&
      doc.diagramType !== 'free' &&
      n.parentId
    )
      throw Error('此图种不支持嵌套归属')
    if (['class', 'interface'].includes(n.kind) !== !!n.classifier) throw Error('类或接口需要独立成员数据')
    if ((n.kind === 'objectInstance') !== !!n.instance) throw Error('实例数据与图元不匹配')
    if (n.instance) {
      if (/[\r\n]/.test(n.label)) throw Error('实例名称需要单行')
      const slots = n.instance.slots
      if (
        new Set(slots.map((slot) => slot.id)).size !== slots.length ||
        new Set(slots.map((slot) => slot.name)).size !== slots.length
      )
        throw Error('实例属性的名称或编号重复')
    }
    if ((n.kind === 'state') !== !!n.behavior) throw Error('状态行为数据与图元不匹配')
    if ((n.kind === 'lifeline') !== !!n.activations) throw Error('生命线需要激活区数据')
    if ((n.kind === 'fragment') !== !!n.fragment) throw Error('组合片段数据不匹配')
    if (n.classifier) {
      const ids = [...n.classifier.attributes, ...n.classifier.operations].map((m) => m.id)
      if (new Set(ids).size !== ids.length) throw Error('成员编号重复')
    }
    if (n.activations) {
      const ids = new Set<string>()
      for (const a of n.activations) {
        if (
          ids.has(a.id) ||
          a.end <= a.start ||
          a.start < activationRange(n).min ||
          a.end > activationRange(n).max
        )
          throw Error('激活区范围或编号无效')
        ids.add(a.id)
      }
    }
    if (n.fragment && n.fragment.divider > dividerRange(n).max) throw Error('片段分隔线超出范围')
  }
  for (const e of doc.edges) {
    const a = doc.nodes.find((n) => n.id === e.source),
      b = doc.nodes.find((n) => n.id === e.target)
    if (a?.kind === 'freehand' || b?.kind === 'freehand') throw Error('自由笔迹不能作为连线端点')
    if (a?.kind === 'vectorPath' || b?.kind === 'vectorPath') throw Error('矢量路径不能作为连线端点')
    if (e.pendingRelation) {
      if (
        e.kind !== 'freeLine' ||
        (!!e.source && !!e.target) ||
        e.lineStyle ||
        e.messageY !== undefined ||
        e.routing === 'curve' ||
        !canAttachRelation(doc.diagramType, e.pendingRelation, a?.kind, b?.kind)
      )
        throw Error('待连接关系的端点或样式无效')
      continue
    }
    if (!def.relations.includes(e.kind)) throw Error('当前图种不支持此关系')
    if (e.navigability && (e.kind !== 'association' || !a?.classifier || !b?.classifier))
      throw Error('可导航方向用于类或接口间的普通关联')
    if (e.kind === 'freeLine') {
      if (e.messageY !== undefined) throw Error('自由线没有时序位置')
      continue
    }
    if (!a || !b) continue
    if (doc.diagramType !== 'usecase' && !canConnect(doc.diagramType, a.kind, b.kind, e.kind, a.id === b.id))
      throw Error('关系与端点不符合当前图种')
    if (isSequenceRelation(e.kind)) {
      const range = messageRange(doc, e)
      if (e.messageY === undefined || e.messageY < range.min || e.messageY > range.max)
        throw Error('消息必须位于两条生命线的有效范围内')
      if (e.vertices.length || e.routing !== 'straight') throw Error('时序消息路径由时间位置确定')
    } else if (e.messageY !== undefined) throw Error('仅时序消息有时间位置')
  }
  if (doc.diagramType === 'package' || doc.diagramType === 'free') validatePackageMerges(doc.nodes, doc.edges)
  validateComposite(doc)
  validateProfile(doc)
  validateErDocument(doc)
  if (
    doc.diagramType === 'communication' ||
    doc.edges.some((edge) => edge.messages || edge.kind === 'communicationLink')
  )
    validateCommunicationEdges(doc)
  if (doc.diagramType === 'class' || doc.diagramType === 'free') {
    const visiting = new Set<string>(),
      done = new Set<string>()
    const visit = (id: string): boolean => {
      if (visiting.has(id)) return true
      if (done.has(id)) return false
      visiting.add(id)
      if (
        doc.edges.filter((e) => e.kind === 'generalization' && e.source === id).some((e) => visit(e.target))
      )
        return true
      visiting.delete(id)
      done.add(id)
      return false
    }
    if (doc.nodes.some((n) => n.classifier && visit(n.id))) throw Error('继承关系不能形成循环')
  }
}
export function edgeCaption(e: DiagramEdge) {
  if (e.kind === 'delegationConnector') return e.label ? `«delegate» ${e.label}` : '«delegate»'
  if (e.kind === 'communicationLink') return communicationCaption(e) || e.label || ''
  const kind = e.pendingRelation ?? e.kind
  if (kind === 'include' || kind === 'extend') return `«${kind}»`
  if (kind === 'usage') return `«use» ${e.label?.replace(/^«use»\s*/iu, '') ?? ''}`.trim()
  if (kind === 'deploy') return `«deploy» ${e.label?.replace(/^«deploy»\s*/iu, '') ?? ''}`.trim()
  if (kind === 'packageImport' || kind === 'packageAccess' || kind === 'packageMerge') {
    const keyword = `«${kind.slice(7).toLowerCase()}»`
    return `${keyword} ${e.label?.startsWith(keyword) ? e.label.slice(keyword.length).trim() : (e.label ?? '')}`.trim()
  }
  if (e.kind === 'transition')
    return `${e.trigger ?? ''}${e.guard ? ` [${e.guard}]` : ''}${e.effect ? ` / ${e.effect}` : ''}`
  return `${e.label ?? ''}${e.guard ? ` [${e.guard}]` : ''}`
}
// A canonical route for self relations and sequence messages, shared by canvas and SVG.
export function specialRoute(doc: Diagram, e: DiagramEdge): Point[] | null {
  if (e.kind === 'freeLine') return null
  const a = doc.nodes.find((n) => n.id === e.source)!,
    b = doc.nodes.find((n) => n.id === e.target)!
  if (isSequenceRelation(e.kind)) {
    const y = e.messageY!,
      ax = a.x + a.width / 2,
      bx = b.x + b.width / 2
    const activeX = (n: DiagramNode, x: number, other: number, at: number) =>
      x + (n.activations?.some((v) => at >= n.y + v.start && at <= n.y + v.end) ? (other >= x ? 7 : -7) : 0)
    if (a.id === b.id)
      return [
        { x: activeX(a, ax, ax + 1, y), y },
        { x: ax + 52, y },
        { x: ax + 52, y: y + 28 },
        { x: activeX(a, ax, ax + 1, y + 28), y: y + 28 },
      ]
    return [
      { x: activeX(a, ax, bx, y), y },
      { x: activeX(b, bx, ax, y), y },
    ]
  }
  if (e.source === e.target && e.vertices.length === 0) {
    return [
      { x: a.x + a.width, y: a.y + a.height * 0.3 },
      { x: a.x + a.width + 64, y: a.y + a.height * 0.3 },
      { x: a.x + a.width + 64, y: a.y + a.height * 0.75 },
      { x: a.x + a.width, y: a.y + a.height * 0.75 },
    ]
  }
  return null
}
export function routeString(points: Point[]) {
  return points.map((p, i) => `${i ? 'L' : 'M'} ${p.x} ${p.y}`).join(' ')
}
export function relationVisual(e: Pick<DiagramEdge, 'kind' | 'wholeEnd' | 'pendingRelation' | 'navigability'>) {
  const kind = e.pendingRelation ?? e.kind
  const dashed = [
    'include',
    'extend',
    'dependency',
    'realization',
    'usage',
    'deploy',
    'reply',
    ...packageRelations,
  ].includes(kind)
  const triangle = ['generalization', 'realization', 'profileExtension'].includes(kind)
  const diamond = ['aggregation', 'composition'].includes(kind)
  const none = [
    'erAuto',
    'association',
    'objectLink',
    ...compositeConnectors,
    'communicationLink',
    'aggregation',
    'composition',
    'communicationPath',
    ...erRelations,
  ].includes(kind)
  return {
    dashed,
    triangle,
    diamond,
    filled: kind === 'composition' || kind === 'sync' || kind === 'profileExtension' || kind === 'flowArrow',
    whole: e.wholeEnd ?? 'source',
    navigableSource: kind === 'association' && (e.navigability === 'source' || e.navigability === 'both'),
    navigableTarget: kind === 'association' && (e.navigability === 'target' || e.navigability === 'both'),
    none,
  }
}
