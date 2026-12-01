import { edgeAnnotations, edgePathLengths } from '../core/annotations'
import { communicationDirection } from '../core/communication'
import { compositePortLabel, nodeParts, partsSvg } from '../core/notation'
import { edgeDiagramType, specialRoute, relationVisual, routeString } from '../core/uml'
import { clone, worldPosition, type Diagram, type DiagramNode, type Point } from '../core/model'
import { downloadBlob, safeFilename } from '../persistence/storage'
import { wrapLabel } from '../core/text'
import { pathPoints, renderOrder } from '../core/geometry'
import { freeLinePoints } from '../core/free-lines'
import { endpointShapes, lineDash } from '../core/stroke'
import { actorGeometry } from '../core/contours'
import { isNestedContainer } from '../core/containment'

const escapeXml = (value: string) =>
  value.replace(
    /[<>&"']/g,
    (char) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[char]!,
  )
const markerDefinitions = [
  ...Object.entries(endpointShapes).map(([id, shape]) => {
    const fill = shape.fill === 'stroke' ? '#454754' : shape.fill === 'background' ? '#ffffff' : 'none'
    return `<marker id="free-${id}" viewBox="-12 -7 14 14" markerWidth="14" markerHeight="14" refX="0" refY="0" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><path d="${shape.path}" transform="scale(-1 1)" fill="${fill}" stroke="#454754" stroke-width="1.2"/></marker>`
  }),
  '<marker id="solid-arrow" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto"><path d="M 1 1 L 8 5 L 1 9 Z" fill="#454754"/></marker>',
  '<marker id="diamond" markerWidth="16" markerHeight="12" refX="1" refY="6" orient="auto" markerUnits="userSpaceOnUse"><path d="M 1 6 L 8 1 L 15 6 L 8 11 Z" fill="white" stroke="#454754"/></marker>',
  '<marker id="diamond-filled" markerWidth="16" markerHeight="12" refX="1" refY="6" orient="auto" markerUnits="userSpaceOnUse"><path d="M 1 6 L 8 1 L 15 6 L 8 11 Z" fill="#454754" stroke="#454754"/></marker>',
  '<marker id="diamond-end" markerWidth="16" markerHeight="12" refX="15" refY="6" orient="auto" markerUnits="userSpaceOnUse"><path d="M 1 6 L 8 1 L 15 6 L 8 11 Z" fill="white" stroke="#454754"/></marker>',
  '<marker id="diamond-filled-end" markerWidth="16" markerHeight="12" refX="15" refY="6" orient="auto" markerUnits="userSpaceOnUse"><path d="M 1 6 L 8 1 L 15 6 L 8 11 Z" fill="#454754" stroke="#454754"/></marker>',
  '<marker id="arrow" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto" markerUnits="userSpaceOnUse"><path d="M 1 1 L 8 5 L 1 9" fill="none" stroke="#454754" stroke-width="1.3"/></marker>',
  '<marker id="generalization" markerWidth="14" markerHeight="14" refX="12" refY="7" orient="auto" markerUnits="userSpaceOnUse"><path d="M 1 1 L 12 7 L 1 13 Z" fill="#ffffff" stroke="#454754" stroke-width="1.3"/></marker>',
]

function text(node: DiagramNode, x: number, y: number, width: number) {
  const { textColor = '#252630', bold, italic, opacity = 1 } = node.style
  const lines = wrapLabel(node.label, width, node.style.fontSize),
    step = node.style.fontSize * 1.35
  return `<text x="${x}" y="${y - ((lines.length - 1) * step) / 2}" text-anchor="middle" dominant-baseline="central" fill="${textColor}" font-size="${node.style.fontSize}" font-weight="${bold ? 700 : node.kind === 'boundary' ? 600 : 400}" font-style="${italic ? 'italic' : 'normal'}" opacity="${opacity}">${lines.map((line, i) => `<tspan x="${x}" dy="${i ? step : 0}">${escapeXml(line)}</tspan>`).join('')}</text>`
}

function polylineMetrics(points: Point[]) {
  const spans = points
    .slice(1)
    .map((point, i) => {
      const a = points[i],
        dx = point.x - a.x,
        dy = point.y - a.y
      return { a, dx, dy, length: Math.hypot(dx, dy) }
    })
    .filter((s) => s.length > 0)
  const length = spans.reduce((sum, s) => sum + s.length, 0)
  const pointAt = (at: number) => {
    for (const { a, dx, dy, length } of spans) {
      if (at <= length) return { x: a.x + (dx * at) / length, y: a.y + (dy * at) / length }
      at -= length
    }
    return points.at(-1)!
  }
  return { length, pointAt }
}

export function renderSvg(
  doc: Diagram,
  paths: Record<string, string> = {},
  options: { transparent?: boolean } = {},
): { svg: string; width: number; height: number } {
  if (!doc.nodes.length && !doc.edges.length) throw new Error('画布为空，请先添加图形')
  const partPorts = new Set(doc.nodes.filter((node) => node.kind === 'compositePart').map(({ id }) => id))
  const bounds = doc.nodes.flatMap((n) => {
    const point = worldPosition(n, doc.nodes)
    const body = { ...point, width: n.width, height: n.height }
    if (!n.port || !n.label) return [body]
    const label = compositePortLabel(n, partPorts.has(n.parentId ?? ''))
    return [
      body,
      {
        x:
          point.x +
          label.x -
          (label.anchor === 'end' ? label.textWidth : label.anchor === 'middle' ? label.textWidth / 2 : 0),
        y: point.y + label.y - n.style.fontSize,
        width: label.textWidth,
        height: n.style.fontSize * 1.4 * (label.lines + 1),
      },
    ]
  })
  const points = doc.edges.flatMap((e) => (e.kind === 'freeLine' ? freeLinePoints(doc, e) : e.vertices))
  let left = Math.min(...bounds.map((b) => b.x), ...points.map((p) => p.x)) - 48
  let top = Math.min(...bounds.map((b) => b.y), ...points.map((p) => p.y)) - 48
  let right = Math.max(...bounds.map((b) => b.x + b.width), ...points.map((p) => p.x)) + 48
  let bottom = Math.max(...bounds.map((b) => b.y + b.height), ...points.map((p) => p.y)) + 48
  const shapes = renderOrder(doc.nodes).map((node) => {
    const p = worldPosition(node, doc.nodes),
      x = p.x,
      y = p.y,
      w = node.width,
      h = node.height
    if (!['actor', 'usecase', 'boundary'].includes(node.kind))
      return `<g data-node-id="${escapeXml(node.id)}" transform="translate(${x} ${y})">${partsSvg(
        nodeParts(
          node,
          doc.nodes.some((child) => child.parentId === node.id),
          partPorts.has(node.parentId ?? ''),
        ),
      )}</g>`
    const labelW = node.kind === 'actor' ? w + 35 : w - 20
    const labelH = wrapLabel(node.label, labelW, node.style.fontSize).length * node.style.fontSize * 1.35
    const labelY = y + (node.kind === 'actor' ? h - 12 : node.kind === 'boundary' ? 24 : h / 2)
    left = Math.min(left, x + w / 2 - labelW / 2 - 24)
    right = Math.max(right, x + w / 2 + labelW / 2 + 24)
    top = Math.min(top, labelY - labelH / 2 - 24)
    bottom = Math.max(bottom, labelY + labelH / 2 + 24)
    const strokeWidth = node.style.strokeWidth ?? (node.kind === 'boundary' ? 1.2 : 1.5)
    const opacity = node.style.opacity ?? 1
    const fill = node.style.fillVisible === false ? 'none' : node.style.fill
    const stroke = node.style.borderVisible === false ? 'none' : node.style.stroke
    const pattern = lineDash(node.style.borderPattern)
    const dash = pattern ? ` stroke-dasharray="${pattern}"` : ''
    const style = `fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}" opacity="${opacity}"${dash}`
    if (node.kind === 'actor') {
      const g = actorGeometry(node)
      return `<g data-node-id="${escapeXml(node.id)}" transform="translate(${x} ${y})"><circle cx="${g.x}" cy="${g.headY}" r="${g.radius}" ${style}/><path d="${g.path}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth}" opacity="${opacity}"${dash} stroke-linecap="round"/>${text(node, g.x, h - 12, w + 35)}</g>`
    }
    const body =
      node.kind === 'usecase'
        ? `<ellipse cx="${x + w / 2}" cy="${y + h / 2}" rx="${w / 2}" ry="${h / 2}" ${style}/>`
        : `<rect x="${x}" y="${y}" width="${w}" height="${h}" ${style}/>`
    return `<g data-node-id="${escapeXml(node.id)}">${body}${text(node, x + w / 2, y + (node.kind === 'boundary' ? 24 : h / 2), w - 20)}</g>`
  })
  const coloredMarkers = new Map<string, string>()
  const edges = doc.edges.map((edge) => {
    const {
      stroke = '#454754',
      strokeWidth = edge.lineStyle ? 1.5 : 1.3,
      opacity = 1,
      fontSize = 12,
      textColor = '#454754',
      bold,
      italic,
    } = edge.appearance ?? {}
    const markerId = (id: string) => {
      if (stroke === '#454754') return id
      const coloredId = id + '-' + stroke.slice(1)
      if (!coloredMarkers.has(coloredId)) {
        const marker = markerDefinitions.find((definition) => definition.startsWith(`<marker id="${id}"`))!
        coloredMarkers.set(
          coloredId,
          marker.replace(`id="${id}"`, `id="${coloredId}"`).replaceAll('#454754', stroke),
        )
      }
      return coloredId
    }
    const linePoints =
      edge.kind === 'freeLine'
        ? freeLinePoints(doc, edge)
        : (specialRoute(doc, edge) ??
          pathPoints(doc, edge.source, edge.target, edge.sourceAnchor, edge.targetAnchor, edge.vertices))
    const first = linePoints[0],
      last = linePoints.at(-1)!
    const controlX = (first.x + last.x) / 2
    const d =
      paths[edge.id] ||
      (edge.routing === 'curve' && !edge.vertices.length
        ? `M ${first.x} ${first.y} C ${controlX} ${first.y} ${controlX} ${last.y} ${last.x} ${last.y}`
        : routeString(linePoints))
    for (const point of d.matchAll(/[ML]\s*(-?[\d.]+)[ ,]+(-?[\d.]+)/g)) {
      const x = Number(point[1]),
        y = Number(point[2])
      left = Math.min(left, x - 24)
      top = Math.min(top, y - 24)
      right = Math.max(right, x + 24)
      bottom = Math.max(bottom, y + 24)
    }
    const v = relationVisual(edge)
    const pattern = edge.lineStyle ? lineDash(edge.lineStyle.pattern) : v.dashed ? '5 4' : undefined
    const dash = pattern ? ` stroke-dasharray="${pattern}"` : ''
    const marker = edge.lineStyle
      ? (['start', 'end'] as const)
          .map((side) =>
            edge.lineStyle![side] === 'none'
              ? ''
              : ` marker-${side}="url(#${markerId('free-' + edge.lineStyle![side])})"`,
          )
          .join('')
      : v.diamond
        ? ` marker-${v.whole === 'source' ? 'start' : 'end'}="url(#${markerId(`${v.filled ? 'diamond-filled' : 'diamond'}${v.whole === 'target' ? '-end' : ''}`)})"`
        : v.none
          ? ''
          : ` marker-end="url(#${markerId(v.filled ? 'solid-arrow' : v.triangle ? 'generalization' : 'arrow')})"`
    const pathElement = globalThis.document?.createElementNS('http://www.w3.org/2000/svg', 'path')
    pathElement?.setAttribute('d', d)
    const { length, pointAt } = pathElement?.getTotalLength
      ? { length: pathElement.getTotalLength(), pointAt: (at: number) => pathElement.getPointAtLength(at) }
      : polylineMetrics(linePoints)
    const ends =
      edgeDiagramType(doc, edge) === 'class' && edge.routing !== 'orthogonal'
        ? edgePathLengths(linePoints)
        : undefined
    const label = edgeAnnotations(edge, length, ends, communicationDirection(doc, edge, linePoints))
      .map((annotation) => {
        const at = length * annotation.distance
        const p = pointAt(at),
          next = pointAt(Math.min(length, at + 1)),
          previous = pointAt(Math.max(0, at - 1))
        const tangent = { x: next.x - previous.x, y: next.y - previous.y }
        const norm = Math.hypot(tangent.x, tangent.y) || 1
        const x = p.x - (tangent.y / norm) * annotation.offset,
          y = p.y + (tangent.x / norm) * annotation.offset
        const step = (fontSize * 17) / 12
        const lines = wrapLabel(annotation.text, annotation.width, fontSize),
          half = annotation.width / 2 + 12,
          height = lines.length * step
        left = Math.min(left, x - half)
        right = Math.max(right, x + half)
        top = Math.min(top, y - height / 2 - 12)
        bottom = Math.max(bottom, y + height / 2 + 12)
        return `<text x="${x}" y="${y - ((lines.length - 1) * step) / 2}" text-anchor="middle" dominant-baseline="central" fill="${textColor}" font-size="${fontSize}" font-weight="${bold ? 700 : 400}" font-style="${italic ? 'italic' : 'normal'}" stroke="#ffffff" stroke-width="5" paint-order="stroke">${lines.map((line, i) => `<tspan x="${x}" dy="${i ? step : 0}">${escapeXml(line)}</tspan>`).join('')}</text>`
      })
      .join('')
    return `<g><path d="${escapeXml(d)}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth}" opacity="${opacity}"${edge.lineStyle ? ' stroke-linecap="round"' : ''}${dash}${marker}/>${label}</g>`
  })
  const boundaryCount = doc.nodes.filter(
    (n) =>
      isNestedContainer(n.kind) ||
      ['boundary', 'swimlaneGroup', 'groupFrame', 'fragment', 'lifeline'].includes(n.kind),
  ).length
  const width = Math.ceil(right - left),
    height = Math.ceil(bottom - top)
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${left} ${top} ${width} ${height}" font-family="Microsoft YaHei, PingFang SC, sans-serif"><defs>${markerDefinitions.join('')}${[...coloredMarkers.values()].join('')}</defs>${options.transparent ? '' : `<rect x="${left}" y="${top}" width="${width}" height="${height}" fill="#ffffff"/>`}${shapes.slice(0, boundaryCount).join('')}${edges.join('')}${shapes.slice(boundaryCount).join('')}</svg>`
  return { svg, width, height }
}

export function requirePaths(doc: Diagram, paths: Record<string, string>) {
  if (
    doc.edges.some(
      (edge) => !paths[edge.id] || !/^M\s*[-.\d]/.test(paths[edge.id]) || /NaN|Infinity/.test(paths[edge.id]),
    )
  )
    throw new Error('部分连线尚未准备好，请结束编辑后重试')
}
export function exportSvg(
  doc: Diagram,
  paths: Record<string, string>,
  options: { transparent?: boolean } = {},
) {
  requirePaths(doc, paths)
  const { svg } = renderSvg(doc, paths, options)
  downloadBlob(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), `${safeFilename(doc.title)}.svg`)
}
export async function exportPng(
  doc: Diagram,
  paths: Record<string, string>,
  options: { transparent?: boolean; scale?: number } = {},
) {
  const snapshot = clone(doc),
    routeSnapshot = clone(paths)
  requirePaths(snapshot, routeSnapshot)
  const { svg, width, height } = renderSvg(snapshot, routeSnapshot, options),
    scale = options.scale ?? 2
  if (
    ![1, 2, 3].includes(scale) ||
    !Number.isFinite(width * height) ||
    width * scale > 16384 ||
    height * scale > 16384 ||
    width <= 0 ||
    height <= 0 ||
    width * height * scale * scale > 25_000_000
  )
    throw new Error('图片尺寸过大，请缩小画布范围或导出 SVG')
  await document.fonts.ready
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }))
  try {
    const image = new Image()
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new Error('图片导出失败，请尝试 SVG'))
      image.src = url
    })
    const canvas = document.createElement('canvas')
    canvas.width = width * scale
    canvas.height = height * scale
    const context = canvas.getContext('2d')
    if (!context) throw new Error('浏览器无法创建图片')
    context.scale(scale, scale)
    context.drawImage(image, 0, 0)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    if (!blob) throw new Error('生成图片失败')
    downloadBlob(blob, `${safeFilename(doc.title)}@${scale}x.png`)
  } finally {
    URL.revokeObjectURL(url)
  }
}
