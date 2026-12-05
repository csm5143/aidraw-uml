import { Check, ChevronDown } from 'lucide-react'
import { useId, useRef, useState, type ReactNode } from 'react'
import type { DiagramEdge } from '../core/model'
import {
  endpointShapes,
  lineDash,
  lineEndpoints,
  strokePatterns,
  type LineEndpoint,
  type StrokePattern,
} from '../core/stroke'

type Option<T> = { value: T; label: string }

export function VisualStylePicker<T extends string>({
  label,
  value,
  options,
  onChange,
  preview,
  variant = 'field',
}: {
  label: string
  value: T
  options: readonly Option<T>[]
  onChange: (value: T) => void
  preview: (value: T) => ReactNode
  variant?: 'field' | 'toolbar'
}) {
  const id = useId()
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const selected = options.find((option) => option.value === value) ?? options[0]
  const close = () => {
    menu.current?.hidePopover()
    button.current?.focus({ preventScroll: true })
  }
  return (
    <div className={variant === 'toolbar' ? 'visual-style-toolbar' : 'visual-style-field'}>
      {variant === 'field' && <span>{label}</span>}
      <button
        type="button"
        className="visual-style-trigger"
        aria-label={label}
        aria-describedby={id + '-value'}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={id}
        popoverTarget={id}
        title={selected.label}
        ref={button}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
          event.preventDefault()
          event.stopPropagation()
          menu.current?.showPopover()
        }}
      >
        {preview(selected.value)}
        <span id={id + '-value'}>{selected.label}</span>
        <ChevronDown size={13} aria-hidden="true" />
      </button>
      <div
        id={id}
        popover="auto"
        className={variant === 'toolbar' ? 'visual-style-menu relation-menu' : 'visual-style-menu'}
        role="menu"
        aria-label={label}
        ref={menu}
        onBeforeToggle={(event) => { event.currentTarget.inert = event.newState !== 'open' }}
        onToggle={(event) => {
          setOpen(event.newState === 'open')
          if (event.newState !== 'open' || !button.current) return
          const popup = event.currentTarget
          const rect = button.current.getBoundingClientRect()
          const left = Math.max(8, Math.min(rect.left, innerWidth - popup.offsetWidth - 8))
          const bottom = rect.bottom + 5
          const above = bottom + popup.offsetHeight > innerHeight - 8 && rect.top > innerHeight - bottom
          popup.style.left = left + 'px'
          popup.style.top =
            Math.max(
              8,
              Math.min(
                above ? rect.top - popup.offsetHeight - 5 : bottom,
                innerHeight - popup.offsetHeight - 8,
              ),
            ) + 'px'
          const option =
            popup.querySelector<HTMLButtonElement>('[aria-checked="true"]') ?? popup.querySelector('button')
          option?.focus()
        }}
        onKeyDown={(event) => {
          event.stopPropagation()
          if (event.key === 'Escape') {
            event.preventDefault()
            close()
            return
          }
          if (event.key === 'Tab') {
            close()
            return
          }
          const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End']
          if (!keys.includes(event.key)) return
          event.preventDefault()
          const buttons = Array.from(event.currentTarget.querySelectorAll('button'))
          const current = buttons.indexOf(document.activeElement as HTMLButtonElement)
          const offset = event.key === 'ArrowDown' ? 1 : -1
          buttons[
            event.key === 'Home'
              ? 0
              : event.key === 'End'
                ? buttons.length - 1
                : (current + offset + buttons.length) % buttons.length
          ]?.focus()
        }}
      >
        {options.map((option) => (
          <button
            type="button"
            role="menuitemradio"
            aria-checked={option.value === value}
            tabIndex={-1}
            key={option.value}
            onClick={() => {
              close()
              onChange(option.value)
            }}
          >
            {preview(option.value)}
            <span>{option.label}</span>
            {option.value === value && <Check size={13} aria-hidden="true" />}
          </button>
        ))}
      </div>
    </div>
  )
}

const patternLabels: Record<StrokePattern, string> = {
  solid: '实线',
  dashed: '短虚线',
  longDash: '长虚线',
  dashDot: '点划线',
  dotted: '密点线',
  wideDots: '疏点线',
}
export const patternOptions = strokePatterns.map((value) => ({ value, label: patternLabels[value] }))

const endpointLabels: Record<LineEndpoint, string> = {
  none: '无',
  open: '开放箭头',
  solid: '实心箭头',
  hollowTriangle: '空心三角',
  diamond: '空心菱形',
  filledDiamond: '实心菱形',
  circle: '空心圆',
  filledCircle: '实心圆',
  square: '空心方块',
  bar: '端线',
}
export const endpointOptions = lineEndpoints.map((value) => ({ value, label: endpointLabels[value] }))

export const routeOptions: readonly Option<DiagramEdge['routing']>[] = [
  { value: 'straight', label: '直线' },
  { value: 'orthogonal', label: '直角折线' },
  { value: 'curve', label: '曲线' },
  { value: 'manual', label: '手动折线' },
]

export function LinePreview({
  pattern = 'solid',
  routing = 'straight',
  start = 'none',
  end = 'none',
}: {
  pattern?: StrokePattern
  routing?: DiagramEdge['routing']
  start?: LineEndpoint
  end?: LineEndpoint
}) {
  const path = {
    straight: 'M3 11H57',
    orthogonal: 'M3 17H29V5H57',
    curve: 'M3 17C25 17 34 5 57 5',
    manual: 'M3 17L22 5L37 15L57 5',
  }[routing]
  return (
    <svg
      className="style-line-preview"
      viewBox="0 0 60 22"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.45"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={path} strokeDasharray={lineDash(pattern)} />
      {routing === 'manual' && <path d="M20.5 3.5h3v3h-3z M35.5 13.5h3v3h-3z" fill="var(--wb-control)" />}
      {([start, end] as const).map((value, index) => {
        if (value === 'none') return null
        const { path, fill } = endpointShapes[value]
        const y = routing === 'straight' ? 11 : index ? 5 : 17
        return (
          <path
            key={index}
            d={path}
            transform={`translate(${index ? 57 : 3} ${y}) scale(${index ? -1 : 1} 1)`}
            fill={fill === 'stroke' ? 'currentColor' : fill === 'background' ? 'var(--wb-control)' : 'none'}
          />
        )
      })}
    </svg>
  )
}
