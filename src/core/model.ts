import { commonShapes, commonShapeKinds, isCommonAnnotation, isCommonShape, isGroupingFrame, type CommonShape } from './common-shapes'
import { tableLimits, webLink } from './common-content'
import { validateSwimlanes, isContainer } from './swimlanes'
import { validateUmlDocument, diagramDefinitions, symbolKinds } from './uml'
import { z } from 'zod'
import { labelOverflows } from './text'
import { defaultStyle, isBoundaryAttachment } from './geometry'
import { absolutePosition } from './positions'
import { lineEndpoints, strokePatterns } from './stroke'
import { vectorPathSchema } from './vector-path'
import { vectorEffects } from './vector-effects'
import { brushKinds, brushLimit } from './vector-brush'
import { deploymentKinds } from './deployment'
import { canContain, fitsContainer, isNestedKind } from './containment'
import { communicationMessageSchema } from './communication'
import {
  COMPOSITE_PORT_SIZE,
  compositeKinds,
  compositeConnectors,
  compositePortSchema,
  syncCompositePorts,
} from './composite'

import { profileKinds, profileStereotypeSchema } from './profile'
import { erColumnSchema, erKeySchema, erKinds, erRelations, erScopeSchema } from './er'
import { defaultDfdNotation, dfdContextSchema, dfdKinds, dfdLevelSchema, dfdNotationSchema, dfdNumberPattern, type DfdNotation } from './dfd'

const finite = z.number().finite().min(-100000).max(100000)
const point = z.object({ x: finite, y: finite }).strict()
export const INK_POINT_LIMIT = 1024
export const INK_WIDTH_LIMIT = 12
export const DIAGRAM_NODE_LIMIT = 500
const fraction = z.number().finite().min(0).max(1)
export const nodeKindSchema = z.enum([
  'actor',
  'usecase',
  'boundary',
  'class',
  'interface',
  'objectInstance',
  'communicationParticipant',
  'component',
  ...compositeKinds,
  ...profileKinds,
  ...erKinds,
  ...dfdKinds,
  ...deploymentKinds,
  'package',
  'functionRoot',
  'functionModule',
  'architectureLayer',
  'architectureBox',
  'action',
  'activityObject',
  'initial',
  'activityFinal',
  'flowFinal',
  'decision',
  'merge',
  'fork',
  'join',
  'state',
  'stateInitial',
  'stateFinal',
  'choice',
  'lifeline',
  'fragment',
  'swimlaneGroup',
  'text',
  'textbox',
  'freehand',
  'vectorPath',
  ...commonShapeKinds,
])
export const classNavigabilitySchema = z.enum(['source', 'target', 'both'])

export const relationSchema = z.enum([
  'association',
  'objectLink',
  'communicationLink',
  ...compositeConnectors,
  'profileExtension',
  ...erRelations,
  'dfdFlow',
  'include',
  'extend',
  'generalization',
  'dependency',
  'realization',
  'usage',
  'communicationPath',
  'deploy',
  'packageImport',
  'packageAccess',
  'packageMerge',
  'aggregation',
  'composition',
  'controlFlow',
  'flowArrow',
  'objectFlow',
  'transition',
  'sync',
  'async',
  'reply',
  'freeLine',
])
export const anchorSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('auto') }).strict(),
  z
    .object({
      mode: z.literal('fixed'),
      x: z.number().finite().min(0).max(1),
      y: z.number().finite().min(0).max(1),
    })
    .strict(),
])
const id = z.string().min(1).max(100)
const text = z.string().max(300)
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/)

const member = z
  .object({
    id,
    name: z.string().trim().min(1).max(100),
    type: z.string().max(120),
    visibility: z.enum(['+', '-', '#', '~']),
    parameters: z.string().max(300).optional(),
    static: z.boolean().optional(),
    abstract: z.boolean().optional(),
  })
  .strict()
const classifier = z
  .object({ attributes: z.array(member).max(60), operations: z.array(member).max(60), abstract: z.boolean() })
  .strict()
const instance = z
  .object({
    className: z
      .string()
      .trim()
      .max(100)
      .regex(/^[^\r\n]*$/),
    slots: z
      .array(
        z
          .object({
            id,
            name: z
              .string()
              .trim()
              .min(1)
              .max(100)
              .regex(/^[^\r\n]*$/),
            value: text,
          })
          .strict(),
      )
      .max(24),
  })
  .strict()
