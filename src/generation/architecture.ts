import { z } from 'zod'
import { ARCHITECTURE_LAYER_INSETS } from '../core/containment'
import { emptyDiagram, makeEdge, makeNode, validateDiagram, worldPosition, type DiagramNode } from '../core/model'
import { contentSize } from '../core/notation'
import { wrapLabel } from '../core/text'
import type { Candidate } from './compile'

export const architectureNames = [
  '系统总体架构图',
  '系统架构图',
  '分层架构图',
  '系统分层图',
  '技术架构图',
  '应用架构图',
  '软件架构图',
  '架构图',
] as const
export const ARCHITECTURE_LIMITS = { layers: 8, items: 8, links: 16 }
const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\r\n]+$/u)
const id = text(64)
const linkSchema = z.object({ source: id, target: id, label: text(32).optional() }).strict()
const architectureSchema = z
  .object({
    specVersion: z.literal(1),
    diagramType: z.literal('architecture'),
    title: text(100),
    layers: z
      .array(
        z
          .object({
            id,
            name: text(18),
            items: z
              .array(z.object({ id: id.optional(), name: text(38), detail: text(95).optional() }).strict())
              .min(1)
              .max(ARCHITECTURE_LIMITS.items),
          })
          .strict(),
      )
      .min(1)
      .max(ARCHITECTURE_LIMITS.layers),
    links: z.array(linkSchema).max(ARCHITECTURE_LIMITS.links).default([]),
    itemLinks: z.array(linkSchema).max(ARCHITECTURE_LIMITS.links).optional(),
  })
  .strict()
  .superRefine(({ layers, links, itemLinks }, context) => {
    const ids = new Set<string>()
    const itemIds = new Set<string>()
    for (const [index, layer] of layers.entries()) {
      if (ids.has(layer.id))
        context.addIssue({ code: 'custom', path: ['layers', index, 'id'], message: '架构层编号重复。' })
      ids.add(layer.id)
      for (const [itemIndex, item] of layer.items.entries()) {
        if (!item.id) continue
        if (itemIds.has(item.id))
          context.addIssue({ code: 'custom', path: ['layers', index, 'items', itemIndex, 'id'], message: '架构单元编号重复。' })
        itemIds.add(item.id)
      }
    }
    const pairs = new Set<string>()
    for (const [index, link] of links.entries()) {
      for (const end of ['source', 'target'] as const)
        if (!ids.has(link[end]))
          context.addIssue({
            code: 'custom',
            path: ['links', index, end],
            message: '连线必须引用已有架构层。',
          })
      const pair = JSON.stringify([link.source, link.target])
      if (link.source === link.target || pairs.has(pair))
        context.addIssue({
          code: 'custom',
          path: ['links', index],
          message: '同一方向的层间关系只画一次，省略同层关系。',
        })
      pairs.add(pair)
    }
    const itemPairs = new Set<string>()
    for (const [index, { source, target }] of (itemLinks ?? []).entries()) {
      const pair = JSON.stringify([source, target])
      if (!itemIds.has(source) || !itemIds.has(target) || source === target || itemPairs.has(pair))
        context.addIssue({ code: 'custom', path: ['itemLinks', index], message: '单元间连线须引用两个不同的现有单元，同向关系只画一次。' })
      itemPairs.add(pair)
    }
  })

export function validateArchitecture(input: unknown) {
  return architectureSchema.parse(input)
}

const layerGap = 62
const cardGap = 14
const labelWidth = 216
const cardColumns = 4

