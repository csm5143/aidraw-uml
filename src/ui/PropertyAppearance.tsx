import { Bold, Italic } from 'lucide-react'
import type { EditorEngine } from '../core/editor'
import type { DiagramEdge, DiagramNode } from '../core/model'
import { defaultStyle } from '../core/geometry'
import { NumberField } from './Fields'
import { ColorField } from './ColorField'
import { LinePreview, patternOptions, VisualStylePicker } from './VisualStylePicker'

export type PropertyTab = 'style' | 'text' | 'arrange'
type EdgeAppearance = NonNullable<DiagramEdge['appearance']>
type Typography = Pick<EdgeAppearance, 'textColor' | 'fontSize' | 'bold' | 'italic'>
type Run = (fn: () => unknown) => void

const palettes = [
  ['默认', '#ffffff', '#535565'],
  ['蓝色', '#e8f1ff', '#29579b'],
  ['绿色', '#e8f6ed', '#2b6945'],
  ['琥珀色', '#fff3d7', '#88601a'],
  ['红色', '#fce9ea', '#973749'],
  ['灰色', '#e8e9ee', '#414354'],
  ['青色', '#e0f5f3', '#196d70'],
  ['橙色', '#ffecd9', '#9a4e23'],
  ['紫色', '#efe8fa', '#62478d'],
  ['玫瑰色', '#f8e6ef', '#943b68'],
  ['深蓝色', '#d7e2f7', '#263d68'],
  ['墨绿色', '#dcebe4', '#284e40'],
] as const

export function NodeAppearance({ node, engine, run }: { node: DiagramNode; engine: EditorEngine; run: Run }) {
  const { style } = node
  const hasFill = !['text', 'initial', 'stateInitial', 'fork', 'join', 'fragment', 'groupFrame'].includes(
    node.kind,
  )
  const canHideBorder =
    hasFill &&
    ![
      'actor',
      'class',
      'interface',
      'swimlaneGroup',
      'lifeline',
      'flowFinal',
      'activityFinal',
      'stateFinal',
    ].includes(node.kind)
  const update = (patch: Partial<DiagramNode['style']>) =>
    engine.updateNode(node.id, { style: { ...style, ...patch } }, '修改图形样式')
  return (
    <>
      {hasFill && (
        <section className="property-section">
          <h4>配色</h4>
          <div className="property-swatches">
            {palettes.map(([name, fill, stroke], index) => {
              const colors = index ? { fill, stroke } : defaultStyle()
              return (
                <button
                  type="button"
                  key={name}
                  title={name}
                  aria-label={name + '配色'}
                  aria-pressed={
                    style.fill === colors.fill &&
                    style.stroke === colors.stroke &&
                    style.fillVisible !== false &&
                    style.borderVisible !== false
                  }
                  onClick={() =>
                    run(() =>
                      update({
                        fill: colors.fill,
                        stroke: colors.stroke,
                        fillVisible: undefined,
                        borderVisible: undefined,
                      }),
                    )
                  }
                >
                  <span style={{ background: colors.fill, borderColor: colors.stroke }} />
                </button>
              )
            })}
          </div>
        </section>
      )}
      {hasFill && (
        <section className="property-section shape-paint-section">
          <label className="shape-style-switch">
            <input
              type="checkbox"
              checked={style.fillVisible !== false}
              onChange={(e) => run(() => update({ fillVisible: e.target.checked ? undefined : false }))}
            />
            填充
          </label>
          {style.fillVisible !== false && (
            <div className="color-field">
              <ColorField
                engine={engine}
                label="填充颜色"
                value={style.fill}
                onChange={(fill) => update({ fill })}
              />
            </div>
          )}
        </section>
      )}
      {node.kind !== 'text' && (
        <section className="property-section shape-paint-section">
          {canHideBorder ? (
            <label className="shape-style-switch">
              <input
                type="checkbox"
                checked={style.borderVisible !== false}
                onChange={(e) => run(() => update({ borderVisible: e.target.checked ? undefined : false }))}
              />
              边框
            </label>
          ) : (
            <h4>边框</h4>
          )}
          {style.borderVisible !== false && (
            <>
              <div className="color-field">
                <ColorField
                  engine={engine}
                  label="边框颜色"
                  value={style.stroke}
                  onChange={(stroke) => update({ stroke })}
                />
              </div>
              <VisualStylePicker
                label="边框线型"
                value={style.borderPattern ?? (node.kind === 'groupFrame' ? 'dashed' : 'solid')}
                options={patternOptions}
                preview={(pattern) => <LinePreview pattern={pattern} />}
                onChange={(borderPattern) => run(() => update({ borderPattern }))}
              />
              <NumberField
                engine={engine}
                label="边框粗细"
                min={0}
                max={12}
                value={
                  style.strokeWidth ??
                  (node.kind === 'boundary' ? 1.2 : ['actor', 'usecase'].includes(node.kind) ? 1.5 : 1.4)
                }
                onChange={(strokeWidth) => update({ strokeWidth })}
              />
            </>
          )}
        </section>
      )}
      <section className="property-section shape-paint-section">
        <NumberField
          engine={engine}
          label="不透明度 %"
          min={0}
          max={100}
          value={(style.opacity ?? 1) * 100}
          onChange={(opacity) => update({ opacity: opacity / 100 })}
        />
        <button className="button full" onClick={() => run(() => engine.resetStyle(node.id))}>
          恢复默认样式
        </button>
      </section>
    </>
  )
}

