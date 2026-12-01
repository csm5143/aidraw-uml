import { z } from 'zod'
import {
  clone,
  diagramSchema,
  makeEdge,
  makeNode,
  newId as newModelId,
  nodeKindSchema,
  nodeNames,
  relationNames,
  relationSchema,
  translateInternalPaths,
  validateDiagram,
  worldPosition,
  type ClassMember,
  type Diagram,
  type DiagramEdge,
} from '../core/model'
import { deploymentKinds, isDeploymentKind } from '../core/deployment'
import {
  assignContainer,
  assertStereotypeGrowthFits,
  containmentLabel,
  isNestedKind,
} from '../core/containment'
import { rerouteMovedNestedLinks } from '../core/nested-routing'
import { canConnect, edgeCaption, edgeDiagramType, isSequenceRelation } from '../core/uml'
import { messageBottom, messageRange, SEQUENCE } from '../core/constraints'
import { contentSize, instanceTitle, memberText } from '../core/notation'
import { assignLane, fitsLane, laneBounds, SWIMLANE } from '../core/swimlanes'
import { inspectDrawing } from '../core/checks'
import type { EditorEngine } from '../core/editor'
import type { Candidate } from './compile'
import { routeEditedActivity, routeEditedComponentEdge, separateAiLines } from './ai-local-routing'
import { measureAiRoutes } from './ai-route-checks'
import { applyLayoutOperation, layoutOperations } from './ai-local-layout'
import {
  addCommunicationMessage,
  communicationMessageSchema,
  communicationNumber,
} from '../core/communication'
import {
  canConnectComposite,
  compositePortSchema,
  isCompositeConnector,
  syncCompositePorts,
} from '../core/composite'
import { routeCompositeConnectors } from '../core/orthogonal-layout'
import {
  profileAttributeSchema,
  profileAttributeText,
  profileConstraintLabel,
  profileConstraintText,
} from '../core/profile'

const id = z.string().min(1).max(100)
const newId = z.string().regex(/^[A-Za-z0-9_-]{1,50}$/)
const text = z.string().max(300)
const name = text.trim().min(1)
const section = z.enum(['attributes', 'operations'])
const communicationFields = communicationMessageSchema.omit({ id: true }).partial()
const slotName = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[^\r\n]+$/)
const edgeFields = z
  .object({
    kind: relationSchema.optional(),
    label: text.optional(),
    guard: text.optional(),
    trigger: text.optional(),
    effect: text.optional(),
    sourceRole: z.string().max(100).optional(),
    targetRole: z.string().max(100).optional(),
    sourceMultiplicity: z.string().max(40).optional(),
    targetMultiplicity: z.string().max(40).optional(),
    wholeEnd: z.enum(['source', 'target']).optional(),
  })
  .strict()
const memberFields = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    type: z.string().max(120).optional(),
    visibility: z.enum(['+', '-', '#', '~']).optional(),
    parameters: text.optional(),
    static: z.boolean().optional(),
    abstract: z.boolean().optional(),
  })
  .strict()
const ordering = { reference: id, side: z.enum(['before', 'after']) }

export const localOperationsSchema = z
  .array(
    z.discriminatedUnion('type', [
      z.object({ type: z.literal('rename'), id, name }).strict(),
      z
        .object({ type: z.literal('addNode'), id: newId, kind: nodeKindSchema, name, near: id.optional() })
        .strict(),
      z.object({ type: z.literal('reconnect'), id, source: id.optional(), target: id.optional() }).strict(),
      z
        .object({
          type: z.literal('addRelation'),
          id: newId,
          kind: relationSchema,
          source: id,
          target: id,
          fields: edgeFields.omit({ kind: true }).optional(),
          order: z.object(ordering).strict().optional(),
        })
        .strict(),
      z.object({ type: z.literal('removeRelation'), id }).strict(),
      z.object({ type: z.literal('removeNode'), id }).strict(),
      z.object({ type: z.literal('editRelation'), id, fields: edgeFields }).strict(),
      z.object({ type: z.literal('moveToLane'), id, group: id, lane: id }).strict(),
      z.object({ type: z.literal('moveDeployment'), id, parent: id.nullable() }).strict(),
      z.object({ type: z.literal('movePackage'), id, parent: id.nullable() }).strict(),
      z
        .object({
          type: z.literal('setStereotypeAttribute'),
          id,
          attribute: id.optional(),
          fields: profileAttributeSchema.omit({ id: true, defaultValue: true }).partial().extend({
            defaultValue: profileAttributeSchema.shape.defaultValue.removeDefault().optional(),
          }),
        })
        .strict(),
      z.object({ type: z.literal('removeStereotypeAttribute'), id, attribute: id }).strict(),
      z
        .object({
          type: z.literal('setStereotypeConstraint'),
          id,
          constraint: id.optional(),
          text: profileConstraintText,
        })
        .strict(),
      z.object({ type: z.literal('removeStereotypeConstraint'), id, constraint: id }).strict(),
      z.object({ type: z.literal('setCompositePort'), id, position: compositePortSchema.partial() }).strict(),
      z
        .object({
          type: z.literal('setPartType'),
          id,
          partType: z
            .string()
            .trim()
            .max(100)
            .regex(/^[^\r\n]*$/),
        })
        .strict(),
      z.object({ type: z.literal('renameLane'), id, lane: id, name }).strict(),
      z.object({ type: z.literal('editMember'), id, section, member: id, fields: memberFields }).strict(),
      z
        .object({
          type: z.literal('addMember'),
          id,
          section,
          member: newId,
          fields: memberFields.required({ name: true }),
        })
        .strict(),
      z.object({ type: z.literal('removeMember'), id, section, member: id }).strict(),
      z
        .object({
          type: z.literal('setInstanceClass'),
          id,
          className: z
            .string()
            .trim()
            .max(100)
            .regex(/^[^\r\n]*$/),
        })
        .strict(),
      z.object({ type: z.literal('addObjectSlot'), id, slot: newId, name: slotName, value: text }).strict(),
      z
        .object({
          type: z.literal('editObjectSlot'),
          id,
          slot: id,
          name: slotName.optional(),
          value: text.optional(),
        })
        .strict(),
      z.object({ type: z.literal('removeObjectSlot'), id, slot: id }).strict(),
      z
        .object({
          type: z.literal('addCommunicationMessage'),
          id,
          message: newId,
          label: communicationMessageSchema.shape.label,
          direction: communicationMessageSchema.shape.direction,
          kind: communicationMessageSchema.shape.kind.default('sync'),
          after: communicationNumber.optional(),
        })
        .strict(),
      z
        .object({ type: z.literal('editCommunicationMessage'), id, message: id, fields: communicationFields })
        .strict(),
      z.object({ type: z.literal('removeCommunicationMessage'), id, message: id }).strict(),
      z
        .object({
          type: z.literal('stateBehavior'),
          id,
          fields: z.object({ entry: text.optional(), do: text.optional(), exit: text.optional() }).strict(),
        })
        .strict(),
      z.object({ type: z.literal('moveMessage'), id, ...ordering }).strict(),
      z
        .object({
          type: z.literal('editFragment'),
          id,
          fields: z.object({ guard: text.optional(), elseGuard: text.optional() }).strict(),
        })
        .strict(),
      z.object({ type: z.literal('separateLines'), ids: z.array(id).min(1).max(8) }).strict(),
      ...layoutOperations,
    ]),
  )
  .min(1)
  .max(16)
type Operation = z.infer<typeof localOperationsSchema>[number]

