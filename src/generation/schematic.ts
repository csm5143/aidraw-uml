import { z } from 'zod'
import { schematicShapeKinds } from '../core/common-shapes'
import { crossesNode } from '../core/checks'
import { directedLineStyle } from '../core/free-lines'
import { containerInsets } from '../core/containment'
import {
  emptyDiagram,
  makeEdge,
  makeNode,
  validateDiagram,
  worldPosition,
  type Diagram,
  type DiagramNode,
} from '../core/model'
import { inspectRouteCaptions, routeOrthogonal } from '../core/orthogonal-layout'
import { wrapLabel } from '../core/text'
import { measureAiRoutes, routeEntersEndpoint, routePoints } from './ai-route-checks'
import type { Candidate } from './compile'

export const schematicNames = [
  '通用示意图',
  '关系示意图',
  '模块读写图',
  '文件读写图',
  '依赖关系图',
  '层级关系图',
  '树状图',
  '树形图',
  '链式图',
  '组织结构图',
  '组织架构图',
  '思维导图',
  '概念图',
  '数据绑定图',
  '拓扑示意图',
] as const
export const SCHEMATIC_LIMITS = { nodes: 60, groups: 10, links: 100 } as const

const key = z.string().regex(/^[a-zA-Z0-9_-]{1,50}$/u)
const name = z.string().trim().min(1).max(100)
const schematicSchema = z
  .object({
    diagramType: z.literal('schematic').default('schematic'),
    specVersion: z.literal(1).default(1),
    title: name,
    layout: z.enum(['auto', 'tree', 'chain', 'free', 'radial']).default('auto'),
    orientation: z.enum(['leftRight', 'topDown']).optional(),
    groups: z
      .array(z.object({ id: key, name: name.max(40) }).strict())
      .max(SCHEMATIC_LIMITS.groups)
      .default([]),
    nodes: z
      .array(
        z
          .object({
            id: key,
            name,
            shape: z.enum(schematicShapeKinds).default('rectangle'),
            group: key.optional(),
          })
          .strict(),
      )
      .min(1)
      .max(SCHEMATIC_LIMITS.nodes),
    links: z
      .array(
        z
          .object({
            source: key,
            target: key,
            label: name.max(60).optional(),
            direction: z.enum(['forward', 'both', 'none']).optional(),
            pattern: z.enum(['solid', 'dashed', 'dotted']).default('solid'),
          })
          .strict(),
      )
      .max(SCHEMATIC_LIMITS.links)
      .default([]),
  })
  .strict()
  .superRefine(({ nodes, groups, links, layout }, ctx) => {
    const ids = new Set(nodes.map(({ id }) => id))
    const groupIds = new Set(groups.map(({ id }) => id))
    const issue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message })
    if (ids.size !== nodes.length) issue(['nodes'], '节点 id 需要唯一')
    if (groupIds.size !== groups.length || groups.some(({ id }) => ids.has(id)))
      issue(['groups'], '分组 id 需要唯一，且不能与节点 id 相同')
    const occupied = new Set(nodes.flatMap(({ group }) => (group ? [group] : [])))
    nodes.forEach(({ group }, i) => {
      if (group && !groupIds.has(group)) issue(['nodes', i, 'group'], '分组必须引用已定义的 id')
    })
    groups.forEach(({ id }, i) => {
      if (!occupied.has(id)) issue(['groups', i], '分组至少包含一个节点')
    })
    const used = new Set<string>()
    links.forEach(({ source, target, label, direction }, i) => {
      if (!ids.has(source)) issue(['links', i, 'source'], '起点必须引用已定义的节点')
      if (!ids.has(target) || target === source) issue(['links', i, 'target'], '终点必须是另一个已定义的节点')
      const effective = direction ?? (layout === 'radial' ? 'none' : 'forward')
      const ends = effective === 'forward' ? [source, target] : [source, target].sort()
      const signature = JSON.stringify([...ends, label ?? '', effective])
      if (used.has(signature)) issue(['links', i], '存在重复连线')
      used.add(signature)
    })
  })

export const validateSchematic = (input: unknown) => schematicSchema.parse(input)
type SchematicSpec = ReturnType<typeof validateSchematic>
type Box = Pick<DiagramNode, 'id' | 'x' | 'y' | 'width' | 'height'>
type Link = Pick<SchematicSpec['links'][number], 'source' | 'target' | 'direction'>
type Orientation = NonNullable<SchematicSpec['orientation']>

function adjacency(boxes: Box[], links: Link[]) {
  const neighbors = new Map(boxes.map(({ id }) => [id, new Set<string>()]))
  for (const { source, target } of links) {
    neighbors.get(source)!.add(target)
    neighbors.get(target)!.add(source)
  }
  return neighbors
}

