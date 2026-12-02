import { useEffect, useState } from 'react'
import { FolderOpen } from 'lucide-react'
import { diagramDefinitions } from '../core/uml'
import { awaitsCollectionReply, type AiCollectionBatch } from '../generation/ai-collection'
import { GenerationPreview } from './GenerationPreview'

export function AiCollectionReview({
  batch,
  running,
  busy,
  writable,
  checking,
  problems,
  focus,
  onSave,
  onCheck,
  onRun,
  onSupplement,
  onPause,
  onOpen,
  onLocate,
  onUndo,
  onError,
}: {
  batch: AiCollectionBatch
  running?: number
  busy: boolean
  writable: boolean
  checking: boolean
  problems: { diagramId: string; diagramTitle: string; title: string; cells: string[] }[]
  focus?: { id: string; cells: string[] }
  onSave: () => void
  onCheck: () => void
  onRun: (index?: number) => void
  onSupplement: (index: number) => void
  onPause: () => void
  onOpen: (id: string) => void
  onLocate: (id: string, cells: string[]) => void
  onUndo: (id: string) => void
  onError: (message: string) => void
}) {
  const [expanded, setExpanded] = useState<number>()
  useEffect(() => {
    if (!focus) return
    const index = batch.tasks.findIndex((task) => task.candidate?.document.id === focus.id)
    if (index !== -1) setExpanded(index)
  }, [focus, batch.tasks])
  const ready = batch.tasks.filter((task) => task.candidate || task.diagramId).length
  const savable = batch.tasks.some((task) => task.candidate && !task.diagramId)
  const queued = batch.tasks.some(
    (task) => !task.candidate && !task.diagramId && !task.error && !awaitsCollectionReply(task),
  )
  return (
    <section className="ai-review ai-collection-review" aria-label={batch.title}>
      <header>
        <FolderOpen size={16} aria-hidden="true" />
        <strong>{batch.title}</strong>
        <span aria-live="polite">
          已完成 {ready}/{batch.tasks.length}
        </span>
      </header>
      <ul className="ai-collection-rows">
        {batch.tasks.map((task, index) => (
          <li key={`${task.kind}:${task.title}`}>
            <div className="ai-collection-row">
              <div>
                <small>{diagramDefinitions[task.kind].name}</small>
                <b title={task.title}>{task.title}</b>
              </div>
              {task.diagramId ? (
                <button type="button" className="button" onClick={() => onOpen(task.diagramId!)}>
                  打开
                </button>
              ) : task.candidate ? (
                <button
                  type="button"
                  className="button"
                  aria-expanded={expanded === index}
                  onClick={() => setExpanded(expanded === index ? undefined : index)}
                >
                  {expanded === index ? '收起' : '预览'}
                </button>
              ) : awaitsCollectionReply(task) ? (
                <button
                  type="button"
                  className="button"
                  disabled={busy || checking || !writable}
                  aria-label={`补充「${task.title}」的资料`}
                  onClick={() => onSupplement(index)}
                >
                  补充资料
                </button>
              ) : task.error ? (
                <button type="button" className="button" disabled={busy} onClick={() => onRun(index)}>
                  重试
                </button>
              ) : (
                <span>{running === index ? '正在生成' : '待生成'}</span>
              )}
            </div>
            {(task.error || awaitsCollectionReply(task)) && <p>{task.error || task.needsInfo}</p>}
            {!!task.candidate?.warnings.length && expanded === index && (
              <p>{task.candidate.warnings.join(' ')}</p>
            )}
            {expanded === index && task.candidate && (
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
        ))}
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
        {ready > 0 && (
          <button type="button" className="button" disabled={busy || checking} onClick={onCheck}>
            交付检查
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
