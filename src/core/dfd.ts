import { z } from 'zod'
import type { Diagram, DiagramNode, Issue, NodeKind } from './model'

export const dfdKinds = ['dfdExternal', 'dfdProcess', 'dfdStore'] as const
export const dfdDiagramPattern = /数据流(?:程)?图|上下文图|\bDFD\b/iu
export const dfdLevelSchema = z.enum(['context', 'level1', 'subprocess'])
export const dfdNotationSchema = z.enum(['coursework', 'yourdon', 'ganeSarson'])
export type DfdNotation = z.output<typeof dfdNotationSchema>
export const defaultDfdNotation: DfdNotation = 'coursework'
export const dfdNumberPattern = /^[A-Za-z]*\d+(?:\.\d+)*$/u

const contextLevel = /上下文图|顶层(?:图|数据流图)|环境图/iu
const zeroLevel = /(?:第?[ 　]*[0０零][ 　]*[层级]|\blevel[ -]?0\b)/iu
const firstLevel = /(?:第?[ 　]*[1１一][ 　]*[层级]|\blevel[ -]?1\b)/iu
const deeperLevel = /(?:第?[ 　]*(?:[2-9２-９二两三四五六七八九十]|[1-9][0-9]+)[ 　]*[层级]|\blevel[ -]?(?:[2-9]|[1-9][0-9]+)\b)/iu

const requestClause = (prompt: string) => prompt.replace(/[「“《][^」”》\n]+[」”》]/gu, '').split(/[，,。！？；\n]/u, 1)[0]
const requestedDestination = (clause: string) =>
  clause.split(/(?:分解|展开)(?:为|成|出)|(?:生成|绘制|画出|画一张|画个|创建|新建)/u).at(-1)!
export function requestedDfdLevel(prompt: string): z.output<typeof dfdLevelSchema> | undefined {
  const clause = requestClause(prompt)
  const destination = requestedDestination(clause)
  if (deeperLevel.test(destination)) return 'subprocess'
  if (firstLevel.test(destination)) return 'level1'
  if (contextLevel.test(destination))
    return /分解|展开/u.test(destination) ? 'level1' : 'context'
  if (zeroLevel.test(destination)) {
    if (/(?:只(?:用|画)|单个|唯一|一个)(?:代表整个系统的)?\s*(?:加工|处理)|系统边界/u.test(prompt))
      return 'context'
    return 'level1'
  }
}

export function requestedDfdNotation(prompt: string): DfdNotation | undefined {
  if (/Gane[\s–-]*Sarson|开口矩形(?:存储)?|分隔栏/u.test(prompt)) return 'ganeSarson'
  if (/Yourdon|DeMarco|圆形(?:加工|处理)/iu.test(prompt)) return 'yourdon'
  if (/圆角(?:矩形)?(?:加工|处理)|双横线(?:存储)?|课设样式/u.test(prompt)) return 'coursework'
}

export function isDfdBubble(node: { kind: NodeKind; dfdNotation?: DfdNotation }) {
  return node.kind === 'dfdProcess' && node.dfdNotation === 'yourdon'
}

export function isParallelDfdStore(node: { kind: NodeKind; dfdNotation?: DfdNotation }) {
  return node.kind === 'dfdStore' && (node.dfdNotation === 'yourdon' || node.dfdNotation === 'coursework')
}

export function dfdNotationIn(doc: Diagram): DfdNotation {
  const example = doc.nodes.find(({ kind }) => kind === 'dfdProcess' || kind === 'dfdStore')
  return example ? (example.dfdNotation ?? 'ganeSarson') : defaultDfdNotation
}

export function nextDfdNumber(kind: NodeKind, doc: Diagram): string | undefined {
  if (kind !== 'dfdProcess' && kind !== 'dfdStore') return
  if (kind === 'dfdProcess' && doc.dfdLevel === 'context') return '0'
  const used = new Set(doc.nodes.filter((node) => node.kind === kind).map((node) => node.dfdNumber?.toUpperCase()))
  const prefix = kind === 'dfdStore' ? 'D' : doc.dfdContext?.parentNumber ? doc.dfdContext.parentNumber + '.' : ''
  let index = 1
  while (used.has(prefix + index)) index++
  return prefix + index
}
export const dfdBoundarySchema = z
  .array(
    z
      .object({
        entity: z.string().trim().min(1).max(100),
        name: z.string().trim().min(1).max(100),
        direction: z.enum(['in', 'out']),
        peerKind: z.enum(['process', 'store']).optional(),
        peerNumber: z.string().max(16).regex(dfdNumberPattern).optional(),
      })
      .strict(),
  )
  .max(100)
