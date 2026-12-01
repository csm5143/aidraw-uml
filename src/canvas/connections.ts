import { connectionPortIds, contourPoint, portAnchor } from '../core/contours'
import { Graph, NodeView, EdgeView, Point as X6Point, type Edge, type CellView } from '@antv/x6'
import type { Anchor, DiagramNode, Point } from '../core/model'
import { presetAnchor, projectAttachment, round } from '../core/geometry'

Graph.registerAnchor(
  'aidraw-fixed',
  (view, _magnet, _ref, args) => {
    const node = view.cell,
      p = node.position(),
      size = node.size(),
      local = contourPoint({ ...node.getData(), ...size }, { x: Number(args.x), y: Number(args.y) })
    return new X6Point(p.x + local.x, p.y + local.y)
  },
  true,
)
export class DiagramNodeView extends NodeView {
  override getEdgeTerminal(magnet: Element, x: number, y: number, edge: Edge, type: 'source' | 'target') {
    const n = this.cell,
      p = n.position()
    const node = { ...n.getData(), ...n.size() } as DiagramNode
    const port = magnet.closest('[port]')?.getAttribute('port')
    if (type === 'source' && !edge.getSourceCellId() && port) return terminal(n.id, portAnchor(node, port))
    const local = { x: x - p.x, y: y - p.y }
    let nearby: Anchor | undefined
    let distance = 7 / this.graph.zoom()
    for (const id of connectionPortIds(node.kind)) {
      const anchor = portAnchor(node, id)
      const ink = contourPoint(node, anchor)
      const gap = Math.hypot(ink.x - local.x, ink.y - local.y)
      if (gap >= distance) continue
      nearby = anchor
      distance = gap
    }
    if (nearby) return terminal(n.id, nearby)
    if (node.kind === 'actor') {
      const limit = (value: number) => Math.max(0, Math.min(1, value))
      const ink = contourPoint(node, { x: limit(local.x / node.width), y: limit(local.y / node.height) })
      return terminal(n.id, { mode: 'fixed', x: round(ink.x / node.width), y: round(ink.y / node.height) })
    }
    const previous = edge.getTerminal(type),
      anchor = asAnchor(previous)
    const other = type === 'source' ? edge.getTargetCell() : edge.getSourceCell()
    const otherCenter = other?.isNode() ? other.getBBox().getCenter() : { x: p.x, y: p.y + node.height / 2 }
    const fallback =
      'cell' in previous && previous.cell === n.id && anchor.mode === 'fixed'
        ? anchor
        : {
            x: (otherCenter.x - p.x) / node.width,
            y: (otherCenter.y - p.y) / node.height,
          }
    return terminal(n.id, projectAttachment(node, local, fallback))
  }
}

export function terminal(id: string, anchor: Anchor) {
  return anchor.mode === 'auto'
    ? { cell: id, anchor: { name: 'center' }, connectionPoint: { name: 'boundary' } }
    : {
        cell: id,
        anchor: { name: 'aidraw-fixed', args: { x: anchor.x, y: anchor.y } },
        connectionPoint: { name: 'anchor' },
      }
}
export const asAnchor = (value: unknown): Anchor => {
  const t = value as { port?: string; anchor?: { name?: string; args?: { x: number; y: number } } }
  if (t.anchor?.name === 'aidraw-fixed' && t.anchor.args) return { mode: 'fixed', ...t.anchor.args }
  return presetAnchor(t.port ?? 'auto')
}

const feedback = new WeakMap<Graph, { tip: HTMLSpanElement; edge: SVGElement; target?: Element }>()

function showConnectionFeedback(view: EdgeView, point: Point, target?: Element) {
  const graph = view.graph
  let current = feedback.get(graph)
  if (!current || current.edge !== view.container) {
    clearConnectionFeedback(graph)
    const tip = document.createElement('span')
    tip.className = 'canvas-connection-tip'
    tip.setAttribute('aria-hidden', 'true')
    tip.style.pointerEvents = 'none'
    graph.container.append(tip)
    current = { tip, edge: view.container as SVGElement }
    feedback.set(graph, current)
    graph.container.classList.add('canvas-connecting')
    current.edge.classList.add('connection-drag-preview')
  }
  const client = graph.localToClient(point)
  const rect = graph.container.getBoundingClientRect()
  current.tip.style.left = `${client.x - rect.left}px`
  current.tip.style.top = `${client.y - rect.top}px`
  if (current.target !== target) {
    current.target?.classList.remove('canvas-connection-target')
    target?.classList.add('canvas-connection-target')
    current.target = target
  }
  current.tip.dataset.snapped = String(!!target)
  current.edge.classList.toggle('connection-drag-snapped', !!target)
}