function layered(boxes: Box[], links: Link[]) {
  const forward = new Map(boxes.map(({ id }) => [id, new Set<string>()]))
  const pending = new Map(boxes.map(({ id }) => [id, 0]))
  for (const { source, target } of links) {
    const outgoing = forward.get(source)!
    if (source === target || outgoing.has(target)) continue
    outgoing.add(target)
    pending.set(target, pending.get(target)! + 1)
  }
  const levels = new Map(boxes.map(({ id }) => [id, 0]))
  const queue = [...pending].flatMap(([id, rest]) => (rest === 0 ? [id] : []))
  while (pending.size) {
    // Break a cycle for rank calculation only. All links are kept in the diagram.
    const id = queue.shift() ?? pending.keys().next().value!
    if (!pending.delete(id)) continue
    const next = levels.get(id)! + 1
    for (const child of forward.get(id)!) {
      const remaining = pending.get(child)
      if (remaining === undefined) continue
      levels.set(child, Math.max(levels.get(child)!, next))
      pending.set(child, remaining - 1)
      if (remaining === 1) queue.push(child)
    }
  }
  const bands = Array.from({ length: Math.max(...levels.values()) + 1 }, () => [] as Box[])
  boxes.forEach((box) => bands[levels.get(box.id)!].push(box))
  const neighbors = adjacency(boxes, links)
  const positions = new Map<string, number>()
  for (const rank of bands) {
    const center = (box: Box) => {
      const previous = [...neighbors.get(box.id)!].flatMap((id) =>
        positions.has(id) ? [positions.get(id)!] : [],
      )
      return previous.length ? previous.reduce((a, b) => a + b, 0) / previous.length : Infinity
    }
    rank.sort((a, b) => center(a) - center(b))
    rank.forEach(({ id }, index) => positions.set(id, (index + 0.5) / rank.length))
  }
  return bands
}

function radial(boxes: Box[], links: Link[]) {
  const neighbors = adjacency(boxes, links)
  const step = Math.max(...boxes.map(({ width, height }) => Math.hypot(width, height))) + 38
  const remaining = new Set(boxes.map(({ id }) => id))
  const byId = new Map(boxes.map((box) => [box.id, box]))
  const order = [
    boxes[0],
    ...boxes.slice(1).toSorted((a, b) => neighbors.get(b.id)!.size - neighbors.get(a.id)!.size),
  ]
  let nextX = 0
  for (const root of order) {
    if (!remaining.delete(root.id)) continue
    const rings = [[root.id]]
    const children = new Map<string, string[]>()
    for (const ring of rings) {
      const next = ring.flatMap((id) => {
        const branches = [...neighbors.get(id)!].filter((other) => remaining.delete(other))
        children.set(id, branches)
        return branches
      })
      if (next.length) rings.push(next)
    }
    const angles = new Map<string, number>()
    // Keep descendants in the sector of their first-level branch.
    const assign = (id: string, low: number, high: number) => {
      angles.set(id, (low + high) / 2)
      const branches = children.get(id)!
      if (!branches.length) return
      const width = (high - low) / branches.length
      branches.forEach((child, i) => assign(child, low + i * width, low + (i + 1) * width))
    }
    assign(root.id, -Math.PI, Math.PI)
    const radii: number[] = []
    for (const [level, ring] of rings.entries()) {
      if (!level) {
        radii.push(0)
        continue
      }
      const sorted = ring.map((id) => angles.get(id)!).sort((a, b) => a - b)
      const angle =
        sorted.length < 2
          ? Math.PI
          : Math.min(...sorted.map((value, i) => (sorted[i + 1] ?? sorted[0] + 2 * Math.PI) - value))
      radii.push(Math.max(radii[level - 1] + step, step / (2 * Math.sin(Math.min(angle, Math.PI) / 2))))
    }
    for (const [level, ring] of rings.entries())
      for (const id of ring) {
        const node = byId.get(id)!,
          angle = angles.get(id)!
        node.x = radii[level] * Math.cos(angle) - node.width / 2
        node.y = radii[level] * Math.sin(angle) - node.height / 2
      }
    const component = rings.flat().map((id) => byId.get(id)!)
    const minX = Math.min(...component.map(({ x }) => x))
    component.forEach((node) => {
      node.x += nextX - minX
    })
    nextX = Math.max(...component.map(({ x, width }) => x + width)) + 52
  }
}