export const dfdContextSchema = z
  .object({
    title: z.string().min(1).max(100),
    system: z.string().min(1).max(100),
    notation: dfdNotationSchema.optional(),
    parentNumber: z.string().max(16).regex(dfdNumberPattern).optional(),
    parentDiagramId: z.string().min(1).max(100).optional(),
    parentProcessId: z.string().min(1).max(100).optional(),
    flows: dfdBoundarySchema.min(1),
  })
  .strict()
export type DfdBoundary = z.output<typeof dfdBoundarySchema>
export type DfdContext = z.output<typeof dfdContextSchema>
const keyText = (value: string) => value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()

export function renameDfdEntity(doc: Diagram, node: DiagramNode, label: string) {
  node.label = label
  if (!node.dfdEntityId) return
  for (const item of doc.nodes)
    if (item.dfdEntityId === node.dfdEntityId) item.label = label
}

export function canConnectDfd(source: NodeKind, target: NodeKind, self: boolean) {
  return !self && (source === 'dfdProcess' || target === 'dfdProcess')
}

export function dfdBoundary(doc: Diagram, additionalBoundary: DfdBoundary = []): DfdBoundary {
  const nodes = new Map(doc.nodes.map((node) => [node.id, node]))
  return doc.edges.flatMap<DfdBoundary[number]>((edge) => {
    const source = nodes.get(edge.source),
      target = nodes.get(edge.target)
    const name = edge.label?.trim()
    if (edge.kind !== 'dfdFlow' || !name) return []
    const [peer, direction] = source?.kind === 'dfdProcess' ? [target, 'out' as const] : [source, 'in' as const]
    if (!peer || (source?.kind !== 'dfdProcess' && target?.kind !== 'dfdProcess')) return []
    if (peer.kind === 'dfdExternal')
      return [{ entity: peer.label, name, direction, ...(peer.dfdBoundaryProcess && { peerKind: 'process' as const }) }]
    if (peer.kind === 'dfdStore' && (
      isDfdSharedStore(doc, peer.label) ||
      additionalBoundary.some(({ entity, peerKind }) => peerKind === 'store' && keyText(entity) === keyText(peer.label))
    ))
      return [{ entity: peer.label, name, direction, peerKind: 'store' as const }]
    return []
  })
}

function isDfdSharedStore(doc: Diagram, label: string) {
  return !!doc.dfdContext?.flows.some(({ entity, peerKind }) => peerKind === 'store' && keyText(entity) === keyText(label))
}

export function compareDfdBoundary(expected: DfdBoundary, actual: DfdBoundary, parentNumber?: string) {
  const key = ({ entity, name, direction, peerKind }: DfdBoundary[number]) =>
    JSON.stringify([keyText(entity), keyText(name), direction, peerKind ?? 'external'])
  const present = new Set(actual.map(key)),
    required = new Set(expected.map(key))
  const text = ({ entity, name, direction, peerKind }: DfdBoundary[number]) => {
    const end = peerKind === 'store' ? `存储 ${entity}` : peerKind === 'process' ? `加工 ${entity}` : entity
    const center = parentNumber ?? '系统'
    return direction === 'in' ? `${end} → ${center}（${name}）` : `${center} → ${end}（${name}）`
  }
  return {
    missing: [...new Set(expected.filter((flow) => !present.has(key(flow))).map(text))],
    extra: [...new Set(actual.filter((flow) => !required.has(key(flow))).map(text))],
  }
}

export function dfdBalanceMessage(expected: DfdBoundary, actual: DfdBoundary, parentNumber?: string) {
  const { missing, extra } = compareDfdBoundary(expected, actual, parentNumber)
  if (!missing.length && !extra.length) return
  const details = [
    missing.length ? `缺少 ${missing.slice(0, 5).join('、')}${missing.length > 5 ? '等' : ''}` : '',
    extra.length ? `多出 ${extra.slice(0, 5).join('、')}${extra.length > 5 ? '等' : ''}` : '',
  ].filter(Boolean)
  const source = parentNumber ? `父加工「${parentNumber}」` : '上下文图'
  return `分解图与${source}的外部输入／输出不一致（${details.join('，')}）。`
}

export function readDfdContext(doc: Diagram): DfdContext | undefined {
  if (doc.diagramType !== 'dfd' || doc.dfdLevel !== 'context' || inspectDfd(doc).length) return
  const process = doc.nodes.find((node) => node.kind === 'dfdProcess')
  const result = dfdContextSchema.safeParse({
    title: doc.title,
    system: process?.label,
    notation: dfdNotationIn(doc),
    parentDiagramId: doc.id,
    flows: dfdBoundary(doc),
  })
  return result.data
}