export function clearConnectionFeedback(graph: Graph) {
  const current = feedback.get(graph)
  if (!current) return
  current.tip.remove()
  current.target?.classList.remove('canvas-connection-target')
  current.edge.classList.remove('connection-drag-preview', 'connection-drag-snapped')
  graph.container.classList.remove('canvas-connecting')
  feedback.delete(graph)
}

export class DiagramEdgeView extends EdgeView {
  private pointer?: Point

  protected override dragArrowhead(event: Parameters<EdgeView['dragArrowhead']>[0], x: number, y: number) {
    this.pointer = this.graph.clientToLocal({ x: event.clientX, y: event.clientY })
    try {
      super.dragArrowhead(event, x, y)
    } finally {
      this.pointer = undefined
    }
  }

  protected override snapArrowhead(x: number, y: number, data: Parameters<EdgeView['snapArrowhead']>[2]) {
    const { x: px, y: py } = this.pointer ?? { x, y }
    const client = this.graph.localToClient({ x: px, y: py })
    const hit = document.elementFromPoint(client.x, client.y)
    const direct = hit ? this.graph.findViewByElem(hit) : undefined
    const radius = 12 / this.graph.zoom()
    const getCandidate = (view: CellView, maxDistance: number) => {
      if (!view.isNodeView() || view.container.getAttribute('magnet') === 'false') return
      const node = view.cell
      const endpoint = view.getEdgeTerminal(view.container, px, py, this.cell, data.terminalType)
      const anchor = asAnchor(endpoint)
      if (anchor.mode !== 'fixed') return
      const ink = contourPoint({ ...node.getData(), ...node.size() }, anchor)
      const position = node.position()
      const point = { x: position.x + ink.x, y: position.y + ink.y }
      const distance = Math.hypot(point.x - px, point.y - py)
      if (
        distance > maxDistance ||
        !this.validateConnection(...data.getValidateConnectionArgs(view, null), endpoint)
      )
        return
      return { view, endpoint, point, distance }
    }
    // Directly hitting a shape still works anywhere inside it. Outside the shape,
    // measure against the visible attachment instead of the empty corners of its box.
    let candidate =
      direct?.isNodeView() && direct.cell.getBBox().containsPoint(px, py)
        ? getCandidate(direct, Infinity)
        : undefined
    if (!candidate) {
      for (const view of this.graph.renderer.findViewsInArea(
        { x: px - radius, y: py - radius, width: 2 * radius, height: 2 * radius },
        { nodeOnly: true },
      )) {
        const next = getCandidate(view, candidate?.distance ?? radius)
        if (next && (!candidate || next.distance < candidate.distance)) candidate = next
      }
    }
    const magnet = candidate?.view.container
    if (data.closestView && data.closestMagnet && data.closestMagnet !== magnet)
      data.closestView.unhighlight(data.closestMagnet, { type: 'magnetAdsorbed' })
    if (candidate && data.closestMagnet !== magnet)
      candidate.view.highlight(magnet!, { type: 'magnetAdsorbed' })
    data.closestView = candidate?.view ?? null
    data.closestMagnet = magnet ?? null
    this.cell.setTerminal(
      data.terminalType,
      candidate?.endpoint ?? { x, y },
      {},
      { ...data.options, ui: true },
    )
    showConnectionFeedback(this, candidate?.point ?? { x, y }, magnet)
  }

  protected override snapArrowheadEnd(data: Parameters<EdgeView['snapArrowheadEnd']>[0]) {
    super.snapArrowheadEnd(data)
    clearConnectionFeedback(this.graph)
  }
}

export function segmentAnchor(
  position: { x: number; y: number },
  view: CellView,
  magnet: Element,
  type: 'source' | 'target',
  edgeView: EdgeView,
) {
  const terminal = view.getEdgeTerminal(magnet, position.x, position.y, edgeView.cell, type)
  return 'anchor' in terminal ? terminal.anchor : undefined
}

export function clearConnectionHighlights(graph: Graph) {
  for (const node of graph.getNodes()) {
    const view = graph.findViewByCell(node)
    if (!view) continue
    const magnets = [view.container, ...view.container.querySelectorAll('[magnet]')]
    for (const type of ['magnetAdsorbed', 'magnetAvailable', 'nodeAvailable'] as const)
      for (const magnet of magnets) view.unhighlight(magnet, { type })
  }
}
