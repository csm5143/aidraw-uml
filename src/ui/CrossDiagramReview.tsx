import { useState } from 'react'
import { Check, ChevronDown } from 'lucide-react'
import type { CrossDiagramRow } from '../generation/ai-cross-review'
import type { AiCrossPreview, AiCrossResult } from '../persistence/ai-history'
import { GenerationPreview } from './GenerationPreview'

const order = { change: 0, applied: 0, discarded: 0, reverted: 0, review: 1, keep: 2 }
const labels = {
  change: '待应用',
  applied: '已应用',
  discarded: '已放弃',
  reverted: '已撤销',
  review: '待核对',
  keep: '无需改动',
}

function summarizeChanges(changes: NonNullable<AiCrossResult['rows'][number]['changes']>) {
  const counts = new Map<string, number>()
  for (const { action, kind } of changes) {
    const key = action + kind
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return [...counts]
    .map(([key, count]) => `${key.slice(0, 2)} ${count} ${key.endsWith('关系') ? '条关系' : '个图形'}`)
    .join(' · ')
}

function summarizeReason(reason: string) {
  const first = reason
    .split(/[。！？；\n]/u, 1)[0]
    .replace(/\s*[（(][a-f0-9]{8}(?:-[a-f0-9-]{27})?[）)]/giu, '')
  return first.length > 48 ? first.slice(0, 48) + '…' : first
}

export function CrossDiagramReview({
  result,
  review,
  busy,
  writable,
  onApply,
  onDiscard,
  onLocate,
}: {
  result: AiCrossResult
  review?: AiCrossPreview
  busy: boolean
  writable: boolean
  onApply: (row: CrossDiagramRow) => Promise<void>
  onDiscard: () => void
  onLocate: (id: string, cells: string[]) => void
}) {
  const [expanded, setExpanded] = useState<string>()
  const [renderError, setRenderError] = useState('')
  const [applyError, setApplyError] = useState('')
  const pending = review ? result.rows.filter((row) => row.status === 'change').length : 0
  const applied = result.rows.filter((row) => row.status === 'applied').length
  const needsReview = result.rows.filter((row) => row.status === 'review').length
  const counts = [
    pending && `${pending} 张待应用`,
    applied && `${applied} 张已应用`,
    needsReview && `${needsReview} 张待核对`,
  ].filter(Boolean)
  const title =
    result.purpose === 'ruleChange' ? '规则变更' : result.purpose === 'delivery' ? '交付检查' : '跨图检查'
  return (
    <section className="ai-review ai-cross-review" aria-label={title + '结果'}>
      <header className="ai-cross-summary">
        <h3>
          {title} · {result.rows.length} 张图
          {counts.length > 0 && <span> · {counts.join(' · ')}</span>}
        </h3>
        {result.message.length <= 95 ? (
          <p>{result.message}</p>
        ) : (
          <details className="ai-cross-reason">
            <summary>总体说明</summary>
            <p>{result.message}</p>
          </details>
        )}
      </header>
      <ul className="ai-cross-results">
        {result.rows
          .toSorted(
            (a, b) =>
              order[a.status] - order[b.status] ||
              Number(!!b.problems?.length) - Number(!!a.problems?.length),
          )
          .map((row) => {
            const id = row.id
            const pendingRow =
              row.status === 'change' ? review?.rows.find((item) => item.base.id === id) : undefined
            const candidate = pendingRow?.candidate
            const open = expanded === id
            const closed = row.status === 'change' && !candidate
            return (
              <li key={id}>
                <div className="ai-cross-row-heading">
                  <strong>{row.title}</strong>
                  <span className="ai-cross-status" data-status={closed ? 'closed' : row.status}>
                    {row.status === 'applied' && <Check size={12} aria-hidden="true" />}
                    {closed
                      ? '预览已关闭'
                      : row.status === 'keep' && row.problems?.length
                        ? '有版面或结构提示'
                        : labels[row.status]}
                  </span>
                </div>
                {!!row.changes?.length && (
                  <p className="ai-cross-change-summary">
                    {summarizeChanges(row.changes)} · {summarizeReason(row.reason)}
                  </p>
                )}
                <div className="ai-cross-row-actions">
                  <details className="ai-cross-reason">
                    <summary>{row.status === 'review' ? '查看问题' : '查看原因'}</summary>
                    <p>{row.reason}</p>
                    {row.evidence && <p className="ai-delivery-evidence">依据 · {row.evidence}</p>}
                    {row.problems && row.problems.length > 0 && (
                      <ul className="ai-delivery-problems">
                        {row.problems.map(({ cells, title }, index) => (
                          <li key={title + index}>
                            <button
                              type="button"
                              className="ai-delivery-locate"
                              disabled={busy}
                              onClick={() => onLocate(id, cells)}
                            >
                              {title}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </details>
                  {(row.status !== 'keep' || !!row.problems?.length) && (
                    <button
                      type="button"
                      className="button"
                      disabled={busy}
                      onClick={() => onLocate(id, row.cells ?? [])}
                    >
                      定位图纸
                    </button>
                  )}
                  {candidate && (
                    <button
                      type="button"
                      className="button ai-preview-toggle"
                      aria-expanded={open}
                      aria-label={(open ? '收起' : '预览') + '「' + row.title + '」'}
                      disabled={busy}
                      onClick={(event) => {
                        setRenderError('')
                        setApplyError('')
                        setExpanded(open ? undefined : id)
                        if (!open) {
                          const item = event.currentTarget.closest('li')
                          requestAnimationFrame(() =>
                            item?.querySelector('.ai-review-details')?.scrollIntoView({ block: 'nearest' }),
                          )
                        }
                      }}
                    >
                      {open ? '收起预览' : '查看预览'}
                      <ChevronDown size={14} aria-hidden="true" />
                    </button>
                  )}
                </div>
                {candidate && open && (
                  <div className="ai-review-details">
                    <GenerationPreview
                      candidate={candidate}
                      highlightIds={candidate.changes
                        .filter(({ action }) => action !== '删除')
                        .map(({ id }) => id)}
                      onError={setRenderError}
                      checkRoutes
                    />
                    <h4 className="ai-cross-change-heading">修改内容</h4>
                    <ul className="ai-change-list" aria-label="修改内容">
                      {candidate.changes.map((change) => (
                        <li key={change.action + change.id}>
                          {change.action}
                          {change.kind} · {change.label}
                        </li>
                      ))}
                    </ul>
                    {candidate.warnings.length > 0 && (
                      <details className="ai-warnings">
                        <summary>待核对 · {candidate.warnings.length} 项</summary>
                        <ul>
                          {candidate.warnings.map((warning) => (
                            <li key={warning}>{warning}</li>
                          ))}
                        </ul>
                      </details>
                    )}
                    {applyError && (
                      <p className="generation-error" role="alert">
                        {applyError}
                      </p>
                    )}
                    <button
                      type="button"
                      className="button primary ai-cross-apply"
                      disabled={!writable || busy || !!renderError}
                      onClick={() => {
                        setApplyError('')
                        void onApply(pendingRow).catch((error) =>
                          setApplyError(error instanceof Error ? error.message : '应用修改失败，请重试。'),
                        )
                      }}
                    >
                      应用这张图
                    </button>
                  </div>
                )}
              </li>
            )
          })}
      </ul>
      {pending > 0 && (
        <button type="button" className="ai-cross-discard" disabled={busy} onClick={onDiscard}>
          放弃待应用预览
        </button>
      )}
    </section>
  )
}
