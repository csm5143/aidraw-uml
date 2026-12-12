import type { DiagramEdge, Point } from './model'
import { edgeCaption } from './uml'
import { wrapLabel } from './text'
import { communicationCaption } from './communication'

// Distances and offsets have the same meaning in X6 and standalone SVG.
export function edgePathLengths(points: Point[]) {
  const legs = points.slice(1).map((point, i) => {
    const dx = point.x - points[i].x, dy = point.y - points[i].y
    return { dx, dy, length: Math.hypot(dx, dy) }
  }).filter(({ length }) => length > 0)
  const beforeTarget = legs.at(-2)
  return {
    length: legs.reduce((sum, { length }) => sum + length, 0),
    source: legs[0]?.length ?? 0,
    target: legs.at(-1)?.length ?? 0,
    sourceLeg: legs[0],
    targetLeg: legs.at(-1),
    sourceCorner: legs[1],
    targetCorner: beforeTarget && { dx: -beforeTarget.dx, dy: -beforeTarget.dy },
  }
}

export function edgeAnnotations(
  edge: DiagramEdge,
  length = 0,
  ends?: Pick<ReturnType<typeof edgePathLengths>, 'source' | 'target'> &
    Partial<Pick<ReturnType<typeof edgePathLengths>, 'sourceLeg' | 'targetLeg' | 'sourceCorner' | 'targetCorner'>>,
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
      const leg = ends?.[`${end}Leg`]
      const classRelation = ['association', 'aggregation', 'composition'].includes(edge.kind)
      const role = edge[`${end}Role`]
      const multiplicity = edge[`${end}Multiplicity`]
      const position = (text: string, side: number) => {
        const lines = wrapLabel(text, 90, size)
        const width = Math.max(...lines.map((line) =>
          Array.from(line).reduce((sum, ch) => sum + (/^[\u0000-\u00ff]$/.test(ch) ? size * 0.58 : size), 0),
        ))
        const height = size + (lines.length - 1) * size * 17 / 12
        const normalClearance = classRelation && leg
          ? (Math.abs(leg.dy) * width + Math.abs(leg.dx) * height) / (2 * leg.length) + 5
          : endGap
        const markerSpace = edge.kind === 'erParticipation' ? 36 : edge.kind === 'erForeignKey' ? 24 :
          edge.wholeEnd === end ? 15 : 10
        const along = classRelation && leg
          ? (Math.abs(leg.dx) * width + Math.abs(leg.dy) * height) / (2 * leg.length)
          : width / 2
        const padding = length > 0 ? Math.min(0.42, (along + markerSpace) / length) : 0.08
        // Keep labels beside the first or last segment, even when the entire path is long.
        const distance = ends && length > 0
          ? Math.min(padding, Math.max(1, ends[end] - 5) / length)
          : Math.max(0.08, padding)
        const corner = ends?.[`${end}Corner`]
        // If a single end label reaches the bend, put it on the open side of the line.
        const turnsTowardLabel = classRelation && leg && corner && !(role && multiplicity) &&
          distance * length + along + 2 >= leg.length && side * (leg.dx * corner.dy - leg.dy * corner.dx) > 0
        return {
          distance: end === 'source' ? distance : 1 - distance,
          offset: (turnsTowardLabel ? -side : side) * Math.max(endGap, normalClearance),
          width: 90,
        }
      }
      return [
        ...(role ? [{ field: `${end}Role` as const, text: role, ...position(role, -1) }] : []),
        ...(multiplicity ? [{ field: `${end}Multiplicity` as const, text: multiplicity, ...position(multiplicity, 1) }] : []),
      ]
    }),
  ]
}