const behavior = z.object({ entry: text, do: text, exit: text }).strict()
const activation = z
  .object({ id, start: z.number().min(60).max(11000), end: z.number().min(80).max(11980) })
  .strict()
const tableCells = z
  .array(z.array(z.string().max(tableLimits.cellLength).regex(/^[^\r\n]*$/u)).min(1).max(tableLimits.columns))
  .min(1)
  .max(tableLimits.rows)
  .refine((rows) => rows.every((row) => row.length === rows[0]?.length))
export const nodeSchema = z
  .object({
    id,
    kind: nodeKindSchema,
    label: text,
    x: finite,
    y: finite,
    width: z.number().min(1).max(12000),
    height: z.number().min(1).max(12000),
    parentId: id.optional(),
    laneId: id.optional(),
    lanes: z
      .array(
        z
          .object({
            id,
            name: z.string().trim().min(1).max(30),
            width: z.number().finite().min(180).max(12000),
          })
          .strict(),
      )
      .min(1)
      .max(8)
      .optional(),
    classifier: classifier.optional(),
    instance: instance.optional(),
    port: compositePortSchema.optional(),
    stereotype: profileStereotypeSchema.optional(),
    erColumns: z.array(erColumnSchema).max(40).optional(),
    tableCells: tableCells.optional(),
    href: z.string().max(2048).refine((value) => !!webLink(value)).optional(),
    erKey: erKeySchema.optional(),
    erModule: z.string().trim().max(80).regex(/^[^\r\n]*$/u).optional(),
    functionTextHorizontal: z.literal(true).optional(),
    dfdNumber: z.string().trim().max(16).refine((number) => !number || dfdNumberPattern.test(number)).optional(),
    dfdNotation: dfdNotationSchema.optional(),
    dfdBoundaryProcess: z.literal(true).optional(),
    dfdEntityId: z.string().min(1).max(100).optional(),
    partType: z
      .string()
      .trim()
      .max(100)
      .regex(/^[^\r\n]*$/)
      .optional(),
    behavior: behavior.optional(),
    activations: z.array(activation).max(40).optional(),
    fragment: z
      .object({
        operator: z.enum(['alt', 'opt', 'loop', 'par']),
        guard: text,
        elseGuard: text,
        divider: z.number().min(60).max(11000),
      })
      .strict()
      .optional(),
    ink: z
      .object({
        brush: z.boolean(),
        effects: vectorEffects.optional(),
        nib: z.object({kind:z.enum(brushKinds),width:z.number().min(1).max(brushLimit)}).strict().optional(),
        autoColor: z.boolean(),
        points: z
          .array(z.object({ x: fraction, y: fraction, pressure: fraction }).strict())
          .min(1)
          .max(INK_POINT_LIMIT),
      })
      .strict()
      .optional(),
    vectorPath: vectorPathSchema.optional(),
    locked: z.boolean(),
    style: z
      .object({
        fill: color,
        stroke: color,
        fontSize: z.number().min(10).max(48),
        strokeWidth: z.number().min(0).max(12).optional(),
        fillVisible: z.boolean().optional(),
        borderVisible: z.boolean().optional(),
        borderPattern: z.enum(strokePatterns).optional(),
        opacity: z.number().min(0).max(1).optional(),
        textColor: color.optional(),
        bold: z.boolean().optional(),
        italic: z.boolean().optional(),
      })
      .strict(),
  })
  .strict()
  .refine((node) => node.kind === 'vectorPath' ||
    (node.width >= COMPOSITE_PORT_SIZE && node.height >= COMPOSITE_PORT_SIZE))

