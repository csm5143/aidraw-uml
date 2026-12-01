import { z } from 'zod'
import { compositeConnectors, compositeSides, syncCompositePorts } from '../core/composite'
import { crossesNode } from '../core/checks'
import {
  emptyDiagram,
  makeEdge,
  makeNode,
  validateDiagram,
  type Diagram,
  type DiagramNode,
} from '../core/model'
import { contentSize } from '../core/notation'
import { routeCompositeConnectors } from '../core/orthogonal-layout'
import type { Candidate } from './compile'
import { layoutNested } from './nested-layout'

export const COMPOSITE_LIMITS = { parts: 12, ports: 22, connectors: 32 }
const id = z.string().regex(/^[A-Za-z0-9_-]{1,32}$/)
const name = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[^\r\n]+$/)
const schema = z
  .object({
    specVersion: z.literal(1).optional(),
    diagramType: z.literal('composite').optional(),
    title: name,
    owner: z.object({ id, name }).strict(),
    parts: z
      .array(z.object({ id, name, type: name.optional() }).strict())
      .min(1)
      .max(COMPOSITE_LIMITS.parts),
    ports: z
      .array(z.object({ id, name, owner: id, side: z.enum(compositeSides).optional() }).strict())
      .max(COMPOSITE_LIMITS.ports)
      .default([]),
    connectors: z
      .array(
        z
          .object({ kind: z.enum(compositeConnectors), source: id, target: id, label: name.optional() })
          .strict(),
      )
      .max(COMPOSITE_LIMITS.connectors)
      .default([]),
  })
  .strict()

export const compositeComponentReferenceSchema = z
  .object({
    title: name,
    focus: name.optional(),
    components: z.array(name).min(1).max(24),
    relations: z
      .array(
        z
          .object({
            source: name,
            target: name,
            kind: z.enum(['dependency', 'realization', 'usage']),
            label: name.optional(),
          })
          .strict(),
      )
      .max(32),
  })
  .strict()

export function readCompositeComponentReference(doc: Diagram, focus?: string) {
  const clean = (value?: string) => value?.replace(/\s+/g, ' ').trim().slice(0, 100) ?? ''
  const names = new Map(
    doc.nodes
      .filter((node) => ['component', 'interface'].includes(node.kind) && clean(node.label))
      .map((node) => [node.id, clean(node.label)]),
  )
  const components = [
    ...new Set(
      doc.nodes.flatMap((node) =>
        node.kind === 'component' && names.has(node.id) ? [names.get(node.id)!] : [],
      ),
    ),
  ]
  if (focus && !components.includes(focus))
    throw Error(`组件图里找不到「${focus}」，请核对名称或直接选中要展开的组件。`)
  return compositeComponentReferenceSchema.parse({
    title: clean(doc.title),
    focus: focus ?? (components.length === 1 ? components[0] : undefined),
    components: components.slice(0, 24),
    relations: doc.edges
      .flatMap(({ kind, source, target, label }) => {
        if (kind !== 'dependency' && kind !== 'realization' && kind !== 'usage') return []
        const from = names.get(source),
          to = names.get(target)
        return from && to && (!focus || from === focus || to === focus)
          ? [{ source: from, target: to, kind, label: clean(label) || undefined }]
          : []
      })
      .slice(0, 32),
  })
}

