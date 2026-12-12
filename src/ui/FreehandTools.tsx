import { X } from 'lucide-react'
import type { RefObject } from 'react'
import type { EditorEngine } from '../core/editor'
import { inkNodePoints, inkPath, makeInkNode, type InkStyle } from '../core/freehand'
import { brushLimit, type BrushKind } from '../core/vector-brush'
import { INK_WIDTH_LIMIT, type DiagramNode } from '../core/model'
import { defaultStyle } from '../core/geometry'
import { ColorField } from './ColorField'
import { NumberField } from './Fields'
import { PathEffects } from './PathEffects'

const defaultInk = defaultStyle().stroke
const choices: { kind?: BrushKind; title: string; width: number; hint: string }[] = [
  { title: '原笔', width: 3, hint: '保留自然笔迹，适合随手标记' },
  { kind: 'spline', title: '平滑', width: 5, hint: '沿轨迹绘制平滑、圆头的曲线' },
  { kind: 'taper', title: '收锋', width: 12, hint: '从粗到细，沿发丝或睫毛方向拖动' },
  { kind: 'ribbon', title: '丝带', width: 26, hint: '沿拖动方向绘制两端平切的带状曲面' },
  { kind: 'leaf', title: '叶片', width: 36, hint: '两端收尖，沿叶脉或发束方向拖动' },
  { kind: 'drop', title: '水滴', width: 32, hint: '从圆润的根部拖向尖端，可弯曲' },
  { kind: 'crescent', title: '月牙', width: 18, hint: '拖出两端，反向拖动可翻转月牙' },
]
const swatch = choices.map(({ kind, width }) =>
  inkPath(
    (kind === 'crescent'
      ? [
          [14, 3],
          [50, 3],
        ]
      : [
          [8, 17],
          [24, 9],
          [39, 11],
          [56, 6],
        ]
    ).map(([x, y]) => ({ x, y, pressure: 0.5 })),
    kind === 'crescent' ? 6 : kind ? Math.min(12, width) : 2.4,
    false,
    kind,
  ),
)

function BrushChoices({ style, onChange }: { style: InkStyle; onChange: (next: InkStyle) => void }) {
  return (
    <div className="ink-choices" role="group" aria-label="笔刷类型">
      {choices.map(({ kind, title, width, hint }, i) => (
        <button
          key={title}
          type="button"
          title={hint}
          aria-pressed={style.kind === kind}
          onClick={() => {
            if (style.kind !== kind) onChange({ ...style, kind, width })
          }}
        >
          <svg viewBox="0 0 64 24" aria-hidden="true">
            <path
              d={swatch[i].d}
              fill={kind ? 'currentColor' : 'none'}
              stroke={kind ? 'none' : 'currentColor'}
              strokeWidth="2.4"
              strokeLinecap="round"
            />
          </svg>
          {title}
        </button>
      ))}
    </div>
  )
}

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
        <BrushChoices style={style} onChange={onChange} />
        <div className="ink-hint">{choices.find((item) => item.kind === style.kind)?.hint}</div>
        <div className="ink-width-row">
          <label htmlFor="ink-width">粗细</label>
          <span aria-hidden="true">{style.width} px</span>
        </div>
        <input
          id="ink-width"
          type="range"
          min={1}
          max={style.kind ? brushLimit : INK_WIDTH_LIMIT}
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
  const ink = node.ink!
  const style: InkStyle = {
    width: ink.nib?.width ?? node.style.strokeWidth ?? 3,
    kind: ink.nib?.kind,
    brush: ink.brush,
    color: ink.autoColor ? undefined : node.style.stroke,
  }
  function changeBrush(next: InkStyle) {
    const points = inkNodePoints(node).map((p) => ({ ...p, x: p.x + node.x, y: p.y + node.y }))
    const updated = makeInkNode(points, next)
    const { x, y, width, height } = updated
    const ink = { ...updated.ink!, effects: node.ink?.effects }
    engine.updateNode(
      node.id,
      {
        ...(node.locked ? { ink: { ...ink!, points: node.ink!.points } } : { x, y, width, height, ink }),
        style: { ...node.style, strokeWidth: updated.style.strokeWidth },
      },
      '修改笔刷',
    )
  }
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
      <BrushChoices style={style} onChange={changeBrush} />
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
        value={style.width}
        min={1}
        max={style.kind ? brushLimit : INK_WIDTH_LIMIT}
        onChange={(width) => changeBrush({ ...style, width })}
      />
      <label className="ink-pressure">
        <input
          type="checkbox"
          checked={style.brush}
          onChange={(e) => changeBrush({ ...style, brush: e.target.checked })}
        />
        压感笔刷
      </label>
      <PathEffects node={node} engine={engine} />
    </section>
  )
}