export const edgeSchema = z
  .object({
    id,
    kind: relationSchema,
    pendingRelation: z.union([relationSchema.exclude(['freeLine']), z.literal('erAuto')]).optional(),
    messages: z.array(communicationMessageSchema).max(24).optional(),
    label: text.optional(),
    navigability: classNavigabilitySchema.optional(),
    sourceRole: z.string().max(100).optional(),
    targetRole: z.string().max(100).optional(),
    sourceMultiplicity: z.string().max(40).optional(),
    targetMultiplicity: z.string().max(40).optional(),
    wholeEnd: z.enum(['source', 'target']).optional(),
    trigger: text.optional(),
    guard: text.optional(),
    labelWrapWidth: z.number().min(64).max(260).optional(),
    effect: text.optional(),
    messageY: finite.optional(),
    appearance: z
      .object({
        stroke: color.optional(),
        strokeWidth: z.number().min(0.5).max(12).optional(),
        opacity: z.number().min(0).max(1).optional(),
        textColor: color.optional(),
        fontSize: z.number().min(10).max(48).optional(),
        bold: z.boolean().optional(),
        italic: z.boolean().optional(),
      })
      .strict()
      .optional(),
    source: z.union([id, z.literal('')]),
    target: z.union([id, z.literal('')]),
    sourcePoint: point.optional(),
    targetPoint: point.optional(),
    lineStyle: z
      .object({
        pattern: z.enum(strokePatterns),
        start: z.enum(lineEndpoints),
        end: z.enum(lineEndpoints),
      })
      .strict()
      .optional(),
    sourceAnchor: anchorSchema,
    targetAnchor: anchorSchema,
    routing: z.enum(['straight', 'orthogonal', 'manual', 'curve']),
    vertices: z.array(point).max(200),
    labelPosition: z
      .object({ distance: z.number().min(0).max(1), offset: z.number().min(-300).max(300) })
      .strict(),
  })
  .strict()

export const diagramSchema = z
  .object({
    schemaVersion: z.union([z.literal(2), z.literal(3), z.literal(4), z.literal(5)]),
    id,
    title: z.string().min(1).max(100),
    diagramType: z.enum([
      'usecase',
      'class',
      'object',
      'communication',
      'activity',
      'state',
      'sequence',
      'component',
      'composite',
      'profile',
      'deployment',
      'package',
      'er',
      'dfd',
      'functionTree',
      'architecture',
      'schematic',
      'flowchart',
      'free',
    ]),
    revision: z.number().int().nonnegative(),
    erScope: erScopeSchema.optional(),
    dfdLevel: dfdLevelSchema.optional(),
    dfdContext: dfdContextSchema.optional(),
    nodes: z.array(nodeSchema).max(DIAGRAM_NODE_LIMIT),
    edges: z.array(edgeSchema).max(1200),
  })
  .strict()

