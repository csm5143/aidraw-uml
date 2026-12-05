import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { compileClass } from '../generation/class-compile'
import type { Candidate } from '../generation/compile'
import { classSample } from '../generation/class-sample'
import { compileSequence } from '../generation/sequence-compile'
import { sequenceSample } from '../generation/sequence-sample'
import { compileState } from '../generation/state-compile'
import { stateSample } from '../generation/state-sample'
import {
  readDraftJson,
  type StructuredDraftForm,
  type StructuredDraftKind,
} from '../generation/structured-draft'
import { CreatedDocumentError } from '../workspace/session'
import { GenerationPreview } from './GenerationPreview'
import { useViewChange } from './change-feedback'
import { useDialogExit } from './useDialogExit'

const drafts = {
  class: {
    name: '类图',
    description: '粘贴结构清单，自动排列类、接口和关系。',
    sample: classSample,
    compile: compileClass,
  },
  sequence: {
    name: '时序图',
    description: '粘贴交互清单，自动排列生命线、消息和片段。',
    sample: sequenceSample,
    compile: compileSequence,
  },
  state: {
    name: '状态图',
    description: '粘贴生命周期清单，自动排列状态、转移和条件。',
    sample: stateSample,
    compile: compileState,
  },
}

export function StructuredDraftDialog({
  kind,
  form,
  onChange,
  onClose,
  writable,
  onCreate,
  onOpenCreated,
}: {
  kind: StructuredDraftKind
  form: StructuredDraftForm
  onChange: (form: StructuredDraftForm) => void
  onClose: () => void
  writable: boolean
  onCreate: (candidate: Candidate) => Promise<void>
  onOpenCreated: (id: string) => Promise<void>
}) {
  const root = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const composing = useRef(false)
  const saving = useRef(false)
  const [candidate, setCandidate] = useState<Candidate>()
  const [error, setError] = useState('')
  const [previewError, setPreviewError] = useState('')
  const [busy, setBusy] = useState(false)
  const { text, createdId } = form
  const { closing, dismiss } = useDialogExit(root)
  const close = () => dismiss(onClose)
  useViewChange(
    root,
    createdId ? 'created' : candidate ? 'preview' : 'edit',
    '.activity-created, .generation-review, .generation-form',
  )
  const { name, description, sample, compile } = drafts[kind]
  useEffect(() => {
    const prior = document.activeElement as HTMLElement | null
    return () => {
      if (prior?.isConnected && prior !== document.body) prior.focus()
      else document.querySelector<HTMLElement>('[data-structured-return]')?.focus()
    }
  }, [])
  useEffect(() => {
    if (candidate || createdId) heading.current?.focus()
    else input.current?.focus()
  }, [candidate, createdId])

  const preview = () => {
    if (composing.current) return
    try {
      setError('')
      setPreviewError('')
      setCandidate(compile(readDraftJson(text, name)))
    } catch (e) {
      setError(e instanceof Error ? e.message : `无法预览${name}。`)
      input.current?.focus()
    }
  }
  const save = async () => {
    if (saving.current || !writable || previewError || (!candidate && !createdId)) return
    saving.current = true
    setBusy(true)
    setError('')
    try {
      if (createdId) await onOpenCreated(createdId)
      else if (candidate) await onCreate(candidate)
      close()
    } catch (e) {
      if (e instanceof CreatedDocumentError) onChange({ ...form, createdId: e.createdId })
      else setError(e instanceof Error ? e.message : '保存失败，请再试一次。')
    } finally {
      saving.current = false
      setBusy(false)
    }
  }
  return (
    <div className="modal-backdrop generation-backdrop" data-dialog-scrim={closing ? 'closing' : 'open'}>
      <div
        ref={root}
        className="generation-dialog activity-dialog structured-draft-dialog"
        data-dialog-phase={closing ? 'closing' : 'open'}
        inert={closing}
        role="dialog"
        aria-modal="true"
        aria-labelledby="structured-draft-title"
        onCompositionStart={() => {
          composing.current = true
        }}
        onCompositionEnd={() => {
          composing.current = false
        }}
        onKeyDown={(event) => {
          event.stopPropagation()
          if (event.nativeEvent.isComposing || event.keyCode === 229 || composing.current) return
          if (event.key === 'Escape' && !busy) close()
          if (event.key !== 'Tab') return
          const tabStops = Array.from(
            root.current!.querySelectorAll<HTMLElement>('button:not(:disabled), textarea:not(:disabled)'),
          ).filter((el) => el.getClientRects().length)
          const index = tabStops.indexOf(document.activeElement as HTMLElement)
          if (event.shiftKey ? index <= 0 : index < 0 || index === tabStops.length - 1) {
            event.preventDefault()
            const target = event.shiftKey ? tabStops.at(-1) : tabStops[0]
            ;(target ?? heading.current)?.focus()
          }
        }}
      >
        <header className="generation-heading">
          <div>
            <h2 id="structured-draft-title">{name}起稿</h2>
            {!candidate && !createdId && <p>{description}</p>}
          </div>
          <button
            className="tool"
            type="button"
            disabled={busy}
            aria-label={`关闭${name}起稿`}
            onClick={close}
          >
            <X size={18} />
          </button>
        </header>
        {createdId ? (
          <div className="activity-created">
            <h3 ref={heading} tabIndex={-1}>
              新图已保存
            </h3>
            <p>可重试打开已保存的图纸，或稍后从图纸库打开。</p>
          </div>
        ) : candidate ? (
          <div className="generation-review activity-review">
            <GenerationPreview candidate={candidate} onError={setPreviewError} />
            <aside className="generation-summary">
              <h3 ref={heading} tabIndex={-1}>
                {candidate.document.title}
              </h3>
              <p>
                {kind === 'sequence'
                  ? `${candidate.document.nodes.filter((n) => n.kind === 'lifeline').length} 条生命线 · ${candidate.document.edges.length} 条消息 · ${candidate.document.nodes.filter((n) => n.kind === 'fragment').length} 个片段`
                  : kind === 'state'
                    ? `${candidate.document.nodes.filter((n) => n.kind === 'state').length} 个业务状态 · ${candidate.document.edges.length} 条转移`
                    : `${candidate.document.nodes.length} 个类与接口 · ${candidate.document.edges.length} 条关系`}
              </p>
              {candidate.warnings.length > 0 && (
                <ul>
                  {candidate.warnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              )}
            </aside>
          </div>
        ) : (
          <div className="generation-form">
            <div className="generation-quick">
              <button
                className="button"
                type="button"
                disabled={!!text.trim()}
                onClick={() => {
                  if (composing.current) return
                  onChange({ text: JSON.stringify(sample, null, 2) })
                  setError('')
                  input.current?.focus()
                }}
              >
                填入{name}示例
              </button>
            </div>
            <label className="generation-field">
              {name}结构（JSON）
              <textarea
                ref={input}
                rows={15}
                spellCheck={false}
                autoComplete="off"
                aria-invalid={!!error}
                value={text}
                onChange={(event) => {
                  onChange({ text: event.target.value })
                  setError('')
                }}
              />
            </label>
          </div>
        )}
        <footer className="generation-footer activity-footer">
          {error && (
            <p className="generation-error" role="alert">
              {error}
            </p>
          )}
          {!writable && (candidate || createdId) && (
            <p className="generation-error" role="status">
              当前窗口为只读。请在可写窗口保存图纸。
            </p>
          )}
          <div>
            {createdId ? (
              <button className="button" type="button" disabled={busy} onClick={close}>
                关闭
              </button>
            ) : candidate ? (
              <button
                className="button"
                type="button"
                disabled={busy}
                onClick={() => {
                  setError('')
                  setCandidate(undefined)
                }}
              >
                返回修改
              </button>
            ) : (
              <button className="button" type="button" onClick={close}>
                关闭
              </button>
            )}
            {candidate || createdId ? (
              <button
                className="button primary"
                type="button"
                disabled={busy || !writable || !!previewError}
                onClick={() => void save()}
              >
                {busy ? '正在处理…' : createdId ? '重试打开' : '保存为新图并打开'}
              </button>
            ) : (
              <button className="button primary" type="button" disabled={!text.trim()} onClick={preview}>
                预览{name}
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  )
}
