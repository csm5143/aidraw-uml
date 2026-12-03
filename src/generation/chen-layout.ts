import { crossesNode } from '../core/checks'
import { pathPoints } from '../core/geometry'
import type { Diagram, DiagramEdge, DiagramNode, Point } from '../core/model'
import { compareToOtherPaths } from './ai-route-checks'

const center = (node: DiagramNode) => ({ x: node.x + node.width / 2, y: node.y + node.height / 2 })
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const place = (node: DiagramNode, point: Point) => {
  node.x = Math.round(point.x - node.width / 2)
  node.y = Math.round(point.y - node.height / 2)
}
const overlaps = (a: DiagramNode, b: DiagramNode, padding = 16) =>
  a.x < b.x + b.width + padding &&
  a.x + a.width + padding > b.x &&
  a.y < b.y + b.height + padding &&
  a.y + a.height + padding > b.y

type Relationship = { node: DiagramNode; edges: DiagramEdge[]; entities: DiagramNode[] }
type Group = { entities: DiagramNode[]; relationships: Relationship[] }

function connectedGroups(doc: Diagram) {
  const nodes = new Map(doc.nodes.map((node) => [node.id, node]))
  const entities = doc.nodes.filter(({ kind }) => kind === 'erEntity')
  const byEntity = new Map(entities.map((node) => [node, [] as Relationship[]]))
  const byRelationship = new Map<DiagramNode, Relationship>()
  for (const edge of doc.edges) {
    if (edge.kind !== 'erParticipation') continue
    const entity = nodes.get(edge.source)!
    const node = nodes.get(edge.target)!
    const existing = byRelationship.get(node)
    const relationship = existing ?? { node, edges: [], entities: [] }
    relationship.edges.push(edge)
    relationship.entities.push(entity)
    if (!existing) byRelationship.set(node, relationship)
    byEntity.get(entity)!.push(relationship)
  }
  const ordered = entities.toSorted((a, b) => byEntity.get(b)!.length - byEntity.get(a)!.length)
  const remaining = new Set(ordered)
  const groups: Group[] = []
  for (const start of ordered) {
    if (!remaining.delete(start)) continue
    const entities = [start]
    const relationships = new Set<Relationship>()
    for (const entity of entities) {
      for (const relationship of byEntity.get(entity)!) {
        relationships.add(relationship)
        for (const next of relationship.entities) if (remaining.delete(next)) entities.push(next)
      }
    }
    groups.push({ entities, relationships: [...relationships] })
  }
  return groups
}

function placeEntities({ entities, relationships }: Group, stepX: number, stepY: number) {
  const count = entities.length
  const width = Math.min(5, Math.max(2, Math.round(Math.sqrt(count))))
  const points = entities.map((_, i) => ({ x: (i % width) * stepX, y: Math.floor(i / width) * stepY }))
  if (count === 3) points.splice(0, 3, { x: stepX / 2, y: 0 }, { x: 0, y: stepY }, { x: stepX, y: stepY })
  const indexes = new Map(entities.map((node, i) => [node, i]))
  const pairs = relationships.flatMap(({ entities }) => {
    const unique = [...new Set(entities.map((node) => indexes.get(node)!))]
    return unique.slice(1).map((i) => [unique[0], i] as const)
  })
  const score = () => {
    const paths = pairs.map(([a, b]) => [points[a], points[b]])
    return paths.reduce((sum, segment, i) => {
      const { crossings } = compareToOtherPaths(paths.slice(0, i))(segment)
      return sum + 3 * stepX * crossings + distance(segment[0], segment[1])
    }, 0)
  }
  let best = score()
  // Dense graphs can contain hundreds of participant pairs. Keep their breadth-first order.
  for (let pass = 0; count <= 14 && pairs.length <= 40 && pass < 2; pass++) {
    for (let i = 0; i < count; i++)
      for (let j = i + 1; j < count; j++) {
        const a = points[i],
          b = points[j]
        points[i] = b
        points[j] = a
        const next = score()
        if (next + 0.01 < best) best = next
        else {
          points[i] = a
          points[j] = b
        }
      }
  }
  entities.forEach((node, i) => place(node, points[i]))
}