export type Diagram = z.infer<typeof diagramSchema>
export type DiagramNode = z.infer<typeof nodeSchema>
export type DiagramEdge = z.infer<typeof edgeSchema>
export type NodeKind = DiagramNode['kind']
export type RelationKind = DiagramEdge['kind']
export type UmlRelationKind = Exclude<RelationKind, 'freeLine'>
export type RelationTool = RelationKind | 'erAuto'
export const relationToolName = (kind: RelationTool) => kind === 'erAuto' ? 'E-R 连线' : relationNames[kind]
export type Anchor = DiagramEdge['sourceAnchor']
export type DiagramType = Diagram['diagramType']
export type UmlDiagramType = Exclude<DiagramType, 'free'>
export type ClassMember = z.infer<typeof member>
export type ObjectSlot = z.infer<typeof instance>['slots'][number]
export type CommunicationMessage = z.infer<typeof communicationMessageSchema>
export type Point = z.infer<typeof point>
export const clone = <T>(value: T): T => structuredClone(value)
export const newId = () => crypto.randomUUID()
export function translateInternalPaths(before: Diagram, after: Diagram) {
  for (const edge of after.edges) {
    const old = before.edges.find((e) => e.id === edge.id)
    if (!old || old.source !== edge.source || old.target !== edge.target) continue
    const deltas = [edge.source, edge.target].map((id) => {
      const a = before.nodes.find((n) => n.id === id),
        b = after.nodes.find((n) => n.id === id)
      if (!a || !b) return null
      const p = worldPosition(a, before.nodes),
        q = worldPosition(b, after.nodes)
      return { x: q.x - p.x, y: q.y - p.y }
    })
    const [a, b] = deltas
    if (a && b && Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01 && (a.x || a.y)) {
      if (old.messageY !== undefined) edge.messageY = old.messageY + a.y
      edge.vertices = old.vertices.map((p) => ({ x: p.x + a.x, y: p.y + a.y }))
    }
  }
}
export const relationNames: Record<RelationKind, string> = {
  association: '关联',
  objectLink: '实例连接',
  communicationLink: '通信连接',
  assemblyConnector: '组装连接',
  delegationConnector: '委派连接',
  profileExtension: '扩展关系（轮廓图）',
  erAttributeLink: '属性归属',
  erParticipation: '联系参与',
  erForeignKey: '乌鸦脚关系',
  dfdFlow: '数据流',
  include: '包含 include',
  extend: '扩展 extend',
  generalization: '泛化',
  dependency: '依赖',
  realization: '实现',
  usage: '使用 «use»',
  communicationPath: '通信路径',
  deploy: '部署 «deploy»',
  packageImport: '公开导入 «import»',
  packageAccess: '私有导入 «access»',
  packageMerge: '合并 «merge»',
  aggregation: '聚合',
  composition: '组合',
  controlFlow: '控制流',
  flowArrow: '流程箭头',
  objectFlow: '对象流',
  transition: '转移',
  sync: '同步消息',
  async: '异步消息',
  reply: '返回消息',
  freeLine: '自由线',
}
export const nodeNames: Record<NodeKind, string> = {
  actor: '参与者',
  usecase: '用例',
  boundary: '系统边界',
  class: '类',
  objectInstance: '对象实例',
  communicationParticipant: '交互对象',
  interface: '接口',
  component: '组件',
  compositeFrame: '结构外框',
  compositePart: '内部部件',
  compositePort: '端口',
  profileFrame: '轮廓包',
  profileStereotype: '构造型',
  profileMetaclass: 'UML 元类',
  erEntity: '实体',
  erAttribute: 'E-R 属性',
  erRelationship: '联系',
  erTable: '数据表',
  dfdExternal: '外部实体',
  dfdProcess: '处理',
  dfdStore: '数据存储',
  deploymentNode: '部署节点',
  device: '设备',
  executionEnvironment: '运行环境',
  artifact: '部署产物',
  package: '包',
  functionRoot: '系统或模块标题',
  functionModule: '功能项',
  architectureLayer: '架构层',
  architectureBox: '架构单元',
  action: '动作',
  activityObject: '对象节点',
  initial: '初始',
  activityFinal: '活动终止',
  flowFinal: '流终止',
  decision: '决策',
  merge: '合并',
  fork: '分叉',
  join: '汇合',
  state: '状态',
  stateInitial: '初始状态',
  stateFinal: '最终状态',
  choice: '选择',
  lifeline: '生命线',
  fragment: '组合片段',
  swimlaneGroup: '泳道',
  text: '纯文本',
  textbox: '标题文本框',
  freehand: '自由笔迹',
  vectorPath: '矢量路径',
  ...(Object.fromEntries(commonShapeKinds.map((kind) => [kind, commonShapes[kind][0]])) as Record<
    CommonShape,
    string
  >),
}
const paletteLabels: Partial<Record<CommonShape, string>> = {
  cloud: '外部服务',
  callout: '补充说明',
  titledFrame: '分组标题',
  step: '阶段',
  stickyNote: '双击编辑备注',
  hyperlink: '链接',
  bulletList: '项目一\n项目二\n项目三',
  gridTable: '',
}
export type NodePreset = {
  label?: string
  abstract?: boolean
  operator?: NonNullable<DiagramNode['fragment']>['operator']
}
export function makeNode(
  kind: NodeKind,
  position: Point,
  dfdNotation: DfdNotation = defaultDfdNotation,
  preset?: NodePreset,
): DiagramNode {
  const sizes: Partial<Record<NodeKind, number[]>> = {
    actor: [70, 100],
    usecase: [142, 62],
    boundary: [560, 430],
    class: [240, 180],
    objectInstance: [210, 82],
    communicationParticipant: [164, 58],
    interface: [240, 180],
    component: [192, 80],
    compositeFrame: [620, 380],
    compositePart: [164, 74],
    compositePort: [COMPOSITE_PORT_SIZE, COMPOSITE_PORT_SIZE],
    profileFrame: [480, 340],
    profileStereotype: [200, 76],
    profileMetaclass: [150, 70],
    erEntity: [164, 64],
    erAttribute: [134, 52],
    erRelationship: [142, 78],
    erTable: [230, 88],
    dfdExternal: [160, 64],
    dfdProcess: dfdNotation === 'yourdon' ? [144, 144] : [188, 96],
    dfdStore: [176, 58],
    deploymentNode: [350, 310],
    device: [370, 330],
    executionEnvironment: [268, 200],
    artifact: [152, 75],
    package: [188, 104],
    functionRoot: [280, 68],
    functionModule: [48, 132],
    architectureLayer: [720, 126],
    architectureBox: [210, 80],
    action: [160, 64],
    activityObject: [158, 64],
    initial: [32, 32],
    activityFinal: [36, 36],
    flowFinal: [36, 36],
    decision: [64, 64],
    merge: [56, 56],
    fork: [180, 24],
    join: [180, 24],
    state: [180, 110],
    stateInitial: [32, 32],
    stateFinal: [36, 36],
    choice: [48, 48],
    lifeline: [140, 580],
    fragment: [540, 250],
    swimlaneGroup: [780, 640],
    text: [160, 52],
    textbox: [240, 118],
    freehand: [32, 24],
    vectorPath: [32, 24],
  }
  const [width, height] = isCommonShape(kind) ? [commonShapes[kind][1], commonShapes[kind][2]] : sizes[kind]!
  const symbolic = [
    'initial',
    'activityFinal',
    'flowFinal',
    'stateInitial',
    'stateFinal',
    'fork',
    'join',
    'decision',
    'merge',
    'choice',
    'freehand',
    'vectorPath',
  ].includes(kind)
  return {
    id: newId(),
    kind,
    label:
      preset?.label ?? (isCommonShape(kind) ? paletteLabels[kind] : undefined) ?? (kind === 'text'
        ? '双击编辑文本'
        : kind === 'textbox'
          ? '标题\n双击编辑正文'
          : symbolic
            ? ''
            : kind === 'boundary'
              ? '系统名称'
              : kind === 'lifeline'
                ? '对象'
                : kind === 'fragment'
                  ? ''
                  : kind === 'profileMetaclass'
                    ? 'Class'
                    : `新${nodeNames[kind]}`),
    ...position,
    width,
    height,
    locked: false,
    style: kind === 'stickyNote' ? { ...defaultStyle(), fill: '#fff3bf', stroke: '#6d5726' } : defaultStyle(),
    ...(kind === 'gridTable' ? { tableCells: [['项目', '内容', '备注'], ['', '', ''], ['', '', '']] } : {}),
    ...(['class', 'interface'].includes(kind)
      ? { classifier: { attributes: [], operations: [], abstract: preset?.abstract ?? false } }
      : {}),
    ...(kind === 'objectInstance' ? { instance: { className: '', slots: [] } } : {}),
    ...(kind === 'compositePort' ? { port: { side: 'left' as const, offset: 0.5 } } : {}),
    ...(kind === 'compositePart' ? { partType: '' } : {}),
    ...(kind === 'profileStereotype' ? { stereotype: { attributes: [], constraints: [] } } : {}),
    ...(kind === 'erTable' ? { erColumns: [] } : {}),
    ...(kind === 'dfdProcess' || kind === 'dfdStore' ? { dfdNotation } : {}),
    ...(kind === 'swimlaneGroup'
      ? { lanes: ['学生', '系统', '管理员'].map((name) => ({ id: newId(), name, width: 260 })) }
      : {}),
    ...(kind === 'state' ? { behavior: { entry: '', do: '', exit: '' } } : {}),
    ...(kind === 'lifeline' ? { activations: [] } : {}),
    ...(kind === 'fragment'
      ? { fragment: { operator: preset?.operator ?? 'alt', guard: '条件', elseGuard: 'else', divider: 120 } }
      : {}),
  }
}

