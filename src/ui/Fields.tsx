import { useEffect, useRef, useState, type RefObject } from 'react'
import type { EditorEngine } from '../core/editor'

type EditProps = {
  engine: EditorEngine
  value: string
  label: string
  apply: (text: string) => void
  onFinish?: () => void
}
function useDraft({ engine, value, apply, onFinish }: EditProps) {
  const [draft, setDraft] = useState(value),
    [error, setError] = useState('')
  const current = useRef(value),
    applyRef = useRef(apply),
    finishRef = useRef(onFinish),
    initial = useRef(value),
    composing = useRef(false),
    delayed = useRef(false)
  applyRef.current = apply
  finishRef.current = onFinish
  const edit = useRef({
    commit() {
      try {
        if (composing.current) throw new Error('请先完成输入法组词，再执行其他操作')
        applyRef.current(current.current)
        setError('')
        finishRef.current?.()
      } catch (e) {
        setError(e instanceof Error ? e.message : '输入无法保存')
        throw e
      }
    },
    cancel() {
      current.current = initial.current
      setDraft(initial.current)
      setError('')
      finishRef.current?.()
    },
  })
  useEffect(() => {
    if (engine.pendingEdit !== edit.current) {
      current.current = value
      initial.current = value
      setDraft(value)
    }
  }, [engine, value])
  const focus = () => {
    if (engine.pendingEdit && engine.pendingEdit !== edit.current) {
      try {
        engine.flushEdit()
      } catch {
        return
      }
    }
    initial.current = value
  }
  const change = (v: string) => {
    if (engine.pendingEdit && engine.pendingEdit !== edit.current) {
      try {
        engine.flushEdit()
      } catch {
        setError('请先修正或取消上一个输入框中的内容')
        return
      }
    }
    current.current = v
    setDraft(v)
    setError('')
    if (v === value && !composing.current) {
      if (engine.pendingEdit === edit.current) engine.pendingEdit = null
    } else engine.pendingEdit = edit.current
  }
  const blur = () => {
    if (composing.current) {
      delayed.current = true
      return
    }
    if (engine.pendingEdit === edit.current) {
      try {
        engine.flushEdit()
      } catch {
        /* Keep the field draft and its inline error. */
      }
    } else finishRef.current?.()
  }
  const key = (event: React.KeyboardEvent, multiline: boolean) => {
    if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'Escape') {
      event.preventDefault()
      if (engine.pendingEdit === edit.current) engine.cancelEdit()
      else edit.current.cancel()
      event.currentTarget instanceof HTMLElement && event.currentTarget.blur()
    }
    if (event.key === 'Enter' && !(multiline && event.shiftKey)) {
      event.preventDefault()
      blur()
      if (engine.pendingEdit !== edit.current) (event.currentTarget as HTMLElement).blur()
    }
  }
  const compositionStart = () => {
    if (engine.pendingEdit && engine.pendingEdit !== edit.current) {
      try {
        engine.flushEdit()
      } catch {
        setError('请先修正或取消上一个输入框中的内容')
        return
      }
    }
    composing.current = true
    engine.pendingEdit = edit.current
  }
  const compositionEnd = (text: string) => {
    composing.current = false
    change(text)
    if (delayed.current) {
      delayed.current = false
      // Some browsers dispatch the final input immediately after compositionend.
      queueMicrotask(blur)
    }
  }
  return { draft, error, focus, change, blur, key, compositionStart, compositionEnd }
}
export function NameField(
  props: EditProps & { nameRef?: RefObject<HTMLTextAreaElement | null>; rows?: number; maxLength?: number },
) {
  const d = useDraft(props)
  return (
    <>
      <textarea
        ref={props.nameRef}
        aria-label={props.label}
        aria-invalid={!!d.error}
        value={d.draft}
        maxLength={props.maxLength ?? 300}
        rows={props.rows ?? 2}
        onFocus={d.focus}
        onChange={(e) => d.change(e.target.value)}
        onBlur={d.blur}
        onKeyDown={(e) => d.key(e, props.rows !== 1)}
        onCompositionStart={d.compositionStart}
        onCompositionEnd={(event) => d.compositionEnd(event.currentTarget.value)}
      />
      {d.error && (
        <p className="field-warning" role="alert">
          {d.error}
        </p>
      )}
    </>
  )
}
export function NumberField({
  engine,
  label,
  value,
  onChange,
  min,
  max,
  disabled,
}: {
  engine: EditorEngine
  label: string
  value: number
  onChange: (n: number) => void
  min?: number
  max?: number
  disabled?: boolean
}) {
  const d = useDraft({
    engine,
    label,
    value: String(Number(value.toFixed(4))),
    apply(text) {
      const n = Number(text)
      if (!text.trim() || !Number.isFinite(n)) throw new Error('请输入有效数字')
      if ((min !== undefined && n < min) || (max !== undefined && n > max))
        throw new Error(`允许范围：${min ?? '不限'} ～ ${max ?? '不限'}`)
      onChange(n)
    },
  })
  return (
    <div>
      <label className="number-field">
        <span>{label}</span>
        <input
          type="number"
          aria-label={label}
          aria-invalid={!!d.error}
          value={d.draft}
          min={min}
          max={max}
          disabled={disabled}
          onFocus={d.focus}
          onChange={(e) => d.change(e.target.value)}
          onBlur={d.blur}
          onKeyDown={(e) => d.key(e, false)}
        />
      </label>
      {d.error && (
        <p role="alert" className="field-warning">
          {d.error}
        </p>
      )}
    </div>
  )
}
export function TitleField(props: EditProps) {
  const d = useDraft(props)
  return (
    <input
      aria-label={props.label}
      aria-invalid={!!d.error}
      value={d.draft}
      maxLength={100}
      onFocus={d.focus}
      onChange={(e) => d.change(e.target.value)}
      onBlur={d.blur}
      onKeyDown={(e) => d.key(e, false)}
      onCompositionStart={d.compositionStart}
      onCompositionEnd={(event) => d.compositionEnd(event.currentTarget.value)}
    />
  )
}
