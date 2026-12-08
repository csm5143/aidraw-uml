import { crossesNode } from '../core/checks'
import { pathPoints } from '../core/geometry'
import type { Diagram, DiagramEdge, DiagramNode, Point } from '../core/model'
import { compareToOtherPaths, measureAiRoutes, routePoints } from './ai-route-checks'
import { routeEditedStructure, separateAiLines } from './ai-local-routing'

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
type Grid = { columns: number; width: number; height: number; trySwaps?: boolean }
const bankSides = [{ x: 0, y: -1 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }]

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

function placeEntities({ entities, relationships }: Group, stepX: number, stepY: number, columns?: number) {
  const count = entities.length
  const width = columns ?? Math.min(5, Math.max(2, Math.round(Math.sqrt(count))))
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
      const { crossings, overlap } = compareToOtherPaths(paths.slice(0, i))(segment)
      const [from, to] = pairs[i]
      const through = columns ? points.filter((point, index) => {
        if (from === index || to === index) return false
        const { width, height } = entities[index]
        return segmentHitsNode(segment[0], segment[1], { x: point.x - width / 2, y: point.y - height / 2, width, height })
      }).length : 0
      return sum + 3 * stepX * crossings + distance(segment[0], segment[1]) + (columns ? 2 * overlap + 4 * stepX * through : 0)
    }, 0)
  }
  let best = score()
  // Dense graphs can contain hundreds of participant pairs. Keep their breadth-first order.
  for (let pass = 0; count <= 18 && pairs.length <= 48 && pass < 2; pass++) {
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

function placeShortChain({ entities, relationships }: Group) {
  const banks = new Map<string, number>()
  if (entities.length !== 3 || relationships.length !== 2 ||
    relationships.some(({ entities }) => entities.length !== 2 || entities[0] === entities[1])) return banks
  const [across, down] = relationships
  const hinge = across.entities.find((entity) => down.entities.includes(entity))
  if (!hinge) return banks
  const left = across.entities.find((entity) => entity !== hinge)!
  const lower = down.entities.find((entity) => entity !== hinge)!
  const x = (left.width + hinge.width) / 2 + across.node.width + 50
  const y = (hinge.height + lower.height) / 2 + down.node.height + 58
  place(left, { x: 0, y: 0 })
  place(hinge, { x, y: 0 })
  place(lower, { x, y })
  banks.set(left.id, 3)
  banks.set(hinge.id, 0)
  banks.set(lower.id, 2)
  banks.set(across.node.id, 2)
  banks.set(down.node.id, 1)
  return banks
}

function layoutGroup(doc: Diagram, group: Group, attributes: Map<string, DiagramNode[]>, grid?: Grid, groupAttributes = false, keepEntities = false) {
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
  const compact = grid && fields.length === 0
  const strideX = compact
    ? Math.max(grid.width, ...entities.map((node) => node.width)) + Math.max(0, ...relationships.map(({ node }) => node.width - 90))
    : width * 3.6 + 150 + crowded * 16
  const strideY = compact
    ? Math.max(grid.height, ...owners.map((node) => node.height + 100))
    : height * 4.5 + 160 + crowded * 12
  const grouped = groupAttributes && entities.length > 1 && fields.length > 0
  const preferredBanks = grouped ? placeShortChain(group) : new Map<string, number>()
  if (!preferredBanks.size && !keepEntities) placeEntities(group, strideX, strideY, grid?.columns)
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
  // In a larger overview place long relationships first so nearby pairs can fit around them.
  const span = ({ entities }: Relationship) =>
    Math.max(...entities.flatMap((a) => entities.map((b) => distance(center(a), center(b)))))
  const ordered = entities.length > 14 ? relationships.toSorted((a, b) => span(b) - span(a)) : relationships
  for (const { node, edges, entities } of ordered) {
    const centers = entities.map(center)
    const mean = {
      x: centers.reduce((sum, point) => sum + point.x, 0) / centers.length,
      y: centers.reduce((sum, point) => sum + point.y, 0) / centers.length,
    }
    const evaluate = scoring(node)
    let best = { point: mean, cost: Infinity }
    const needsRoom = (attributes.get(node.id) ?? []).length
    const offsets = [0, -1, 1, -2, 2, -3, 3, -4, 4]
    const gapX = compact ? 52 : 104
    const gapY = compact ? 42 : 84
    for (const dy of offsets)
      for (const dx of offsets) {
        const point = { x: mean.x + dx * gapX, y: mean.y + dy * gapY }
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
  const placeBank = (owner: DiagramNode, fields: DiagramNode[], reserved: number[]) => {
    const origin = center(owner)
    let best: { positions: Point[]; cost: number } | undefined
    for (const [index, side] of bankSides.entries()) {
      const horizontal = side.y !== 0
      const dimensions = fields.map((field) => horizontal ? field.width : field.height)
      const clearance = (horizontal ? owner.height : owner.width) / 2 +
        Math.max(...fields.map((field) => horizontal ? field.height : field.width)) / 2 + 37
      let tangent = -(dimensions.reduce((sum, length) => sum + length, 0) + 18 * (fields.length - 1)) / 2
      const positions: Point[] = []
      const angle = Math.atan2(side.y, side.x)
      const preferred = preferredBanks.get(owner.id)
      let cost = preferred !== undefined && index !== preferred ? 200 : 0
      cost += reserved.reduce((sum, heading) => sum + 225 * Math.max(0, Math.cos(angle - heading)), 0)
      for (const [i, field] of fields.entries()) {
        const offset = tangent + dimensions[i] / 2
        tangent += dimensions[i] + 18
        const point = {
          x: origin.x + side.x * clearance + (horizontal ? offset : 0),
          y: origin.y + side.y * clearance + (horizontal ? 0 : offset),
        }
        place(field, point)
        const edge = attributeEdges.get(field.id)!
        const line = route(edge)
        cost += scoring(field)([[edge, line]]) + distance(point, origin)
        positions.push(point)
        placed.push(field)
        paths.push(line)
      }
      placed.length -= fields.length
      paths.length -= fields.length
      // The existing radial search remains available when a bank would cut through the diagram.
      if (cost < 10000 && (!best || cost < best.cost)) best = { positions, cost }
    }
    if (!best) return false
    for (const [index, field] of fields.entries()) {
      place(field, best.positions[index])
      placed.push(field)
      paths.push(route(attributeEdges.get(field.id)!))
    }
    return true
  }

  for (const owner of owners) {
    const fields = attributes.get(owner.id) ?? []
    if (!fields.length) continue
    const origin = center(owner)
    const reserved = (marks.get(owner.id) ?? []).map((point) =>
      Math.atan2(point.y - origin.y, point.x - origin.x),
    )
    if (grouped && fields.length <= 4 && placeBank(owner, fields, reserved)) continue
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
function segmentHitsNode(a: Point, b: Point, node: Pick<DiagramNode, 'x' | 'y' | 'width' | 'height'>) {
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

function placeChen(doc: Diagram, grid?: Grid, groupAttributes = false, keepEntities = false) {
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
    const layout = layoutGroup(doc, group, attributes, grid, groupAttributes, keepEntities)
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
}

const obstructed = (drawing: Diagram) => drawing.edges.filter((edge) => crossesNode(drawing, edge))
const footprint = (drawing: Diagram) => {
  const left = Math.min(...drawing.nodes.map(({ x }) => x))
  const top = Math.min(...drawing.nodes.map(({ y }) => y))
  const right = Math.max(...drawing.nodes.map(({ x, width }) => x + width))
  const bottom = Math.max(...drawing.nodes.map(({ y, height }) => y + height))
  return Math.max(right - left, (bottom - top) * 150 / 225)
}

function improveChenRoutes(doc: Diagram, crossingPass: boolean) {
  if (doc.erScope !== 'system' || doc.nodes.length > 50 || doc.edges.length > 55) return
  const blocked = obstructed(doc)
  if (blocked.length > 4) return
  const involved = new Map<string, number>()
  const count = (id: string) => involved.set(id, (involved.get(id) ?? 0) + 1)
  const before = measureAiRoutes(doc, crossingPass ? (kind, first, second) => {
    if (kind === 'crossing' || kind === 'overlap') {
      count(first)
      count(second)
    }
  } : undefined)
  const selected = new Set(blocked.map(({ id }) => id))
  if (crossingPass) {
    for (const [id] of [...involved].sort((left, right) => right[1] - left[1])) {
      if (selected.size >= 4) break
      selected.add(id)
    }
  }
  if (!selected.size) return
  const trial = { ...doc, edges: structuredClone(doc.edges) }
  routeEditedStructure(doc, trial, selected, new Set())
  const after = measureAiRoutes(trial)
  const remaining = obstructed(trial).length
  if (remaining < blocked.length || (remaining === blocked.length &&
    (after.crossings < before.crossings || (after.crossings === before.crossings && after.overlap < before.overlap))))
    doc.edges = trial.edges
}

export function layoutChen(doc: Diagram) {
  const count = doc.nodes.filter(({ kind }) => kind === 'erEntity').length
  const fields = doc.nodes.filter(({ kind }) => kind === 'erAttribute').length
  const system = doc.erScope === 'system'
  const compareGrids = system && !fields && count >= 3 && count <= 18 && doc.edges.length <= 48
  const groupAttributes = system && fields > 0 && fields <= 20 && count <= 6
  const initial = compareGrids || groupAttributes ? structuredClone(doc) : undefined
  placeChen(doc, undefined, groupAttributes)
  improveChenRoutes(doc, compareGrids)
  if (initial) {
    const score = (drawing: Diagram) => {
      const { crossings, overlap } = measureAiRoutes(drawing)
      const detours = drawing.edges.map((edge) => {
        const points = routePoints(drawing, edge)
        if (points.length < 3) return 0
        const length = points.slice(1).reduce((sum, end, i) => sum + distance(points[i], end), 0)
        return Math.max(0, length - distance(points[0], points.at(-1)!))
      })
      return [obstructed(drawing).length, crossings, Math.ceil(Math.max(0, overlap - 0.1) / 20),
        footprint(drawing) + Math.max(0, ...detours) * 0.8]
    }
    let best = score(doc)
    const consider = (draft: Diagram) => {
      const rank = score(draft)
      // Prefer grouped attributes when both layouts have equally clear paths.
      const firstDifference = rank.findIndex((value, index) => value !== best[index] &&
        (!groupAttributes || index < 3))
      if (firstDifference < 0 || rank[firstDifference] >= best[firstDifference]) return
      doc.nodes = draft.nodes
      doc.edges = draft.edges
      best = rank
    }
    const middle = Math.max(2, Math.round(Math.sqrt(count)))
    const grids: (Grid | undefined)[] = compareGrids ? [
      ...Array.from(new Set([middle, middle + 1, Math.max(2, middle - 1)]),
        (columns) => ({ columns, width: 410, height: 250 })),
      { columns: middle, width: 385, height: 275, trySwaps: true },
    ] : [undefined]
    for (const grid of grids) {
      const draft = structuredClone(initial)
      placeChen(draft, grid)
      improveChenRoutes(draft, compareGrids)
      consider(draft)
      if (grid?.trySwaps) tryNearbySwaps(draft, grid, consider)
    }
  }
  if (compareGrids) leaveRouteClearance(doc)
  return obstructed(doc).length ? ['部分连线经过其他图形，请在预览中定位检查。'] : []
}

function tryNearbySwaps(drawing: Diagram, grid: Grid, consider: (candidate: Diagram) => void) {
  const contacts = new Set<string>()
  const edges = new Map(drawing.edges.map((edge) => [edge.id, edge]))
  const attached = new Map<string, string[]>()
  for (const { source, target } of drawing.edges) {
    const entities = attached.get(target) ?? []
    entities.push(source)
    attached.set(target, entities)
  }
  const { crossings } = measureAiRoutes(drawing, (kind, a, b) => {
    if (kind !== 'crossing') return
    for (const id of [a, b])
      for (const entity of attached.get(edges.get(id)!.target) ?? []) contacts.add(entity)
  })
  if (!crossings || crossings > 2) return
  const entities = drawing.nodes.filter(({ kind }) => kind === 'erEntity')
  const tested = new Set<string>()
  for (const entity of entities.filter(({ id }) => contacts.has(id))) {
    const nearby = entities.filter((node) => node !== entity)
      .sort((a, b) => distance(center(a), center(entity)) - distance(center(b), center(entity))).slice(0, 3)
    for (const other of nearby) {
      const signature = [entity.id, other.id].sort().join('/')
      if (tested.has(signature)) continue
      tested.add(signature)
      const candidate = structuredClone(drawing)
      place(candidate.nodes.find(({ id }) => id === entity.id)!, center(other))
      place(candidate.nodes.find(({ id }) => id === other.id)!, center(entity))
      for (const edge of candidate.edges) {
        edge.vertices = []
        edge.routing = 'straight'
        edge.sourceAnchor = { mode: 'auto' }
        edge.targetAnchor = { mode: 'auto' }
      }
      placeChen(candidate, grid, false, true)
      improveChenRoutes(candidate, true)
      consider(candidate)
    }
  }
}

function leaveRouteClearance(doc: Diagram) {
  const before = measureAiRoutes(doc)
  const blocked = obstructed(doc).length
  if (before.crossings || before.overlap || before.closeParallel === 0 || blocked) return
  const paths = doc.edges.map((edge) => routePoints(doc, edge))
  const crowded = doc.edges.flatMap((edge, index) => {
    if (!edge.vertices.length) return []
    const { closeParallel } = compareToOtherPaths(paths.filter((_, i) => i !== index))(paths[index])
    return closeParallel > 0 ? [{ id: edge.id, closeParallel }] : []
  }).toSorted((a, b) => b.closeParallel - a.closeParallel)
  for (const { id } of crowded.slice(0, 3)) {
    const trial = { ...doc, edges: structuredClone(doc.edges) }
    try {
      separateAiLines(trial, [id])
    } catch {
      continue
    }
    const after = measureAiRoutes(trial)
    if (!after.crossings && !after.overlap && after.closeParallel < before.closeParallel && !obstructed(trial).length) {
      doc.edges = trial.edges
      return
    }
  }
}
