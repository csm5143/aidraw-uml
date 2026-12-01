import { ChevronDown } from 'lucide-react'
import type { DragEvent } from 'react'
import type { EditorEngine } from '../core/editor'
import {
  freeLinePresets,
  type FreeLinePreset,
  type FreeLineStyle,
  type PaletteLine,
} from '../core/free-lines'
import { relationNames, type DiagramEdge } from '../core/model'
import { NameField, NumberField } from './Fields'
import { EdgeAppearance, EdgeLabelPosition, EdgeTypography, type PropertyTab } from './PropertyAppearance'
import { PaletteItem } from './PaletteItem'

import {
  VisualStylePicker,
  LinePreview,
  patternOptions,
  endpointOptions,
  routeOptions,
} from './VisualStylePicker'

export const lineDragType = 'application/aidraw-free-line'
export function startLineDrag(event: DragEvent<HTMLButtonElement>, line: PaletteLine) {
  event.dataTransfer.setData(lineDragType, typeof line === 'string' ? line : line.name)
  event.dataTransfer.effectAllowed = 'copy'
  const transparent = document.createElement('canvas')
  transparent.width = transparent.height = 1
  event.dataTransfer.setDragImage(transparent, 0, 0)
}

export function FreeLinePalette({
  search,
  onAdd,
  onDrag,
}: {
  search: string
  onAdd: (preset: FreeLinePreset) => void
  onDrag: (preset: FreeLinePreset | null) => void
}) {
  const presets = freeLinePresets.filter((preset) => `自由线条 ${preset.name}`.includes(search))
  if (!presets.length) return null
  return (
    <details className="palette-group free-line-library" open>
      <summary className="palette-group-toggle">
        <ChevronDown size={14} aria-hidden="true" />
        自由线条
      </summary>
      <div className="palette-grid palette-group-content">
        {presets.map((preset) => (
          <PaletteItem
            key={preset.name}
            name={preset.name}
            draggable
            onClick={() => onAdd(preset)}
            onDragStart={(event) => {
              startLineDrag(event, preset)
              onDrag(preset)
            }}
            onDragEnd={() => onDrag(null)}
          >
            <LinePreview
              pattern={preset.style.pattern}
              routing={preset.routing}
              start={preset.style.start}
              end={preset.style.end}
            />
          </PaletteItem>
        ))}
      </div>
    </details>
  )
}

export function FreeLineProperties({
  edge,
  engine,
  run,
  setRouting,
  tab,
}: {
  edge: DiagramEdge
  engine: EditorEngine
  run: (fn: () => unknown) => void
  setRouting: (routing: DiagramEdge['routing']) => void
  tab: PropertyTab
}) {
  const style = edge.lineStyle
  const update = (patch: Partial<FreeLineStyle>) => {
    if (style) run(() => engine.updateEdge(edge.id, { lineStyle: { ...style, ...patch } }, '修改自由线样式'))
  }
  return (
    <>
      {edge.pendingRelation && (
        <div className="property-section">
          <h4>{relationNames[edge.pendingRelation]} · 待连接</h4>
        </div>
      )}
      {tab === 'text' && (
        <>
          <section className="property-section">
            <h4>线条文字</h4>
            <NameField
              engine={engine}
              label="线条文字"
              value={edge.label ?? ''}
              apply={(label) => engine.updateEdge(edge.id, { label })}
            />
          </section>
          <EdgeTypography edge={edge} engine={engine} run={run} />
          <EdgeLabelPosition edge={edge} engine={engine} />
        </>
      )}
      {tab === 'arrange' && (
        <section className="property-section free-line-properties">
          <h4>路径与端点</h4>
          <p className="subtle">
            {edge.source ? '起点已连接' : '起点悬空'} · {edge.target ? '终点已连接' : '终点悬空'}
          </p>
          <VisualStylePicker
            label={edge.pendingRelation ? '关系路径' : '自由线路径'}
            value={edge.routing}
            options={
              edge.pendingRelation ? routeOptions.filter(({ value }) => value !== 'curve') : routeOptions
            }
            preview={(routing) => <LinePreview routing={routing} />}
            onChange={(routing) => run(() => setRouting(routing))}
          />
          {(['sourcePoint', 'targetPoint'] as const).map((key) => {
            const point = edge[key]
            if (!point) return null
            const end = key === 'sourcePoint' ? '起点' : '终点'
            return (
              <div key={key} className="field-grid">
                {(['x', 'y'] as const).map((axis) => (
                  <NumberField
                    key={axis}
                    engine={engine}
                    label={end + ' ' + axis.toUpperCase()}
                    value={point[axis]}
                    onChange={(value) =>
                      engine.updateEdge(edge.id, { [key]: { ...point, [axis]: value } }, '调整自由线端点')
                    }
                  />
                ))}
              </div>
            )
          })}
          <button className="button" onClick={() => run(() => engine.reverseEdge(edge.id))}>
            交换两端
          </button>
          <button className="button danger" onClick={() => run(() => engine.removeSelection())}>
            删除连线
          </button>
        </section>
      )}
      {tab === 'style' && (
        <>
          <EdgeAppearance edge={edge} engine={engine} run={run} />
          {style && (
            <section className="property-section free-line-properties">
              <h4>线型与箭头</h4>
              <VisualStylePicker
                label="自由线线型"
                value={style.pattern}
                options={patternOptions}
                preview={(pattern) => <LinePreview pattern={pattern} />}
                onChange={(pattern) => update({ pattern })}
              />
              <div className="field-grid visual-endpoints">
                {(['start', 'end'] as const).map((side) => (
                  <VisualStylePicker
                    key={side}
                    label={side === 'start' ? '起点样式' : '终点样式'}
                    value={style[side]}
                    options={endpointOptions}
                    preview={(endpoint) => <LinePreview {...{ [side]: endpoint }} />}
                    onChange={(endpoint) => update({ [side]: endpoint })}
                  />
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </>
  )
}