function dfdProcessMatches(doc: Diagram, focus: string, processId?: string) {
  const processes = doc.nodes.filter(({ kind }) => kind === 'dfdProcess')
  return processes.filter(({ id, label, dfdNumber }) => processId
    ? id === processId
    : keyText(label) === keyText(focus) || !!dfdNumber && keyText(dfdNumber) === keyText(focus))
}

function dfdProcessBoundary(doc: Diagram, process: DiagramNode, strict: boolean) {
  const nodes = new Map(doc.nodes.map((node) => [node.id, node]))
  return doc.edges.flatMap<DfdBoundary[number]>((edge) => {
    const fromParent = edge.source === process.id
    if (edge.kind !== 'dfdFlow' || (!fromParent && edge.target !== process.id)) return []
    const other = nodes.get(fromParent ? edge.target : edge.source)
    if (!edge.label?.trim() || !other) {
      if (strict) throw Error('该加工仍有未命名或未接好的数据流，请先检查父图。')
      return []
    }
    const peerKind = other.kind === 'dfdStore' ? 'store' : other.kind === 'dfdProcess' || other.dfdBoundaryProcess ? 'process' : undefined
    return [{
      entity: other.label, name: edge.label, direction: fromParent ? 'out' : 'in',
      ...(peerKind && { peerKind }),
      ...(peerKind === 'store' && other.dfdNumber && { peerNumber: other.dfdNumber }),
    }]
  })
}

export function readDfdProcessContext(doc: Diagram, focus: string, processId?: string): DfdContext {
  const matches = dfdProcessMatches(doc, focus, processId)
  if (matches.length !== 1) throw Error(matches.length ? '有多个同名加工，请用编号指定。' : `没找到加工「${focus}」，请检查名称或编号。`)
  const process = matches[0]
  if (!process.dfdNumber || doc.dfdLevel === 'context' || process.dfdNumber === '0')
    throw Error('请选择已编号的分解图加工。顶层系统请直接生成首次分解。')
  const flows = dfdProcessBoundary(doc, process, true)
  if (!flows.some(({ direction }) => direction === 'in') || !flows.some(({ direction }) => direction === 'out'))
    throw Error('父加工至少需要一条输入和一条输出，检查后才能分解。')
  return dfdContextSchema.parse({
    title: doc.title, system: process.label, parentDiagramId: doc.id, parentProcessId: process.id,
    parentNumber: process.dfdNumber, notation: dfdNotationIn(doc), flows,
  })
}

// undefined means the caller has not looked up the parent. null means it is unavailable.
export function inspectDfdParent(doc: Diagram, parent: Diagram | null): Issue | undefined {
  const saved = doc.dfdContext
  if (!saved?.parentDiagramId) return
  const issue = (message: string): Issue => ({
    code: 'dfd.parent-boundary', severity: 'warning',
    id: doc.nodes.find(({ kind }) => kind === 'dfdProcess')?.id ?? '', message,
  })
  if (!parent || parent.id !== saved.parentDiagramId || parent.diagramType !== 'dfd')
    return issue(`无法读取父图「${saved.title}」，当前只能按生成时的边界快照核对。`)
  let expected: DfdBoundary
  if (saved.parentNumber) {
    const matches = dfdProcessMatches(parent, saved.parentNumber, saved.parentProcessId)
    if (matches.length !== 1)
      return issue(`父图「${parent.title}」中无法定位加工 ${saved.parentNumber}，请检查父图。`)
    const process = matches[0]
    if (process.dfdNumber !== saved.parentNumber)
      return issue(`父图「${parent.title}」的加工编号已由 ${saved.parentNumber} 改为 ${process.dfdNumber || '空'}，请核对子加工编号和边界。`)
    expected = dfdProcessBoundary(parent, process, false)
  } else {
    if (parent.dfdLevel !== 'context' || parent.nodes.filter(({ kind }) => kind === 'dfdProcess').length !== 1)
      return issue(`父图「${parent.title}」的顶层结构已变更，请检查父图。`)
    expected = dfdBoundary(parent)
  }
  const message = dfdBalanceMessage(expected, dfdBoundary(doc, expected), saved.parentNumber)
  if (message) return issue(`已按最新父图「${parent.title}」核对。 ${message}`)
}

