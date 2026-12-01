import { useEffect, useRef, useState } from 'react'
import { FLOW_EXAMPLE, FLOW_TEXT_LIMIT, parseActivityPaste } from '../generation/activity-paste'
import type { ActivityDraft } from '../generation/activity-spec'

type Parsed = NonNullable<ReturnType<typeof parseActivityPaste>['imported']>

export function ActivityPastePanel({
  text,
  title,
  replace,
  error,
  onText,
  onFill,
  onBack,
  canAct,
}: {
  text: string
  title: string
  replace: boolean
  error: string
  onText: (text: string) => void
  onFill: (draft: ActivityDraft, lines: Record<string, number>) => void
  onBack: () => void
  canAct: () => boolean
}) {
  const [result, setResult] = useState<ReturnType<typeof parseActivityPaste>>()
  const input = useRef<HTMLTextAreaElement>(null)
  const review = useRef<HTMLDivElement>(null)
  useEffect(() => {
    input.current?.focus()
  }, [])
  useEffect(() => {
    if (result) review.current?.focus()
  }, [result])
  const update = (value: string) => {
    onText(value)
    setResult(undefined)
  }
  const focusLine = (line: number) => {
    const el = input.current
    if (!el) return
    el.focus()
    if (line < 1) return
    // textarea.value normalizes line endings, including pasted Windows text.
    const rows = el.value.split('\n')
    const start = rows.slice(0, line - 1).reduce((sum, row) => sum + row.length + 1, 0)
    el.setSelectionRange(start, start + (rows[line - 1]?.length ?? 0))
    const scroll = (el.scrollHeight * (line - 1)) / Math.max(1, rows.length)
    if (el.scrollHeight > el.clientHeight) el.scrollTop = Math.max(0, scroll - el.clientHeight / 3)
  }
  const adopt = (parsed: Parsed) => {
    if (canAct()) onFill(parsed.draft, parsed.lines)
  }
  return (
    <>
      <div className="generation-form activity-form activity-paste-form">
        <div className="activity-paste-heading">
          <label className="activity-field" htmlFor="activity-pasted-steps">
            带编号的流程清单
          </label>
          {!text && (
            <button
              type="button"
              className="button"
              onClick={() => {
                if (canAct()) {
                  update(FLOW_EXAMPLE)
                  input.current?.focus()
                }
              }}
            >
              填入报修示例
            </button>
          )}
        </div>
        <p id="activity-paste-hint">每步先写编号。写上「责任方：」可生成泳道；去向用步骤编号或「结束」。</p>
        <textarea
          id="activity-pasted-steps"
          rows={8}
          ref={input}
          value={text}
          aria-describedby="activity-paste-hint"
          aria-invalid={!!result?.errors}
          spellCheck={false}
          onChange={(e) => update(e.target.value)}
          placeholder="1. 学生：提交报修"
        />
        <details>
          <summary>查看完整格式示例</summary>
          <pre>{FLOW_EXAMPLE}</pre>
          <p>分支较长时，可写在判断下方。例如：</p>
          <pre>{'2. 系统：信息完整？\n   [完整] → 第 4 步\n   [不完整] → 第 3 步'}</pre>
        </details>
        {result && (
          <div
            className={result.errors ? 'activity-errors' : 'activity-paste-review'}
            ref={review}
            tabIndex={-1}
            role={result.errors ? 'alert' : undefined}
            aria-label={result.errors ? '清单问题' : '清单识别结果'}
          >
            {result.errors ? (
              <strong>请先修改清单</strong>
            ) : (
              <strong>
                {result.imported.draft.steps.length} 步 ·{' '}
                {result.imported.draft.steps.filter((s) => s.kind === 'decision').length} 个判断 ·{' '}
                {result.imported.draft.roles.length
                  ? result.imported.draft.roles.length + ' 个责任方'
                  : '普通活动图'}
              </strong>
            )}
            {!!(result.errors ?? result.imported.notes).length && (
              <ul>
                {(result.errors ?? result.imported.notes).map(({ line, message }, i) => (
                  <li key={i}>
                    <button type="button" onClick={() => focusLine(line)}>
                      {line > 0 ? '第 ' + line + ' 行：' : ''}
                      {message}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {result.imported && replace && <p>填入后将替换当前步骤和责任方，原图纸和名称不受影响。</p>}
          </div>
        )}
      </div>
      <footer className="generation-footer activity-footer">
        {error && (
          <p className="generation-error" role="alert">
            {error}
          </p>
        )}
        <div>
          <button type="button" className="button" onClick={onBack}>
            返回表单
          </button>
          {result?.imported ? (
            <button type="button" className="button primary" onClick={() => adopt(result.imported)}>
              {replace ? '替换表单内容' : '填入起稿表单'}
            </button>
          ) : (
            <button
              type="button"
              className="button primary"
              onClick={() => {
                if (canAct()) setResult(parseActivityPaste(text, title))
              }}
            >
              识别清单
            </button>
          )}
        </div>
        {text.length > FLOW_TEXT_LIMIT && !result && <p role="status">清单超过 6000 个字符，请缩短。</p>}
      </footer>
    </>
  )
}
