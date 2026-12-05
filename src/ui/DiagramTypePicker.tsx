import { Check, LayoutGrid } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import type { UmlDiagramType } from '../core/model'
import { diagramDefinitions, umlDiagramTypes } from '../core/uml'
import { diagramFamilies } from '../core/palette-libraries'
const normalize = (value: string) => value.toLowerCase().replace(/[\s_-]+/g, '')

export function matchingDiagramTypes(query: string) {
  const keyword = normalize(query)
  if (!keyword) return []
  return umlDiagramTypes.filter((type) =>
    [diagramDefinitions[type].name, type].some((name) => normalize(name).includes(keyword)),
  )
}

export function DiagramTypePicker({
  value,
  onChange,
}: {
  value: UmlDiagramType
  onChange: (type: UmlDiagramType) => void
}) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const popup = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const close = () => {
    popup.current?.hidePopover()
    trigger.current?.focus({ preventScroll: true })
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="diagram-type-trigger"
        popoverTarget={id}
        aria-label="切换图种"
        title="切换图种"
        aria-haspopup="dialog"
        aria-controls={id}
        aria-expanded={open}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown') return
          event.preventDefault()
          event.stopPropagation()
          popup.current?.showPopover()
        }}
      >
        <LayoutGrid size={15} aria-hidden="true" />
      </button>
      <div
        ref={popup}
        className="diagram-type-picker"
        id={id}
        popover="auto"
        role="dialog"
        aria-label="选择图种"
        onBeforeToggle={(event) => {
          event.currentTarget.inert = event.newState !== 'open'
          if (event.newState !== 'open' || !trigger.current) return
          const anchor = trigger.current.getBoundingClientRect()
          const panel = trigger.current.closest('.left-panel')?.getBoundingClientRect() ?? anchor
          event.currentTarget.style.setProperty('--picker-left', panel.right + 8 + 'px')
          event.currentTarget.style.setProperty('--picker-top', anchor.top + 'px')
        }}
        onToggle={(event) => {
          const visible = event.newState === 'open'
          setOpen(visible)
          if (visible) event.currentTarget.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus()
        }}
        onBlur={(event) => {
          if (
            event.relatedTarget instanceof Node &&
            event.relatedTarget !== trigger.current &&
            !event.currentTarget.contains(event.relatedTarget)
          )
            event.currentTarget.hidePopover()
        }}
        onKeyDown={(event) => {
          event.stopPropagation()
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Escape') {
            event.preventDefault()
            close()
            return
          }
          if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
          event.preventDefault()
          const options = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button')]
          const index = options.findIndex((option) => option === event.target)
          const option =
            event.key === 'Home'
              ? options[0]
              : event.key === 'End'
                ? options.at(-1)
                : options[(index + options.length + (event.key === 'ArrowDown' ? 1 : -1)) % options.length]
          option?.focus()
        }}
      >
        <div className="diagram-type-families">
          {diagramFamilies.map(({ label, types }) => (
            <section key={label}>
              <h3>{label}</h3>
              {types.map((type) => (
                <button
                  key={type}
                  type="button"
                  aria-pressed={type === value}
                  onClick={() => {
                    onChange(type)
                    close()
                  }}
                >
                  {diagramDefinitions[type].name}
                  {type === value && <Check size={15} aria-hidden="true" />}
                </button>
              ))}
            </section>
          ))}
        </div>
      </div>
    </>
  )
}