function layoutGroup(doc: Diagram, group: Group, attributes: Map<string, DiagramNode[]>) {
  const { entities, relationships } = group
  const owners = [...entities, ...relationships.map(({ node }) => node)]
  const fields = owners.flatMap(({ id }) => attributes.get(id) ?? [])
  const typicalSize = (axis: 'width' | 'height', minimum: number) => {
    const sizes = fields.map((node) => node[axis]).sort((a, b) => a - b)
    return Math.max(minimum, sizes[Math.floor(sizes.length * 0.85)] ?? 0)
  }
  const width = typicalSize('width', 160)
  const height = typicalSize('height', 60)
  const crowded = Math.max(0, ...entities.map(({ id }) => (attributes.get(id) ?? []).length - 7))
  placeEntities(group, width * 3.6 + 150 + crowded * 16, height * 4.5 + 160 + crowded * 12)
  const placed = [...entities]
  const paths: Point[][] = []
  const nodes = new Map(doc.nodes.map((node) => [node.id, node]))
  const marks = new Map<string, Point[]>()
  const mark = (id: string, point: Point) => {
    const angles = marks.get(id)
    if (angles) angles.push(point)
    else marks.set(id, [point])
  }
  const scoring = (node: DiagramNode) => {
    const existing = compareToOtherPaths(paths)
    return (lines: [DiagramEdge, Point[]][]) => {
      if (placed.some((other) => overlaps(node, other))) return Infinity
      // Ignore the stroke padding here, but keep space around each outline and clear all actual routes.
      let cost =
        paths.filter((line) => line.slice(1).some((p, index) => segmentHitsNode(line[index], p, node)))
          .length * 25000
      const drawing = { ...doc, nodes: [...placed, node] }
      for (const [edge, path] of lines) {
        const { crossings, overlap } = existing(path)
        cost += 18000 * crossings + 1000 * overlap + (crossesNode(drawing, edge, path) ? 30000 : 0)
      }
      return cost
    }
  }
  const route = (edge: DiagramEdge) =>
    pathPoints(
      { ...doc, nodes: [nodes.get(edge.source)!, nodes.get(edge.target)!] },
      edge.source,
      edge.target,
      edge.sourceAnchor,
      edge.targetAnchor,
      edge.vertices,
    )
  for (const { node, edges, entities } of relationships) {
    const centers = entities.map(center)
    const mean = {
      x: centers.reduce((sum, point) => sum + point.x, 0) / centers.length,
      y: centers.reduce((sum, point) => sum + point.y, 0) / centers.length,
    }
    const evaluate = scoring(node)
    let best = { point: mean, cost: Infinity }
    const needsRoom = (attributes.get(node.id) ?? []).length
    const offsets = [0, -1, 1, -2, 2, -3, 3, -4, 4]
    for (const dy of offsets)
      for (const dx of offsets) {
        const point = { x: mean.x + dx * 104, y: mean.y + dy * 84 }
        place(node, point)
        const clearance = needsRoom
          ? placed.reduce((sum, other) => sum + Math.max(0, 150 - distance(center(other), point)) * 5, 0)
          : 0
        const cost = evaluate(edges.map((edge) => [edge, route(edge)])) + distance(point, mean) + clearance
        if (cost < best.cost) best = { point, cost }
      }
    if (best.cost === Infinity) {
      const other = placed.reduce((right, node) => Math.max(right, node.x + node.width), 0)
      best.point = { x: other + node.width / 2 + 120, y: mean.y }
    }
    place(node, best.point)
    placed.push(node)
    const repeated = new Map<string, DiagramEdge[]>()
    for (const edge of edges) {
      const same = repeated.get(edge.source) ?? []
      same.push(edge)
      repeated.set(edge.source, same)
    }
    for (const same of repeated.values()) {
      if (same.length > 1) {
        const from = center(nodes.get(same[0].source)!),
          to = center(node)
        const length = distance(from, to) || 1
        same.forEach((edge, i) => {
          const shift = (i - (same.length - 1) / 2) * 42
          edge.vertices = [
            {
              x: (from.x + to.x) / 2 - (shift * (to.y - from.y)) / length,
              y: (from.y + to.y) / 2 + (shift * (to.x - from.x)) / length,
            },
          ]
          edge.routing = 'manual'
        })
      }
    }
    for (const edge of edges) {
      const line = route(edge)
      paths.push(line)
      mark(edge.source, line[1])
      mark(edge.target, line.at(-2)!)
    }
  }

  const attributeEdges = new Map(
    doc.edges.filter(({ kind }) => kind === 'erAttributeLink').map((edge) => [edge.target, edge]),
  )
  for (const owner of owners) {
    const fields = attributes.get(owner.id) ?? []
    if (!fields.length) continue
    const origin = center(owner)
    const reserved = (marks.get(owner.id) ?? []).map((point) =>
      Math.atan2(point.y - origin.y, point.x - origin.x),
    )
    const attributeWidth = Math.max(...fields.map(({ width }) => width))
    const attributeHeight = Math.max(...fields.map(({ height }) => height))
    const count = fields.length
    const radiusX =
      (owner.width + attributeWidth) / 2 + 60 + (Math.max(0, count - 5) * (attributeWidth + 25)) / 5
    const radiusY =
      (owner.height + attributeHeight) / 2 + 64 + (Math.max(0, count - 5) * (attributeHeight + 25)) / 5
    for (const [index, node] of fields.entries()) {
      const edge = attributeEdges.get(node.id)!
      const ideal = count === 1 ? -Math.PI / 2 : (index * Math.PI * 2) / count - Math.PI / 2
      const evaluate = scoring(node)
      let best: { point: Point; angle: number; cost: number } | undefined
      for (const ring of [1, 1.22, 1.5, 1.9, 2.5, 3.4, 5, 8]) {
        for (let step = 0; step < 48; step++) {
          const rotation = (Math.ceil(step / 2) * (step % 2 ? 1 : -1) * Math.PI) / 24
          const angle = ideal + rotation
          const point = {
            x: origin.x + Math.cos(angle) * radiusX * ring,
            y: origin.y + Math.sin(angle) * radiusY * ring,
          }
          place(node, point)
          const ray = Math.atan2(point.y - origin.y, point.x - origin.x)
          const space = reserved.reduce(
            (cost, existing) => cost + Math.max(0, Math.cos(ray - existing) - 0.94) * 5200,
            0,
          )
          const cost = evaluate([[edge, route(edge)]]) + Math.abs(rotation) * 85 + (ring - 1) * 280 + space
          if (Number.isFinite(cost) && (!best || cost < best.cost)) best = { point, angle: ray, cost }
        }
        if (best && best.cost < 900) break
      }
      if (best) {
        place(node, best.point)
        reserved.push(best.angle)
      } else {
        place(node, {
          x: Math.max(...placed.map((other) => other.x + other.width)) + node.width / 2 + 42,
          y: origin.y,
        })
      }
      placed.push(node)
      paths.push(route(edge))
    }
  }
  return placed
}

