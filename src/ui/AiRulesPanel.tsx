import { useState } from 'react'

export type RuleRow = {
  id: string
  text: string
  scope: string
  type: string
  source?: string
  confirmed?: boolean
}

export function AiRulesPanel({
  rows,
  needsRefresh,
  disabled,
  onChange,
}: {
  rows: RuleRow[]
  needsRefresh: boolean
  disabled: boolean
  onChange: (id: string, replacement?: string) => string | undefined
}) {
  const [editing, setEditing] = useState<{ id: string; text: string; removing?: boolean }>()
  const [error, setError] = useState('')
  const finish = () => {
    if (!editing || disabled) return
    const failure = onChange(editing.id, editing.removing ? undefined : editing.text.trim())
    setError(failure ?? '')
    if (!failure) setEditing(undefined)
  }
  return (
    <details className="ai-critique ai-rules-panel">
      <summary>
        规则与记忆 · {rows.length} 条{needsRefresh ? ' · 整理待重试' : ''}
      </summary>
      {needsRefresh && <p role="status">最近一次整理未完成，当前沿用上次保存的记忆。</p>}
      {!rows.length && <p>还没有记下的规则。可在对话中输入「补充课设规则：……」。</p>}
      <ul>
        {rows.map((row) => (
          <li key={row.id}>
            <p>
              <small>
                {row.scope} · {row.type}
                {row.confirmed ? ' · 已确认' : ''}
              </small>
            </p>
            <p>{row.text}</p>
            {row.source && <blockquote>{row.source}</blockquote>}
            {editing?.id === row.id ? (
              <>
                {editing.removing ? (
                  <p>从后续对话中撤回这条规则。原消息和已保存的图纸仍可查看。</p>
                ) : (
                  <textarea
                    aria-label="纠正规则"
                    value={editing.text}
                    maxLength={row.id.startsWith('rule:') ? 1000 : 180}
                    onChange={(event) => setEditing({ ...editing, text: event.target.value })}
                  />
                )}
                <div className="ai-critique-actions">
                  <button
                    type="button"
                    className="button"
                    disabled={disabled || (!editing.removing && !editing.text.trim())}
                    onClick={finish}
                  >
                    {editing.removing ? '确认撤回' : '保存纠正'}
                  </button>
                  <button
                    type="button"
                    className="button"
                    onClick={() => {
                      setEditing(undefined)
                      setError('')
                    }}
                  >
                    取消
                  </button>
                </div>
                {error && <p role="alert">{error}</p>}
              </>
            ) : (
              <div className="ai-critique-actions">
                <button
                  type="button"
                  className="button"
                  disabled={disabled}
                  onClick={() => {
                    setEditing({ id: row.id, text: row.text })
                    setError('')
                  }}
                >
                  纠正
                </button>
                <button
                  type="button"
                  className="button"
                  disabled={disabled}
                  onClick={() => {
                    setEditing({ id: row.id, text: row.text, removing: true })
                    setError('')
                  }}
                >
                  撤回
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </details>
  )
}
