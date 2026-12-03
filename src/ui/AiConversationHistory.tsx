import { useState, type ReactNode, type Ref } from 'react'
import { ArrowLeft, Check, Search } from 'lucide-react'
import type { AiConversationSummary } from '../persistence/ai-history'

const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const shortDate = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric' })
const yearDate = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' })

export function AiConversationHistory({
  history,
  activeId,
  loading,
  busy,
  error,
  searchRef,
  currentRules,
  onBack,
  onSelect,
}: {
  history: AiConversationSummary[]
  activeId: string
  loading: boolean
  busy: boolean
  error: string
  searchRef: Ref<HTMLInputElement>
  currentRules?: ReactNode
  onBack: () => void
  onSelect: (id: string) => void
}) {
  const [query, setQuery] = useState('')
  const search = query.trim().toLocaleLowerCase()
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const yesterday = new Date(today)
  yesterday.setDate(yesterday.getDate() - 1)
  const groups = [
    { title: '今天', since: today.getTime(), rows: [] as AiConversationSummary[] },
    { title: '昨天', since: yesterday.getTime(), rows: [] as AiConversationSummary[] },
    { title: '更早', since: -Infinity, rows: [] as AiConversationSummary[] },
  ]
  for (const chat of history) {
    if (!chat.title.toLocaleLowerCase().includes(search)) continue
    groups.find((group) => chat.updatedAt >= group.since)?.rows.push(chat)
  }
  const hasMatches = groups.some(({ rows }) => rows.length > 0)

  return (
    <>
      <header className="ai-history-header">
        <div className="ai-history-heading">
          <button className="tool" type="button" aria-label="返回聊天" title="返回聊天" onClick={onBack}>
            <ArrowLeft size={17} aria-hidden="true" />
          </button>
          <h3 id="ai-history-title">对话记录</h3>
        </div>
        <label className="ai-history-search">
          <Search size={15} aria-hidden="true" />
          <input
            id="ai-history-search"
            ref={searchRef}
            type="search"
            aria-label="搜索对话"
            placeholder="搜索对话…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      </header>
      {error && (
        <p className="generation-error ai-chat-error ai-history-error" role="alert">
          {error}
        </p>
      )}
      <div className="ai-history-list" aria-busy={loading}>
        {currentRules}
        {!hasMatches && (
          <p className="ai-history-status" role="status">
            {loading ? '正在读取…' : search ? '没有匹配的对话' : '暂无对话记录'}
          </p>
        )}
        {groups.map(({ title, since, rows }) =>
          rows.length ? (
            <section key={title} className="ai-history-group" aria-label={title}>
              <h4>{title}</h4>
              <ul>
                {rows.map((chat) => {
                  const current = chat.id === activeId
                  const time = new Date(chat.updatedAt)
                  const fullTime = `${yearDate.format(time)} ${clock.format(time)}`
                  const shortTime =
                    since >= yesterday.getTime()
                      ? clock.format(time)
                      : (time.getFullYear() === today.getFullYear() ? shortDate : yearDate).format(time)
                  return (
                    <li key={chat.id}>
                      <button
                        type="button"
                        className="button ai-history-row"
                        title={chat.title}
                        aria-current={current ? 'true' : undefined}
                        disabled={busy && !current}
                        onClick={() => onSelect(chat.id)}
                      >
                        <span className="ai-history-row-title">
                          {current && <Check size={14} aria-hidden="true" />}
                          <span>{chat.title}</span>
                        </span>
                        <time
                          dateTime={time.toISOString()}
                          title={fullTime}
                          aria-label={`最后更新 ${fullTime}`}
                        >
                          {shortTime}
                        </time>
                      </button>
                    </li>
                  )
                })}
              </ul>
            </section>
          ) : null,
        )}
      </div>
    </>
  )
}
