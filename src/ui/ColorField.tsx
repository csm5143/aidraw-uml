import { ChevronDown, Pipette } from 'lucide-react'
import {
  createContext,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  type SetStateAction,
} from 'react'
import { createPortal } from 'react-dom'
import type { EditorEngine } from '../core/editor'
import { useDisplayedMenu } from './useDisplayedMenu'

type Hsv = { hue: number; saturation: number; value: number }
type EyeDropper = new () => { open(options: { signal: AbortSignal }): Promise<{ sRGBHex: string }> }
const clamp = (value: number) => Math.max(0, Math.min(1, value))

function fromHex(hex: string, fallbackHue = 0): Hsv {
  const [r, g, b] = [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16) / 255)
  const value = Math.max(r, g, b)
  const difference = value - Math.min(r, g, b)
  const saturation = value ? difference / value : 0
  if (!difference) return { hue: fallbackHue, saturation, value }
  const sector =
    value === r ? (g - b) / difference : value === g ? 2 + (b - r) / difference : 4 + (r - g) / difference
  return { hue: (sector * 60 + 360) % 360, saturation, value }
}

function toHex({ hue, saturation, value }: Hsv) {
  const chroma = value * saturation
  const h = hue / 60
  const secondary = chroma * (1 - Math.abs((h % 2) - 1))
  const rgb = [
    [chroma, secondary, 0],
    [secondary, chroma, 0],
    [0, chroma, secondary],
    [0, secondary, chroma],
    [secondary, 0, chroma],
    [chroma, 0, secondary],
  ][Math.floor(h) % 6]
  return (
    '#' +
    rgb
      .map((c) =>
        Math.round((c + value - chroma) * 255)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  )
}

function normalizeHex(input: string) {
  const raw = input.trim().replace(/^#/, '')
  if (/^[a-f\d]{6}$/i.test(raw)) return '#' + raw.toLowerCase()
  if (/^[a-f\d]{3}$/i.test(raw)) return '#' + [...raw.toLowerCase()].map((char) => char.repeat(2)).join('')
}

type ColorFieldProps = {
  engine: EditorEngine
  label: string
  value: string
  onChange: (color: string) => void
}
type PickerTarget = ColorFieldProps & { id: string; button: HTMLButtonElement; host: Element }
const PickerContext = createContext<{
  active?: string
  setTarget: Dispatch<SetStateAction<PickerTarget | undefined>>
} | null>(null)

// Selecting another cell replaces its inspector. The picker can finish closing independently.
export function ColorPickerLayer({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<PickerTarget>()
  const panel = useRef<HTMLFormElement>(null)
  const displayed = useDisplayedMenu(target, panel)
  return (
    <PickerContext.Provider value={{ active: target?.id, setTarget }}>
      {children}
      {displayed &&
        createPortal(
          <ColorPicker
            key={displayed.id}
            target={displayed}
            open={!!target}
            panel={panel}
            setTarget={setTarget}
          />,
          displayed.host,
        )}
    </PickerContext.Provider>
  )
}

export function ColorField(props: ColorFieldProps) {
  const { label, value } = props
  const id = useId()
  const { active, setTarget } = useContext(PickerContext)!
  const open = active === id
  useLayoutEffect(() => {
    if (open) return () => setTarget((current) => (current?.id === id ? undefined : current))
  }, [id, open, setTarget])
  return (
    <div className="color-control">
      <span>{label}</span>
      <button
        type="button"
        className="color-trigger"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={({ currentTarget: button }) =>
          setTarget(
            open
              ? undefined
              : {
                  ...props,
                  id,
                  button,
                  host: button.closest('.workspace-root') ?? document.body,
                },
          )
        }
      >
        <span className="color-chip" aria-hidden="true" style={{ background: value }} />
        <span>{value.toUpperCase()}</span>
        <ChevronDown size={12} aria-hidden="true" />
      </button>
    </div>
  )
}

function ColorPicker({
  target,
  open,
  panel,
  setTarget,
}: {
  target: PickerTarget
  open: boolean
  panel: RefObject<HTMLFormElement | null>
  setTarget: Dispatch<SetStateAction<PickerTarget | undefined>>
}) {
  const { id, button, label, engine, value, onChange } = target
  const hexInput = useRef<HTMLInputElement>(null)
  const sampling = useRef<AbortController>(null)
  const screenPicker = (window as Window & { EyeDropper?: EyeDropper }).EyeDropper
  const [hex, setHex] = useState(value)
  const [hsv, setHsv] = useState(() => fromHex(value))
  const [error, setError] = useState('')
  const close = (restoreFocus: boolean) => {
    setTarget(undefined)
    if (restoreFocus && button.isConnected) button.focus({ preventScroll: true })
  }
  const setColor = (next: Hsv) => {
    setHsv(next)
    setHex(toHex(next))
    setError('')
  }
  useLayoutEffect(() => {
    if (!open || !panel.current) return
    setHex(value)
    setHsv(fromHex(value))
    setError('')
    const popup = panel.current
    const updatePosition = () => {
      const anchor = button.getBoundingClientRect()
      const scroller = button.closest('.properties-scroll')?.getBoundingClientRect()
      if (!anchor.height || (scroller && (anchor.bottom <= scroller.top || anchor.top >= scroller.bottom))) {
        setTarget(undefined)
        return
      }
      const { offsetWidth: width, offsetHeight: height } = popup
      const bottom = anchor.bottom + 6
      const above = bottom + height > window.innerHeight - 8 && anchor.top >= height + 14
      popup.style.left = Math.max(8, Math.min(anchor.right - width, window.innerWidth - width - 8)) + 'px'
      popup.style.top =
        Math.max(8, Math.min(above ? anchor.top - height - 6 : bottom, window.innerHeight - height - 8)) +
        'px'
      popup.dataset.side = above ? 'above' : 'below'
    }
    const dismissOutside = (event: Event) => {
      if (!event.composedPath().includes(button) && !event.composedPath().includes(popup))
        setTarget(undefined)
    }
    updatePosition()
    hexInput.current?.focus({ preventScroll: true })
    hexInput.current?.select()
    const observer = new ResizeObserver(updatePosition)
    observer.observe(popup)
    document.addEventListener('pointerdown', dismissOutside, true)
    document.addEventListener('focusin', dismissOutside, true)
    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', updatePosition, true)
    return () => {
      sampling.current?.abort()
      sampling.current = null
      observer.disconnect()
      document.removeEventListener('pointerdown', dismissOutside, true)
      document.removeEventListener('focusin', dismissOutside, true)
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', updatePosition, true)
    }
  }, [open, button, panel, setTarget, value])

  const moveShade = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    setColor({
      hue: hsv.hue,
      saturation: clamp((event.clientX - rect.left) / rect.width),
      value: clamp(1 - (event.clientY - rect.top) / rect.height),
    })
  }
  const sampleScreen = async () => {
    if (!screenPicker || sampling.current) return
    const controller = new AbortController()
    sampling.current = controller
    try {
      const { sRGBHex } = await new screenPicker().open({ signal: controller.signal })
      if (!controller.signal.aborted) setColor(fromHex(sRGBHex))
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError') && !controller.signal.aborted)
        setError('屏幕取色暂不可用，可以在面板内取色。')
    } finally {
      if (sampling.current === controller) sampling.current = null
    }
  }
  return (
    <form
      className="color-popover"
      data-menu-open={open}
      inert={!open}
      id={id}
      role="dialog"
      aria-label={label}
      ref={panel}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
        event.preventDefault()
        event.stopPropagation()
        close(true)
      }}
      onSubmit={(event) => {
        event.preventDefault()
        if (!open) return
        const color = normalizeHex(hex)
        if (!color) {
          setError('请输入 3 位或 6 位十六进制颜色。')
          hexInput.current?.focus({ preventScroll: true })
          return
        }
        try {
          engine.flushEdit()
          if (color !== value.toLowerCase()) onChange(color)
          close(true)
        } catch (e) {
          setError(e instanceof Error ? e.message : '颜色无法应用')
        }
      }}
    >
      <div
        className="color-shade"
        role="group"
        aria-label="饱和度与明度，可用方向键调整"
        tabIndex={0}
        style={{ backgroundColor: `hsl(${hsv.hue} 100% 50%)` }}
        onPointerDown={(event) => {
          if (event.button !== 0) return
          event.currentTarget.setPointerCapture(event.pointerId)
          moveShade(event)
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) moveShade(event)
        }}
        onKeyDown={(event) => {
          const step = event.shiftKey ? 0.1 : 0.02
          const saturation = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0
          const brightness = event.key === 'ArrowDown' ? -step : event.key === 'ArrowUp' ? step : 0
          if (!saturation && !brightness) return
          event.preventDefault()
          setColor({
            hue: hsv.hue,
            saturation: clamp(hsv.saturation + saturation),
            value: clamp(hsv.value + brightness),
          })
        }}
      >
        <span
          aria-hidden="true"
          style={{
            left: hsv.saturation * 100 + '%',
            top: (1 - hsv.value) * 100 + '%',
            background: toHex(hsv),
          }}
        />
      </div>
      <div className="color-hue-row">
        {screenPicker && (
          <button
            className="tool color-sample"
            type="button"
            title="屏幕取色"
            aria-label="屏幕取色"
            onClick={() => void sampleScreen()}
          >
            <Pipette size={15} aria-hidden="true" />
          </button>
        )}
        <span className="color-chip" aria-hidden="true" style={{ background: toHex(hsv) }} />
        <input
          type="range"
          aria-label="色相"
          min={0}
          max={359}
          value={hsv.hue}
          onChange={(event) => setColor({ ...hsv, hue: Number(event.currentTarget.value) })}
        />
      </div>
      <label className="color-hex-field">
        <span>HEX</span>
        <input
          ref={hexInput}
          aria-label="十六进制颜色"
          aria-invalid={!!error}
          value={hex}
          autoComplete="off"
          spellCheck={false}
          maxLength={7}
          onChange={(event) => {
            const text = event.currentTarget.value
            const color = normalizeHex(text)
            setHex(text)
            setError('')
            if (color) setHsv((current) => fromHex(color, current.hue))
          }}
        />
      </label>
      {error && (
        <p role="alert" className="field-warning">
          {error}
        </p>
      )}
      <div className="color-popover-actions">
        <button className="button quiet" type="button" onClick={() => close(true)}>
          取消
        </button>
        <button className="button primary" type="submit">
          应用
        </button>
      </div>
    </form>
  )
}
