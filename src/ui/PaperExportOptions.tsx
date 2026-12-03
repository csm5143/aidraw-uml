import type { ExportBox } from '../export/export'
import type { PaperIssue, PaperReport } from '../export/paper-export'

export function PaperExportOptions({
  width,
  minimum,
  valid,
  disabled,
  height,
  report,
  adjusted,
  active,
  onWidth,
  onMinimum,
  onLocate,
  onRepair,
  onReset,
}: {
  width: string
  minimum: string
  valid: boolean
  disabled: boolean
  height?: number
  report?: PaperReport
  adjusted?: number
  active?: PaperIssue
  onWidth: (width: string) => void
  onMinimum: (minimum: string) => void
  onLocate: (issue?: PaperIssue) => void
  onRepair: () => void
  onReset: () => void
}) {
  const issues = [...(report?.crowding ?? []), ...(report?.small ?? [])]
  return (
    <section className="paper-export-options" aria-label="论文排版">
      <div className="paper-export-fields">
        <label>
          正文宽度
          <input
            type="number"
            min={10}
            max={1000}
            step="any"
            value={width}
            disabled={disabled}
            onChange={(event) => onWidth(event.target.value)}
          />
          mm
        </label>
        <label>
          最小字号
          <input
            type="number"
            min={4}
            max={36}
            step="any"
            value={minimum}
            disabled={disabled}
            onChange={(event) => onMinimum(event.target.value)}
          />
          pt
        </label>
        <div className="paper-export-actions">
          <button
            className="button"
            type="button"
            disabled={disabled || !report || !issues.length || adjusted !== undefined}
            onClick={onRepair}
          >
            优化导出排版
          </button>
          {adjusted !== undefined && (
            <button className="button" type="button" disabled={disabled} onClick={onReset}>
              恢复原排版
            </button>
          )}
        </div>
      </div>
      {!valid && (
        <p role="alert" className="export-feedback-error">
          请输入 10–1000 mm 的正文宽度，以及 4–36 pt 的最小字号。
        </p>
      )}
      {report && (
        <>
          <p role="status">
            {height !== undefined && (
              <span>
                {Number(width)} × {Number(height.toFixed(1))} mm
              </span>
            )}
            {report.smallest !== undefined && <span>最小字号 {report.smallest} pt</span>}
            {report.smallestLink !== undefined && <span>连线最小字号 {report.smallestLink} pt</span>}
            {adjusted !== undefined && (
              <span>
                {adjusted ? `已调整 ${adjusted} 个元素，仅用于本次 SVG` : '当前图幅内未找到可安全应用的调整'}
              </span>
            )}
          </p>
          {issues.length > 0 ? (
            <details className="paper-export-findings" open={active ? true : undefined}>
              <summary>
                {issues.length} 项待核对 · {report.small.length} 项字号偏小 · {report.crowding.length}{' '}
                项遮挡或拥挤
              </summary>
              {active && (
                <button type="button" className="button" onClick={() => onLocate()}>
                  返回全图
                </button>
              )}
              <ul>
                {issues.map((issue, i) => (
                  <li key={`${issue.cell}-${i}`}>
                    <button
                      type="button"
                      className="button"
                      aria-pressed={active === issue}
                      onClick={() => onLocate(issue)}
                    >
                      <strong>
                        {issue.kind}
                        {issue.pt !== undefined ? ` · ${issue.pt} pt` : ''}
                      </strong>
                      <span>{issue.text}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          ) : (
            <p>未检测到低于目标字号或彼此遮挡的元素。</p>
          )}
          {report.small.length > 0 && <p>若整图仍偏小，可增加插图宽度，或按加工层级、实体属性分图导出。</p>}
        </>
      )}
    </section>
  )
}

export function PaperExportImage({ url, page, issue }: { url: string; page: ExportBox; issue?: PaperIssue }) {
  const spot = issue?.box
  const width = spot ? Math.min(page.width, Math.max(180, spot.width + 76)) : page.width
  const height = spot ? Math.min(page.height, Math.max(140, spot.height + 72)) : page.height
  const x = spot
    ? Math.max(page.x, Math.min(page.x + page.width - width, spot.x + (spot.width - width) / 2))
    : page.x
  const y = spot
    ? Math.max(page.y, Math.min(page.y + page.height - height, spot.y + (spot.height - height) / 2))
    : page.y
  return (
    <svg
      className="paper-export-image"
      role="img"
      aria-label={issue ? `局部预览 ${issue.kind} ${issue.text}` : '报告插图预览'}
      viewBox={`${x} ${y} ${width} ${height}`}
    >
      <image href={url} x={page.x} y={page.y} width={page.width} height={page.height} />
      {spot && (
        <rect
          x={spot.x - 4}
          y={spot.y - 4}
          width={spot.width + 8}
          height={spot.height + 8}
          fill="none"
          stroke="#376bbb"
          strokeWidth="2"
          vectorEffect="non-scaling-stroke"
        />
      )}
    </svg>
  )
}
