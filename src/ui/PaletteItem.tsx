import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'

type Preview = { anchor: HTMLButtonElement; name: string; icon: ReactNode; note?: string }
type PreviewControls = {
  show: (preview: Preview) => void
  hide: (anchor: HTMLButtonElement, crossingGap?: boolean) => void
}

const PreviewContext = createContext<PreviewControls | null>(null)
const SampleContext = createContext(false)

export function PaletteSampleGrid({ children }: { children: ReactNode }) {
  return (
    <SampleContext.Provider value={true}>
      <div className="palette-samples">{children}</div>
    </SampleContext.Provider>
  )
}

export function PalettePreviews({ children }: { children: ReactNode }) {
  const [preview, setPreview] = useState<Preview>()
  const card = useRef<HTMLDivElement>(null)
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const controls = useMemo<PreviewControls>(
    () => ({
      show(next) {
        clearTimeout(leaveTimer.current)
        setPreview(next)
      },
      hide(anchor, crossingGap) {
        clearTimeout(leaveTimer.current)
        const hide = () => setPreview((current) => current?.anchor === anchor ? undefined : current)
        if (crossingGap) leaveTimer.current = setTimeout(hide, 70)
        else hide()
      },
    }),
    [],
  )
  useLayoutEffect(() => () => clearTimeout(leaveTimer.current), [])
  useLayoutEffect(() => {
    const popup = card.current
    if (!preview || !popup) return
    const anchor = preview.anchor.getBoundingClientRect()
    const panel = preview.anchor.closest('.left-panel')?.getBoundingClientRect() ?? anchor
    const gap = 8
    const right = panel.right + gap
    const left = panel.left - popup.offsetWidth - gap
    const x = right + popup.offsetWidth <= innerWidth - gap || left < gap ? right : left
    const y = anchor.top + (anchor.height - popup.offsetHeight) / 2
    popup.style.left = Math.max(gap, Math.min(x, innerWidth - popup.offsetWidth - gap)) + 'px'
    popup.style.top = Math.max(gap, Math.min(y, innerHeight - popup.offsetHeight - gap)) + 'px'

    const close = () => controls.hide(preview.anchor)
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close()
    }
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    window.addEventListener('keydown', escape)
    return () => {
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
      window.removeEventListener('keydown', escape)
    }
  }, [controls, preview])

  return (
    <PreviewContext.Provider value={controls}>
      {children}
      {preview &&
        createPortal(
          <div className="palette-preview" ref={card} aria-hidden="true">
            <div className="palette-preview-icon">{preview.icon}</div>
            <div className="palette-preview-label">
              {preview.name}
              {preview.note && <small>{preview.note}</small>}
            </div>
          </div>,
          preview.anchor.closest('.workspace-root') ?? document.body,
        )}
    </PreviewContext.Provider>
  )
}

export function PaletteItem({
  name,
  note,
  children,
  className,
  onClick,
  onDragStart,
  ...button
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'name'> & {
  name: string
  note?: string
  children: ReactNode
}) {
  const preview = useContext(PreviewContext)
  if (useContext(SampleContext)) {
    return (
      <figure className="palette-sample">
        <div>{children}</div>
        <figcaption>{name}</figcaption>
      </figure>
    )
  }
  const show = (anchor: HTMLButtonElement) => preview?.show({ anchor, name, note, icon: children })
  return (
    <button
      {...button}
      type="button"
      className={className ? `palette-item ${className}` : 'palette-item'}
      aria-label={note ? `${name}，${note}` : name}
      onPointerEnter={(event) => {
        if (event.pointerType !== 'touch' && !event.buttons) show(event.currentTarget)
      }}
      onPointerLeave={(event) => preview?.hide(event.currentTarget, !event.buttons)}
      onPointerDown={(event) => {
        preview?.hide(event.currentTarget)
        button.onPointerDown?.(event)
      }}
      onFocus={(event) => {
        if (event.currentTarget.matches(':focus-visible')) show(event.currentTarget)
      }}
      onBlur={(event) => preview?.hide(event.currentTarget)}
      onClick={(event) => {
        preview?.hide(event.currentTarget)
        onClick?.(event)
      }}
      onDragStart={(event) => {
        preview?.hide(event.currentTarget)
        onDragStart?.(event)
      }}
    >
      {children}
    </button>
  )
}
