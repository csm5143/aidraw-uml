import type { DiagramNode } from '../core/model'
import { containerInsets } from '../core/containment'

export type NestedRows = { parent?: string; rows: string[][] }

function placeRows(rows: DiagramNode[][], left: number, top: number, gap: number) {
  const widths = rows.map((row) => row.reduce((sum, node) => sum + node.width, 0) + gap * (row.length - 1))
  const width = Math.max(...widths)
  const gutters = { columns: [] as number[], rows: [] as number[] }
  let y = top
  rows.forEach((row, index) => {
    let x = left + Math.round((width - widths[index]) / 2)
    gutters.rows.push(y - gap / 2)
    for (const node of row) {
      gutters.columns.push(x - gap / 2)
      Object.assign(node, { x, y })
      x += node.width + gap
    }
    gutters.columns.push(x - gap / 2)
    y += Math.max(...row.map((node) => node.height)) + gap
  })
  gutters.rows.push(y - gap / 2)
  return { width, height: y - top - gap, gutters }
}

export function layoutNested(
  items: { id: string; parent?: string }[],
  nodes: ReadonlyMap<string, DiagramNode>,
  columns: number,
  reverse: boolean,
  gaps = { x: 24, y: 20 },
  childColumns: number | ((id: string) => number) = 2,
  plan?: NestedRows,
  rootGap = 156,
) {
  const place = (id: string) => {
    const node = nodes.get(id)!
    const members = items.filter((n) => n.parent === id)
    const width = typeof childColumns === 'function' ? childColumns(id) : childColumns
    const children = reverse && width !== 2 ? members.toReversed() : members
    if (!children.length) return node
    const pad = containerInsets(node)
    if (plan?.parent === id) {
      const rows = plan.rows.map((row) => row.map((child) => place(child)))
      const packed = placeRows(rows, pad.left, pad.top, 128)
      for (const child of rows.flat()) child.parentId = node.id
      node.width = Math.max(node.width, pad.left + packed.width + pad.right)
      node.height = Math.max(node.height, pad.top + packed.height + pad.bottom)
      return node
    }
    let x = pad.left,
      y = pad.top,
      height = 0
    children.forEach((c, index) => {
      const child = place(c.id)
      child.parentId = node.id
      if (index > 0 && index % width === 0) {
        y += height + gaps.y
        x = pad.left
        height = 0
      }
      Object.assign(child, { x, y })
      height = Math.max(height, child.height)
      node.width = Math.max(node.width, x + child.width + pad.right)
      node.height = Math.max(node.height, y + child.height + pad.bottom)
      x += child.width + gaps.x
    })
    return node
  }
  if (plan && !plan.parent)
    return placeRows(
      plan.rows.map((row) => row.map(place)),
      100,
      100,
      156,
    ).gutters
  const rootKeys = items.filter((node) => !node.parent).map(({ id }) => id)
  const roots = (reverse ? rootKeys.toReversed() : rootKeys).map(place)
  const cols = Math.min(columns, roots.length)
  const xs = Array.from({ length: cols }, (_, i) =>
    Math.max(...roots.filter((_, j) => j % cols === i).map((n) => n.width)),
  )
  const rowCount = Math.ceil(roots.length / cols)
  const ys = Array.from({ length: rowCount }, (_, i) =>
    Math.max(...roots.slice(i * cols, (i + 1) * cols).map((n) => n.height)),
  )
  const offsets = (sizes: number[]) =>
    sizes.reduce((out, size) => [...out, out.at(-1)! + size + rootGap], [100])
  const colX = offsets(xs),
    rowY = offsets(ys)
  roots.forEach((n, i) => Object.assign(n, { x: colX[i % cols], y: rowY[Math.floor(i / cols)] }))
  return { columns: colX.map((x) => x - rootGap / 2), rows: rowY.map((y) => y - rootGap / 2) }
}