function arrange(boxes: Box[], links: Link[], orientation: Orientation, layout: SchematicSpec['layout']) {
  if (!boxes.length) return
  if (layout === 'radial' && links.length) radial(boxes, links)
  else {
    const horizontal = orientation === 'leftRight'
    const along = horizontal ? 'width' : 'height'
    const across = horizontal ? 'height' : 'width'
    const xy = horizontal ? 'x' : 'y'
    const yx = horizontal ? 'y' : 'x'
    const gutter = layout === 'free' || layout === 'chain' ? 72 : 90
    const gap = 46
    const columns = Math.ceil(Math.sqrt(boxes.length))
    const bands = links.length
      ? layered(boxes, links)
      : Array.from({ length: Math.ceil(boxes.length / columns) }, (_, i) =>
          boxes.slice(i * columns, (i + 1) * columns),
        )
    const span = (band: Box[]) => band.reduce((sum, node) => sum + node[across] + gap, -gap)
    const breadth = Math.max(...bands.map(span))
    let main = 0
    for (const band of bands) {
      if (!band.length) continue
      const width = Math.max(...band.map((node) => node[along]))
      let side = (breadth - span(band)) / 2
      for (const node of band) {
        node[xy] = main + (width - node[along]) / 2
        node[yx] = side
        side += node[across] + gap
      }
      main += width + gutter
    }
  }
  const left = Math.min(...boxes.map(({ x }) => x))
  const top = Math.min(...boxes.map(({ y }) => y))
  for (const node of boxes) {
    node.x = Math.round(node.x - left)
    node.y = Math.round(node.y - top)
  }
}

function alignExternalLeaves(
  leafBoxes: Box[],
  group: Box,
  modelByKey: Map<string, DiagramNode>,
  spec: SchematicSpec,
  orientation: Orientation,
) {
  const across = orientation === 'leftRight' ? 'y' : 'x'
  const along = orientation === 'leftRight' ? 'x' : 'y'
  const extent = orientation === 'leftRight' ? 'height' : 'width'
  const attachments = leafBoxes.flatMap((box) => {
    const links = spec.links.filter(({ source, target }) => source === box.id || target === box.id)
    if (links.length !== 1) return []
    const { source, target } = links[0]
    const member = modelByKey.get(source === box.id ? target : source)
    if (!member?.parentId) return []
    return [{ box, center: group[across] + member[across] + member[extent] / 2 }]
  })
  if (
    attachments.length < 2 ||
    attachments.length !== leafBoxes.length ||
    Math.max(...leafBoxes.map((box) => box[along])) - Math.min(...leafBoxes.map((box) => box[along])) > 24
  )
    return
  let next = group[across]
  for (const { box, center } of attachments.sort((a, b) => a.center - b.center)) {
    box[across] = Math.round(Math.max(next, center - box[extent] / 2))
    next = box[across] + box[extent] + 34
  }
}

function makeSchematicNode({ name, shape }: SchematicSpec['nodes'][number]) {
  const node = makeNode(shape, { x: 0, y: 0 })
  node.label = name
  node.style.fontSize = 17
  const longest = Math.max(
    ...name
      .split('\n')
      .map((part) =>
        Array.from(part).reduce((width, char) => width + (char.codePointAt(0)! <= 255 ? 10 : 17), 0),
      ),
  )
  const labelFraction = shape === 'flowDiamond' ? 0.55 : 0.72
  node.width = Math.max(node.width, Math.min(310, Math.ceil((longest + 8) / labelFraction)))
  const lines = wrapLabel(name, node.width * labelFraction, 17).length
  node.height = Math.max(node.height, 38 + lines * (shape === 'flowDiamond' ? 31 : 24))
  if (shape === 'circle') node.width = node.height = Math.max(node.width, node.height)
  return node
}

