import { clamp } from '../core/constraints'
import { worldPosition, type Diagram, type DiagramNode, type Point } from '../core/model'

type Bounds = Point & { width: number; height: number }
const right = (box: Bounds) => box.x + box.width
const bottom = (box: Bounds) => box.y + box.height

function frameBounds(node: DiagramNode, doc: Diagram): Bounds {
  return { ...worldPosition(node, doc.nodes), width: node.width, height: node.height }
}

export function sequenceFrameReveal(
  before: Diagram,
  after: Diagram,
  viewport: Bounds,
  zoom: number,
  minZoom: number,
) {
  if (before.diagramType !== 'sequence' || after.diagramType !== 'sequence') return
  // Allow one screen pixel for SVG stroke and fit rounding.
  const tolerance = 1 / zoom
  const contains = (box: Bounds) =>
    box.x >= viewport.x - tolerance &&
    box.y >= viewport.y - tolerance &&
    right(box) <= right(viewport) + tolerance &&
    bottom(box) <= bottom(viewport) + tolerance
  const oldFrames = new Map(before.nodes.filter((node) => node.fragment).map((node) => [node.id, node]))
  const changed = after.nodes.flatMap((node) => {
    const old = node.fragment && oldFrames.get(node.id)
    if (!old) return []
    const previous = frameBounds(old, before)
    const next = frameBounds(node, after)
    if (
      !contains(previous) ||
      (previous.x === next.x &&
        previous.y === next.y &&
        previous.width === next.width &&
        previous.height === next.height)
    )
      return []
    return [next]
  })
  if (changed.every(contains)) return

  const left = Math.min(...changed.map((box) => box.x))
  const top = Math.min(...changed.map((box) => box.y))
  const endX = Math.max(...changed.map(right))
  const endY = Math.max(...changed.map(bottom))
  const pixelWidth = viewport.width * zoom
  const pixelHeight = viewport.height * zoom
  const padding = Math.min(12, pixelWidth / 4, pixelHeight / 4)
  const width = pixelWidth - 2 * padding
  const height = pixelHeight - 2 * padding
  const scale = Math.max(minZoom, Math.min(zoom, width / (endX - left), height / (endY - top)))
  const centerOnAxis = (start: number, end: number, current: number, available: number) => {
    const half = available / scale / 2
    return end - start > half * 2 ? (start + end) / 2 : clamp(current, end - half, start + half)
  }
  return {
    zoom: scale,
    x: centerOnAxis(left, endX, viewport.x + viewport.width / 2, width),
    y: centerOnAxis(top, endY, viewport.y + viewport.height / 2, height),
  }
}
