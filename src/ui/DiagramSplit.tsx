import type { DiagramSplitPlan } from '../generation/diagram-split'

export function DiagramSplit({
  plan,
  busy,
  onOpen,
}: {
  plan: DiagramSplitPlan
  busy: boolean
  onOpen: (item: DiagramSplitPlan['items'][number]) => void
}) {
  return (
    <section className="ai-critique" aria-label="拆图方案">
      <header>
        <strong>{plan.title}</strong>
        <span>拆图方案</span>
      </header>
      <p>
        {plan.type === 'er'
          ? '总图保留联系与基数，属性可各自成图。'
          : '按加工生成子图，预览会核对每条边界流的名称与方向。'}
      </p>
      <ol>
        {plan.items.map((item) => (
          <li key={item.id}>
            <p>
              <strong>{item.title}</strong> {item.count !== undefined && <small>{item.count} 项属性</small>}
            </p>
            {item.unavailable ? (
              <p>{item.unavailable}</p>
            ) : (
              <>
                {item.boundary && (
                  <details>
                    <summary>{item.boundary.flows.length} 条边界数据流</summary>
                    <ul>
                      {item.boundary.flows.map(({ entity, direction, name }, index) => (
                        <li key={index}>
                          {direction === 'in'
                            ? `${entity} → ${item.boundary!.system}`
                            : `${item.boundary!.system} → ${entity}`} · {name}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
                <button type="button" className="button" disabled={busy} onClick={() => onOpen(item)}>
                  {plan.type === 'er' ? '预览分图' : '生成子图'}
                </button>
              </>
            )}
          </li>
        ))}
      </ol>
    </section>
  )
}
