import { wrapLabel } from '../core/text'
import type { UseCaseSpec } from './spec'

export type Placement = { id: string; x: number; y: number; width: number; height: number }
export type Layout = { boundary: Omit<Placement, 'id'>; actors: Placement[]; usecases: Placement[] }

const textWidth = (name: string) =>
  Array.from(name).reduce((w, ch) => w + (/[\u0000-\u00ff]/.test(ch) ? 14 * 0.58 : 14), 0)
export function dimensions(name: string, actor = false) {
  const width = actor
    ? Math.max(100, Math.ceil(textWidth(name) + 20))
    : Math.max(160, Math.min(240, Array.from(name).length * 14 + 36))
  const lines = wrapLabel(name, actor ? width + 35 : width - 20, 14).length
  return {
    width,
    height: actor ? Math.max(100, Math.ceil(75 + lines * 19)) : Math.max(64, Math.ceil(lines * 19 + 24)),
  }
}

export function layoutUseCaseGroups(
  spec: UseCaseSpec,
  compact = false,
): Omit<Layout, 'boundary'> | undefined {
  const dependencies = spec.relations.flatMap(({ kind, source, target }) => {
    if (kind === 'include') return [{ parent: source, child: target }]
    if (kind === 'extend') return [{ parent: target, child: source }]
    return []
  })
  if (!dependencies.length && !compact) return undefined

  const associations = spec.relations.filter(({ kind }) => kind === 'association')
  const owner = (id: string) => {
    const index = spec.actors.findIndex((actor) =>
      associations.some((r) => r.source === actor.id && r.target === id),
    )
    return index < 0 ? spec.actors.length : index
  }
  const ordered = spec.usecases.toSorted((a, b) => owner(a.id) - owner(b.id))
  const roots = ordered.filter(
    ({ id }) => owner(id) < spec.actors.length || !dependencies.some(({ child }) => child === id),
  )
  const claimed = new Set(roots.map(({ id }) => id))
  const actors = spec.actors.map(({ id, name }) => ({ id, x: 50, y: 0, ...dimensions(name, true) }))
  const firstColumn = Math.max(...actors.map(({ x, width }) => x + width)) + (compact ? 98 : 160)
  const usecases: Placement[] = []
  const gap = compact ? 20 : 48
  let nextSecondary = 60

  // Assign each secondary use case to one group for placement. Shared references still use the same node.
  function place(id: string, depth: number, top: number): number {
    const size = dimensions(ordered.find((item) => item.id === id)!.name)
    const children = dependencies.filter((r) => r.parent === id).map((r) => r.child)
    const independent = compact && depth === 0
    const span = children.filter((child) => !claimed.has(child)).length * (size.height + gap) - gap
    const start = independent ? Math.max(nextSecondary, top + (size.height - span) / 2) : top
    let bottom = start
    for (const child of children) {
      if (claimed.has(child)) continue
      claimed.add(child)
      bottom = place(child, depth + 1, bottom) + gap
    }
    if (independent && bottom > start) nextSecondary = bottom
    const height = independent ? size.height : Math.max(size.height, bottom - top - gap)
    usecases.push({
      id,
      ...size,
      x: firstColumn + depth * (compact ? 320 : 440) + (240 - size.width) / 2,
      y: top + (height - size.height) / 2,
    })
    return top + height
  }
  let top = 60
  for (const { id } of roots) top = place(id, 0, top) + gap
  for (const { id } of ordered) {
    if (claimed.has(id)) continue
    claimed.add(id)
    top = place(id, 0, top) + gap
  }

  const positions = new Map(usecases.map((item) => [item.id, item]))
  const preferred = actors.map((actor) => {
    const cases = associations
      .filter(({ source }) => source === actor.id)
      .map(({ target }) => positions.get(target)!)
    const centers = cases.map((item) => item.y + item.height / 2)
    return { actor, center: centers.length ? (Math.min(...centers) + Math.max(...centers)) / 2 : top / 2 }
  })
  let next = 44
  for (const { actor, center } of preferred.sort((a, b) => a.center - b.center)) {
    actor.y = Math.max(next, center - 48)
    next = actor.y + actor.height + 32
  }
  return { actors, usecases }
}

