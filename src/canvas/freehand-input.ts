import type { Graph } from '@antv/x6'
import { inkPath, type InkPoint, type InkStyle } from '../core/freehand'
import { INK_POINT_LIMIT } from '../core/model'

const svgNs = 'http://www.w3.org/2000/svg'

type Stroke = {
  pointer: number
  points: InkPoint[]
  style: InkStyle
  spacing: number
}

export class FreehandInput {
  private style?: InkStyle
  private stroke?: Stroke
  private frame = 0
  private readonly layer = document.createElementNS(svgNs, 'svg')
  private readonly path = document.createElementNS(svgNs, 'path')

  constructor(
    private host: HTMLElement,
    private graph: Graph,
    private canDraw: () => boolean,
    private commit: (points: InkPoint[], style: InkStyle) => void,
  ) {
    this.layer.setAttribute('class', 'freehand-preview')
    this.layer.setAttribute('aria-hidden', 'true')
    this.path.setAttribute('stroke-linecap', 'round')
    this.path.setAttribute('stroke-linejoin', 'round')
    this.layer.append(this.path)
    host.addEventListener('pointerdown', this.down, true)
    host.addEventListener('pointermove', this.move, true)
    host.addEventListener('pointerup', this.up, true)
    host.addEventListener('pointercancel', this.lost, true)
    host.addEventListener('lostpointercapture', this.lost)
    window.addEventListener('blur', this.cancel)
  }

  get enabled() {
    return !!this.style
  }
  get active() {
    return !!this.stroke
  }
  configure(style?: InkStyle) {
    this.style = style
    this.host.classList.toggle('canvas-freehand-mode', !!style)
    if (!style) this.cancel()
  }

  private down = (event: PointerEvent) => {
    if (!this.style || event.button !== 0) return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (!event.isPrimary || !this.canDraw() || this.stroke) return
    this.host.setPointerCapture(event.pointerId)
    this.stroke = {
      pointer: event.pointerId,
      points: [],
      style: this.style,
      spacing: 0.75 / this.graph.zoom(),
    }
    this.host.append(this.layer)
    this.sample(event)
    this.schedule()
  }

  private move = (event: PointerEvent) => {
    if (event.pointerId !== this.stroke?.pointer) return
    event.stopPropagation()
    const samples = event.getCoalescedEvents?.()
    for (const sample of samples?.length ? samples : [event]) this.sample(sample)
    this.schedule()
  }

  private up = (event: PointerEvent) => {
    const stroke = this.stroke
    if (event.pointerId !== stroke?.pointer) return
    event.preventDefault()
    event.stopPropagation()
    this.sample(event, true)
    this.cancel()
    this.commit(stroke.points, stroke.style)
  }

  private lost = (event: PointerEvent) => {
    if (event.pointerId === this.stroke?.pointer) this.cancel()
  }

  private sample(event: PointerEvent, end = false) {
    const stroke = this.stroke!
    const rect = this.host.getBoundingClientRect()
    const local = this.graph.clientToLocal({
      x: Math.min(rect.right, Math.max(rect.left, event.clientX)),
      y: Math.min(rect.bottom, Math.max(rect.top, event.clientY)),
    })
    const previous = stroke.points.at(-1)
    if (previous) {
      const distance = Math.hypot(previous.x - local.x, previous.y - local.y)
      if (distance < (end ? 0.01 : stroke.spacing)) return
    }
    if (stroke.points.length === INK_POINT_LIMIT) {
      stroke.points = stroke.points.filter((_, i) => i % 2 === 0)
      stroke.spacing *= 2
    }
    stroke.points.push({
      x: local.x,
      y: local.y,
      pressure:
        event.pointerType === 'pen' && event.pressure > 0
          ? Math.round(event.pressure * 1000) / 1000
          : ((end ? previous?.pressure : undefined) ?? 0.5),
    })
  }

  private schedule() {
    if (this.frame) return
    this.frame = requestAnimationFrame(() => {
      this.frame = 0
      const stroke = this.stroke
      if (!stroke) return
      const { width, brush, color = 'var(--wb-drawing-line, #30323b)' } = stroke.style
      const { d, filled } = inkPath(stroke.points, width, brush, stroke.style.kind)
      const { a, b, c, d: sy, e, f } = this.graph.matrix()
      this.path.setAttribute('transform', `matrix(${a} ${b} ${c} ${sy} ${e} ${f})`)
      this.path.setAttribute('d', d)
      this.path.setAttribute('stroke-width', String(width))
      this.path.setAttribute('stroke', filled ? 'none' : color)
      this.path.setAttribute('fill', filled ? color : 'none')
    })
  }

  cancel = () => {
    const stroke = this.stroke
    this.stroke = undefined
    if (stroke && this.host.hasPointerCapture(stroke.pointer)) this.host.releasePointerCapture(stroke.pointer)
    cancelAnimationFrame(this.frame)
    this.frame = 0
    this.layer.remove()
  }
  destroy() {
    this.configure()
    this.host.removeEventListener('pointerdown', this.down, true)
    this.host.removeEventListener('pointermove', this.move, true)
    this.host.removeEventListener('pointerup', this.up, true)
    this.host.removeEventListener('pointercancel', this.lost, true)
    this.host.removeEventListener('lostpointercapture', this.lost)
    window.removeEventListener('blur', this.cancel)
  }
}
