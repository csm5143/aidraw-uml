import type { DiagramEdge, Point } from './model'
import { edgeCaption } from './uml'
import { wrapLabel } from './text'
import { communicationCaption } from './communication'

// Distances and offsets have the same meaning in X6 and standalone SVG.
export function edgePathLengths(points: Point[]) {
  const lengths = points
    .slice(1)
    .map((p, i) => Math.hypot(p.x - points[i].x, p.y - points[i].y))
    .filter((value) => value > 0)
  return {
    length: lengths.reduce((sum, value) => sum + value, 0),
    source: lengths[0] ?? 0,
    target: lengths.at(-1) ?? 0,
  }
}

export function edgeAnnotations(
  edge: DiagramEdge,
  length = 0,
  ends?: { source: number; target: number },
  vector?: Point,
  paperClearance = false,
) {
  const caption = communicationCaption(edge, vector) || edgeCaption(edge)
  const size = edge.appearance?.fontSize ?? 12
  const endGap = paperClearance || edge.kind === 'erParticipation' ? Math.max(16, size * 0.62 + 3) : 16
  const width = edge.labelWrapWidth ?? 260
  let offset = edge.labelPosition.offset
  if (edge.messages?.length && edge.labelPosition.distance === 0.5 && offset === -12) {
    const lines = wrapLabel(caption, width, size)
    const textWidth = Math.max(
      ...lines.map((line) =>
        Array.from(line).reduce((sum, char) => sum + (/^[\x00-\xff]$/.test(char) ? size * 0.58 : size), 0),
      ),
    )
    const { x, y } = vector ?? { x: 1, y: 0 }
    const length = Math.hypot(x, y) || 1
    offset = -((Math.abs(x) * lines.length * size * 0.7 + (Math.abs(y) * textWidth) / 2) / length + 8)
  }
  return [
    ...(caption
      ? [
          {
            text: caption,
            distance: edge.labelPosition.distance,
            offset,
            width,
          },
        ]
      : []),
    ...(['source', 'target'] as const).flatMap((end) => {
      const position = (text: string) => {
        const width = Math.max(
          ...wrapLabel(text, 90, size).map((line) =>
            Array.from(line).reduce((sum, ch) => sum + (/[\u0000-\u00ff]/.test(ch) ? size * 0.58 : size), 0),
          ),
        )
        // Chen connectors are often diagonal. Leave room for the normal offset and the text box.
        const markerSpace = edge.kind === 'erParticipation' ? 36 : edge.kind === 'erForeignKey' ? 24 : 10
        const padding = length > 0 ? Math.min(0.45, (width / 2 + markerSpace) / length) : 0.08
        // A fixed fraction on a long bent route can send its multiplicity around the corner.
        const offset =
          ends && length > 0
            ? Math.min(padding, Math.max(1, ends[end] - 5) / length)
            : Math.max(0.08, padding)
        return end === 'source' ? offset : 1 - offset
      }
      return [
        ...(edge[`${end}Role`]
          ? [{ field: `${end}Role` as const, text: edge[`${end}Role`]!, distance: position(edge[`${end}Role`]!), offset: -endGap, width: 90 }]
          : []),
        ...(edge[`${end}Multiplicity`]
          ? [
              {
                field: `${end}Multiplicity` as const,
                text: edge[`${end}Multiplicity`]!,
                distance: position(edge[`${end}Multiplicity`]!),
                offset: endGap,
                width: 90,
              },
            ]
          : []),
      ]
    }),
  ]
}
