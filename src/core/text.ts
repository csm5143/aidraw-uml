import type { DiagramNode } from './model'

// Use the same line breaks on the canvas and in standalone SVG exports.
export function wrapLabel(text: string, width: number, fontSize: number) {
  const lines: string[] = []
  for (const paragraph of text.split('\n')) {
    let line = '',
      used = 0
    for (const char of paragraph) {
      const units = /[\u0000-\u00ff]/.test(char) ? fontSize * 0.58 : fontSize
      if (used + units > width && line) {
        lines.push(line)
        line = ''
        used = 0
      }
      line += char
      used += units
    }
    lines.push(line)
  }
  return lines
}
export const labelWidth = (node: DiagramNode) => (node.kind === 'actor' ? node.width + 35 : node.width - 20)
export function labelOverflows(node: DiagramNode) {
  const height =
    wrapLabel(node.label, labelWidth(node), node.style.fontSize).length * node.style.fontSize * 1.35
  if (node.kind === 'lifeline') return height > 40
  return height > (node.kind === 'actor' ? 28 : node.kind === 'boundary' ? 36 : node.height - 12)
}
