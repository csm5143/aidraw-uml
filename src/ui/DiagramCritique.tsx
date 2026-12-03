import type { CritiqueRecord } from '../generation/ai-critique'

export function DiagramCritique({
  critique,
  busy,
  onLocate,
  onPreview,
}: {
  critique: CritiqueRecord
  busy: boolean
  onLocate: (cells: string[]) => void
  onPreview: (index: number) => void
}) {
  return (
    <section className="ai-critique" aria-label="单图评审">
      <header>
        <strong>{critique.title}</strong>
        <span>
          {critique.findings.length ? `${critique.findings.length} 项待核对` : '本轮未发现可核对的问题'}
        </span>
      </header>
      {critique.findings.length > 0 && (
        <ol>
          {critique.findings.map((finding, i) => (
            <li key={i}>
              <p>
                <strong>
                  {i + 1}. {finding.title}
                </strong>{' '}
                <small>
                  {finding.origin === 'drawing' ? '图形检查' : finding.evidence ? '有题面依据' : '待确认'}
                </small>
              </p>
              {finding.detail !== finding.title && <p>{finding.detail}</p>}
              {finding.evidence && <blockquote>{finding.evidence}</blockquote>}
              <div className="ai-critique-actions">
                {!!finding.cells.length && (
                  <button
                    className="button"
                    type="button"
                    disabled={busy}
                    onClick={() => onLocate(finding.cells)}
                  >
                    定位问题
                  </button>
                )}
                {!!finding.operations && (
                  <button className="button" type="button" disabled={busy} onClick={() => onPreview(i)}>
                    预览修改建议
                  </button>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
