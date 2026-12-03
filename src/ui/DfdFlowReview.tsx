import { newId } from '../core/model'
import { DFD_LIMITS } from '../generation/dfd-draft'
import type { DfdFlowReview as Review } from '../generation/dfd-review'

const nodeKinds = { external: '外部实体', process: '加工', store: '数据存储' } as const

function flowText(review: Review, flow: Review['flows'][number]) {
  const name = (id: string) => review.nodes.find((node) => node.id === id)?.name || '待填写'
  return `${name(flow.source)} → ${name(flow.target)} · ${flow.name || '待命名'}`
}

function FlowEvidence({ flow }: { flow: Review['flows'][number] }) {
  if (!flow.evidence) return <small>用户补充</small>
  return (
    <blockquote>
      <small>
        {flow.evidence.name}
        {flow.edited ? ' · 本条已调整' : ''}
      </small>
      <p>{flow.evidence.quote}</p>
    </blockquote>
  )
}

export function DfdFlowReviewArchive({ review }: { review: Review }) {
  return (
    <details className="dfd-flow-review ai-warnings">
      <summary>已确认的清单 · {review.flows.length} 条流</summary>
      <ol>
        {review.flows.map((flow, i) => (
          <li key={i}>
            {flowText(review, flow)}
            <FlowEvidence flow={flow} />
          </li>
        ))}
      </ol>
      {review.questions.map(({ text, answer, evidence }, i) => (
        <p key={i}>
          {text} {answer} <small>（{evidence.name}）</small>
        </p>
      ))}
    </details>
  )
}

