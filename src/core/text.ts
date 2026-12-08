import type { DiagramNode } from './model'

// Use the same line breaks on the canvas and in standalone SVG exports.
export function wrapLabel(text: string, width: number, fontSize: number) {
  const lines: string[] = []
  const charWidth = (char: string) => /[\u0000-\u00ff]/.test(char) ? fontSize * 0.58 : fontSize
  for (const paragraph of text.split('\n')) {
    let line = '',
      used = 0
    const flush = () => {
      lines.push(line.trimEnd())
      line = ''
      used = 0
    }
    for (const token of paragraph.match(/[\p{Script=Latin}\p{Number}_]+(?:['’.-][\p{Script=Latin}\p{Number}_]+)*|./gu) ?? []) {
      const units = Array.from(token).reduce((sum, char) => sum + charWidth(char), 0)
      if (/^\s+$/u.test(token) && (!line || used + units > width)) continue
      if (used + units > width && line) flush()
      if (units <= width) {
        line += token
        used += units
        continue
      }
      for (const char of token) {
        const size = charWidth(char)
        if (used + size > width && line) flush()
        line += char
        used += size
      }
    }
    flush()
  }
  return lines
}
export const labelWidth = (node: DiagramNode) => (node.kind === 'actor' ? node.width + 35 : node.width - 20)

export function verticalLabelRows(label: string) {
  return Array.from(label.replace(/\s+/gu, ''))
}

function diamondLines(text: string, width: number, fontSize: number) {
  const lines = wrapLabel(text, width * 0.6, fontSize)
  const lineHeight = fontSize * 1.4
  const height = Math.ceil(
    Math.max(
      ...lines.map((line, i) => {
        const inkWidth = Array.from(line).reduce(
          (sum, char) =>
            sum + fontSize * (/[MWmw@%]/.test(char) ? 0.95 : /[\u0000-\u00ff]/.test(char) ? 0.62 : 1),
          0,
        )
        const halfHeight = Math.abs(i - (lines.length - 1) / 2) * lineHeight + fontSize * 0.62
        const remainingWidth = 1 - (inkWidth + 6) / width
        return remainingWidth > 0 ? (2 * halfHeight) / remainingWidth : Infinity
      }),
    ),
  )
  return { lines, fontSize, lineHeight, height }
}

export function activityDecisionSize(node: DiagramNode, maxWidth = 246) {
  const f = node.style.fontSize
  let width = Math.min(maxWidth, Math.max(164, node.width))
  while (width < maxWidth && wrapLabel(node.label, width * 0.6, f).length > 1)
    width = Math.min(maxWidth, width + 2)
  return { width, height: Math.max(94, diamondLines(node.label, width, f).height) }
}

export function fitDiamondLabel(node: DiagramNode) {
  const minimum = Math.min(7, node.style.fontSize)
  for (let size = node.style.fontSize; ; size = Math.max(minimum, size - 0.5)) {
    const layout = diamondLines(node.label, node.width, size)
    if (layout.height <= node.height) return layout
    if (size === minimum) break
  }
  // Tiny imported or manually resized symbols keep the full label in the document.
  const chars = Array.from(node.label.trimEnd())
  while (chars.length) {
    chars.pop()
    const layout = diamondLines(chars.join('').trimEnd() + '…', node.width, minimum)
    if (layout.height <= node.height) return layout
  }
  return { lines: [], fontSize: minimum, lineHeight: minimum * 1.4, height: 0 }
}

export function labelOverflows(node: DiagramNode) {
  if (node.kind === 'functionModule' && !node.functionTextHorizontal)
    return verticalLabelRows(node.label).length * node.style.fontSize * 1.4 > node.height - 12
  if (node.label && ['decision', 'merge', 'choice'].includes(node.kind))
    return diamondLines(node.label, node.width, node.style.fontSize).height > node.height
  const height =
    wrapLabel(node.label, labelWidth(node), node.style.fontSize).length * node.style.fontSize * 1.35
  if (node.kind === 'lifeline') return height > 40
  return height > (node.kind === 'actor' ? 28 : node.kind === 'boundary' ? 36 : node.height - 12)
}
