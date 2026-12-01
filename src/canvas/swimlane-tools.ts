import type { Graph } from '@antv/x6'
import { clone, validateDiagram, type Diagram } from '../core/model'
import type { EditorEngine } from '../core/editor'
import { changeLane, groupMinimumHeight, laneBounds, laneMinimumWidth, SWIMLANE } from '../core/swimlanes'

type Drag = {
  base: Diagram
  draft: Diagram
  group: string
  lane?: string
  start: number
  value: number
  error: string
}
export class SwimlaneTools {
  readonly layer = document.createElement('div')
  private highlight = document.createElement('div')
  private drag: Drag | null = null
  private busy = false
  private unsubscribe: () => void
  get active() {
    return !!this.drag
  }
  constructor(
    private host: HTMLElement,
    private graph: Graph,
    private engine: EditorEngine,
    private preview: (d?: Diagram) => void,
    private error: (s: string) => void,
  ) {
    this.layer.className = 'swimlane-tools'
    this.highlight.className = 'swimlane-drop-target'
    this.highlight.hidden = true
    host.append(this.layer, this.highlight)
    window.addEventListener('pointerdown', this.begin, true)
    window.addEventListener('pointermove', this.move, true)
    window.addEventListener('pointerup', this.end, true)
    window.addEventListener('pointercancel', this.cancel)
    window.addEventListener('blur', this.cancel)
    window.addEventListener('keydown', this.key, true)
    graph.on('scale', this.render)
    graph.on('translate', this.render)
    graph.on('resize', this.render)
    this.unsubscribe = engine.subscribe(() => {
      if (this.drag && this.drag.base !== engine.getSnapshot().document) this.cancel()
      this.render()
    })
    this.render()
  }
  setBusy(busy: boolean) {
    this.busy = busy
    if (busy) this.cancel()
    this.render()
  }
  render = () => {
    this.layer.replaceChildren()
    const s = this.engine.getSnapshot(),
      d = this.drag?.draft ?? s.document,
      g = d.nodes.find((n) => n.id === s.selection[0] && n.lanes)
    if (this.busy || s.selection.length !== 1 || !g || g.locked) return
    const rect = this.host.getBoundingClientRect(),
      z = this.graph.zoom()
    const button = (label: string, x: number, y: number, width: number, height: number, lane?: string) => {
      const p = this.graph.localToClient({ x, y }),
        b = document.createElement('button')
      b.type = 'button'
      b.dataset.swimlane = g.id
      b.dataset.lane = lane ?? ''
      b.className = lane ? 'swimlane-divider-handle' : 'swimlane-bottom-handle'
      b.setAttribute('aria-label', label)
      b.title = label + '（拖动或方向键调整）'
      Object.assign(b.style, {
        left: `${p.x - rect.left - 4}px`,
        top: `${p.y - rect.top - 4}px`,
        width: `${Math.max(8, width * z)}px`,
        height: `${Math.max(8, height * z)}px`,
      })
      this.layer.append(b)
    }
    for (const [i, l] of g.lanes!.entries()) {
      const b = laneBounds(g, l.id)
      button(`调整第 ${i + 1} 列宽度`, g.x + b.x + b.width, g.y + 12, 0, SWIMLANE.header - 24, l.id)
    }
    button('调整泳道高度', g.x + g.width / 2 - 20, g.y + g.height, 40, 0)
  }
  showDrop(group?: Diagram['nodes'][number], lane?: string) {
    if (!group || !lane) {
      this.highlight.hidden = true
      return
    }
    const b = laneBounds(group, lane),
      p = this.graph.localToClient({ x: group.x + b.x, y: group.y + b.y }),
      r = this.host.getBoundingClientRect(),
      z = this.graph.zoom()
    Object.assign(this.highlight.style, {
      left: `${p.x - r.left}px`,
      top: `${p.y - r.top}px`,
      width: `${b.width * z}px`,
      height: `${b.height * z}px`,
    })
    this.highlight.hidden = false
  }
  private begin = (e: PointerEvent) => {
    const t = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-swimlane]') : null
    if (!t || !this.layer.contains(t) || this.busy || e.button !== 0) return
    e.preventDefault()
    e.stopImmediatePropagation()
    try {
      this.engine.flushEdit()
      const base = this.engine.getSnapshot().document,
        g = base.nodes.find((n) => n.id === t.dataset.swimlane)!
      if (!g || g.locked) return
      const lane = t.dataset.lane || undefined,
        p = this.graph.clientToLocal({ x: e.clientX, y: e.clientY })
      this.drag = {
        base,
        draft: clone(base),
        group: g.id,
        lane,
        start: lane ? p.x : p.y,
        value: lane ? g.lanes!.find((l) => l.id === lane)!.width : g.height,
        error: '',
      }
    } catch (error) {
      this.error(error instanceof Error ? error.message : '调整失败')
    }
  }
  private change(d: Drag, delta: number) {
    const doc = clone(d.base),
      g = doc.nodes.find((n) => n.id === d.group)!
    if (d.lane)
      changeLane(doc, g.id, {
        id: d.lane,
        width: Math.max(laneMinimumWidth(doc, g, d.lane), Math.min(12000, d.value + delta)),
      })
    else g.height = Math.max(groupMinimumHeight(doc, g), Math.min(12000, d.value + delta))
    validateDiagram(doc)
    d.draft = doc
    d.error = ''
  }
  private move = (e: PointerEvent) => {
    const d = this.drag
    if (!d) return
    e.preventDefault()
    e.stopImmediatePropagation()
    const p = this.graph.clientToLocal({ x: e.clientX, y: e.clientY })
    try {
      this.change(d, Math.round((d.lane ? p.x : p.y) - d.start))
      this.preview(d.draft)
      this.render()
    } catch (error) {
      d.error = error instanceof Error ? error.message : '调整失败'
    }
  }
  private end = (e: PointerEvent) => {
    const d = this.drag
    if (!d) return
    e.preventDefault()
    e.stopImmediatePropagation()
    this.drag = null
    try {
      if (d.error) throw Error(d.error)
      if (this.engine.getSnapshot().document === d.base)
        this.engine.commit('调整泳道尺寸', (doc) => Object.assign(doc, d.draft))
    } catch (error) {
      this.error(error instanceof Error ? error.message : '调整失败')
    } finally {
      this.preview()
      this.render()
    }
  }
  private key = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && this.drag) {
      e.preventDefault()
      e.stopImmediatePropagation()
      this.cancel()
      return
    }
    const t = e.target as HTMLElement
    if (
      !this.layer.contains(t) ||
      !t.dataset.swimlane ||
      !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)
    )
      return
    e.preventDefault()
    e.stopImmediatePropagation()
    try {
      this.engine.flushEdit()
      const base = this.engine.getSnapshot().document,
        g = base.nodes.find((n) => n.id === t.dataset.swimlane)!,
        lane = t.dataset.lane || undefined
      const d: Drag = {
        base,
        draft: clone(base),
        group: g.id,
        lane,
        start: 0,
        value: lane ? g.lanes!.find((l) => l.id === lane)!.width : g.height,
        error: '',
      }
      this.change(d, (['ArrowLeft', 'ArrowUp'].includes(e.key) ? -1 : 1) * (e.shiftKey ? 10 : 1))
      this.engine.commit('微调泳道尺寸', (doc) => Object.assign(doc, d.draft))
      Array.from(this.layer.querySelectorAll<HTMLButtonElement>('button'))
        .find((b) => b.dataset.swimlane === g.id && b.dataset.lane === (lane ?? ''))
        ?.focus()
    } catch (error) {
      this.error(error instanceof Error ? error.message : '调整失败')
    }
  }
  cancel = () => {
    this.showDrop()
    if (!this.drag) return
    this.drag = null
    this.preview()
    this.render()
  }
  destroy() {
    this.cancel()
    this.unsubscribe()
    this.layer.remove()
    this.highlight.remove()
    window.removeEventListener('pointerdown', this.begin, true)
    window.removeEventListener('pointermove', this.move, true)
    window.removeEventListener('pointerup', this.end, true)
    window.removeEventListener('pointercancel', this.cancel)
    window.removeEventListener('blur', this.cancel)
    window.removeEventListener('keydown', this.key, true)
    this.graph.off('scale', this.render)
    this.graph.off('translate', this.render)
    this.graph.off('resize', this.render)
  }
}