export function EdgeAppearance({ edge, engine, run }: { edge: DiagramEdge; engine: EditorEngine; run: Run }) {
  const appearance = edge.appearance ?? {}
  const update = (patch: EdgeAppearance) =>
    engine.updateEdge(edge.id, { appearance: { ...appearance, ...patch } }, '修改连线外观')
  return (
    <section className="property-section">
      <h4>线条外观</h4>
      <div className="property-swatches line-color-swatches">
        {palettes.map(([name, , stroke], index) => (
          <button
            key={name}
            type="button"
            title={name}
            aria-label={name + '线色'}
            aria-pressed={index ? appearance.stroke === stroke : appearance.stroke === undefined}
            onClick={() => run(() => update({ stroke: index ? stroke : undefined }))}
          >
            <span style={{ color: index ? stroke : 'var(--wb-drawing-line)' }} />
          </button>
        ))}
      </div>
      <div className="color-field">
        <ColorField
          engine={engine}
          label="线条颜色"
          value={appearance.stroke ?? '#454754'}
          onChange={(stroke) => update({ stroke })}
        />
      </div>
      <div className="field-grid">
        <NumberField
          engine={engine}
          label="线宽"
          min={0.5}
          max={12}
          value={appearance.strokeWidth ?? (edge.lineStyle ? 1.5 : 1.3)}
          onChange={(strokeWidth) => update({ strokeWidth })}
        />
        <NumberField
          engine={engine}
          label="不透明度 %"
          min={0}
          max={100}
          value={(appearance.opacity ?? 1) * 100}
          onChange={(opacity) => update({ opacity: opacity / 100 })}
        />
      </div>
      {!!edge.appearance && (
        <button
          className="button full"
          onClick={() => run(() => engine.updateEdge(edge.id, { appearance: undefined }, '恢复连线默认外观'))}
        >
          恢复默认外观
        </button>
      )}
    </section>
  )
}

export function TypographyFields({
  style,
  defaultColor,
  engine,
  update,
  maxSize = 48,
}: {
  style: Typography
  defaultColor: string
  engine: EditorEngine
  update: (patch: Typography) => void
  maxSize?: number
}) {
  return (
    <section className="property-section">
      <h4>文字样式</h4>
      <div className="property-type-tools">
        <button
          className="tool"
          type="button"
          aria-label="粗体"
          title="粗体"
          aria-pressed={!!style.bold}
          onClick={() => update({ bold: !style.bold })}
        >
          <Bold size={16} aria-hidden="true" />
        </button>
        <button
          className="tool"
          type="button"
          aria-label="斜体"
          title="斜体"
          aria-pressed={!!style.italic}
          onClick={() => update({ italic: !style.italic })}
        >
          <Italic size={16} aria-hidden="true" />
        </button>
        <NumberField
          engine={engine}
          label="字号"
          min={10}
          max={maxSize}
          value={style.fontSize ?? 12}
          onChange={(fontSize) => update({ fontSize })}
        />
      </div>
      <div className="color-field">
        <ColorField
          engine={engine}
          label="文字颜色"
          value={style.textColor ?? defaultColor}
          onChange={(textColor) => update({ textColor })}
        />
      </div>
    </section>
  )
}

export function EdgeTypography({ edge, engine, run }: { edge: DiagramEdge; engine: EditorEngine; run: Run }) {
  return (
    <TypographyFields
      style={edge.appearance ?? {}}
      defaultColor="#454754"
      engine={engine}
      update={(patch) =>
        run(() =>
          engine.updateEdge(edge.id, { appearance: { ...edge.appearance, ...patch } }, '修改连线文字样式'),
        )
      }
    />
  )
}

export function EdgeLabelPosition({ edge, engine }: { edge: DiagramEdge; engine: EditorEngine }) {
  return (
    <section className="property-section">
      <h4>文字位置</h4>
      <div className="field-grid">
        <NumberField
          engine={engine}
          label="沿线位置 %"
          min={0}
          max={100}
          value={edge.labelPosition.distance * 100}
          onChange={(distance) =>
            engine.updateEdge(edge.id, { labelPosition: { ...edge.labelPosition, distance: distance / 100 } })
          }
        />
        <NumberField
          engine={engine}
          label="文字偏移"
          min={-300}
          max={300}
          value={edge.labelPosition.offset}
          onChange={(offset) =>
            engine.updateEdge(edge.id, { labelPosition: { ...edge.labelPosition, offset } })
          }
        />
      </div>
    </section>
  )
}
