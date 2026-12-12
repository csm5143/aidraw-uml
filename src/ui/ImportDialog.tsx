import { useEffect, useMemo, useRef, useState } from 'react'
import type { ImportPlan } from '../persistence/import'
import { ImportCommittedError } from '../persistence/import'
import { diagramDefinitions } from '../core/uml'
import { renderSvg } from '../export/export'
import { useDialogExit } from './useDialogExit'

export function ImportDialog({
  plan,
  count,
  tabs,
  commit,
  close,
  onImported = close,
}: {
  plan: ImportPlan
  count?: number
  tabs?: number
  commit: () => Promise<void>
  close: () => void
  onImported?: () => void
}) {
  const [working, setWorking] = useState(false),
    [committed, setCommitted] = useState(false),
    [error, setError] = useState(''),
    dialog = useRef<HTMLDivElement>(null)
  const { closing, dismiss } = useDialogExit(dialog)
  const cancel = () => {
    if (!working) dismiss(close)
  }
  const full = count !== undefined && count + plan.documents.length > 100
  const tabsFull = plan.kind === 'single' && tabs !== undefined && tabs >= 5
  const vectorPreview = useMemo(() => {
    const [doc] = plan.documents
    if (plan.kind !== 'single' || !doc?.nodes.length || !doc.nodes.every((node) => node.vectorPath)) return
    // Preview exactly what will be saved, without displaying the uploaded SVG directly.
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(renderSvg(doc).svg)
  }, [plan])
  useEffect(() => {
    const prior = document.activeElement as HTMLElement
    dialog.current?.querySelector<HTMLElement>('button')?.focus()
    return () => prior?.focus()
  }, [])
  return (
    <div
      className="modal-backdrop"
      data-dialog-scrim={closing ? 'closing' : 'open'}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Escape' && !working) {
          e.preventDefault()
          cancel()
        }
        if (e.key === 'Tab') {
          const items = Array.from(
              dialog.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'),
            ),
            first = items[0],
            last = items.at(-1)
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault()
            last?.focus()
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault()
            first?.focus()
          }
        }
      }}
    >
      <div
        ref={dialog}
        className="modal import-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="导入预检"
        data-dialog-phase={closing ? 'closing' : 'open'}
        inert={closing}
      >
        <div className="modal-heading">
          <h2>导入图纸</h2>
          <button className="button" disabled={working} onClick={cancel} aria-label="取消导入">
            ×
          </button>
        </div>
        <p className="subtle">
          {plan.filename} · {(plan.bytes / 1024).toFixed(1)} KB
        </p>
        <p>将新增 {plan.documents.length} 张独立图纸，不覆盖已有图。</p>
        {count !== undefined && (
          <p className="subtle">
            图纸库：{count} → {count + plan.documents.length} / 100
          </p>
        )}
        {vectorPreview && <img className="vector-import-preview" src={vectorPreview} alt="矢量路径预览" />}
        <div className="import-list">
          {plan.documents.map((d, i) => (
            <div key={i}>
              <strong>{d.title}</strong>
              <span>
                {diagramDefinitions[d.diagramType].name} · v{d.schemaVersion}
              </span>
              <small>
                {vectorPreview
                  ? `${d.nodes.length} 条可编辑路径`
                  : `${d.nodes.length} 个图形 · ${d.edges.length} 条关系`}
              </small>
            </div>
          ))}
        </div>
        {full && (
          <p role="alert" className="field-warning">
            超过图纸库容量，请先处理容量后重试。
          </p>
        )}
        {tabsFull && (
          <p role="alert" className="field-warning">
            请先关闭一个图纸标签再导入单图。
          </p>
        )}
        {error && (
          <p role="alert" className="field-warning">
            {error}
          </p>
        )}
        <div className="modal-actions">
          <button className="button" disabled={working} onClick={cancel}>
            {committed ? '关闭' : '取消'}
          </button>
          <button
            className="button primary"
            disabled={working || full || tabsFull || committed}
            onClick={async () => {
              if (working || committed || closing) return
              setWorking(true)
              setError('')
              try {
                await commit()
                dismiss(onImported)
              } catch (e) {
                if (e instanceof ImportCommittedError) setCommitted(true)
                setError(e instanceof Error ? e.message : '导入失败')
              } finally {
                setWorking(false)
              }
            }}
          >
            {working ? '正在导入…' : committed ? '已导入' : '确认导入'}
          </button>
        </div>
      </div>
    </div>
  )
}