export function DfdFlowReview({
  review,
  onChange,
  onConfirm,
  onDiscard,
  disabled,
  error,
}: {
  review: Review
  onChange: (review: Review) => void
  onConfirm: () => void
  onDiscard: () => void
  disabled: boolean
  error: string
}) {
  const updateFlow = (
    index: number,
    patch: Partial<Pick<Review['flows'][number], 'source' | 'target' | 'name'>>,
  ) =>
    onChange({
      ...review,
      flows: review.flows.map((flow, i) => (i === index ? { ...flow, ...patch, edited: true } : flow)),
    })
  const updateNode = (id: string, patch: Partial<Review['nodes'][number]>) =>
    onChange({
      ...review,
      nodes: review.nodes.map((node) => (node.id === id ? { ...node, ...patch } : node)),
      flows: review.flows.map((flow) =>
        flow.source === id || flow.target === id ? { ...flow, edited: true } : flow,
      ),
    })
  const nodeOptions = () => (
    <>
      <option value="">请选择</option>
      {review.nodes.map(({ id, kind, name }) => (
        <option key={id} value={id}>
          {name || '待命名'}（{nodeKinds[kind]}）
        </option>
      ))}
    </>
  )
  return (
    <section className="ai-review dfd-flow-review" aria-label="数据流清单">
      <strong>数据流清单 · {review.flows.length} 条</strong>
      {!!review.questions.length && (
        <details className="ai-warnings" open>
          <summary>{review.questions.length} 个待确认问题</summary>
          <p>填写答复，并在下方增补或修改相应的数据流。</p>
          {review.questions.map(({ text, answer, evidence }, index) => (
            <label key={index}>
              <span>{text}</span>
              <small>
                {evidence.name} · 「{evidence.quote}」
              </small>
              <textarea
                aria-label={`第 ${index + 1} 个问题答复`}
                maxLength={400}
                value={answer}
                disabled={disabled}
                onChange={(event) =>
                  onChange({
                    ...review,
                    questions: review.questions.map((item, i) =>
                      i === index ? { ...item, answer: event.target.value } : item,
                    ),
                  })
                }
              />
            </label>
          ))}
        </details>
      )}
      <details className="ai-warnings">
        <summary>图名、层级和端点</summary>
        <label>
          图名{' '}
          <input
            aria-label="清单图名"
            maxLength={100}
            value={review.title}
            disabled={disabled}
            onChange={(event) => onChange({ ...review, title: event.target.value })}
          />
        </label>
        <label>
          层级{' '}
          <select
            aria-label="清单层级"
            value={review.level}
            disabled={disabled}
            onChange={(event) => onChange({ ...review, level: event.target.value as Review['level'] })}
          >
            <option value="context">顶层图</option>
            <option value="level1">首次分解图</option>
          </select>
        </label>
        {review.nodes.map((node, index) => (
          <div className="dfd-review-fields" key={node.id}>
            <label>
              端点 {index + 1}
              <input
                aria-label={`端点 ${index + 1} 名称`}
                maxLength={100}
                value={node.name}
                disabled={disabled}
                onChange={(event) => updateNode(node.id, { name: event.target.value })}
              />
            </label>
            <label>
              类型{' '}
              <select
                aria-label={`端点 ${index + 1} 类型`}
                value={node.kind}
                disabled={disabled}
                onChange={(event) =>
                  updateNode(node.id, { kind: event.target.value as typeof node.kind, number: undefined })
                }
              >
                {Object.entries(nodeKinds).map(([kind, caption]) => (
                  <option key={kind} value={kind}>
                    {caption}
                  </option>
                ))}
              </select>
            </label>
            {node.kind !== 'external' && (
              <label>
                编号
                <input
                  aria-label={`端点 ${index + 1} 编号`}
                  maxLength={16}
                  value={node.number ?? ''}
                  disabled={disabled}
                  onChange={(event) => updateNode(node.id, { number: event.target.value || undefined })}
                />
              </label>
            )}
            <button
              className="button"
              type="button"
              aria-label={`移除端点 ${index + 1}`}
              disabled={
                disabled || review.flows.some((flow) => flow.source === node.id || flow.target === node.id)
              }
              onClick={() => onChange({ ...review, nodes: review.nodes.filter(({ id }) => id !== node.id) })}
            >
              移除端点
            </button>
          </div>
        ))}
        <button
          className="button"
          type="button"
          disabled={disabled || review.nodes.length >= DFD_LIMITS.nodes}
          onClick={() =>
            onChange({ ...review, nodes: [...review.nodes, { id: newId(), kind: 'external', name: '' }] })
          }
        >
          新增端点
        </button>
      </details>
      <ol className="dfd-flow-rows">
        {review.flows.map((flow, index) => (
          <li key={index}>
            <details
              className="ai-warnings"
              open={!flow.source || !flow.target || !flow.name ? true : undefined}
            >
              <summary>{flowText(review, flow)}</summary>
              <FlowEvidence flow={flow} />
              <div className="dfd-review-fields">
                <label>
                  起点
                  <select
                    value={flow.source}
                    aria-label={`第 ${index + 1} 条流起点`}
                    disabled={disabled}
                    onChange={(event) => updateFlow(index, { source: event.target.value })}
                  >
                    {nodeOptions()}
                  </select>
                </label>
                <label>
                  终点
                  <select
                    value={flow.target}
                    aria-label={`第 ${index + 1} 条流终点`}
                    disabled={disabled}
                    onChange={(event) => updateFlow(index, { target: event.target.value })}
                  >
                    {nodeOptions()}
                  </select>
                </label>
                <label>
                  数据名称
                  <input
                    value={flow.name}
                    aria-label={`第 ${index + 1} 条流名称`}
                    maxLength={100}
                    disabled={disabled}
                    onChange={(event) => updateFlow(index, { name: event.target.value })}
                  />
                </label>
                <button
                  className="button"
                  type="button"
                  disabled={disabled}
                  aria-label={`移除第 ${index + 1} 条数据流`}
                  onClick={() => onChange({ ...review, flows: review.flows.filter((_, i) => i !== index) })}
                >
                  移除数据流
                </button>
              </div>
            </details>
          </li>
        ))}
      </ol>
      {!!error && (
        <p className="generation-error" role="alert">
          {error}
        </p>
      )}
      <div className="ai-actions">
        <button
          className="button"
          type="button"
          disabled={disabled || review.flows.length >= DFD_LIMITS.flows}
          onClick={() =>
            onChange({
              ...review,
              flows: [...review.flows, { source: '', target: '', name: '', edited: true }],
            })
          }
        >
          新增数据流
        </button>
        <button className="button" type="button" disabled={disabled} onClick={onDiscard}>
          放弃清单
        </button>
        <button className="button primary" type="button" disabled={disabled} onClick={onConfirm}>
          确认清单并预览
        </button>
      </div>
    </section>
  )
}
