import { useEffect, useMemo, useRef, useState } from 'react'
import type { RouteOptimization } from '../generation/route-optimization'
import { GenerationPreview } from './GenerationPreview'
import { useDialogExit } from './useDialogExit'

export function RouteOptimizationDialog({
  preview,
  onClose,
  onApply,
  stale,
}: {
  preview: RouteOptimization
  onClose: () => void
  onApply: () => void
  stale: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const { closing, dismiss } = useDialogExit(dialog)
  const [showBefore, setShowBefore] = useState(false)
  const [error, setError] = useState('')
  const { before, after, changedIds } = preview
  const candidate = useMemo(
    () => ({ document: showBefore ? preview.base : preview.document, warnings: [] }),
    [preview, showBefore],
  )
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    element.querySelector<HTMLElement>('h2')?.focus()
    return () => element.close()
  }, [])
  const metrics = [
    ['穿图连线', before.through, after.through],
    ['交叉', before.crossings, after.crossings],
    ['共线长度', before.overlap, after.overlap, ' px'],
    ['近距离平行长度', before.closeParallel, after.closeParallel, ' px'],
    ['标签遮挡', before.captions, after.captions],
    ['SVG 图幅', `${before.width} × ${before.height}`, `${after.width} × ${after.height}`, ' px'],
  ] as const
  return (
    <dialog
      ref={dialog}
      className="generation-dialog route-optimization-dialog"
      data-dialog-phase={closing ? 'closing' : 'open'}
      inert={closing}
      aria-labelledby="route-optimization-title"
      onKeyDown={(event) => event.stopPropagation()}
      onCancel={(event) => {
        event.preventDefault()
        dismiss(onClose)
      }}
    >
      <header className="generation-heading">
        <div>
          <h2 id="route-optimization-title" tabIndex={-1}>
            整图走线优化预览
          </h2>
          <p>
            {changedIds.length
              ? `建议调整 ${changedIds.length} 条连线。蓝线标出优化结果，切换时保留当前视角。应用后可一次撤销。`
              : preview.beforeIssues.length
                ? '当前布局下未找到可安全应用的改动。可在预览中定位待核对的连线。'
                : '当前未发现需要优化的走线问题。'}
          </p>
        </div>
      </header>
      <div className="route-optimization-content">
        <dl className="route-optimization-metrics" aria-label="走线指标对比">
          {metrics.map(([label, original, improved, unit]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>
                {original} → <strong>{improved}</strong>
                {unit}
              </dd>
            </div>
          ))}
        </dl>
        <div className="route-optimization-switch" role="group" aria-label="比较优化前后">
          <button
            className="button"
            type="button"
            aria-pressed={showBefore}
            onClick={() => setShowBefore(true)}
          >
            原图
          </button>
          <button
            className="button"
            type="button"
            aria-pressed={!showBefore}
            onClick={() => setShowBefore(false)}
          >
            优化结果
          </button>
        </div>
        <GenerationPreview
          candidate={candidate}
          comparisonBase={preview.document}
          routeFindings={showBefore ? preview.beforeIssues : preview.afterIssues}
          highlightIds={showBefore ? undefined : changedIds}
        />
      </div>
      <footer className="generation-footer">
        {(stale || error) && <span role="alert">{stale ? '原图纸已更新。请重新生成走线预览。' : error}</span>}
        <button className="button" type="button" onClick={() => dismiss(onClose)}>
          关闭
        </button>
        <button
          className="button primary"
          type="button"
          disabled={stale || !changedIds.length}
          onClick={() => {
            try {
              onApply()
              dismiss(onClose)
            } catch (failure) {
              setError(failure instanceof Error ? failure.message : '应用走线失败')
            }
          }}
        >
          应用走线
        </button>
      </footer>
    </dialog>
  )
}
