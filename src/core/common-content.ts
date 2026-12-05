import type { DiagramNode } from './model'
import { wrapLabel } from './text'

export const tableLimits = { rows: 12, columns: 6, cellLength: 120 }

export function webLink(value: string): string | undefined {
  const address = value.trim()
  if (!/^https?:\/\/\S+$/iu.test(address) || address.length > 2048) return
  try {
    const url = new URL(address)
    if (
      url.hostname &&
      !url.username &&
      !url.password &&
      url.href.length <= 2048 &&
      ['http:', 'https:'].includes(url.protocol)
    )
      return url.href
  } catch {
    return undefined
  }
}

export function tableLayout(node: Pick<DiagramNode, 'tableCells' | 'width' | 'style'>) {
  const rows = node.tableCells ?? [['']]
  const columns = rows[0].length
  const size = node.style.fontSize
  const width = columns * Math.max(80, size + 20)
  const columnWidth = Math.max(width, node.width) / columns
  const heights = rows.map((row) =>
    Math.max(
      28,
      ...row.map((cell) => Math.ceil(wrapLabel(cell, columnWidth - 16, size).length * size * 1.4 + 12)),
    ),
  )
  return { rows, columnWidth, heights, width, height: heights.reduce((sum, height) => sum + height, 0) }
}

export function listItems(label: string) {
  return label
    .split('\n')
    .map((item) => item.trim())
    .filter(Boolean)
}
