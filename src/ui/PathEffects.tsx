import type { EditorEngine } from '../core/editor'
import type { DiagramNode } from '../core/model'
import { vectorEffects, type VectorEffects } from '../core/vector-effects'
import { ColorField } from './ColorField'
import { NumberField } from './Fields'

export function PathEffects({ node, engine }: { node: DiagramNode; engine: EditorEngine }) {
  const settings = node.vectorPath ?? node.ink!
  const fx = settings.effects ?? {}
  const { gradient, shade, pattern, bend } = fx
  const filled = node.vectorPath
    ? node.style.fillVisible !== false && node.vectorPath.fillOpacity > 0
    : !!(node.ink?.nib || node.ink?.brush)
  function set(next: VectorEffects) {
    const effects = Object.values(next).some(Boolean) ? vectorEffects.parse(next) : undefined
    engine.updateNode(
      node.id,
      node.vectorPath ? { vectorPath: { ...node.vectorPath, effects } } : { ink: { ...node.ink!, effects } },
      '调整路径效果',
    )
  }
  function change(key: keyof VectorEffects, index: number, value: number | string) {
    if (key === 'pattern' && index === 1 && !Number.isInteger(value)) throw Error('笔触数量必须为整数')
    const values = [...fx[key]!]
    values[index] = value
    set({ ...fx, [key]: values })
  }
  const field = (
    key: keyof VectorEffects,
    index: number,
    label: string,
    min: number,
    max: number,
    factor = 1,
  ) => (
    <NumberField
      engine={engine}
      label={label}
      min={min}
      max={max}
      value={+(Number(fx[key]![index]) * factor).toFixed(3)}
      onChange={(v) => change(key, index, v / factor)}
    />
  )
  const color = (key: keyof VectorEffects, index: number, label: string) => (
    <ColorField
      engine={engine}
      label={label}
      value={String(fx[key]![index])}
      onChange={(v) => change(key, index, v)}
    />
  )
  const toggle = (
    label: string,
    key: keyof VectorEffects,
    initial: NonNullable<VectorEffects[keyof VectorEffects]>,
  ) => (
    <label className="ink-pressure">
      <input
        type="checkbox"
        checked={!!fx[key]}
        onChange={(e) => set({ ...fx, [key]: e.target.checked ? initial : undefined })}
      />
      {label}
    </label>
  )
  const baseColor = node.ink?.autoColor
    ? 'var(--wb-drawing-line, #30323b)'
    : node.ink
      ? node.style.stroke
      : node.style.fill
  const colors =
    gradient &&
    baseColor +
      ',' +
      gradient[1] +
      Math.round(gradient[3] * 255)
        .toString(16)
        .padStart(2, '0')
  return (
    <div className="path-effects">
      <div className="fx-heading">
        <strong>路径效果</strong>
        <button type="button" disabled={!settings.effects} className="button quiet" onClick={() => set({})}>
          重置效果
        </button>
      </div>
      {filled && (
        <>
          <div className="fx-modes" role="group" aria-label="填色方式">
            {(['solid', 'linear', 'radial'] as const).map((kind, i) => (
              <button
                type="button"
                key={kind}
                className="button quiet"
                aria-pressed={(gradient?.[0] ?? 'solid') === kind}
                onClick={() =>
                  set({
                    ...fx,
                    gradient:
                      kind === 'solid'
                        ? undefined
                        : [kind, gradient?.[1] ?? '#6379CE', gradient?.[2] ?? 90, gradient?.[3] ?? 1],
                  })
                }
              >
                {['纯色', '线性', '径向'][i]}
              </button>
            ))}
          </div>
          {gradient && (
            <>
              <div
                className="fx-swatch"
                style={{
                  background:
                    gradient[0] === 'linear'
                      ? 'linear-gradient(' + (gradient[2] + 90) + 'deg,' + colors + ')'
                      : 'radial-gradient(circle,' + colors + ')',
                }}
              />
              {color('gradient', 1, '渐变终点色')}
              {gradient[0] === 'linear' && field('gradient', 2, '渐变角度 °', -360, 360)}
              {field('gradient', 3, '终点不透明度 %', 0, 100, 100)}
            </>
          )}
          {toggle('轮廓偏移光影', 'shade', ['#24213F', 4, 8, 0.35])}
          {shade && (
            <>
              {color('shade', 0, '光影颜色')}
              {field('shade', 1, '水平偏移', -48, 48)}
              {field('shade', 2, '垂直偏移', -48, 48)}
              {field('shade', 3, '光影不透明度 %', 0, 100, 100)}
            </>
          )}
        </>
      )}
      {toggle('沿路径排列笔触', 'pattern', ['#EBA759', 12, 12, 4])}
      {pattern && (
        <>
          {color('pattern', 0, '笔触颜色')}
          {field('pattern', 1, '笔触数量', 2, 64)}
          {field('pattern', 2, '笔触长度', 1, 40)}
          {field('pattern', 3, '笔触宽度', 0.5, 16)}
        </>
      )}
      {toggle('局部曲线调整', 'bend', [50, 10, 0, 8, 35])}
      {bend && (
        <>
          <small>在原轮廓上定位，正值向右、向下。</small>
          {field('bend', 0, '中心横坐标 %', 0, 100)}
          {field('bend', 1, '中心纵坐标 %', 0, 100)}
          {field('bend', 2, '水平位移', -48, 48)}
          {field('bend', 3, '垂直位移', -48, 48)}
          {field('bend', 4, '影响半径 %', 1, 100)}
        </>
      )}
    </div>
  )
}
