import { Layers, X } from 'lucide-react'
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  diagramFamilies,
  isStandardLibrary,
  standardIds,
  standardLibraries,
  type LibraryId,
} from '../core/palette-libraries'
import type { UmlDiagramType } from '../core/model'
import { diagramDefinitions } from '../core/uml'
import { PaletteSampleGrid } from './PaletteItem'
import { useDialogExit } from './useDialogExit'
import { useViewChange } from './change-feedback'
import './shape-libraries.css'

export function ShapeLibraryDialog({
  selection,
  current,
  preview,
  onApply,
  onClose,
}: {
  selection: LibraryId[]
  current: UmlDiagramType
  preview: (id: LibraryId) => ReactNode
  onApply: (selection: LibraryId[]) => void
  onClose: () => void
}) {
  const title = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const { closing, dismiss } = useDialogExit(dialog)
  const close = () => dismiss(onClose)
  const [draft, setDraft] = useState(selection)
  const [view, setView] = useState<LibraryId>('general')
  useViewChange(dialog, view, '.shape-library-preview')
  const nameOf = (id: LibraryId) =>
    id === 'current'
      ? '跟随当前图种'
      : isStandardLibrary(id)
        ? standardLibraries[id].name
        : diagramDefinitions[id].name
  const sections: { label: string; types: LibraryId[] }[] = [
    { label: '标准', types: ['current', ...standardIds] },
    ...diagramFamilies,
  ]
  useLayoutEffect(() => {
    const element = dialog.current!
    element.showModal()
    element.querySelector<HTMLButtonElement>('button[aria-pressed="true"]')?.focus()
    return () => element.close()
  }, [])
  return (
    <dialog
      ref={dialog}
      className="shape-library-dialog"
      data-dialog-phase={closing ? 'closing' : 'open'}
      inert={closing}
      aria-labelledby={title}
      onKeyDown={(event) => event.stopPropagation()}
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
    >
      <header>
        <Layers size={18} aria-hidden="true" />
        <h2 id={title}>更多图形</h2>
        <button type="button" className="tool" aria-label="关闭更多图形" onClick={close}>
          <X size={17} />
        </button>
      </header>
      <div className="shape-library-browser">
        <nav aria-label="可选图形库">
          {sections.map(({ label, types }) => (
            <section key={label} aria-label={label}>
              <h3>{label}</h3>
              {types.map((id) => (
                <div key={id} className="library-choice" data-previewing={id === view || undefined}>
                  <input
                    type="checkbox"
                    checked={draft.includes(id)}
                    aria-label={nameOf(id)}
                    onChange={(event) => {
                      const checked = event.target.checked
                      setView(id)
                      setDraft((old) => (checked ? [...old, id] : old.filter((item) => item !== id)))
                    }}
                  />
                  <button type="button" aria-pressed={id === view} onClick={() => setView(id)}>
                    {nameOf(id)}
                  </button>
                </div>
              ))}
            </section>
          ))}
        </nav>
        <section className="shape-library-preview" aria-label="图形预览" key={view}>
          <h3>{view === 'current' ? diagramDefinitions[current].name : nameOf(view)}</h3>
          {view === 'current' && <p>随当前图种切换，也可以在侧栏中手动切换图种。</p>}
          <PaletteSampleGrid>{preview(view)}</PaletteSampleGrid>
        </section>
      </div>
      <footer>
        <span>已选 {draft.length} 个图形库</span>
        <button type="button" className="button" onClick={close}>
          取消
        </button>
        <button type="button" className="button primary" onClick={() => dismiss(() => onApply(draft))}>
          应用
        </button>
      </footer>
    </dialog>
  )
}