export function inspectDfd(doc: Diagram): Issue[] {
  if (doc.diagramType !== 'dfd') return []
  const issues: Issue[] = []
  const processes = doc.nodes.filter(({ kind }) => kind === 'dfdProcess')
  const flows = doc.edges.filter(({ kind }) => kind === 'dfdFlow')
  const report = (code: string, id: string, message: string) =>
    issues.push({ code, id, severity: 'warning', message })
  if (doc.dfdLevel === 'context') {
    if (processes.length !== 1)
      report('dfd.context-process', processes[0]?.id ?? '', '上下文图需要且只能有一个代表整个系统的处理。')
    for (const node of doc.nodes.filter(({ kind }) => kind === 'dfdStore'))
      report('dfd.context-store', node.id, '上下文图的内部数据存储应移到一级分解。')
  }
  if (doc.dfdLevel && doc.dfdLevel !== 'context' && processes.length < 2)
    report('dfd.level1-processes', processes[0]?.id ?? '', '分解图至少需要两个处理。')
  const numbers = new Set<string>()
  for (const node of doc.nodes) {
    if (node.kind !== 'dfdProcess' && node.kind !== 'dfdStore') continue
    const number = node.dfdNumber?.trim()
    const valid = node.kind === 'dfdStore'
      ? dfdNumberPattern.test(number ?? '')
      : doc.dfdLevel === 'context'
        ? number === '0'
        : /^P?[1-9]\d*(?:\.\d+)*$/iu.test(number ?? '')
    const parent = doc.dfdContext?.parentNumber
    const childNumber = !parent || node.kind !== 'dfdProcess' ||
      (!!number && number.startsWith(parent + '.') && /^[1-9]\d*$/u.test(number.slice(parent.length + 1)))
    if (!valid || !childNumber)
      report('dfd.invalid-number', node.id, node.kind === 'dfdStore'
        ? `存储「${node.label}」请使用 D1、D2 等编号。`
        : doc.dfdLevel === 'context'
          ? '上下文图的系统处理编号应为 0。'
          : parent ? `处理「${node.label}」请使用 ${parent}.1、${parent}.2 等子加工编号。`
            : `处理「${node.label}」请使用 1、2 等编号。`)
    if (number) {
      const key = `${node.kind}/${number.toUpperCase()}`
      if (numbers.has(key)) report('dfd.duplicate-number', node.id, `编号「${number}」重复。`)
      numbers.add(key)
    }
  }
  const namedFlows = new Set<string>()
  const entities = new Map(doc.nodes.filter(({ dfdEntityId }) => dfdEntityId).map(({ id, dfdEntityId }) => [id, dfdEntityId!]))
  for (const flow of flows) {
    const name = keyText(flow.label ?? '')
    if (!name) report('dfd.unnamed-flow', flow.id, '请为数据流标注传递的数据名称。')
    else {
      const key = JSON.stringify([entities.get(flow.source) ?? flow.source, entities.get(flow.target) ?? flow.target, name])
      if (namedFlows.has(key)) report('dfd.duplicate-flow', flow.id, `同一方向的数据流「${flow.label}」重复。`)
      namedFlows.add(key)
      if (/^(?:开始|结束|下一步|是|否|yes|no|true|false|start|end)$/iu.test(name))
        report('dfd.control-flow', flow.id, `「${flow.label}」看起来是控制指令，请标注实际传递的数据。`)
    }
  }
  for (const process of processes) {
    const missing = [
      !flows.some((edge) => edge.target === process.id) ? '输入' : '',
      !flows.some((edge) => edge.source === process.id) ? '输出' : '',
    ].filter(Boolean)
    if (missing.length)
      report('dfd.process-io', process.id, `处理「${process.label}」缺少数据${missing.join('和')}。`)
  }
  for (const node of doc.nodes.filter(({ kind }) => kind === 'dfdExternal' || kind === 'dfdStore'))
    if (!flows.some((edge) => edge.source === node.id || edge.target === node.id))
      report('dfd.isolated', node.id, `「${node.label}」没有连接任何数据流。`)
  if (doc.dfdLevel === 'level1' || doc.dfdLevel === 'subprocess') {
    // Use connectivity in either direction here. A valid preloaded store may only be read.
    const related = new Set(doc.nodes.filter(({ kind, label }) => kind === 'dfdExternal' || (kind === 'dfdStore' && isDfdSharedStore(doc, label))).map(({ id }) => id))
    for (let size = -1; size !== related.size;) {
      size = related.size
      for (const { source, target } of flows) {
        if (related.has(source)) related.add(target)
        if (related.has(target)) related.add(source)
      }
    }
    for (const process of processes)
      if (!related.has(process.id))
        report('dfd.detached-process', process.id, `处理「${process.label}」所在的数据流与任何外部实体都没有连接。`)
  }
  if (doc.dfdContext) {
    const message = dfdBalanceMessage(doc.dfdContext.flows, dfdBoundary(doc), doc.dfdContext.parentNumber)
    if (message) report('dfd.unbalanced', processes[0]?.id ?? '', message)
  }
  return issues
}