export function compileArchitecture(input: unknown): Candidate {
  const { layers, links, itemLinks, title } = validateArchitecture(input)
  const doc = emptyDiagram('architecture')
  doc.title = title
  const inset = ARCHITECTURE_LAYER_INSETS
  const columns = Math.min(cardColumns, Math.max(...layers.map(({ items }) => items.length)))
  const width = Math.max(860, inset.left + inset.right + columns * 198 + (columns - 1) * cardGap)
  const order = new Map(layers.map(({ id }, index) => [id, index]))
  const rows: DiagramNode[] = []
  const itemsById = new Map<string, DiagramNode>()
  let y = 0
  for (const { name, items } of layers) {
    const layer = makeNode('architectureLayer', { x: 0, y })
    Object.assign(layer, { label: name, width })
    layer.style.fontSize = 22
    const rowHeight = contentSize(layer).height
    let innerY = inset.top
    doc.nodes.push(layer)
    rows.push(layer)
    for (let start = 0; start < items.length; start += cardColumns) {
      const row = items.slice(start, start + cardColumns)
      const cardWidth = (width - inset.left - inset.right - (row.length - 1) * cardGap) / row.length
      const cards = row.map(({ id: itemId, name, detail }, i) => {
        const node = makeNode('architectureBox', { x: inset.left + i * (cardWidth + cardGap), y: innerY })
        Object.assign(node, {
          label: detail ? `${name}\n${detail}` : name,
          width: cardWidth,
          parentId: layer.id,
        })
        node.style.fontSize = 19
        if (itemId) itemsById.set(itemId, node)
        return node
      })
      const height = Math.max(76, ...cards.map((card) => contentSize(card).height))
      for (const card of cards) {
        card.height = height
        doc.nodes.push(card)
      }
      innerY += height + cardGap
    }
    layer.height = Math.max(rowHeight, innerY - cardGap + inset.bottom)
    y += layer.height + layerGap
  }

  const connections = links.map(({ source, target, label }) => ({
    source: order.get(source)!,
    target: order.get(target)!,
    label,
  }))
  const sideRoutes = connections
    .filter(({ source, target }) => Math.abs(source - target) > 1)
    .sort((a, b) => Math.abs(a.source - a.target) - Math.abs(b.source - b.target))
  const channels: { side: -1 | 1; low: number; high: number; channel: number }[] = []
  const sides = new Map(
    sideRoutes.map((edge) => {
      const low = Math.min(edge.source, edge.target),
        high = Math.max(edge.source, edge.target)
      const available = (side: -1 | 1) => {
        const inUse = new Set(
          channels
            .filter((route) => route.side === side && route.low <= high && low <= route.high)
            .map((route) => route.channel),
        )
        let next = 0
        while (inUse.has(next)) next++
        return next
      }
      const left = available(-1),
        right = available(1)
      const side = right <= left ? 1 : -1
      const channel = Math.min(left, right)
      channels.push({ side, low, high, channel })
      return [edge, { side, channel }] as const
    }),
  )
  for (const link of connections) {
    const { source, target, label } = link
    const a = rows[source],
      b = rows[target]
    const edge = makeEdge(a.id, b.id, 'freeLine')
    edge.label = label
    edge.labelWrapWidth = labelWidth
    edge.lineStyle = { pattern: 'solid', start: 'none', end: 'open' }
    edge.appearance = { fontSize: 15, strokeWidth: 1.5 }
    const labelOffset =
      Math.max(...wrapLabel(label ?? '', labelWidth, 15).map((line) => Array.from(line).length * 7.5)) + 12
    const down = source < target
    const route = sides.get(link)
    if (route) {
      const { side, channel } = route
      const anchorY = (index: number) => {
        const incident = sideRoutes.filter(
          (other) => sides.get(other)?.side === side && (other.source === index || other.target === index),
        )
        return (incident.indexOf(link) + 1) / (incident.length + 1)
      }
      const ay = anchorY(source),
        by = anchorY(target)
      const edgeX = side === 1 ? 1 : 0
      const x = (side === 1 ? width : 0) + side * (28 + channel * (labelWidth + 30))
      edge.sourceAnchor = { mode: 'fixed', x: edgeX, y: ay }
      edge.targetAnchor = { mode: 'fixed', x: edgeX, y: by }
      edge.routing = 'manual'
      edge.vertices = [
        { x, y: a.y + a.height * ay },
        { x, y: b.y + b.height * by },
      ]
      edge.labelPosition = { distance: 0.5, offset: (down ? -side : side) * labelOffset }
    } else {
      const reverse = connections.some((other) => other.source === target && other.target === source)
      const x = reverse ? (down ? 0.3 : 0.6) : 0.5
      edge.sourceAnchor = { mode: 'fixed', x, y: down ? 1 : 0 }
      edge.targetAnchor = { mode: 'fixed', x, y: down ? 0 : 1 }
      edge.labelPosition = { distance: 0.5, offset: down ? -labelOffset : labelOffset }
    }
    doc.edges.push(edge)
  }
  for (const { source, target, label } of itemLinks ?? []) {
    const a = itemsById.get(source)!
    const b = itemsById.get(target)!
    const edge = makeEdge(a.id, b.id, 'freeLine')
    edge.label = label
    edge.labelWrapWidth = labelWidth
    edge.lineStyle = { pattern: 'solid', start: 'none', end: 'open' }
    edge.appearance = { fontSize: 15, strokeWidth: 1.5 }
    if (a.parentId !== b.parentId) {
      const down = worldPosition(a, doc.nodes).y < worldPosition(b, doc.nodes).y
      edge.sourceAnchor = { mode: 'fixed', x: 0.5, y: down ? 1 : 0 }
      edge.targetAnchor = { mode: 'fixed', x: 0.5, y: down ? 0 : 1 }
    }
    doc.edges.push(edge)
  }
  return { document: validateDiagram(doc), warnings: [] }
}
