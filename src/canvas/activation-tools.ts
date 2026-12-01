import type { Graph } from '@antv/x6'
import type { EditorEngine } from '../core/editor'
import { clone, type Diagram } from '../core/model'
import { activationRange, clamp } from '../core/constraints'

type Mode = 'move' | 'start' | 'end'
type Drag = {
  base: Diagram
  node: string
  id: string
  mode: Mode
  y: number
  start: number
  end: number
  draft: Diagram
}
export class ActivationTools {
  readonly layer = document.createElement('div')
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
    private preview: (doc: Diagram) => void,
    private reset: () => void,
    private activity: (active: boolean) => void,
    private error: (message: string) => void,
  ) {
    this.layer.className = 'activation-tools'
    host.append(this.layer)
    this.layer.addEventListener('keydown', this.key)
    window.addEventListener('pointerdown', this.begin, true)
    window.addEventListener('pointermove', this.move, true)
    window.addEventListener('pointerup', this.end, true)
    window.addEventListener('pointercancel', this.cancel)
    window.addEventListener('blur', this.cancel)
    window.addEventListener('keydown', this.escape, true)
    this.graph.on('scale', this.render)
    this.graph.on('translate', this.render)
    this.graph.on('resize', this.render)
    this.unsubscribe = engine.subscribe(() => {
      if (this.drag && engine.getSnapshot().document !== this.drag.base) this.cancel()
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
    const snapshot = this.engine.getSnapshot(),
      doc = this.drag?.draft ?? snapshot.document
    this.layer.replaceChildren()
    if (this.busy || snapshot.selection.length !== 1) return
    const n = doc.nodes.find((n) => n.id === snapshot.selection[0])
    if (!n?.activations || n.locked) return
    const rect = this.host.getBoundingClientRect(),
      zoom = this.graph.zoom()
    for (const [i, a] of n.activations.entries()) {
      const p = this.graph.localToClient({ x: n.x + n.width / 2, y: n.y + a.start })
      for (const mode of ['move', 'start', 'end'] as const) {
        const button = document.createElement('button')
        button.type = 'button'
        button.className = `activation-handle ${mode}`
        button.dataset.activation = a.id
        button.dataset.node = n.id
        button.dataset.mode = mode
        const height = (a.end - a.start) * zoom
        Object.assign(button.style, {
          left: `${p.x - rect.left - 9}px`,
          top: `${p.y - rect.top + (mode === 'end' ? height - 4 : mode === 'start' ? -4 : 4)}px`,
          height: `${mode === 'move' ? Math.max(2, height - 8) : 8}px`,
        })
        button.setAttribute(
          'aria-label',
          `激活 ${i + 1} ${mode === 'move' ? '移动' : mode === 'start' ? '开始' : '结束'}`,
        )
        button.title = `${button.getAttribute('aria-label')}（拖动或方向键调整）`
        this.layer.append(button)
      }
    }
  }
  private begin = (e: PointerEvent) => {
    const target = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-activation]') : null
    if (!target || !this.layer.contains(target) || this.busy || e.button !== 0) return
    e.preventDefault()
    e.stopImmediatePropagation()
    try {
      this.engine.flushEdit()
      const base = this.engine.getSnapshot().document,
        n = base.nodes.find((n) => n.id === target.dataset.node),
        a = n?.activations?.find((a) => a.id === target.dataset.activation)
      if (!n || n.locked || !a) return
      this.drag = {
        base,
        draft: clone(base),
        node: n.id,
        id: a.id,
        mode: target.dataset.mode as Mode,
        y: this.graph.clientToLocal({ x: e.clientX, y: e.clientY }).y,
        start: a.start,
        end: a.end,
      }
      this.activity(true)
    } catch (error) {
      this.error(error instanceof Error ? error.message : '激活区无法调整')
    }
  }
  private change(d: Drag, delta: number) {
    const draft = clone(d.base),
      n = draft.nodes.find((n) => n.id === d.node)!,
      a = n.activations!.find((a) => a.id === d.id)!,
      r = activationRange(n)
    if (d.mode === 'move') {
      const shift = clamp(
        delta,
        Math.max(r.min - d.start, r.minimumEnd - d.end),
        Math.min(r.maximumStart - d.start, r.max - d.end),
      )
      a.start = d.start + shift
      a.end = d.end + shift
    } else if (d.mode === 'start')
      a.start = clamp(
        d.start + delta,
        r.min,
        Math.min(d.end - Math.min(0.001, d.end - d.start), r.maximumStart),
      )
    else
      a.end = clamp(d.end + delta, Math.max(d.start + Math.min(0.001, d.end - d.start), r.minimumEnd), r.max)
    d.draft = draft
  }
  private move = (e: PointerEvent) => {
    if (!this.drag) return
    e.preventDefault()
    e.stopImmediatePropagation()
    const local = this.graph.clientToLocal({ x: e.clientX, y: e.clientY })
    this.change(this.drag, Math.round(local.y - this.drag.y))
    this.preview(this.drag.draft)
    this.render()
  }
  private end = (e: PointerEvent) => {
    const d = this.drag
    if (!d) return
    e.preventDefault()
    e.stopImmediatePropagation()
    this.drag = null
    try {
      if (this.engine.getSnapshot().document === d.base)
        this.engine.commit('调整激活区', (doc) => Object.assign(doc, d.draft))
    } catch (error) {
      this.error(error instanceof Error ? error.message : '激活区无法调整')
    } finally {
      this.reset()
      this.activity(false)
      this.render()
    }
  }
  private key = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement
    if (!['ArrowUp', 'ArrowDown'].includes(e.key) || !t.dataset.activation) return
    e.preventDefault()
    e.stopPropagation()
    const node = t.dataset.node!,
      id = t.dataset.activation!,
      mode = t.dataset.mode as Mode
    try {
      this.engine.flushEdit()
      const base = this.engine.getSnapshot().document,
        a = base.nodes.find((n) => n.id === node)?.activations?.find((a) => a.id === id)
      if (!a) return
      const d: Drag = { base, draft: clone(base), node, id, mode, y: 0, start: a.start, end: a.end }
      this.change(d, (e.key === 'ArrowUp' ? -1 : 1) * (e.shiftKey ? 10 : 1))
      this.engine.commit('微调激活区', (doc) => Object.assign(doc, d.draft))
      Array.from(this.layer.querySelectorAll<HTMLElement>('button'))
        .find((b) => b.dataset.activation === id && b.dataset.mode === mode)
        ?.focus()
    } catch (error) {
      this.error(error instanceof Error ? error.message : '调整失败')
    }
  }
  private escape = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && this.drag) {
      e.preventDefault()
      e.stopImmediatePropagation()
      this.cancel()
    }
  }
  cancel = () => {
    if (!this.drag) return
    this.drag = null
    this.reset()
    this.activity(false)
    this.render()
  }
  destroy() {
    this.cancel()
    this.unsubscribe()
    this.layer.remove()
    window.removeEventListener('pointerdown', this.begin, true)
    window.removeEventListener('pointermove', this.move, true)
    window.removeEventListener('pointerup', this.end, true)
    window.removeEventListener('pointercancel', this.cancel)
    window.removeEventListener('blur', this.cancel)
    window.removeEventListener('keydown', this.escape, true)
    this.graph.off('scale', this.render)
    this.graph.off('translate', this.render)
    this.graph.off('resize', this.render)
  }
}