export function makeEdge(source: string, target: string, kind: RelationKind = 'association'): DiagramEdge {
  return {
    id: newId(),
    source,
    target,
    kind,
    sourceAnchor: { mode: 'auto' },
    targetAnchor: { mode: 'auto' },
    routing: 'straight',
    vertices: [],
    labelPosition: { distance: 0.5, offset: -12 },
    ...(kind === 'communicationLink' ? { messages: [] } : {}),
  }
}

export const worldPosition = absolutePosition

export function validateDiagram(input: unknown): Diagram {
  const result = diagramSchema.safeParse(input)
  if (!result.success) throw new Error('源文件结构不兼容或包含不合法的数据')
  const doc = result.data
  syncCompositePorts(doc)
  validateSwimlanes(doc)
  validateUmlDocument(doc)
  const allIds = [...doc.nodes, ...doc.edges].map((cell) => cell.id)
  if (new Set(allIds).size !== allIds.length) throw new Error('图形或连线的编号重复')
  const nodes = new Map(doc.nodes.map((n) => [n.id, n]))
  for (const node of doc.nodes) {
    if (node.kind !== 'compositePort' && node.kind !== 'vectorPath' && (node.width < 32 || node.height < 24))
      throw Error('图形尺寸过小')
    if ((node.kind === 'vectorPath') !== !!node.vectorPath ||
      (node.vectorPath && (doc.diagramType !== 'free' || node.parentId || node.laneId || node.lanes)))
      throw Error('矢量路径只能作为自由画布上的独立图元')
    if (
      (node.kind === 'freehand') !== !!node.ink ||
      (node.ink && (node.parentId || node.laneId || node.lanes))
    )
      throw Error('自由笔迹的数据或归属无效')
    const parent = node.parentId ? nodes.get(node.parentId) : undefined
    if (
      node.parentId &&
      !(
        parent?.kind === 'boundary' &&
        (doc.diagramType === 'usecase' || (doc.diagramType === 'free' && node.kind === 'usecase'))
      ) &&
      !(
        parent?.kind === 'swimlaneGroup' &&
        (doc.diagramType === 'activity' || (doc.diagramType === 'free' && node.laneId))
      ) &&
      !(
        (doc.diagramType === 'component' ||
          doc.diagramType === 'composite' ||
          doc.diagramType === 'profile' ||
          doc.diagramType === 'architecture' ||
          doc.diagramType === 'schematic' ||
          doc.diagramType === 'deployment' ||
          doc.diagramType === 'package' ||
          doc.diagramType === 'free') &&
        parent &&
        canContain(node.kind, parent.kind, doc.diagramType)
      )
    )
      throw new Error(isNestedKind(node.kind) ? '图元必须放入兼容的容器' : '父级必须是系统边界')
    if (node.kind === 'actor' && node.parentId) throw new Error('参与者应位于系统边界外')
    worldPosition(node, doc.nodes)
    if (parent && isNestedKind(node.kind, doc.diagramType) && !fitsContainer(node, parent))
      throw new Error('容器需要完整容纳内部图形，请调整大小或内部图形位置')
    if (parent?.kind === 'boundary') {
      if (
        node.x < 16 ||
        node.y < 48 ||
        node.x + node.width > parent.width - 16 ||
        node.y + node.height > parent.height - 16
      ) {
        throw new Error('系统边界需要容纳内部图形，请先扩大边界或调整内部图形的位置与大小')
      }
    }
  }
  for (const edge of doc.edges) {
    const a = nodes.get(edge.source),
      b = nodes.get(edge.target)
    if (edge.kind === 'freeLine') {
      if (!edge.pendingRelation && !edge.lineStyle) throw Error('自由线需要线条样式')
      for (const [node, key, position, anchor] of [
        [a, edge.source, edge.sourcePoint, edge.sourceAnchor],
        [b, edge.target, edge.targetPoint, edge.targetAnchor],
      ] as const) {
        if (
          key
            ? !node || !!position || !isBoundaryAttachment(node, anchor)
            : !position || anchor.mode !== 'auto'
        )
          throw Error('自由线端点无效')
      }
      continue
    }
    if (edge.sourcePoint || edge.targetPoint || edge.lineStyle || edge.routing === 'curve')
      throw Error('自由线样式只能用于自由线')
    if (!a || !b) throw new Error('连线必须连接到已有图形')
    if (!isBoundaryAttachment(a, edge.sourceAnchor) || !isBoundaryAttachment(b, edge.targetAnchor))
      throw new Error('固定连接位置必须位于图形边界')
    if (doc.diagramType !== 'usecase') continue
    if (a.id === b.id) throw new Error('用例图不支持连接到自身')
    if (a.kind === 'boundary' || b.kind === 'boundary')
      throw new Error('关系应连接参与者或用例，不能连接系统边界')
    if (
      edge.kind === 'association' &&
      !([a.kind, b.kind].includes('actor') && [a.kind, b.kind].includes('usecase'))
    ) {
      throw new Error('关联应连接一个参与者和一个用例')
    }
    if (
      (edge.kind === 'include' || edge.kind === 'extend') &&
      (a.kind !== 'usecase' || b.kind !== 'usecase')
    ) {
      throw new Error('include / extend 只能连接两个用例')
    }
    if (edge.kind === 'generalization' && a.kind !== b.kind) throw new Error('泛化应连接相同类型的图形')
  }
  return doc
}