export function assertLocalSelection(prompt: string, selection: string[], operations: Operation[]) {
  if (
    !selection.length ||
    !/(?:选中|这(?:几|些)?(?:根|条|个)?\s*(?:连?线|关系|节点|用例|类|对象|实例|状态|消息|图形|生命线|产物|组件|运行环境|设备|子包|包))/.test(
      prompt,
    )
  )
    return
  const selected = new Set(selection)
  for (const op of operations) {
    if ((op.type === 'setInstanceClass' || 'slot' in op) && !selected.has(op.id))
      throw Error('属性操作只能修改选中的实例，请核对选区。')
    const layoutIds =
      'ids' in op ? op.ids : op.type === 'positionLabel' || op.type === 'insertMessageGap' ? [op.id] : []
    if (layoutIds.some((id) => !selected.has(id)))
      throw Error('指令引用了画布选区，排版操作只能调整选中的目标。')
  }
  const touchesSelection = operations.some((op) => {
    if ('ids' in op) return op.ids.some((id) => selected.has(id))
    if (op.type === 'addRelation') return selected.has(op.source) || selected.has(op.target)
    if (op.type === 'addNode') return !!op.near && selected.has(op.near)
    return selected.has(op.id)
  })
  if (!touchesSelection)
    throw Error('指令引用了画布选区，但操作没有指向任何已选对象。请核对选区或向用户澄清。')
}

export const localCanvasSchema = z
  .object({
    document: diagramSchema,
    selected: z.array(id).max(100),
  })
  .strict()
  .refine((canvas) => JSON.stringify(semanticCanvas(canvas).document).length <= 480000)

export function semanticCanvas({ document, selected }: { document: Diagram; selected: string[] }) {
  const inkIds = new Set(document.nodes.filter((node) => node.kind === 'freehand').map(({ id }) => id))
  return inkIds.size
    ? {
        document: { ...document, nodes: document.nodes.filter(({ id }) => !inkIds.has(id)) },
        selected: selected.filter((id) => !inkIds.has(id)),
      }
    : { document, selected }
}

const alignmentWords = {
  左对齐: 'left',
  右对齐: 'right',
  顶部对齐: 'top',
  底部对齐: 'bottom',
  水平居中: 'center',
  垂直居中: 'middle',
  水平等距: 'distributeX',
  垂直等距: 'distribute',
} as const

export function resolveSelectedLayout(
  prompt: string,
  { document, selected }: z.infer<typeof localCanvasSchema>,
) {
  const command = prompt
    .trim()
    .replace(/^(?:请\s*)?(?:把\s*|将\s*)?/, '')
    .replace(/[。！!]$/, '')
  const nodes = document.nodes.filter(({ id }) => selected.includes(id)).map(({ id }) => id)
  const edges = document.edges.filter(({ id }) => selected.includes(id)).map(({ id }) => id)
  const prefix = /^(?:选中(?:的)?|这(?:些|几个|个))(?:图形|节点|类|用例|状态|动作|生命线)?\s*/
  const alignment = command.replace(prefix, '').replace(/分布$/, '')
  let operations: Operation[] | undefined
  if (Object.hasOwn(alignmentWords, alignment)) {
    const mode = alignmentWords[alignment as keyof typeof alignmentWords]
    const minimum = mode.startsWith('distribute') ? 3 : 2
    if (nodes.length < minimum)
      return { action: 'question' as const, message: `请先选中至少 ${minimum} 个要调整的图形。` }
    operations = [{ type: 'alignNodes', ids: nodes, mode }]
  } else if (prefix.test(command)) {
    const movement = /^向?(上|下|左|右)(?:移|移动)\s*(\d{1,3})\s*(?:像素|px)$/iu.exec(
      command.replace(prefix, ''),
    )
    if (movement) {
      const pixels = Number(movement[2]),
        direction = movement[1]
      if (!nodes.length) return { action: 'question' as const, message: '请先选中要移动的图形。' }
      if (pixels > 240) return { action: 'reply' as const, message: '一次最多微移 240 像素，请缩短距离。' }
      operations = [
        {
          type: 'nudgeNodes',
          ids: nodes,
          dx: direction === '左' ? -pixels : direction === '右' ? pixels : 0,
          dy: direction === '上' ? -pixels : direction === '下' ? pixels : 0,
        },
      ]
    }
  }
  if (
    /^(?:选中(?:的)?|这(?:几根|几条|根|条|些))(?:重叠的)?(?:线|连线|折线)(?:分开|错开|重新走线|绕开图形)$/u.test(
      command,
    )
  ) {
    if (!edges.length || edges.length > 8)
      return { action: 'question' as const, message: '请先选中 1 到 8 条要调整路径的连线。' }
    operations = [{ type: 'separateLines', ids: edges }]
  }
  if (!operations) return
  if (nodes.length > 40 && operations[0].type !== 'separateLines')
    return { action: 'reply' as const, message: '一次最多调整 40 个图形，请缩小选区。' }
  try {
    buildLocalEdit(document, operations)
    return { action: 'edit' as const, operations }
  } catch (error) {
    return { action: 'reply' as const, message: error instanceof Error ? error.message : '无法调整该选区。' }
  }
}

export function resolveSelectedReconnect(prompt: string, canvas: z.infer<typeof localCanvasSchema>) {
  const match =
    /^(?:请\s*)?(?:把\s*|将\s*)?(?:这(?:根|条)\s*(?:连?线|关系|消息)|选中(?:的)?(?:这(?:根|条))?\s*(?:连?线|关系|消息))(?:的)?\s*(起点|终点|发送者|接收者)?\s*(?:改接到|改连到|重新接到|接到|改为|改成)\s*([^，。！？；,!?;\n]+?)(?:\s*[,，]\s*其他(?:不动|保持不变))?[。！!]?$/u.exec(
      prompt.trim(),
    )
  if (!match) return
  const { document, selected } = canvas
  const edges = document.edges.filter(({ id }) => selected.includes(id))
  if (edges.length !== 1) {
    return { action: 'question' as const, message: '请在画布上只选中要改接的那条线，再发送这条指令。' }
  }
  const [, endpoint, label] = match
  if (!endpoint) return { action: 'question' as const, message: '要改接这条线的起点还是终点？' }
  const targetLabel = label
    .trim()
    .replace(/^[「“"『]|[」”"』]$/g, '')
    .trim()
  const targets = document.nodes.filter((node) => node.label === targetLabel)
  if (targets.length > 1)
    return {
      action: 'question' as const,
      message: `画布上有多个「${targetLabel}」，请补充它所在的泳道或位置。`,
    }
  if (!targets.length) return // Give the model a chance to resolve descriptions rather than exact names.
  const end = endpoint === '起点' || endpoint === '发送者' ? 'source' : 'target'
  const operations: Operation[] = [{ type: 'reconnect', id: edges[0].id, [end]: targets[0].id }]
  try {
    buildLocalEdit(document, operations)
    return { action: 'edit' as const, operations }
  } catch (error) {
    return {
      action: 'reply' as const,
      message: error instanceof Error ? error.message : '这个端点无法改接到所选图形。',
    }
  }
}

export function resolveSelectedContainment(
  prompt: string,
  { document, selected }: z.infer<typeof localCanvasSchema>,
) {
  const match =
    /^(?:请\s*)?(?:把|将)?\s*(?:选中(?:的)?|这(?:个|项))\s*(部署产物|产物|运行环境|节点|图形|子包|包)\s*(?:移到|放入|放到|部署到|移入|归入)\s*(.{1,100}?)\s*[。！!]?$/u.exec(
      prompt.trim(),
    )
  if (!match || !['deployment', 'package', 'free'].includes(document.diagramType)) return
  const isPackage =
    ['包', '子包'].includes(match[1]) ||
    document.diagramType === 'package' ||
    (match[1] === '图形' &&
      document.nodes.some((node) => selected.includes(node.id) && node.kind === 'package'))
  const nodes = document.nodes.filter(
    (n) => selected.includes(n.id) && (isPackage ? n.kind === 'package' : isDeploymentKind(n.kind)),
  )
  if (nodes.length !== 1) {
    if (document.diagramType === 'free' && !nodes.length) return
    return {
      action: 'question' as const,
      message: isPackage ? '请只选中要移动的包。' : '请只选中要移动的部署产物或节点。',
    }
  }
  const label = match[2].trim()
  const unquote = (value: string) => value.replace(/^[「“"]|[」”"]$/gu, '')
  const targetName = (name: string) =>
    document.nodes.filter(
      (n) => n.label === unquote(name) && (isPackage ? n.kind === 'package' : isDeploymentKind(n.kind)),
    )
  let targets = targetName(label)
  if (!targets.length) targets = targetName(label.replace(/[里内中]$/u, ''))
  const root = isPackage ? /^(?:顶层|顶层包|最外层)$/u.test(label) : /^(?:外部|画布外层)$/u.test(label)
  if (!targets.length && !root) return
  if (targets.length > 1)
    return { action: 'question' as const, message: '有多个同名目标，请先区分名称，或说明具体位置。' }
  const operations: Operation[] = [
    { type: isPackage ? 'movePackage' : 'moveDeployment', id: nodes[0].id, parent: targets[0]?.id ?? null },
  ]
  try {
    buildLocalEdit(document, operations)
    return { action: 'edit' as const, operations }
  } catch (error) {
    return {
      action: 'reply' as const,
      message: error instanceof Error ? error.message : '无法调整图形归属。',
    }
  }
}

