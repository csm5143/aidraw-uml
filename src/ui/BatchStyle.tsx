import { useState } from 'react'
import { EditorEngine } from '../core/editor'
import type { DiagramNode } from '../core/model'
export function BatchStyle({
  nodes,
  engine,
  run,
}: {
  nodes: DiagramNode[]
  engine: EditorEngine
  run: (fn: () => unknown) => void
}) {
  const [size, setSize] = useState(''),
    [fill, setFill] = useState('#ffffff'),
    [stroke, setStroke] = useState('#30323b')
  const same = (key: keyof DiagramNode['style']) =>
    new Set(nodes.map((n) => n.style[key])).size === 1 ? String(nodes[0]?.style[key] ?? '') : '多种样式'
  return (
    <section className="property-section">
      <h4>批量样式 · {nodes.length} 个图形</h4>
      <p className="subtle">只应用明确修改的字段；连线不在此范围内。</p>
      <label>
        当前字号：{same('fontSize')}
        <input
          aria-label="批量字号"
          type="number"
          min={10}
          max={48}
          value={size}
          onChange={(e) => setSize(e.target.value)}
        />
      </label>
      <button
        className="button"
        disabled={!size}
        onClick={() =>
          run(() => {
            const n = Number(size)
            if (!Number.isFinite(n) || n < 10 || n > 48) throw Error('字号应为 10～48')
            engine.updateSelectedStyle({ fontSize: n })
          })
        }
      >
        仅应用字号
      </button>
      <p className="subtle">
        填充：{same('fill')} · 描边：{same('stroke')}
      </p>
      <div className="batch-colors">
        <input
          type="color"
          aria-label="批量填充颜色"
          value={fill}
          onChange={(e) => setFill(e.target.value)}
        />
        <button className="button" onClick={() => run(() => engine.updateSelectedStyle({ fill }))}>
          仅应用填充
        </button>
        <input
          type="color"
          aria-label="批量描边颜色"
          value={stroke}
          onChange={(e) => setStroke(e.target.value)}
        />
        <button className="button" onClick={() => run(() => engine.updateSelectedStyle({ stroke }))}>
          仅应用描边
        </button>
      </div>
    </section>
  )
}