// Slab intersection keeps a new oval away from already placed lines even when its own link is clear.
function segmentHitsNode(a: Point, b: Point, node: DiagramNode) {
  let lo = 0,
    hi = 1
  for (const axis of ['x', 'y'] as const) {
    const start = node[axis] - 6
    const end = node[axis] + (axis === 'x' ? node.width : node.height) + 6
    const delta = b[axis] - a[axis]
    if (Math.abs(delta) < 0.001) {
      if (a[axis] < start || a[axis] > end) return false
      continue
    }
    const t1 = (start - a[axis]) / delta,
      t2 = (end - a[axis]) / delta
    lo = Math.max(lo, Math.min(t1, t2))
    hi = Math.min(hi, Math.max(t1, t2))
  }
  return lo <= hi
}

export function layoutChen(doc: Diagram) {
  const attributes = new Map<string, DiagramNode[]>()
  const nodes = new Map(doc.nodes.map((node) => [node.id, node]))
  for (const edge of doc.edges) {
    if (edge.kind !== 'erAttributeLink') continue
    const fields = attributes.get(edge.source) ?? []
    fields.push(nodes.get(edge.target)!)
    attributes.set(edge.source, fields)
  }
  const groups = connectedGroups(doc)
  const columns = groups.length <= 3 ? groups.length : Math.ceil(Math.sqrt(groups.length * 1.4))
  let x = 80,
    y = 80,
    bottom = y
  for (const [index, group] of groups.entries()) {
    if (index && index % columns === 0) {
      x = 80
      y = bottom + 108
    }
    const layout = layoutGroup(doc, group, attributes)
    const dx = x - Math.min(...layout.map((node) => node.x))
    const dy = y - Math.min(...layout.map((node) => node.y))
    const ids = new Set(layout.map(({ id }) => id))
    for (const node of layout) {
      node.x += dx
      node.y += dy
    }
    for (const edge of doc.edges)
      if (ids.has(edge.source)) {
        for (const point of edge.vertices) {
          point.x += dx
          point.y += dy
        }
      }
    x = Math.max(...layout.map((node) => node.x + node.width)) + 108
    bottom = Math.max(bottom, ...layout.map((node) => node.y + node.height))
  }
  return doc.edges.some((edge) => crossesNode(doc, edge))
    ? ['部分连线经过其他图形，请在预览中定位检查。']
    : []
}