export type Issue = {
  id: string
  ids?: string[]
  code?: string
  severity: 'warning' | 'info'
  message: string
}
export function inspectDiagram(doc: Diagram): Issue[] {
  const issues: Issue[] = []
  const names = new Set<string>(),
    relations = new Set<string>()
  const hasSystemBoundary = doc.nodes.some((node) => node.kind === 'boundary')
  for (const node of doc.nodes) {
    if (node.kind === 'freehand' || node.kind === 'vectorPath') continue
    const name = JSON.stringify([
      node.kind,
      node.kind === 'package' ? (node.parentId ?? '') : '',
      node.instance?.className ?? '',
      node.label.trim(),
    ])
    // Chen attribute names are scoped to their owner. inspectEr checks them on the ownership edges.
    if (!isCommonAnnotation(node.kind) && node.kind !== 'boundary' && node.kind !== 'erAttribute' && node.label.trim() && names.has(name))
      issues.push({
        id: node.id,
        severity: 'warning',
        message: `「${node.label.slice(0, 20)}」有同名图形，请核对业务身份`,
      })
    names.add(name)
    if (!symbolKinds.has(node.kind) && labelOverflows(node))
      issues.push({
        id: node.id,
        severity: 'warning',
        message: `「${node.label.slice(0, 12)}」名称较长，请增大图形或减小字号`,
      })
    if (
      isContainer(node) ||
      symbolKinds.has(node.kind) ||
      node.kind === 'text' ||
      node.kind === 'textbox' ||
      node.kind === 'umlNote' ||
      isGroupingFrame(node.kind) ||
      isCommonAnnotation(node.kind)
    )
      continue
    if (!node.label.trim() && !node.instance?.className && !symbolKinds.has(node.kind))
      issues.push({ id: node.id, severity: 'warning', message: '有图形尚未填写名称' })
    if (
      !(node.kind === 'artifact' && node.parentId) &&
      !doc.edges.some((e) => !e.pendingRelation && (e.source === node.id || e.target === node.id))
    ) {
      issues.push({ id: node.id, severity: 'warning', message: `「${node.label}」尚未连接其他图形` })
    }
    if (node.kind === 'usecase' && !node.parentId && hasSystemBoundary)
      issues.push({ id: node.id, severity: 'info', message: `「${node.label}」尚未归入系统边界` })
  }
  for (const edge of doc.edges) {
    if (edge.pendingRelation) {
      issues.push({
        id: edge.id,
        severity: 'warning',
        message: `${relationToolName(edge.pendingRelation)}尚未接好两端`,
      })
    }
    if (edge.kind === 'transition' || edge.kind === 'freeLine' || edge.messageY !== undefined) continue
    const endpoint = (id: string, role?: string, multiplicity?: string) =>
      JSON.stringify([id, role?.trim() ?? '', multiplicity?.trim() ?? ''])
    const ends = [
      endpoint(edge.source, edge.sourceRole, edge.sourceMultiplicity),
      endpoint(edge.target, edge.targetRole, edge.targetMultiplicity),
    ]
    if (edge.kind === 'association' || edge.kind === 'objectLink') ends.sort()
    const key = JSON.stringify([
      edge.kind,
      ends,
      edge.guard?.trim() ?? '',
      edge.label?.trim() ?? '',
      edge.wholeEnd,
      edge.navigability === 'both' ? 'both' : edge.navigability && edge[edge.navigability],
    ])
    if (relations.has(key))
      issues.push({
        id: edge.id,
        severity: 'warning',
        message: `存在重复的${relationNames[edge.kind]}关系，请核对后保留需要的关系`,
      })
    relations.add(key)
  }
  return issues
}

export function emptyDiagram(type: DiagramType = 'usecase'): Diagram {
  return {
    schemaVersion: type === 'free' ? 5 : type === 'usecase' ? 2 : 3,
    id: newId(),
    title: type === 'free' ? '未命名图纸' : `未命名${diagramDefinitions[type].name}`,
    diagramType: type,
    revision: 0,
    nodes: [],
    edges: [],
  }
}