const renameKinds: Partial<Record<string, Diagram['nodes'][number]['kind'][]>> = {
  用例: ['usecase'],
  参与者: ['actor'],
  类: ['class'],
  接口: ['interface'],
  状态: ['state'],
  动作: ['action'],
  生命线: ['lifeline'],
  包: ['package'],
  子包: ['package'],
  对象: ['objectInstance'],
  实例: ['objectInstance'],
}

export function resolveSelectedRename(
  prompt: string,
  { document, selected }: z.infer<typeof localCanvasSchema>,
) {
  const match =
    /^(?:请\s*)?(?:(?:把|将)\s*)?(?:选中(?:的)?|这(?:个|条))\s*(图形|节点|用例|参与者|类|接口|对象|实例|状态|动作|生命线|消息|子包|包)(?:的(?:名称|文字|文本))?\s*(?:改名(?:为|叫)|重命名(?:为|成)|(?:改成|改为))\s*(?:「([^」\n]+)」|“([^”\n]+)”|"([^"\n]+)"|([^，,；;。！？!?\n「」“”"]+?))\s*[。！!]?$/.exec(
      prompt.trim(),
    )
  if (!match) return
  const [, kind, quoted, doubleQuoted, asciiQuoted, bare] = match
  if (
    bare &&
    /并(?:且|将|把|修改|添加|移动)|然后|再(?:将|把|添加|修改|移动|连)|同时|根据|参考|附件/u.test(bare)
  )
    return
  const next = name.safeParse(quoted ?? doubleQuoted ?? asciiQuoted ?? bare)
  if (!next.success) return
  if (
    !/改名|重命名|(?:名称|文字|文本)\s*(?:改成|改为)/u.test(prompt) &&
    (bare || /^(?:接口|类|普通状态|终止状态|异步消息|同步消息|返回消息|决策|动作)$/u.test(next.data))
  )
    return
  const nodes = document.nodes.filter(
    ({ id, kind: nodeKind }) =>
      selected.includes(id) && (!renameKinds[kind] || renameKinds[kind]?.includes(nodeKind)),
  )
  const messages = document.edges.filter(({ id, kind }) => selected.includes(id) && isSequenceRelation(kind))
  const target = kind === '消息' ? messages[0] : nodes[0]
  if (selected.length !== 1 || !target)
    return { action: 'question' as const, message: `请在画布上只选中一个要改名的${kind}，再发送这条指令。` }
  const operations: Operation[] =
    kind === '消息'
      ? [{ type: 'editRelation', id: target.id, fields: { label: next.data } }]
      : [{ type: 'rename', id: target.id, name: next.data }]
  try {
    buildLocalEdit(document, operations)
    return { action: 'edit' as const, operations }
  } catch (error) {
    return {
      action: 'reply' as const,
      message: error instanceof Error ? error.message : '无法修改所选图元的名称。',
    }
  }
}