export function validateCompositeDraft(input: unknown) {
  const parsed = schema.safeParse(input)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    throw Error(`组合结构图数据不正确：${issue.path.join('.') || '图稿'} · ${issue.message}`)
  }
  const spec = parsed.data
  const ids = [spec.owner.id, ...spec.parts.map((part) => part.id), ...spec.ports.map((port) => port.id)]
  if (new Set(ids).size !== ids.length) throw Error('外框、部件或端口编号重复。')
  const parts = new Set(spec.parts.map((part) => part.id))
  const ports = new Map(spec.ports.map((port) => [port.id, port.owner]))
  const outer = spec.owner.id
  for (const port of spec.ports)
    if (port.owner !== outer && !parts.has(port.owner)) throw Error(`端口「${port.name}」的所属边框不存在。`)
  const seen = new Set<string>()
  const owner = (id: string) => (parts.has(id) ? id : ports.get(id))
  const connectors = spec.connectors.filter(({ kind, source, target }) => {
    const a = owner(source),
      b = owner(target)
    if (!a || !b || a === b) throw Error('连接必须使用两个不同部件的端点，或外层端口和内部部件。')
    if ((kind === 'delegationConnector') !== (a === outer || b === outer))
      throw Error('委派连接用于外层端口与内部部件，组装连接用于内部部件之间。')
    const key = JSON.stringify([kind, [source, target].sort()])
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  return { ...spec, connectors }
}

export function compileComposite(
  spec: ReturnType<typeof validateCompositeDraft>,
  columns: number,
  reverse = false,
): Candidate {
  const doc = emptyDiagram('composite')
  doc.title = spec.title
  const frame = makeNode('compositeFrame', { x: 180, y: 120 })
  frame.label = spec.owner.name
  const parts = new Map(
    spec.parts.map(({ id, name, type }) => {
      const node = makeNode('compositePart', { x: 0, y: 0 })
      node.label = name
      node.partType = type ?? ''
      node.width = Math.min(270, Math.max(node.width, (name.length + (type?.length ?? 0)) * 13 + 38))
      node.height = Math.max(node.height, contentSize(node).height)
      node.parentId = frame.id
      return [id, node] as const
    }),
  )
  layoutNested(spec.parts, parts, columns, reverse, undefined, undefined, undefined, 235)
  frame.width = Math.max(480, ...[...parts.values()].map((node) => node.x + node.width + 108))
  frame.height = Math.max(
    275,
    contentSize(frame).height,
    ...[...parts.values()].map((node) => node.y + node.height + 96),
  )
  const nodes = new Map<string, DiagramNode>([[spec.owner.id, frame], ...parts])
  const ownerByPort = new Map(spec.ports.map(({ id, owner }) => [id, owner]))
  const plannedPorts = spec.ports.map((port) => {
    const owner = nodes.get(port.owner)!
    const attached = spec.connectors.find((edge) => edge.source === port.id || edge.target === port.id)
    const opposite = attached && (attached.source === port.id ? attached.target : attached.source)
    const other = opposite && nodes.get(ownerByPort.get(opposite) ?? opposite)
    let auto: (typeof compositeSides)[number] = 'left'
    if (owner !== frame && other === frame)
      auto = spec.ports.find((item) => item.id === opposite)?.side ?? 'left'
    else if (owner !== frame && other) {
      const x = other.x + other.width / 2 - owner.x - owner.width / 2
      const y = other.y + other.height / 2 - owner.y - owner.height / 2
      auto = Math.abs(x) >= Math.abs(y) ? (x >= 0 ? 'right' : 'left') : y >= 0 ? 'bottom' : 'top'
    }
    return { ...port, side: port.side ?? auto }
  })
  for (const [id, owner] of nodes) {
    const count = (side: (typeof compositeSides)[number]) =>
      plannedPorts.filter((port) => port.owner === id && port.side === side).length
    owner.width = Math.max(owner.width, (Math.max(count('top'), count('bottom')) + 1) * 26)
    owner.height = Math.max(owner.height, (Math.max(count('left'), count('right')) + 1) * 26)
  }
  layoutNested(spec.parts, parts, columns, reverse, undefined, undefined, undefined, 235)
  frame.width = Math.max(frame.width, ...[...parts.values()].map((node) => node.x + node.width + 108))
  frame.height = Math.max(frame.height, ...[...parts.values()].map((node) => node.y + node.height + 96))
  for (const port of plannedPorts) {
    const peers = plannedPorts.filter((item) => item.owner === port.owner && item.side === port.side)
    const node = makeNode('compositePort', { x: 0, y: 0 })
    node.label = port.name
    node.parentId = nodes.get(port.owner)!.id
    node.port = { side: port.side, offset: 0.1 + (0.8 * (peers.indexOf(port) + 1)) / (peers.length + 1) }
    nodes.set(port.id, node)
  }
  doc.nodes = [...nodes.values()]
  doc.edges = spec.connectors.map(({ kind, source, target, label }) => ({
    ...makeEdge(nodes.get(source)!.id, nodes.get(target)!.id, kind),
    ...(label && { label }),
  }))
  syncCompositePorts(doc)
  const { fallbacks, crowdedLabels } = routeCompositeConnectors(doc)
  const warnings: string[] = []
  if (fallbacks || doc.edges.some((edge) => crossesNode(doc, edge)))
    warnings.push('部分结构连接需要核对路径。')
  if (crowdedLabels) warnings.push('部分连接标注空间不足，可手动调整。')
  return { document: validateDiagram(doc), warnings }
}
