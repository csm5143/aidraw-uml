import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowUpRight, FileText, FolderOpen } from 'lucide-react'
import { diagramDefinitions } from '../core/uml'
import { awaitsCollectionReply, type AiCollectionBatch } from '../generation/ai-collection'
import { GenerationPreview } from './GenerationPreview'
import { revealChange } from './change-feedback'

export function AiCollectionReview({
  batch,
  activeId,
  running,
  busy,
  writable,
  checking,
  problems,
  focus,
  onSave,
  onRun,
  onSupplement,
  onPause,
  onOpen,
  onLocate,
  onUndo,
  onError,
}: {
  batch: AiCollectionBatch
  activeId?: string
  running?: number
  busy: boolean
  writable: boolean
  checking: boolean
  problems: { diagramId: string; diagramTitle: string; title: string; cells: string[] }[]
  focus?: { id: string; cells: string[] }
  onSave: () => void
  onRun: (index?: number) => void
  onSupplement: (index: number) => void
  onPause: () => void
  onOpen: (id: string) => void
  onLocate: (id: string, cells: string[]) => void
  onUndo: (id: string) => void
  onError: (message: string) => void
}) {
  const [expanded, setExpanded] = useState<number>()
  const focusedRow = useRef<HTMLDivElement>(null)
  const focusedIndex = focus ? batch.tasks.findIndex((task) => task.candidate?.document.id === focus.id) : -1
  useEffect(() => {
    if (focusedIndex < 0) return
    setExpanded(focusedIndex)
    const frame = requestAnimationFrame(() => focusedRow.current?.scrollIntoView({ block: 'nearest' }))
    return () => cancelAnimationFrame(frame)
  }, [focus, focusedIndex])
  const ready = batch.tasks.filter((task) => task.candidate || task.diagramId).length
  const progress = useRef<HTMLSpanElement>(null)
  const previousReady = useRef(ready)
  useLayoutEffect(() => {
    if (ready > previousReady.current) revealChange(progress.current)
    previousReady.current = ready
  }, [ready])
  const savable = batch.tasks.some((task) => task.candidate && !task.preparingPreview && !task.diagramId)
  const notes = batch.tasks.filter((task) => task.deliveryNote)
  const queued = batch.tasks.some(
    (task) => !task.candidate && !task.diagramId && !task.error && !awaitsCollectionReply(task),
  )
  return (
    <section className="ai-review ai-collection-review" aria-label={batch.title}>
      <header>
        <span className="library-item-icon library-folder-icon">
          <FolderOpen size={18} aria-hidden="true" />
        </span>
        <strong title={batch.title}>{batch.title}</strong>
        <span ref={progress} className="ai-collection-progress" aria-live="polite">
          {batch.tasks.some(task => task.preparingPreview) ? '已起稿' : '已完成'} {ready}/{batch.tasks.length}
        </span>
      </header>
      <ul className="ai-collection-rows">
        {batch.tasks.map((task, index) => {
          const label = (
            <>
              <FileText className="ai-collection-file-icon" size={16} aria-hidden="true" />
              <span className="ai-collection-label">
                <b title={task.title}>{task.title}</b>
                <small>{diagramDefinitions[task.kind].name}</small>
              </span>
            </>
          )
          const id = task.diagramId
          return (
            <li key={`${task.kind}:${task.title}`}>
              {id ? (
                <button
                  type="button"
                  className="ai-collection-row ai-collection-open"
                  aria-label={`打开「${task.title}」`}
                  aria-current={id === activeId ? 'true' : undefined}
                  title={`打开「${task.title}」`}
                  onClick={() => onOpen(id)}
                >
                  {label}
                  <ArrowUpRight className="ai-collection-open-icon" size={16} aria-hidden="true" />
                </button>
              ) : (
                <div className="ai-collection-row" ref={index === focusedIndex ? focusedRow : undefined}>
                  {label}
                  {task.preparingPreview ? <span className="ai-collection-state">正在准备预览</span> : task.candidate ? (
                    <button
                      type="button"
                      className="button quiet"
                      aria-expanded={expanded === index}
                      onClick={() => setExpanded((current) => (current === index ? undefined : index))}
                    >
                      {expanded === index ? '收起' : '预览'}
                    </button>
                  ) : awaitsCollectionReply(task) ? (
                    <button
                      type="button"
                      className="button quiet"
                      disabled={busy || checking || !writable}
                      aria-label={`补充「${task.title}」的资料`}
                      onClick={() => onSupplement(index)}
                    >
                      补充资料
                    </button>
                  ) : task.error ? (
                    <button
                      type="button"
                      className="button quiet"
                      disabled={busy}
                      onClick={() => onRun(index)}
                    >
                      重试
                    </button>
                  ) : (
                    <span className="ai-collection-state">{running === index ? '正在生成' : '待生成'}</span>
                  )}
                </div>
              )}
              {(task.error || awaitsCollectionReply(task)) && <p>{task.error || task.needsInfo}</p>}
              {!task.preparingPreview && !!task.candidate?.warnings.length && expanded === index && (
                <p>{task.candidate.warnings.join(' ')}</p>
              )}
              {expanded === index && task.candidate && !task.preparingPreview && (
                <GenerationPreview
                  candidate={task.candidate}
                  highlightIds={focus?.id === task.candidate.document.id ? focus.cells : undefined}
                  onError={onError}
                  checkRoutes
                />
              )}
              {task.deliveryUndo && task.candidate && (
                <button
                  type="button"
                  className="button"
                  disabled={busy || checking || !writable}
                  onClick={() => onUndo(task.candidate!.document.id)}
                >
                  撤销改动
                </button>
              )}
            </li>
          )
        })}
      </ul>
      {problems.length > 0 && (
        <details className="ai-delivery-local">
          <summary>本机检查 · {problems.length} 项待核对</summary>
          <ul>
            {problems.map(({ title, diagramId, diagramTitle, cells }, index) => (
              <li key={diagramId + index}>
                <button
                  type="button"
                  className="ai-delivery-locate"
                  onClick={() => onLocate(diagramId, cells)}
                >
                  {diagramTitle} · {title}
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {(notes.length > 0 || batch.delivery === 'unavailable') && (
        <details className="ai-delivery-local">
          <summary>检查记录</summary>
          {batch.delivery === 'unavailable' && <p>整套图的后台核对未完成。</p>}
          {notes.map((task) => <p key={task.title}>{task.title} · {task.deliveryNote}</p>)}
        </details>
      )}
      <div className="ai-collection-actions">
        {running !== undefined && (
          <button type="button" className="button" onClick={onPause}>
            暂停
          </button>
        )}
        {batch.paused && queued && (
          <button type="button" className="button" disabled={busy} onClick={() => onRun()}>
            继续生成
          </button>
        )}
        {savable && (
          <button
            type="button"
            className="button primary"
            disabled={busy || checking || !writable}
            onClick={onSave}
          >
            保存为集合
          </button>
        )}
      </div>
    </section>
  )
}
