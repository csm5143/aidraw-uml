import { Minus, Plus, Scan } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { CanvasAdapter } from '../canvas/adapter'
import { EditorEngine } from '../core/editor'
import type { Candidate } from '../generation/compile'
import { diagramDefinitions } from '../core/uml'
import { inspectAiRoutes } from '../generation/ai-route-checks'
import { dfdBalanceMessage, dfdBoundary } from '../core/dfd'

type RouteFinding = { kind: string; ids: string[]; lines: string[] }

export function GenerationPreview({
  candidate,
  focusIds,
  highlightIds,
  onError,
  checkRoutes = false,
  routeFindings,
  comparisonBase,
  inCard = false,
}: {
  candidate: Candidate
  focusIds?: string[]
  highlightIds?: string[]
  onError?: (message: string) => void
  checkRoutes?: boolean
  routeFindings?: RouteFinding[]
  comparisonBase?: Candidate['document']
  inCard?: boolean
}) {
  const host = useRef<HTMLDivElement>(null),
    adapter = useRef<CanvasAdapter | null>(null)
  const [zoom, setZoom] = useState(1),
    [error, setError] = useState('')
  const [located, setLocated] = useState<RouteFinding>()
  const routeIssues = useMemo(
    () => routeFindings ?? (checkRoutes ? inspectAiRoutes(candidate.document) : []),
    [candidate.document, checkRoutes, routeFindings],
  )
  const activeIssue = located && routeIssues.includes(located) ? located : undefined
  const { dfdLevel, dfdContext } = candidate.document
  const dfdBalance =
    dfdContext &&
    dfdBalanceMessage(dfdContext.flows, dfdBoundary(candidate.document), dfdContext.parentNumber)
  const initialDocument = comparisonBase ?? candidate.document
  const comparing = !!comparisonBase
  const displayedDocument = useRef<Candidate['document']>(null)
  useLayoutEffect(() => {
    if (!host.current) return
    const canvas = new CanvasAdapter(
      host.current,
      new EditorEngine(initialDocument),
      (message) => {
        setError(message)
        onError?.(message)
      },
      () => {},
      setZoom,
      true,
    )
    adapter.current = canvas
    displayedDocument.current = initialDocument
    canvas.setGrid(false)
    let fitted = false
    const resize = () => {
      if (!host.current?.clientWidth || !host.current.clientHeight) return
      canvas.graph.resize(host.current.clientWidth, host.current.clientHeight)
      if (!comparing || !fitted) canvas.fit(24)
      fitted = true
    }
    const frame = requestAnimationFrame(resize)
    const observer = new ResizeObserver(resize)
    observer.observe(host.current)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      canvas.destroy()
      adapter.current = null
    }
  }, [initialDocument, comparing, onError])
  useLayoutEffect(() => {
    if (comparing && displayedDocument.current !== candidate.document) {
      adapter.current?.showPreviewDocument(candidate.document)
      displayedDocument.current = candidate.document
    }
  }, [comparing, initialDocument, candidate.document, onError])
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
  useEffect(() => {
    const canvas = adapter.current
    if (!canvas || !activeIssue) return
    const views = activeIssue.ids.map((id) => canvas.graph.findViewByCell(id)?.container)
    views.forEach((view) => view?.classList.add('ai-preview-route-issue'))
    return () => views.forEach((view) => view?.classList.remove('ai-preview-route-issue'))
  }, [candidate, activeIssue])
  const controls = (
    <div className="generation-zoom-controls" role="group" aria-label="预览缩放">
      <button
        type="button"
        className="tool"
        aria-label="缩小候选图"
        onClick={() => adapter.current?.zoom(-0.1)}
      >
        <Minus size={15} aria-hidden="true" />
      </button>
      <span>{Math.round(zoom * 100)}%</span>
      <button
        type="button"
        className="tool"
        aria-label="放大候选图"
        onClick={() => adapter.current?.zoom(0.1)}
      >
        <Plus size={15} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="tool generation-fit"
        aria-label="适应预览"
        title="适应预览"
        onClick={() => {
          setLocated(undefined)
          adapter.current?.fit(24)
        }}
      >
        <Scan size={16} aria-hidden="true" />
      </button>
    </div>
  )
  const canvas = (
    <div
      className="generation-canvas"
      ref={host}
      aria-label={`候选${diagramDefinitions[candidate.document.diagramType].name}画布`}
    />
  )
  return (
    <div className="generation-preview">
      {!inCard && (
        <div className="generation-preview-toolbar">
          <span>
            {dfdLevel === 'context'
              ? '顶层数据流图'
              : dfdLevel === 'level1'
                ? '首次分解数据流图'
                : dfdLevel === 'subprocess'
                  ? `加工 ${dfdContext?.parentNumber} 的分解图`
                  : '候选图'}{' '}
            · 只读预览
          </span>
          {controls}
        </div>
      )}
      {dfdContext && (
        <p className="subtle" role="status">
          {dfdBalance ||
            `与「${dfdContext.title}」${dfdContext.parentNumber ? `的加工 ${dfdContext.parentNumber}` : ''}的 ${dfdContext.flows.length} 条外部输入和输出一致。`}
        </p>
      )}
      {routeIssues.length > 0 ? (
        <details className="ai-route-issues">
          <summary>连线待核对 · {routeIssues.length} 项</summary>
          <ul>
            {routeIssues.map((issue) => (
              <li key={[issue.kind, ...issue.ids].join(':')}>
                <button
                  type="button"
                  className="button"
                  aria-pressed={activeIssue === issue}
                  onClick={() => {
                    setLocated(issue)
                    adapter.current?.focus(issue.ids, 24)
                  }}
                >
                  <strong>{issue.kind}</strong>
                  <span>{issue.lines.join(' / ')}</span>
                </button>
              </li>
            ))}
          </ul>
        </details>
      ) : (
        comparing && <div className="ai-route-issues">当前视图没有待核对的连线</div>
      )}
      {inCard ? (
        <div className="generation-preview-paper">
          <div className="generation-preview-paper-toolbar">{controls}</div>
          {canvas}
        </div>
      ) : (
        canvas
      )}
      {error && (
        <p role="alert" className="generation-error">
          {error}
        </p>
      )}
    </div>
  )
}