export function resolveObjectSlotEdit(
  prompt: string,
  { document, selected }: z.infer<typeof localCanvasSchema>,
) {
  const instances = document.nodes.filter((node) => node.instance)
  if (!instances.length) return
  const match =
    /^(?:请\s*)?(?:把|将)\s*([^，,；;。！？!?\n]+?)的\s*([^，,；;。！？!?\n]+?)\s*(?:改为|改成|设为)\s*([^，,；;。！？!?\n]+?)\s*[。！!]?$/.exec(
      prompt.trim(),
    )
  if (!match) return
  const [, reference, field, input] = match
  if (/并(?:且|将|把|修改|添加|移动)|然后|再(?:将|把|添加|修改|移动|连)|同时|根据|参考|附件/u.test(input))
    return
  const unquote = (value: string) => value.trim().replace(/^[「“"‘']|[」”"’']$/g, '')
  const fromSelection = /^(?:选中(?:的)?(?:对象|实例|对象实例)?|(?:这个|该)(?:对象|实例|对象实例))$/u.test(
    reference.trim(),
  )
  const targets = fromSelection
    ? instances.filter((node) => selected.includes(node.id))
    : instances.filter(
        (node) => node.label === unquote(reference) || instanceTitle(node) === unquote(reference),
      )
  const exactSelection = targets.filter((node) => selected.includes(node.id))
  const target =
    targets.length === 1 ? targets[0] : exactSelection.length === 1 ? exactSelection[0] : undefined
  if (!target) {
    if (!fromSelection && targets.length === 0) return
    return { action: 'question' as const, message: '请在画布上选中一个要修改的实例，再发送这条指令。' }
  }
  const slot = target.instance!.slots.find(({ name }) => name === unquote(field))
  if (!slot) return
  const value = unquote(input)
  if (slot.value === value)
    return { action: 'reply' as const, message: `「${slot.name}」已经是「${value}」。` }
  const operations: Operation[] = [{ type: 'editObjectSlot', id: target.id, slot: slot.id, value }]
  try {
    buildLocalEdit(document, operations)
    return { action: 'edit' as const, operations }
  } catch (error) {
    return {
      action: 'reply' as const,
      message: error instanceof Error ? error.message : '无法修改实例属性。',
    }
  }
}

export function resolveCommunicationEdit(prompt: string, { document }: z.infer<typeof localCanvasSchema>) {
  const links = document.edges.filter((edge) => edge.messages?.length)
  if (!links.length) return
  const plain = prompt.trim()
  const rename =
    /^(?:请\s*)?(?:把|将)\s*第\s*([\d.]+)\s*条(?:通信)?消息(?:的名称)?\s*(?:改为|改成|重命名为)\s*([^，,；;。！？!?\n]+?)\s*[。！!]?$/.exec(
      plain,
    )
  const insert =
    /^(?:请\s*)?在\s*第\s*([\d.]+)\s*条(?:通信)?消息后\s*(?:插入|加上|添加)\s*([^，,；;。！？!?\n]+?)\s*[。！!]?$/.exec(
      plain,
    )
  const match = rename ?? insert
  if (!match || !communicationNumber.safeParse(match[1]).success) return
  const [, number, input] = match
  if (/并(?:且|将|把|修改|添加|移动)|然后|同时|改接|发给|发送给|由.+发往/u.test(input)) return
  const label = input.trim().replace(/^[「“"‘']|[」”"’']$/g, '')
  const link = links.find((edge) => edge.messages!.some((message) => message.number === number))
  const message = link?.messages?.find((item) => item.number === number)
  if (!link || !message)
    return { action: 'question' as const, message: `图里没有第 ${number} 条消息，请核对编号。` }
  const operations: Operation[] = rename
    ? [{ type: 'editCommunicationMessage', id: link.id, message: message.id, fields: { label } }]
    : [
        {
          type: 'addCommunicationMessage',
          id: link.id,
          message: newModelId(),
          label,
          direction: message.direction,
          kind: 'sync',
          after: number,
        },
      ]
  try {
    buildLocalEdit(document, operations)
    return { action: 'edit' as const, operations }
  } catch (error) {
    return {
      action: 'reply' as const,
      message: error instanceof Error ? error.message : '暂时无法修改通信消息。',
    }
  }
}

export function resolveCompositeReconnect(
  prompt: string,
  { document, selected }: z.infer<typeof localCanvasSchema>,
) {
  const links = document.edges.filter((edge) => isCompositeConnector(edge.kind))
  if (!links.length) return
  const match =
    /^(?:请\s*)?(?:把|将)\s*([^，,；;。！？!?\n]+?)\s*(?:重新接到|改接到|改连到|改接至)\s*([^，,；;。！？!?\n]+?)\s*[。！!]?$/.exec(
      prompt.trim(),
    )
  if (!match || /同时|然后|并且|再(?:画|加|接|改)/u.test(match[2])) return
  const lookup = (reference: string, targets: Diagram['nodes']) => {
    const name = reference.trim().replace(/^[「“"']|[」”"']$/g, '')
    if (/^(?:这个|选中的?)(?:端口|部件)$/.test(name))
      return targets.filter((node) => selected.includes(node.id))
    const exact = targets.filter((node) => node.label === name)
    return exact.length ? exact : targets.filter((node) => node.label === name.replace(/(?:端口|部件)$/u, ''))
  }
  const endpoints = document.nodes.filter((node) => node.port || node.kind === 'compositePart')
  const from = lookup(match[1], endpoints),
    to = lookup(match[2], endpoints)
  if (!from.length || !to.length) return
  if (from.length !== 1 || to.length !== 1)
    return { action: 'question' as const, message: '有同名部件或端口，请提供所属部件或选中要改接的连线。' }
  const matches = links.filter((edge) => edge.source === from[0].id || edge.target === from[0].id)
  const chosen = matches.filter((edge) => selected.includes(edge.id))
  const edge = chosen.length === 1 ? chosen[0] : matches.length === 1 ? matches[0] : undefined
  if (!edge)
    return { action: 'question' as const, message: '请选中从这个端点出发的那条连接，再发出改接指令。' }
  const end = edge.source === from[0].id ? 'target' : 'source'
  const operations: Operation[] = [{ type: 'reconnect', id: edge.id, [end]: to[0].id }]
  try {
    buildLocalEdit(document, operations)
    return { action: 'edit' as const, operations }
  } catch (error) {
    return {
      action: 'reply' as const,
      message: error instanceof Error ? error.message : '暂时无法改接这条连接。',
    }
  }
}

export function describeLocalCanvas(canvas: z.infer<typeof localCanvasSchema>, geometry = true) {
  const { document: doc, selected } = semanticCanvas(canvas)
  const priority = new Set(selected)
  for (const e of doc.edges)
    if (priority.has(e.id)) {
      priority.add(e.source)
      priority.add(e.target)
    }
  const nodes = doc.nodes.toSorted((a, b) => Number(priority.has(b.id)) - Number(priority.has(a.id)))
  const edges = doc.edges.toSorted((a, b) => Number(priority.has(b.id)) - Number(priority.has(a.id)))
  const limit = 90
  const context = {
    selected,
    total: { nodes: nodes.length, edges: edges.length },
    ...(nodes.length > limit || edges.length > limit ? { partial: true } : {}),
    nodes: nodes.slice(0, limit).map((n) => {
      const position = geometry ? worldPosition(n, doc.nodes) : undefined
      return {
        id: n.id,
        kind: n.kind,
        label: n.label,
        ...(position && {
          x: Math.round(position.x),
          y: Math.round(position.y),
          width: Math.round(n.width),
          height: Math.round(n.height),
        }),
        parent: n.parentId,
        lane: n.laneId,
        locked: n.locked || undefined,
        lanes: n.lanes?.map(({ id, name }) => ({ id, name })),
        classifier: n.classifier,
        instance: n.instance,
        stereotype: n.stereotype,
        port: n.port,
        partType: n.partType,
        behavior: n.behavior,
        fragment: n.fragment && {
          operator: n.fragment.operator,
          guard: n.fragment.guard,
          elseGuard: n.fragment.elseGuard,
        },
      }
    }),
    edges: edges.slice(0, limit).map((e) => ({
      id: e.id,
      kind: e.kind,
      source: e.source,
      target: e.target,
      y: e.messageY,
      label: e.label,
      messages: e.messages,
      guard: e.guard,
      trigger: e.trigger,
      effect: e.effect,
      sourceRole: e.sourceRole,
      targetRole: e.targetRole,
      sourceMultiplicity: e.sourceMultiplicity,
      targetMultiplicity: e.targetMultiplicity,
      wholeEnd: e.wholeEnd,
      ...(geometry && {
        routing: e.routing,
        ...(edgeCaption(e).trim() && { labelPosition: e.labelPosition }),
      }),
    })),
  }
  let budget = 48000
  const fit = <T>(items: T[], allowance: number) => {
    const retained: T[] = []
    let remaining = allowance
    for (const item of items) {
      const size = JSON.stringify(item).length
      if (size > remaining) break
      remaining -= size
      retained.push(item)
    }
    budget -= allowance - remaining
    return retained
  }
  const retainedNodes = fit(context.nodes, 32000)
  const retainedEdges = fit(context.edges, budget)
  return {
    ...context,
    nodes: retainedNodes,
    edges: retainedEdges,
    partial:
      context.partial ||
      retainedNodes.length < nodes.length ||
      retainedEdges.length < edges.length ||
      undefined,
  }
}

type Change = { id: string; action: '新增' | '删除' | '调整'; kind: '图形' | '关系'; label: string }
export type LocalCandidate = Candidate & { changes: Change[] }

function find<T extends { id: string }>(items: T[], id: string, type: string) {
  const item = items.find((item) => item.id === id)
  if (!item) throw Error(`找不到${type}（${id}），请核对编号。`)
  return item
}

function placeNode(doc: Diagram, operation: Extract<Operation, { type: 'addNode' }>) {
  if (
    ![
      ...deploymentKinds,
      'package',
      'actor',
      'usecase',
      'class',
      'objectInstance',
      'communicationParticipant',
      'profileMetaclass',
      'interface',
      'component',
      'action',
      'decision',
      'state',
      'lifeline',
    ].includes(operation.kind)
  )
    throw Error('这类图形需要在画布上添加。')
  const near = operation.near ? find(doc.nodes, operation.near, '参考图形') : undefined
  const boundaries = doc.nodes.filter((node) => node.kind === 'boundary')
  const laneId = ['action', 'decision'].includes(operation.kind) ? near?.laneId : undefined
  const parent =
    operation.kind === 'usecase'
      ? (doc.nodes.find(
          (node) =>
            node.kind === 'boundary' && node.id === (near?.kind === 'boundary' ? near.id : near?.parentId),
        ) ?? (boundaries.length === 1 ? boundaries[0] : undefined))
      : laneId
        ? doc.nodes.find((node) => node.id === near?.parentId && node.kind === 'swimlaneGroup')
        : undefined
  if (operation.kind === 'usecase' && boundaries.length > 1 && !parent)
    throw Error('请指定新用例所属的系统边界。')
  const node = { ...makeNode(operation.kind, { x: 0, y: 0 }), id: operation.id, label: operation.name }
  if (
    node.kind === 'component' ||
    node.kind === 'profileMetaclass' ||
    node.classifier ||
    node.instance ||
    isNestedKind(node.kind)
  )
    node.height = Math.max(node.height, contentSize(node).height)
  if (parent) node.parentId = parent.id
  if (parent && laneId) {
    node.laneId = laneId
    if (doc.diagramType === 'activity') doc.schemaVersion = 4
  }
  const reference = near && near !== parent ? worldPosition(near, doc.nodes) : undefined
  const siblings = doc.nodes.filter((n) => n.parentId === node.parentId)
  const origin =
    operation.kind === 'lifeline'
      ? {
          x: Math.max(0, ...siblings.filter((n) => n.kind === 'lifeline').map((n) => n.x + n.width)) + 56,
          y: siblings.find((n) => n.kind === 'lifeline')?.y ?? 32,
        }
      : parent && laneId
        ? { x: laneBounds(parent, laneId).x + SWIMLANE.padding, y: SWIMLANE.header + SWIMLANE.padding }
        : parent
          ? { x: 28, y: 64 }
          : reference && near
            ? { x: reference.x + near.width + 36, y: reference.y }
            : { x: 32, y: 32 }
  const collides = (x: number, y: number) =>
    siblings.some(
      (n) =>
        x < n.x + n.width + 16 &&
        x + node.width + 16 > n.x &&
        y < n.y + n.height + 16 &&
        y + node.height + 16 > n.y,
    )
  for (let row = 0; row < 24; row++)
    for (let col = 0; col < (operation.kind === 'lifeline' ? 1 : 12); col++) {
      const x = origin.x + col * (node.width + 28)
      const y = origin.y + row * (node.height + 28)
      if (parent && (x + node.width > parent.width - 16 || y + node.height > parent.height - 16)) continue
      if (parent && laneId && !fitsLane(node, parent, laneId, { x, y })) continue
      if (collides(x, y)) continue
      Object.assign(node, { x, y })
      return node
    }
  throw Error('找不到足够空间放置新图形，请先腾出位置。')
}

function messagePosition(
  doc: Diagram,
  edge: DiagramEdge,
  order?: { reference: string; side: 'before' | 'after' },
) {
  const all = doc.edges
    .filter((e) => e.messageY !== undefined && e.id !== edge.id)
    .toSorted((a, b) => a.messageY! - b.messageY! || a.id.localeCompare(b.id))
  const reference = order ? find(all, order.reference, '参考消息') : undefined
  const slot = reference ? all.indexOf(reference) + Number(order?.side === 'after') : all.length
  const { min, max } = messageRange(doc, edge)
  const before = all[slot - 1]
  const after = all[slot]
  const low = Math.max(min, before ? messageBottom(before) + 24 : min)
  const high = Math.min(
    max,
    after ? after.messageY! - 24 - (edge.source === edge.target ? SEQUENCE.selfHeight : 0) : max,
  )
  if (low > high) throw Error('相邻消息的时间间隔不足，请在画布上先留出一行。')
  if (edge.messageY !== undefined && edge.messageY >= low && edge.messageY <= high) return edge.messageY
  const next = after ? Math.round((low + high) / 2) : low
  if (edge.messageY !== undefined) {
    const region = (y: number) =>
      doc.nodes
        .filter((n) => n.fragment)
        .map((n) => (y < n.y || y >= n.y + n.height ? 0 : y < n.y + n.fragment!.divider ? 1 : 2))
    if (JSON.stringify(region(next)) !== JSON.stringify(region(edge.messageY)))
      throw Error('移动会跨越组合片段或分支边界，请先确认片段范围。')
  }
  return next
}

function checkRelation(doc: Diagram, edge: DiagramEdge) {
  if (edge.kind === 'freeLine') {
    if (edge.source && edge.source === edge.target) throw Error('自由线的两个端点不能接在同一个图形。')
    return
  }
  const a = find(doc.nodes, edge.source, '起点'),
    b = find(doc.nodes, edge.target, '终点')
  if (!canConnect(doc.diagramType, a.kind, b.kind, edge.kind, a.id === b.id))
    throw Error('关系与起点或终点类型不匹配。')
  if (isCompositeConnector(edge.kind) && !canConnectComposite(doc, edge))
    throw Error('组装连接需要同一外框内的不同部件，委派连接需要外层端口和内部部件。')
  const type = edgeDiagramType(doc, edge)
  if (type === 'state' && a.kind === 'stateInitial' && (edge.trigger || edge.guard || edge.effect))
    throw Error('初始状态的转移不能带触发、条件或效果。')
  if (type === 'state' && a.kind === 'choice' && edge.trigger)
    throw Error('选择节点的出线使用条件，不带触发。')
  const parallel = doc.edges.filter((other) => other.id !== edge.id && other.source === edge.source)
  if (a.kind === 'stateInitial' && parallel.length) throw Error('初始状态只能有一条出线。')
  if (
    ['decision', 'choice'].includes(a.kind) &&
    edge.guard?.trim() &&
    parallel.some((other) => other.guard?.trim() === edge.guard?.trim())
  )
    throw Error('同一分支节点已有相同的出线条件。')
  if (edge.kind === 'composition') {
    const whole = edge.wholeEnd === 'target' ? edge.targetMultiplicity : edge.sourceMultiplicity
    if (whole?.trim() && !['0', '1', '0..1', '1..1', '0..0'].includes(whole.trim()))
      throw Error('组合关系的整体端多重性上限是 1。')
  }
  const key = (e: DiagramEdge) =>
    JSON.stringify([
      e.kind,
      ...(['association', 'communicationPath', 'objectLink'].includes(e.kind)
        ? [e.source, e.target].sort()
        : [e.source, e.target]),
      e.label || '',
      e.trigger || '',
      e.guard || '',
      e.effect || '',
      e.sourceRole || '',
      e.targetRole || '',
      e.sourceMultiplicity || '',
      e.targetMultiplicity || '',
      e.wholeEnd ?? '',
    ])
  if (!isSequenceRelation(edge.kind) && doc.edges.some((e) => e.id !== edge.id && key(e) === key(edge)))
    throw Error('修改会产生一条重复的关系。')
}

function patchRelation(doc: Diagram, edge: DiagramEdge, fields: z.infer<typeof edgeFields>) {
  const kind = fields.kind ?? edge.kind
  if (
    (kind === 'freeLine') !== (edge.kind === 'freeLine') ||
    isSequenceRelation(kind) !== isSequenceRelation(edge.kind)
  )
    throw Error('请选择同一图种中的关系类型。')
  const probe = { ...edge, kind }
  const type = edgeDiagramType(doc, probe)
  const permitted = [
    'kind',
    'label',
    ...(type === 'activity' ? ['guard'] : []),
    ...(type === 'state' ? ['trigger', 'guard', 'effect'] : []),
    ...(type === 'class' && ['association', 'aggregation', 'composition'].includes(kind)
      ? ['sourceRole', 'targetRole', 'sourceMultiplicity', 'targetMultiplicity']
      : []),
    ...(['aggregation', 'composition'].includes(kind) ? ['wholeEnd'] : []),
  ]
  if (Object.keys(fields).some((key) => !permitted.includes(key)))
    throw Error('该关系不支持指定的文字或多重性字段。')
  if (fields.label !== undefined && ['include', 'extend', 'transition'].includes(kind))
    throw Error('用例包含／扩展采用固定标注，状态转移请使用触发、条件和效果字段。')
  for (const m of [fields.sourceMultiplicity, fields.targetMultiplicity]) {
    if (!m?.trim()) continue
    if (
      !/^(?:\*|\d+(?:\.\.(?:\d+|\*))?)$/.test(m) ||
      (m.includes('..') && m.split('..')[1] !== '*' && Number(m.split('..')[0]) > Number(m.split('..')[1]))
    )
      throw Error('多重性应使用 1、0..1 或 0..* 这类有效范围。')
  }
  if (kind !== edge.kind) {
    for (const key of [
      'sourceRole',
      'targetRole',
      'sourceMultiplicity',
      'targetMultiplicity',
      'wholeEnd',
    ] as const)
      if (!permitted.includes(key)) delete edge[key]
  }
  Object.assign(edge, fields)
}

function updateMember(
  doc: Diagram,
  op: Extract<Operation, { type: 'editMember' | 'addMember' | 'removeMember' }>,
) {
  const node = find(doc.nodes, op.id, '类或接口')
  const members = node.classifier?.[op.section]
  if (!members) throw Error('只有类和接口有成员。')
  if (op.type === 'removeMember') {
    find(members, op.member, '成员')
    members.splice(
      members.findIndex((m) => m.id === op.member),
      1,
    )
    return
  }
  if (op.section === 'attributes' && (op.fields.parameters !== undefined || op.fields.abstract !== undefined))
    throw Error('属性没有参数或抽象操作标志。')
  const old = op.type === 'editMember' ? find(members, op.member, '成员') : undefined
  const member: ClassMember = {
    id: op.member,
    name: '',
    visibility: op.section === 'attributes' ? '-' : '+',
    type: '',
    ...old,
    ...op.fields,
  }
  if (
    members.some(
      (m) =>
        m !== old &&
        (m.id === member.id ||
          (m.name === member.name &&
            (op.section === 'attributes' ||
              (m.parameters ?? '').replace(/\s+/g, '') === (member.parameters ?? '').replace(/\s+/g, '')))),
    )
  )
    throw Error('同一个类里已有相同的成员，或成员编号重复。')
  if (old) Object.assign(old, member)
  else {
    if (members.length >= 60) throw Error('成员数量已达上限。')
    members.push(member)
  }
}

function unfinishedActivityPaths(document: Diagram) {
  const ends = document.nodes.filter((n) => n.kind === 'activityFinal' || n.kind === 'flowFinal')
  const starts = document.nodes.filter((n) => n.kind === 'initial')
  if (!ends.length || !starts.length) return []
  const flow = document.edges.filter((e) => e.kind === 'controlFlow')
  const reached = new Set(starts.map((n) => n.id)),
    finishes = new Set(ends.map((n) => n.id))
  for (const id of reached) for (const edge of flow) if (edge.source === id) reached.add(edge.target)
  for (const id of finishes) for (const edge of flow) if (edge.target === id) finishes.add(edge.source)
  return document.nodes.filter((n) => reached.has(n.id) && !finishes.has(n.id))
}

export function buildLocalEdit(
  base: Diagram,
  raw: unknown,
  compareTo = base,
  { removeObsoleteFlowNodes = false } = {},
): LocalCandidate {
  const operations = localOperationsSchema.safeParse(raw)
  if (!operations.success) throw Error('改图操作的类型或字段有误。')
  const validated = validateDiagram(base)
  const original = compareTo === base ? validated : validateDiagram(compareTo)
  const doc = clone(validated)
  const nodesWithContent = new Set<string>()
  const used = new Set([...doc.nodes, ...doc.edges].map(({ id }) => id))
  const reserve = (id: string) => {
    if (used.has(id)) throw Error('新图元编号已使用。')
    used.add(id)
  }
  const touchedEdges = new Set<string>()
  const reroute = new Set<string>()
  for (const op of operations.data) {
    if (
      op.type === 'alignNodes' ||
      op.type === 'nudgeNodes' ||
      op.type === 'positionLabel' ||
      op.type === 'insertMessageGap'
    ) {
      applyLayoutOperation(doc, op)
      continue
    }
    if (op.type === 'separateLines') {
      separateAiLines(doc, op.ids)
      continue
    }
    if (op.type === 'addNode') {
      reserve(op.id)
      doc.nodes.push(placeNode(doc, op))
      continue
    }
    if (op.type === 'addRelation') {
      if (op.kind === 'freeLine') throw Error('请使用图形之间的 UML 关系，或在画布添加自由线。')
      reserve(op.id)
      const edge = { ...makeEdge(op.source, op.target, op.kind), id: op.id }
      if (op.fields) patchRelation(doc, edge, op.fields)
      if (isSequenceRelation(edge.kind)) edge.messageY = messagePosition(doc, edge, op.order)
      else if (op.order) throw Error('仅时序消息支持顺序定位。')
      doc.edges.push(edge)
      touchedEdges.add(op.id)
      if (
        edge.kind === 'controlFlow' ||
        isCompositeConnector(edge.kind) ||
        ['component', 'deployment', 'package', 'object', 'communication', 'profile'].includes(
          edgeDiagramType(doc, edge),
        )
      )
        reroute.add(edge.id)
      continue
    }
    if (
      op.type === 'reconnect' ||
      op.type === 'removeRelation' ||
      op.type === 'editRelation' ||
      op.type === 'moveMessage' ||
      op.type === 'addCommunicationMessage' ||
      op.type === 'editCommunicationMessage' ||
      op.type === 'removeCommunicationMessage'
    ) {
      const edge = find(doc.edges, op.id, '连线')
      touchedEdges.add(op.id)
      if (op.type === 'removeRelation') doc.edges = doc.edges.filter((e) => e !== edge)
      else if (op.type === 'addCommunicationMessage') {
        addCommunicationMessage(
          doc,
          edge,
          { id: op.message, label: op.label, direction: op.direction, kind: op.kind },
          op.after,
        )
      } else if (op.type === 'editCommunicationMessage' || op.type === 'removeCommunicationMessage') {
        if (!edge.messages) throw Error('请选择通信连接。')
        const message = find(edge.messages, op.message, '通信消息')
        if (op.type === 'removeCommunicationMessage')
          edge.messages = edge.messages.filter((item) => item !== message)
        else Object.assign(message, op.fields)
      } else if (op.type === 'editRelation') patchRelation(doc, edge, op.fields)
      else if (op.type === 'moveMessage') {
        if (!isSequenceRelation(edge.kind)) throw Error('只有时序消息可以调整顺序。')
        edge.messageY = messagePosition(doc, edge, op)
      } else {
        if (!op.source && !op.target) throw Error('请指定需要改接的起点或终点。')
        for (const end of ['source', 'target'] as const) {
          const to = op[end]
          if (to && edge[end] !== to) {
            find(doc.nodes, to, '图形')
            edge[end] = to
            edge[`${end}Anchor`] = { mode: 'auto' }
            delete edge[`${end}Point`]
            if (edge.kind === 'controlFlow') reroute.add(edge.id)
            if (isCompositeConnector(edge.kind)) reroute.add(edge.id)
            if (
              ['component', 'deployment', 'package', 'object', 'communication', 'profile'].includes(
                edgeDiagramType(doc, edge),
              )
            )
              reroute.add(edge.id)
          }
        }
      }
      continue
    }
    const node = find(doc.nodes, op.id, '图形')
    if (node.kind === 'freehand') throw Error('自由笔迹的修改请使用画布上的画笔属性')
    if (op.type === 'removeNode') {
      if (
        !node.instance &&
        (!removeObsoleteFlowNodes || !['action', 'state', 'decision', 'choice', 'merge'].includes(node.kind))
      )
        throw Error('可以移除对象实例，整套检查也可移除已废弃的活动或状态节点。')
      if (node.locked) throw Error('不能移除锁定的节点。')
      if (doc.edges.some((edge) => edge.source === node.id || edge.target === node.id))
        throw Error(`仍有连线接入「${node.label}」，请先明确改接或删除这些关系。`)
      doc.nodes = doc.nodes.filter((item) => item !== node)
    } else if (op.type === 'rename') {
      node.label = op.name
      nodesWithContent.add(node.id)
    } else if (op.type === 'setStereotypeAttribute' || op.type === 'removeStereotypeAttribute') {
      if (!node.stereotype) throw Error('请选择轮廓图中的构造型。')
      const { attributes } = node.stereotype
      if (op.type === 'removeStereotypeAttribute') {
        const attribute = find(attributes, op.attribute, '构造型属性')
        node.stereotype.attributes = attributes.filter((entry) => entry !== attribute)
      } else if (op.attribute) {
        if (!Object.keys(op.fields).length) throw Error('请指定要修改的构造型属性字段。')
        Object.assign(find(attributes, op.attribute, '构造型属性'), op.fields)
      } else attributes.push(profileAttributeSchema.parse({ ...op.fields, id: newModelId() }))
      nodesWithContent.add(node.id)
    } else if (op.type === 'setStereotypeConstraint' || op.type === 'removeStereotypeConstraint') {
      if (!node.stereotype) throw Error('请选择轮廓图中的构造型。')
      const { constraints } = node.stereotype
      if (op.type === 'removeStereotypeConstraint') {
        const constraint = find(constraints, op.constraint, '构造型约束')
        node.stereotype.constraints = constraints.filter((entry) => entry !== constraint)
      } else if (op.constraint) find(constraints, op.constraint, '构造型约束').text = op.text
      else constraints.push({ id: newModelId(), text: op.text })
      nodesWithContent.add(node.id)
    } else if (op.type === 'setCompositePort' || op.type === 'setPartType') {
      if (op.type === 'setPartType') {
        if (node.kind !== 'compositePart') throw Error('请选择组合结构图中的内部部件。')
        node.partType = op.partType
        nodesWithContent.add(node.id)
      } else {
        if (!node.port || node.locked) throw Error('请选择未锁定的端口。')
        Object.assign(node.port, op.position)
        for (const edge of doc.edges)
          if (edge.source === node.id || edge.target === node.id) reroute.add(edge.id)
      }
    } else if (op.type === 'moveDeployment' || op.type === 'movePackage') {
      if (op.type === 'movePackage' ? node.kind !== 'package' : !isDeploymentKind(node.kind))
        throw Error('移动操作与目标图形的类型不匹配。')
      const previous = clone(doc)
      assignContainer(doc, node.id, op.parent ?? undefined)
      translateInternalPaths(previous, doc)
      rerouteMovedNestedLinks(previous, doc)
    } else if (op.type === 'moveToLane') assignLane(doc, node.id, op.group, op.lane)
    else if (op.type === 'renameLane') {
      if (!node.lanes) throw Error('这不是泳道组。')
      const lane = find(node.lanes, op.lane, '泳道')
      if (node.lanes.some((other) => other.id !== lane.id && other.name === op.name))
        throw Error('同一泳道组内已有这个名称。')
      lane.name = op.name
    } else if (op.type === 'stateBehavior') {
      if (!node.behavior) throw Error('只有普通状态支持进入、执行和退出行为。')
      Object.assign(node.behavior, op.fields)
      nodesWithContent.add(node.id)
    } else if (op.type === 'editFragment') {
      if (!node.fragment) throw Error('这不是组合片段。')
      if (op.fields.elseGuard !== undefined && !['alt', 'par'].includes(node.fragment.operator))
        throw Error('当前片段没有第二分支。')
      Object.assign(node.fragment, op.fields)
    } else if (op.type === 'setInstanceClass' || 'slot' in op) {
      if (!node.instance) throw Error('请选择对象实例。')
      const { slots } = node.instance
      if (op.type === 'setInstanceClass') node.instance.className = op.className
      else if (op.type === 'addObjectSlot') slots.push({ id: op.slot, name: op.name, value: op.value })
      else {
        const slot = find(slots, op.slot, '实例属性')
        if (op.type === 'removeObjectSlot') node.instance.slots = slots.filter((item) => item !== slot)
        else {
          if (op.name !== undefined) slot.name = op.name
          if (op.value !== undefined) slot.value = op.value
        }
      }
      nodesWithContent.add(node.id)
    } else {
      updateMember(doc, op)
      nodesWithContent.add(node.id)
    }
  }
  for (const n of doc.nodes)
    if (
      n.classifier ||
      n.instance ||
      n.behavior ||
      n.kind === 'component' ||
      n.kind === 'compositeFrame' ||
      n.kind === 'profileFrame' ||
      n.kind === 'profileMetaclass' ||
      isNestedKind(n.kind)
    ) {
      const height = contentSize(n).height
      if (height > n.height && nodesWithContent.has(n.id)) {
        if (n.locked) throw Error(`「${n.label}」的尺寸已锁定，内容需要更多高度。`)
        assertStereotypeGrowthFits(doc, n, height)
        n.height = height
      }
    }
  for (const edge of doc.edges) if (touchedEdges.has(edge.id)) checkRelation(doc, edge)
  syncCompositePorts(doc)
  const structural = doc.edges.filter((edge) => reroute.has(edge.id) && isCompositeConnector(edge.kind))
  if (structural.length) {
    for (const edge of structural) {
      edge.routing = 'straight'
      edge.vertices = []
      edge.sourceAnchor = { mode: 'auto' }
      edge.targetAnchor = { mode: 'auto' }
    }
    routeCompositeConnectors(doc, new Set(structural.map((edge) => edge.id)))
  }
  if (
    doc.nodes.some(
      (node) =>
        (node.instance || node.stereotype || node.kind === 'profileMetaclass') &&
        nodesWithContent.has(node.id),
    )
  )
    rerouteMovedNestedLinks(validated, doc)
  if (doc.diagramType === 'activity') routeEditedActivity(validated, doc, reroute)
  for (const edge of doc.edges.filter(
    (edge) =>
      reroute.has(edge.id) &&
      ['component', 'deployment', 'package', 'object', 'communication', 'profile'].includes(
        edgeDiagramType(doc, edge),
      ),
  ))
    routeEditedComponentEdge(doc, edge)
  const document = validateDiagram(doc)
  if (
    document.diagramType === 'activity' &&
    document.edges.some((e) => e.kind === 'controlFlow' && touchedEdges.has(e.id))
  ) {
    for (const node of document.nodes.filter((n) => n.kind === 'action')) {
      const outgoing = document.edges.filter((e) => e.kind === 'controlFlow' && e.source === node.id)
      if (
        outgoing.length <= 1 ||
        !outgoing.some((e) => e.guard) ||
        !outgoing.some((e) => touchedEdges.has(e.id))
      )
        continue
      const before = validated.edges.filter((e) => e.kind === 'controlFlow' && e.source === node.id)
      if (before.length <= 1)
        throw Error(`「${node.label}」的互斥分支需要使用判断菱形，并给两条出线分别标注条件。`)
    }
    const previousDeadEnds = new Set(unfinishedActivityPaths(validated).map((n) => n.id))
    const unfinished = unfinishedActivityPaths(document).filter((n) => !previousDeadEnds.has(n.id))
    const deadEnd =
      unfinished.find((n) => !document.edges.some((e) => e.kind === 'controlFlow' && e.source === n.id)) ??
      unfinished[0]
    if (deadEnd)
      throw Error(
        `从「${deadEnd.label || '新增分支'}」无法到达终止符，请接回后续流程或连到已有的活动终止符。`,
      )
  }
  const issueKey = (issue: ReturnType<typeof inspectDrawing>[number]) =>
    JSON.stringify([issue.code, issue.id, issue.message])
  const previousIssues = new Set(inspectDrawing(original).map(issueKey))
  const warnings = inspectDrawing(document)
    .filter((issue) => !previousIssues.has(issueKey(issue)))
    .map((issue) => issue.message)
  if (
    touchedEdges.size &&
    document.edges.length <= 100 &&
    original.edges.length <= 100 &&
    document.edges.reduce((sum, edge) => sum + edge.vertices.length, 0) <= 400 &&
    original.edges.reduce((sum, edge) => sum + edge.vertices.length, 0) <= 400
  ) {
    const before = measureAiRoutes(original),
      after = measureAiRoutes(document)
    if (after.crossings > before.crossings)
      warnings.push(`这次修改增加了 ${after.crossings - before.crossings} 处连线交叉，请核对路径。`)
    if (after.overlap > before.overlap + 0.01) warnings.push('这次修改增加了连线路径重叠，请核对路径。')
  }
  return { document, changes: describeChanges(original, document), warnings: [...new Set(warnings)] }
}

function describeChanges(before: Diagram, after: Diagram): Change[] {
  const name = (doc: Diagram, id: string) => {
    const node = doc.nodes.find((n) => n.id === id)
    return node ? (node.instance ? instanceTitle(node) : node.label || nodeNames[node.kind]) : '悬空'
  }
  const edgeLabel = (doc: Diagram, e: DiagramEdge) =>
    `${name(doc, e.source)} ${['communicationPath', 'objectLink', 'communicationLink'].includes(e.kind) ? '—' : '→'} ${name(doc, e.target)} · ${relationNames[e.kind]}${e.kind !== 'communicationLink' && edgeCaption(e) ? ' · ' + edgeCaption(e) : ''}`
  const changes: Change[] = []
  for (const n of after.nodes) {
    const previous = before.nodes.find((old) => old.id === n.id)
    if (JSON.stringify(previous) === JSON.stringify(n)) continue
    const members =
      previous?.classifier && n.classifier
        ? (['attributes', 'operations'] as const).flatMap((key) => {
            const a = previous.classifier![key],
              b = n.classifier![key]
            return [...new Set([...a, ...b].map(({ id }) => id))].flatMap((id) => {
              const old = a.find((m) => m.id === id),
                next = b.find((m) => m.id === id)
              if (JSON.stringify(old) === JSON.stringify(next)) return []
              return [
                `${old ? memberText(old, key === 'operations') : '新增'} → ${next ? memberText(next, key === 'operations') : '删除'}`,
              ]
            })
          })
        : []
    const oldSlots = previous?.instance?.slots ?? []
    const nextSlots = n.instance?.slots ?? []
    const slots = [...new Set([...oldSlots, ...nextSlots].map(({ id }) => id))].flatMap((id) => {
      const old = oldSlots.find((slot) => slot.id === id),
        next = nextSlots.find((slot) => slot.id === id)
      if (JSON.stringify(old) === JSON.stringify(next)) return []
      return [
        `${old ? `${old.name} = ${old.value}` : '新增'} → ${next ? `${next.name} = ${next.value}` : '删除'}`,
      ]
    })
    const stereotypeRows = (node?: typeof n) => [
      ...(node?.stereotype?.attributes.map(
        (attribute) => [attribute.id, profileAttributeText(attribute)] as const,
      ) ?? []),
      ...(node?.stereotype?.constraints.map(({ id, text }) => [id, profileConstraintLabel(text)] as const) ??
        []),
    ]
    const oldStereotypeRows = new Map(stereotypeRows(previous))
    const newStereotypeRows = new Map(stereotypeRows(n))
    const stereotypeChanges = [
      ...new Set([...oldStereotypeRows.keys(), ...newStereotypeRows.keys()]),
    ].flatMap((id) => {
      const old = oldStereotypeRows.get(id),
        next = newStereotypeRows.get(id)
      return old === next ? [] : [`${old ?? '新增'} → ${next ?? '删除'}`]
    })
    const details = !previous
      ? ''
      : [
          previous.x !== n.x || previous.y !== n.y ? '位置' : '',
          previous.width !== n.width || previous.height !== n.height ? '尺寸' : '',
          JSON.stringify(previous.activations) !== JSON.stringify(n.activations) ? '激活区间距' : '',
          previous.laneId !== n.laneId ? '泳道' : '',
          JSON.stringify(previous.port) !== JSON.stringify(n.port) ? '端口位置' : '',
          previous.partType !== n.partType ? `部件类型：${n.partType || '已清除'}` : '',
          isNestedKind(n.kind) && previous.parentId !== n.parentId
            ? `${containmentLabel(n.kind)}：` +
              (n.parentId ? name(after, n.parentId) : n.kind === 'package' ? '顶层包' : '独立图形')
            : '',
          members.length
            ? members.slice(0, 3).join('；') + (members.length > 3 ? ` 等 ${members.length} 项成员` : '')
            : '',
          slots.length
            ? slots.slice(0, 3).join('；') + (slots.length > 3 ? ` 等 ${slots.length} 项属性` : '')
            : '',
          stereotypeChanges.length
            ? stereotypeChanges.slice(0, 3).join('、') +
              (stereotypeChanges.length > 3 ? ` 等 ${stereotypeChanges.length} 项` : '')
            : '',
          previous.instance?.className !== n.instance?.className
            ? `所属类：${n.instance?.className || '已清除'}`
            : '',
          JSON.stringify(previous.behavior) !== JSON.stringify(n.behavior) ? '状态行为' : '',
          JSON.stringify(previous.fragment) !== JSON.stringify(n.fragment) ? '组合片段' : '',
          JSON.stringify(previous.lanes) !== JSON.stringify(n.lanes) ? '泳道名称' : '',
        ]
          .filter(Boolean)
          .join('、')
    changes.push({
      id: n.id,
      action: previous ? '调整' : '新增',
      kind: '图形',
      label:
        (previous && previous.label !== n.label ? previous.label + ' → ' : '') +
        name(after, n.id) +
        (details ? ' · ' + details : ''),
    })
  }
  for (const e of after.edges) {
    const previous = before.edges.find((old) => old.id === e.id)
    if (JSON.stringify(previous) === JSON.stringify(e)) continue
    const old = previous ? edgeLabel(before, previous) : ''
    const label = edgeLabel(after, e)
    const communications =
      e.messages?.flatMap((message) => {
        const prior = previous?.messages?.find((entry) => entry.id === message.id)
        if (!prior) return [`新增 ${message.number}: ${message.label}`]
        if (prior.number !== message.number || prior.label !== message.label)
          return [`${prior.number}: ${prior.label} → ${message.number}: ${message.label}`]
        if (prior.kind !== message.kind || prior.direction !== message.direction)
          return [`调整第 ${message.number} 条消息`]
        return []
      }) ?? []
    for (const removed of previous?.messages ?? [])
      if (!e.messages?.some((message) => message.id === removed.id))
        communications.push(`删除 ${removed.number}: ${removed.label}`)
    const geometry =
      previous &&
      (previous.routing !== e.routing || JSON.stringify(previous.vertices) !== JSON.stringify(e.vertices))
        ? ' · 路径'
        : ''
    const order = previous && previous.messageY !== e.messageY ? ' · 时间位置' : ''
    const caption =
      previous && JSON.stringify(previous.labelPosition) !== JSON.stringify(e.labelPosition)
        ? ' · 标签位置'
        : ''
    const roles =
      previous &&
      ['sourceRole', 'targetRole', 'sourceMultiplicity', 'targetMultiplicity', 'wholeEnd'].some(
        (key) => previous[key as keyof DiagramEdge] !== e[key as keyof DiagramEdge],
      )
        ? ' · 角色或多重性'
        : ''
    changes.push({
      id: e.id,
      action: previous ? '调整' : '新增',
      kind: '关系',
      label:
        (old && old !== label ? old + ' 改为 ' : '') +
        label +
        geometry +
        order +
        roles +
        caption +
        (communications.length ? ` · ${communications.slice(0, 3).join('；')}` : ''),
    })
  }
  for (const e of before.edges)
    if (!after.edges.some(({ id }) => id === e.id))
      changes.push({ id: e.id, action: '删除', kind: '关系', label: edgeLabel(before, e) })
  for (const node of before.nodes)
    if (!after.nodes.some(({ id }) => id === node.id))
      changes.push({ id: node.id, action: '删除', kind: '图形', label: node.label || nodeNames[node.kind] })
  return changes
}

export function assertLocalEditBase(current: Diagram, base: Diagram) {
  if (
    current.id !== base.id ||
    current.revision !== base.revision ||
    JSON.stringify(current) !== JSON.stringify(base)
  )
    throw Error('原图纸已更新。请放弃这份预览，再对最新图纸发起修改。')
}

export function applyLocalEdit(engine: EditorEngine, base: Diagram, candidate: LocalCandidate) {
  engine.flushEdit()
  assertLocalEditBase(engine.getSnapshot().document, base)
  return engine.commit('应用 AI 局部修改', (doc) =>
    Object.assign(doc, clone(candidate.document), { id: doc.id, revision: doc.revision }),
  )
}
