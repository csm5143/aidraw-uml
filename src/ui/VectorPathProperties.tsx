import type { EditorEngine } from '../core/editor'
import type { DiagramNode } from '../core/model'
import { ColorField } from './ColorField'
import { NumberField } from './Fields'
import { PathEffects } from './PathEffects'

export function VectorPathProperties({ node, engine }: { node: DiagramNode; engine: EditorEngine }) {
  const path = node.vectorPath!
  const { style } = node
  const width = style.strokeWidth ?? path.strokeWidth
  const filled = style.fillVisible !== false && path.fillOpacity > 0
  const outlined = style.borderVisible !== false && path.strokeOpacity > 0 && width > 0
  function setFill(visible: boolean, fill = style.fill) {
    engine.updateNode(
      node.id,
      {
        style: { ...style, fill, fillVisible: visible },
        vectorPath: { ...path, fillOpacity: path.fillOpacity || 1 },
      },
      '修改路径填色',
    )
  }
  function setStroke(visible: boolean, stroke = style.stroke, strokeWidth = width || 1) {
    engine.updateNode(
      node.id,
      {
        style: { ...style, stroke, borderVisible: visible, strokeWidth: undefined },
        vectorPath: { ...path, strokeOpacity: path.strokeOpacity || 1, strokeWidth },
      },
      '修改路径描边',
    )
  }
  return (
    <section className="property-section">
      <h4>{node.label ? `${node.label} · 矢量路径` : '矢量路径'}</h4>
      <div className="ink-color-row">
        <ColorField
          engine={engine}
          label="路径填色"
          value={style.fill}
          onChange={(fill) => setFill(true, fill)}
        />
        <button
          className="button quiet"
          type="button"
          aria-label="显示填色"
          aria-pressed={filled}
          disabled={filled && !outlined}
          onClick={() => setFill(!filled)}
        >
          {filled ? '已开启' : '已关闭'}
        </button>
      </div>
      <div className="ink-color-row">
        <ColorField
          engine={engine}
          label="路径描边"
          value={style.stroke}
          onChange={(stroke) => setStroke(true, stroke)}
        />
        <button
          className="button quiet"
          type="button"
          aria-label="显示描边"
          aria-pressed={outlined}
          disabled={outlined && !filled}
          onClick={() => setStroke(!outlined)}
        >
          {outlined ? '已开启' : '已关闭'}
        </button>
      </div>
      <NumberField
        engine={engine}
        label="描边粗细"
        value={width}
        min={0.01}
        max={256}
        disabled={!outlined}
        onChange={(value) => setStroke(true, style.stroke, value)}
      />
      <PathEffects node={node} engine={engine} />
    </section>
  )
}
