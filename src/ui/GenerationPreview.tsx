import { useEffect, useRef, useState } from 'react'
import { CanvasAdapter } from '../canvas/adapter'
import { EditorEngine } from '../core/editor'
import type { Candidate } from '../generation/compile'
import { diagramDefinitions } from '../core/uml'

export function GenerationPreview({
  candidate,
  focusIds,
  highlightIds,
  onError,
}: {
  candidate: Candidate
  focusIds?: string[]
  highlightIds?: string[]
  onError?: (message: string) => void
}) {
  const host = useRef<HTMLDivElement>(null),
    adapter = useRef<CanvasAdapter | null>(null)
  const [zoom, setZoom] = useState(1),
    [error, setError] = useState('')
  useEffect(() => {
    if (!host.current) return
    const canvas = new CanvasAdapter(
      host.current,
      new EditorEngine(candidate.document),
      (message) => {
        setError(message)
        onError?.(message)
      },
      () => {},
      setZoom,
      true,
    )
    adapter.current = canvas
    canvas.setGrid(false)
    const fit = () => {
      if (!host.current) return
      canvas.graph.resize(host.current.clientWidth, host.current.clientHeight)
      canvas.fit(24)
    }
    const frame = requestAnimationFrame(fit)
    const observer = new ResizeObserver(fit)
    observer.observe(host.current)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      canvas.destroy()
      adapter.current = null
    }
  }, [candidate, onError])
  useEffect(() => {
    if (focusIds?.length) adapter.current?.focus(focusIds)
  }, [focusIds])
  useEffect(() => {
    const canvas = adapter.current
    if (!canvas || !highlightIds?.length) return
    const views = highlightIds.map((id) => canvas.graph.findViewByCell(id)?.container)
    views.forEach((view) => view?.classList.add('ai-preview-changed'))
    return () => views.forEach((view) => view?.classList.remove('ai-preview-changed'))
  }, [candidate, highlightIds])
  return (
    <div className="generation-preview">
      <div className="generation-preview-toolbar">
        <span>候选图 · 只读预览</span>
        <div>
          <button
            type="button"
            className="tool"
            aria-label="缩小候选图"
            onClick={() => adapter.current?.zoom(-0.1)}
          >
            −
          </button>
          <span>{Math.round(zoom * 100)}%</span>
          <button
            type="button"
            className="tool"
            aria-label="放大候选图"
            onClick={() => adapter.current?.zoom(0.1)}
          >
            +
          </button>
          <button type="button" className="button" onClick={() => adapter.current?.fit(24)}>
            适应预览
          </button>
        </div>
      </div>
      <div
        className="generation-canvas"
        ref={host}
        aria-label={`候选${diagramDefinitions[candidate.document.diagramType].name}画布`}
      />
      {error && (
        <p role="alert" className="generation-error">
          {error}
        </p>
      )}
    </div>
  )
}
