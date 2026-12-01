import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'

type Side = 'left' | 'right'
type Widths = Record<Side, number>
const storageKey = 'aidraw-sidebar-widths'
const defaults: Widths = { left: 218, right: 320 }
const minimum: Widths = { left: 190, right: 280 }
const maximum: Widths = { left: 400, right: 640 }
const minCanvasWidth = 400
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value))

function readWidths(): Widths {
  try {
    const stored = JSON.parse(localStorage.getItem(storageKey) ?? 'null')
    return {
      left: Number.isFinite(stored?.left) ? clamp(stored.left, minimum.left, maximum.left) : defaults.left,
      right: Number.isFinite(stored?.right)
        ? clamp(stored.right, minimum.right, maximum.right)
        : defaults.right,
    }
  } catch {
    return defaults
  }
}

export function useSidebarWidths(workspace: RefObject<HTMLDivElement | null>) {
  const [preferred, setPreferred] = useState(readWidths)
  const [workspaceWidth, setWorkspaceWidth] = useState(() => window.innerWidth)
  const [preview, setPreview] = useState<{ side: Side; width: number }>()
  useLayoutEffect(() => {
    const element = workspace.current
    if (!element) return
    const measure = () => setWorkspaceWidth(element.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [workspace])

  const available = workspaceWidth - minCanvasWidth
  // Give each open panel its own share so changing one width cannot move the other.
  const leftBudget = Math.floor(available * 0.42)
  const max: Widths = {
    left: clamp(leftBudget, minimum.left, maximum.left),
    right: clamp(available - leftBudget, minimum.right, maximum.right),
  }
  const current = (side: Side) =>
    clamp(preview?.side === side ? preview.width : preferred[side], minimum[side], max[side])
  const style = {
    '--sidebar-left-width': current('left') + 'px',
    '--sidebar-right-width': current('right') + 'px',
  } as CSSProperties
  return {
    style,
    handle: (side: Side) => ({
      side,
      width: current(side),
      max: max[side],
      onPreview: (width?: number) => setPreview(width === undefined ? undefined : { side, width }),
      onCommit: (width: number) => {
        const next = { ...preferred, [side]: clamp(width, minimum[side], max[side]) }
        setPreview(undefined)
        setPreferred(next)
        try {
          localStorage.setItem(storageKey, JSON.stringify(next))
        } catch {
          // Resizing still works when browser storage is unavailable.
        }
      },
    }),
  }
}

export function SidebarResizeHandle({
  side,
  width,
  max,
  onPreview,
  onCommit,
}: {
  side: Side
  width: number
  max: number
  onPreview: (width?: number) => void
  onCommit: (width: number) => void
}) {
  const drag = useRef<{ pointer: number; x: number; start: number }>(null)
  const [dragging, setDragging] = useState(false)
  const direction = side === 'left' ? 1 : -1
  const stopDragging = () => {
    drag.current = null
    setDragging(false)
    onPreview()
  }

  return (
    <div
      className={`sidebar-resize-handle sidebar-resize-${side}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={side === 'left' ? '调整图形库宽度' : '调整右侧栏宽度'}
      aria-controls={side === 'left' ? 'studio-library' : 'studio-inspector'}
      aria-valuemin={minimum[side]}
      aria-valuemax={max}
      aria-valuenow={width}
      aria-valuetext={width + ' 像素'}
      data-dragging={dragging || undefined}
      tabIndex={0}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary || drag.current) return
        event.preventDefault()
        event.currentTarget.focus({ preventScroll: true })
        event.currentTarget.setPointerCapture(event.pointerId)
        drag.current = { pointer: event.pointerId, x: event.clientX, start: width }
        setDragging(true)
      }}
      onPointerMove={(event) => {
        const start = drag.current
        if (start?.pointer === event.pointerId) onPreview(start.start + (event.clientX - start.x) * direction)
      }}
      onPointerUp={(event) => {
        const start = drag.current
        if (start?.pointer !== event.pointerId) return
        stopDragging()
        if (event.clientX !== start.x) onCommit(start.start + (event.clientX - start.x) * direction)
      }}
      onPointerCancel={(event) => {
        if (drag.current?.pointer === event.pointerId) stopDragging()
      }}
      onLostPointerCapture={(event) => {
        if (drag.current?.pointer === event.pointerId) stopDragging()
      }}
      onDoubleClick={() => onCommit(defaults[side])}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 32 : 8
        const values: Record<string, number> = {
          ArrowLeft: width - step * direction,
          ArrowRight: width + step * direction,
          Home: minimum[side],
          End: max,
        }
        if (drag.current || !Object.hasOwn(values, event.key)) return
        event.preventDefault()
        event.stopPropagation()
        onCommit(values[event.key])
      }}
    />
  )
}
