import { ArrowDownToLine, ChevronDown, ImageIcon, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { Diagram } from '../core/model'
import { renderSvg, exportSvg, exportPng, requirePaths } from '../export/export'
import { selectionDocument } from '../export/selection'
import type { ExportPreferences } from '../persistence/preferences'
export function ExportDialog({
  snapshot,
  defaults,
  returnFocus,
  onClose,
}: {
  snapshot: { document: Diagram; paths: Record<string, string>; selection: string[] }
  defaults: ExportPreferences
  returnFocus: RefObject<HTMLButtonElement | null>
  onClose: () => void
}) {
  const [scope, setScope] = useState('all'),
    [format, setFormat] = useState<string>(defaults.format),
    [scale, setScale] = useState<number>(defaults.scale),
    [transparent, setTransparent] = useState(defaults.transparent),
    [includeInk, setIncludeInk] = useState(true),
    [url, setUrl] = useState(''),
    [result, setResult] = useState<{ text: string; error?: boolean } | null>(null),
    [busy, setBusy] = useState(false),
    [closing, setClosing] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const pressedBackdrop = useRef(false)
  const disabled = busy || closing
  const rendered = useMemo<{
    doc?: Diagram
    svg?: string
    width?: number
    height?: number
    empty?: string
    error: string
  }>(() => {
    try {
      const source =
        scope === 'all' ? snapshot.document : selectionDocument(snapshot.document, snapshot.selection)
      const doc = includeInk
        ? source
        : { ...source, nodes: source.nodes.filter((node) => node.kind !== 'freehand') }
      if (!doc.nodes.length && !doc.edges.length) {
        return {
          empty:
            scope === 'selection'
              ? '选区没有可导出的内容'
              : source.nodes.length
                ? '没有可导出的内容'
                : '画布为空',
          error: '',
        }
      }
      requirePaths(doc, snapshot.paths)
      return { doc, ...renderSvg(doc, snapshot.paths, { transparent }), error: '' }
    } catch (e) {
      return { error: e instanceof Error ? e.message : '导出预览失败' }
    }
  }, [snapshot, scope, transparent, includeInk])
  useEffect(() => {
    if (!rendered.svg) {
      setUrl('')
      return
    }
    const u = URL.createObjectURL(new Blob([rendered.svg], { type: 'image/svg+xml' }))
    setUrl(u)
    return () => URL.revokeObjectURL(u)
  }, [rendered.svg])
  useEffect(() => {
    root.current?.querySelector<HTMLElement>('button')?.focus()
    return () => returnFocus.current?.focus({ preventScroll: true })
  }, [returnFocus])
  useEffect(() => {
    if (!closing) return
    // The dialog's exit animation ends after the backdrop fade. Reduced motion leaves no animation to wait for.
    const animations = root.current?.getAnimations() ?? []
    let active = true
    void Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
      if (active) onClose()
    })
    return () => {
      active = false
    }
  }, [closing, onClose])
  const dismiss = () => {
    if (disabled) return
    root.current?.focus({ preventScroll: true })
    setClosing(true)
  }
  const tooLarge =
    format === 'png' &&
    ((rendered.width ?? 0) * (rendered.height ?? 0) * scale * scale > 25e6 ||
      (rendered.width ?? 0) * scale > 16384 ||
      (rendered.height ?? 0) * scale > 16384)
  const multiplier = format === 'png' ? scale : 1
  const feedback = tooLarge ? { text: '图片尺寸过大，请降低倍数或改用 SVG', error: true } : result
  return (
    <div
      className="modal-backdrop export-backdrop"
      data-closing={closing || undefined}
      onPointerDown={(event) => {
        pressedBackdrop.current = event.target === event.currentTarget
      }}
      onClick={(event) => {
        if (pressedBackdrop.current && event.target === event.currentTarget) dismiss()
        pressedBackdrop.current = false
      }}
    >
      <div
        ref={root}
        className="export-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-dialog-title"
        tabIndex={-1}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
            e.preventDefault()
            dismiss()
          }
          if (e.key === 'Tab') {
            const es = [
              ...root.current!.querySelectorAll<HTMLElement>(
                'button:not(:disabled),select,input:not(:disabled)',
              ),
            ]
            if (!es.length) {
              e.preventDefault()
            } else if (
              e.shiftKey &&
              (document.activeElement === es[0] || document.activeElement === root.current)
            ) {
              e.preventDefault()
              es.at(-1)?.focus()
            } else if (!e.shiftKey && document.activeElement === es.at(-1)) {
              e.preventDefault()
              es[0]?.focus()
            }
          }
        }}
      >
        <header>
          <h2 id="export-dialog-title">导出预览</h2>
          <button
            type="button"
            className="export-close"
            aria-label="关闭导出设置"
            disabled={disabled}
            onClick={dismiss}
          >
            <X size={17} aria-hidden="true" />
          </button>
        </header>
        <div className="export-options" onChangeCapture={() => setResult(null)}>
          <label className="export-select">
            范围
            <span>
              <select disabled={disabled} value={scope} onChange={(e) => setScope(e.target.value)}>
                <option value="all">整张图</option>
                <option value="selection" disabled={!snapshot.selection.length}>
                  当前选区
                </option>
              </select>
              <ChevronDown size={13} aria-hidden="true" />
            </span>
          </label>
          <label className="export-select">
            格式
            <span>
              <select disabled={disabled} value={format} onChange={(e) => setFormat(e.target.value)}>
                <option value="png">PNG 图片</option>
                <option value="svg">SVG 矢量图</option>
              </select>
              <ChevronDown size={13} aria-hidden="true" />
            </span>
          </label>
          {format === 'png' && (
            <label className="export-select">
              倍数
              <span>
                <select disabled={disabled} value={scale} onChange={(e) => setScale(Number(e.target.value))}>
                  <option value={1}>1×</option>
                  <option value={2}>2×</option>
                  <option value={3}>3×</option>
                </select>
                <ChevronDown size={13} aria-hidden="true" />
              </span>
            </label>
          )}
          <label className="export-toggle">
            <input
              disabled={disabled}
              type="checkbox"
              role="switch"
              checked={transparent}
              onChange={(e) => setTransparent(e.target.checked)}
            />
            透明背景
          </label>
          {snapshot.document.nodes.some((node) => node.kind === 'freehand') && (
            <label className="export-toggle">
              <input
                type="checkbox"
                role="switch"
                checked={includeInk}
                disabled={disabled}
                onChange={(event) => setIncludeInk(event.target.checked)}
              />
              包含自由笔迹
            </label>
          )}
        </div>
        <div
          className="export-image-preview"
          data-empty={!rendered.svg || undefined}
          data-transparent={(!!rendered.svg && transparent) || undefined}
        >
          {rendered.svg ? (
            url && <img src={url} alt="报告插图预览" />
          ) : (
            <div className="export-preview-placeholder" role="status">
              <ImageIcon size={25} strokeWidth={1.5} aria-hidden="true" />
              <span>{rendered.empty || rendered.error}</span>
            </div>
          )}
        </div>
        <footer>
          <div className="export-footer-details">
            {rendered.width !== undefined && rendered.height !== undefined && (
              <span>
                {Math.ceil(rendered.width * multiplier)} × {Math.ceil(rendered.height * multiplier)} px
              </span>
            )}
            <span role="status" className={feedback?.error ? 'export-feedback-error' : undefined}>
              {feedback?.text}
            </span>
          </div>
          <button
            type="button"
            className="button primary export-download"
            disabled={disabled || !rendered.doc || tooLarge}
            onClick={async () => {
              if (!rendered.doc) return
              setBusy(true)
              setResult(null)
              try {
                if (format === 'svg') exportSvg(rendered.doc, snapshot.paths, { transparent })
                else await exportPng(rendered.doc, snapshot.paths, { transparent, scale })
                setResult({ text: '文件已生成' })
              } catch (e) {
                setResult({ text: e instanceof Error ? e.message : '导出失败', error: true })
              } finally {
                setBusy(false)
              }
            }}
          >
            <ArrowDownToLine size={15} aria-hidden="true" />
            {busy ? '正在生成…' : '下载'}
          </button>
        </footer>
      </div>
    </div>
  )
}