// All geometry is deterministic. IDs are mapped only after placement.
export function layoutSpec(spec: UseCaseSpec, preferredColumns?: number): Layout {
  const sizes = new Map(spec.usecases.map((n) => [n.id, dimensions(n.name)]))
  const owners = new Map(
    spec.usecases.map((n) => [
      n.id,
      spec.actors.flatMap((a, i) =>
        spec.relations.some((r) => r.kind === 'association' && r.source === a.id && r.target === n.id)
          ? [i]
          : [],
      ),
    ]),
  )
  const owner = (id: string) => owners.get(id)?.[0] ?? spec.actors.length
  const sorted = spec.usecases
    .map((n, i) => ({ ...n, index: i }))
    .sort((a, b) => owner(a.id) - owner(b.id) || a.index - b.index)
  // Put helper use cases after their main case without changing the semantic structure.
  const ordered: typeof sorted = [],
    placed = new Set<string>()
  const add = (n: (typeof sorted)[number]) => {
    if (placed.has(n.id)) return
    placed.add(n.id)
    ordered.push(n)
    for (const r of spec.relations.filter((r) => r.source === n.id && r.kind !== 'association')) {
      const next = sorted.find((x) => x.id === r.target)
      if (next && !owners.get(next.id)?.length) add(next)
    }
  }
  sorted.forEach(add)
  const actors = spec.actors.map((n) => ({ id: n.id, x: 0, y: 0, ...dimensions(n.name, true) }))
  const sideCount = Math.ceil(actors.length / 2)
  const columns = preferredColumns ?? Math.min(3, Math.max(1, Math.ceil(spec.usecases.length / 6))),
    gapX = 80,
    gapY = 44
  const buckets = Array.from({ length: columns }, () => [] as typeof ordered)
  for (const n of ordered) {
    let related = owners.get(n.id) ?? []
    if (!related.length) {
      const relation = spec.relations.find(
        (r) =>
          r.kind !== 'association' &&
          ((r.source === n.id && owners.get(r.target)?.length) ||
            (r.target === n.id && owners.get(r.source)?.length)),
      )
      if (relation) related = owners.get(relation.source === n.id ? relation.target : relation.source) ?? []
    }
    const left = related.some((i) => i < sideCount),
      right = related.some((i) => i >= sideCount)
    const column =
      columns === 1
        ? 0
        : left && !right
          ? 0
          : right && !left
            ? columns - 1
            : columns === 3
              ? 1
              : buckets[0].length <= buckets[1].length
                ? 0
                : 1
    buckets[column].push(n)
  }
  const rows = Math.max(...buckets.map((b) => b.length))
  const widths = buckets.map((bucket) => Math.max(160, ...bucket.map((n) => sizes.get(n.id)!.width)))
  const heights = Array.from({ length: rows }, (_, r) =>
    Math.max(64, ...buckets.flatMap((bucket) => (bucket[r] ? [sizes.get(bucket[r].id)!.height] : []))),
  )
  const actorHeight = Math.max(
    ...[actors.slice(0, sideCount), actors.slice(sideCount)].map(
      (side) => side.reduce((h, n) => h + n.height + 40, 0) - 40,
    ),
  )
  const width = Math.max(
    380,
    Math.ceil(textWidth(spec.title) + 40),
    widths.reduce((a, b) => a + b, 0) + (columns - 1) * gapX + 80,
  )
  const titleHeight = wrapLabel(spec.title, width - 20, 14).length * 19 + 30
  const top = Math.max(64, titleHeight),
    contentHeight = heights.reduce((a, b) => a + b, 0) + (rows - 1) * gapY
  const height = Math.max(top + contentHeight + 40, actorHeight + 80)
  const boundary = { x: Math.max(240, ...actors.map((a) => a.width + 140)), y: 60, width, height }
  const usecases = buckets.flatMap((bucket, col) =>
    bucket.map((n, row) => {
      const size = sizes.get(n.id)!
      return {
        id: n.id,
        x: 40 + widths.slice(0, col).reduce((a, b) => a + b, 0) + col * gapX + (widths[col] - size.width) / 2,
        y:
          top +
          heights.slice(0, row).reduce((a, b) => a + b, 0) +
          row * gapY +
          (heights[row] - size.height) / 2,
        ...size,
      }
    }),
  )
  for (const side of [actors.slice(0, sideCount), actors.slice(sideCount)]) {
    const preferred = (id: string) => {
      const targets = spec.relations
        .filter((r) => r.kind === 'association' && r.source === id)
        .flatMap((r) => usecases.filter((u) => u.id === r.target))
      return targets.length
        ? boundary.y + targets.reduce((sum, u) => sum + u.y + u.height / 2, 0) / targets.length
        : boundary.y + height / 2
    }
    const sorted = side.toSorted((a, b) => preferred(a.id) - preferred(b.id))
    let bottom = boundary.y - 16
    for (const n of sorted) {
      n.x = actors.indexOf(n) < sideCount ? 50 : boundary.x + width + 90
      n.y = Math.max(bottom + 40, preferred(n.id) - n.height / 2)
      bottom = n.y + n.height
    }
    let next = boundary.y + height + 16
    for (const n of [...sorted].reverse()) {
      n.y = Math.min(n.y, next - n.height - 40)
      next = n.y
    }
    const shift = Math.max(0, boundary.y + 24 - (sorted[0]?.y ?? boundary.y + 24))
    sorted.forEach((n) => {
      n.y += shift
    })
  }
  return { boundary, actors, usecases }
}