function assemble(spec: SchematicSpec, orientation: Orientation, innerOrientation = orientation) {
  const doc = emptyDiagram('schematic')
  doc.title = spec.title
  const modelByKey = new Map(spec.nodes.map((entry) => [entry.id, makeSchematicNode(entry)]))
  const groupByKey = new Map(
    spec.groups.map(({ id, name }) => {
      const model = makeNode('titledFrame', { x: 0, y: 0 })
      model.label = name
      model.style.fontSize = 16
      return [id, model]
    }),
  )
  const layout =
    spec.layout === 'auto' &&
    !spec.groups.length &&
    spec.links.length >= 3 &&
    spec.links.every(({ direction }) => direction === 'none' || direction === 'both')
      ? 'radial'
      : spec.layout
  const groups = spec.groups.map(({ id, name }) => {
    const group = groupByKey.get(id)!
    const pad = containerInsets(group)
    const keys = new Set(spec.nodes.filter((node) => node.group === id).map((node) => node.id))
    const contents = [...keys].map((id) => ({ ...modelByKey.get(id)!, id }))
    arrange(
      contents,
      spec.links.filter(({ source, target }) => keys.has(source) && keys.has(target)),
      innerOrientation,
      layout === 'radial' ? 'free' : layout,
    )
    for (const { id, x, y } of contents)
      Object.assign(modelByKey.get(id)!, { x: x + pad.left, y: y + pad.top, parentId: group.id })
    group.width = Math.max(
      [...name].length * 16 + 32,
      Math.max(...contents.map((node) => node.x + node.width)) + pad.left + pad.right,
    )
    group.height = Math.max(...contents.map((node) => node.y + node.height)) + pad.top + pad.bottom
    return { ...group, id }
  })
  const parent = new Map(spec.nodes.map(({ id, group }) => [id, group ?? id]))
  const rootNodes = spec.nodes.filter((node) => !node.group).map(({ id }) => ({ ...modelByKey.get(id)!, id }))
  const outer = [...rootNodes, ...groups]
  const links = spec.links.flatMap(({ source, target, direction }) => {
    const from = parent.get(source)!,
      to = parent.get(target)!
    return from === to ? [] : [{ source: from, target: to, direction }]
  })
  arrange(outer, links, orientation, layout)
  if (groups.length === 1 && layout !== 'radial')
    alignExternalLeaves(rootNodes, groups[0], modelByKey, spec, orientation)
  for (const { id, x, y } of outer)
    Object.assign(groupByKey.get(id) ?? modelByKey.get(id)!, { x: x + 60, y: y + 60 })
  doc.nodes = [...groupByKey.values(), ...modelByKey.values()]
  doc.edges = spec.links.map(({ source, target, label, direction, pattern }) => {
    const edge = makeEdge(modelByKey.get(source)!.id, modelByKey.get(target)!.id, 'freeLine')
    const end = direction ?? (layout === 'radial' ? 'none' : 'forward')
    edge.lineStyle = directedLineStyle(end, pattern)
    if (label) {
      edge.label = label
      edge.labelWrapWidth = 160
      edge.appearance = { fontSize: 14 }
    }
    return edge
  })
  return doc
}

function quality(doc: Diagram) {
  const paths = new Map(doc.edges.map((edge) => [edge.id, routePoints(doc, edge)]))
  const through = doc.edges.filter(
    (edge) =>
      crossesNode(doc, edge, paths.get(edge.id)) || routeEntersEndpoint(doc, edge, paths.get(edge.id)),
  ).length
  const { crossings, overlap } = measureAiRoutes(doc)
  const conflicts = doc.edges.some(({ label }) => label) ? inspectRouteCaptions(doc, paths) : []
  let crowded = conflicts.length
  if (conflicts.length <= 12)
    for (const id of conflicts) crowded = inspectRouteCaptions(doc, paths, id).length
  const parts = doc.nodes.map((node) => ({ ...node, ...worldPosition(node, doc.nodes) }))
  const width = Math.max(...parts.map(({ x, width }) => x + width)) - Math.min(...parts.map(({ x }) => x))
  const height = Math.max(...parts.map(({ y, height }) => y + height)) - Math.min(...parts.map(({ y }) => y))
  return [through, crossings, crowded, overlap, Math.max(width / 150, height / 225)]
}

const better = (a: number[], b: number[]) => {
  const change = a.findIndex((value, i) => Math.abs(value - b[i]) > 0.001)
  return change >= 0 && a[change] < b[change]
}

export function compileSchematic(input: unknown): Candidate {
  const spec = validateSchematic(input)
  const directions: Orientation[] = spec.orientation
    ? [spec.orientation]
    : spec.layout === 'tree' || spec.layout === 'radial'
      ? ['leftRight']
      : ['leftRight', 'topDown']
  let best: { document: Diagram; score: number[] } | undefined
  const consider = (document: Diagram) => {
    const score = quality(document)
    if (!best || better(score, best.score)) best = { document, score }
    return score
  }
  const layouts = directions.flatMap((orientation) =>
    spec.groups.length && spec.layout !== 'radial'
      ? ([
          [orientation, orientation],
          [orientation, orientation === 'leftRight' ? 'topDown' : 'leftRight'],
        ] as const)
      : ([[orientation, orientation]] as const),
  )
  for (const [orientation, inner] of layouts) {
    const document = assemble(spec, orientation, inner)
    const score = consider(document)
    if (score.slice(0, 4).some(Boolean) && document.nodes.length <= 38 && document.edges.length <= 48) {
      const routed = structuredClone(document)
      const boxes = routed.nodes.map((node) => ({ ...node, ...worldPosition(node, routed.nodes) }))
      routeOrthogonal(
        routed,
        boxes.flatMap(({ x, width }) => [x - 36, x + width + 36]),
        boxes.flatMap(({ y, height }) => [y - 36, y + height + 36]),
        undefined,
        true,
      )
      consider(routed)
    }
  }
  const { document, score } = best!
  const warnings = [
    ...(score[0] ? ['有连线经过其他图形，可在预览中调整折点。'] : []),
    ...(score[2] ? ['部分连线说明附近空间不足，请在预览中核对。'] : []),
  ]
  return { document: validateDiagram(document), warnings }
}
