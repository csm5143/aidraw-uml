import { X } from 'lucide-react'
import type { RefObject } from 'react'
import type { EditorEngine } from '../core/editor'
import type { InkStyle } from '../core/freehand'
import { INK_WIDTH_LIMIT, type DiagramNode } from '../core/model'
import { defaultStyle } from '../core/geometry'
import { ColorField } from './ColorField'
import { NumberField } from './Fields'

const defaultInk = defaultStyle().stroke

export function FreehandTools({
  panelRef,
  open,
  engine,
  style,
  onChange,
  onClose,
}: {
  panelRef: RefObject<HTMLElement | null>
  open: boolean
  engine: EditorEngine
  style: InkStyle
  onChange: (style: InkStyle) => void
  onClose: () => void
}) {
  return (
    <section
      ref={panelRef}
      className="ink-toolbar-panel"
      id="ink-toolbar-panel"
      aria-label="自由绘图设置"
      data-menu-open={open}
      inert={!open}
    >
      <header>
        <strong>自由绘图</strong>
        <button
          type="button"
          className="tool"
          aria-label="结束绘图"
          title="结束绘图（Esc）"
          onClick={onClose}
        >
          <X size={15} aria-hidden="true" />
        </button>
      </header>
      <div className="ink-toolbar-controls">
        <div className="ink-width-row">
          <label htmlFor="ink-width">粗细</label>
          <span aria-hidden="true">{style.width} px</span>
        </div>
        <input
          id="ink-width"
          type="range"
          min={1}
          max={INK_WIDTH_LIMIT}
          step={0.5}
          value={style.width}
          onChange={(event) => onChange({ ...style, width: Number(event.target.value) })}
        />
        <div className="ink-color-row">
          <ColorField
            engine={engine}
            label="笔刷颜色"
            value={style.color ?? defaultInk}
            onChange={(color) => onChange({ ...style, color })}
          />
          <button
            type="button"
            className="button quiet"
            aria-pressed={!style.color}
            onClick={() => onChange({ ...style, color: undefined })}
          >
            自动
          </button>
        </div>
        <label className="ink-pressure">
          <input
            type="checkbox"
            checked={style.brush}
            onChange={(event) => onChange({ ...style, brush: event.target.checked })}
          />
          压感笔刷
        </label>
      </div>
    </section>
  )
}

export function FreehandProperties({ node, engine }: { node: DiagramNode; engine: EditorEngine }) {
  const setInkColor = (color?: string) =>
    engine.updateNode(
      node.id,
      {
        style: { ...node.style, stroke: color ?? defaultInk },
        ink: { ...node.ink!, autoColor: color === undefined },
      },
      '修改笔迹颜色',
    )
  return (
    <section className="property-section">
      <h4>自由笔迹</h4>
      <div className="ink-color-row">
        <ColorField engine={engine} label="笔迹颜色" value={node.style.stroke} onChange={setInkColor} />
        <button
          type="button"
          className="button quiet"
          aria-pressed={node.ink?.autoColor}
          onClick={() => setInkColor()}
        >
          自动
        </button>
      </div>
      <NumberField
        engine={engine}
        label="笔迹粗细"
        value={node.style.strokeWidth ?? 3}
        min={1}
        max={INK_WIDTH_LIMIT}
        onChange={(width) =>
          engine.updateNode(node.id, { style: { ...node.style, strokeWidth: width } }, '修改笔迹粗细')
        }
      />
    </section>
  )
}
