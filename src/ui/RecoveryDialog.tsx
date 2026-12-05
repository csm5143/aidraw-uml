import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useDialogExit } from './useDialogExit'
import { X, Download, RotateCcw, ShieldCheck } from 'lucide-react'
import {
  repository,
  validRecord,
  downloadRaw,
  downloadSource,
  type Records,
  type SavedRecord,
  type DocumentRepository,
} from '../persistence/storage'
import { emptyDiagram, type Diagram } from '../core/model'

const names: Record<string, string> = {
  current: '当前本机存档',
  recovery: '上一份有效存档',
  beforeRestore: '恢复 / 迁移前的备份',
  quarantine: '隔离原始记录',
}
export function RecoveryDialog({
  onClose,
  restore,
  writable,
  downloadCurrent,
  sourceRepository = repository,
}: {
  onClose: () => void
  restore: (doc: Diagram) => Promise<void>
  writable: boolean
  downloadCurrent: () => void
  sourceRepository?: DocumentRepository
}) {
  const [records, setRecords] = useState<Records>({}),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [loaded, setLoaded] = useState(false)
  const panel = useRef<HTMLDivElement>(null)
  const { closing, dismiss } = useDialogExit(panel)
  const close = () => {
    if (!busy) dismiss(onClose)
  }
  useLayoutEffect(() => {
    panel.current?.querySelector('button')?.focus({ preventScroll: true })
  }, [])
  useEffect(() => {
    let active = true
    const timer = setTimeout(() => {
      if (active) {
        active = false
        setError('读取存档超时，请关闭此面板重试。当前图仍可下载。')
      }
    }, 5000)
    void sourceRepository
      .read()
      .then((r) => {
        if (active) {
          setRecords(r)
          setLoaded(true)
        }
      })
      .catch(() => {
        if (active) setError('无法读取本机存档，请先下载当前图纸。')
      })
      .finally(() => clearTimeout(timer))
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [sourceRepository])
  const run = async (fn: () => unknown) => {
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败')
    }
  }
  const recover = async (doc: Diagram) => {
    if (busy || closing) return
    setBusy(true)
    try {
      await restore(doc)
      dismiss(onClose)
    } catch (e) {
      setError(e instanceof Error ? e.message : '恢复失败，原记录已保留')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="modal-backdrop" data-dialog-scrim={closing ? 'closing' : 'open'}>
      <div
        className="modal recovery-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="本机存档"
        ref={panel}
        data-dialog-phase={closing ? 'closing' : 'open'}
        inert={closing}
        onKeyDown={(event) => {
          event.stopPropagation()
          if (event.key === 'Escape') {
            event.preventDefault()
            close()
          } else if (event.key === 'Tab') {
            const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')
            const first = buttons[0],
              last = buttons[buttons.length - 1]
            if (event.shiftKey ? document.activeElement === first : document.activeElement === last) {
              event.preventDefault()
              ;(event.shiftKey ? last : first)?.focus()
            }
          }
        }}
      >
        <button className="tool modal-close" aria-label="关闭本机存档" disabled={busy} onClick={close}>
          <X size={18} />
        </button>
        <span className="eyebrow">LOCAL RECOVERY</span>
        <h2>本机存档与恢复</h2>
        <p>恢复将替换当前图，恢复前的有效图会另外备份，也可以撤销返回。上一份存档可能合并了多次操作。</p>
        <button className="button" onClick={() => void run(downloadCurrent)} disabled={busy}>
          <Download size={14} />
          先下载当前图
        </button>
        {!writable && (
          <p className="field-warning">
            此窗口没有写入权限。可以下载副本；关闭另一个编辑窗口后，重新读取并接管。
          </p>
        )}
        {Object.entries(names).map(([key, name]) => {
          const value = records[key]
          if (value === undefined) return null
          const doc = validRecord(value)
          const time = (value as SavedRecord)?.savedAt
          return (
            <section className="recovery-record" key={key}>
              <div>
                <strong>{name}</strong>
                <small>
                  {doc
                    ? `${doc.title} · ${doc.nodes.length} 个图形 / ${doc.edges.length} 条关系`
                    : '原始记录无法解码，仍保留供下载'}
                </small>
                <small>{time ? new Date(time).toLocaleString() : '旧记录没有保存时间'}</small>
              </div>
              <div className="recovery-actions">
                <button
                  className="button"
                  disabled={busy}
                  onClick={() =>
                    void run(() =>
                      doc ? downloadSource(doc) : downloadRaw(value, `AIdraw-${key}-原始备份.json`),
                    )
                  }
                >
                  下载
                </button>
                {doc && key !== 'quarantine' && (
                  <button className="button" disabled={busy || !writable} onClick={() => void recover(doc)}>
                    <RotateCcw size={13} />
                    恢复
                  </button>
                )}
                {doc && (
                  <button
                    className="button quiet"
                    disabled={busy}
                    onClick={() => void run(() => downloadRaw(value, `AIdraw-${key}-原记录.json`))}
                  >
                    原记录
                  </button>
                )}
              </div>
            </section>
          )
        })}
        {!loaded && !error && <p className="subtle">正在读取恢复副本…</p>}
        {loaded && !Object.values(records).some((v) => v !== undefined) && (
          <p className="subtle">此浏览器尚无本机存档。</p>
        )}
        {writable && (
          <div className="recovery-new">
            <ShieldCheck size={16} />
            <p>如需放弃当前工作图，可先下载备份，再新建。异常原记录会先隔离保留。</p>
            <button
              className="button"
              disabled={busy || !loaded}
              onClick={() => void recover(emptyDiagram())}
            >
              新建并启用保存
            </button>
          </div>
        )}
        {error && (
          <p role="alert" className="field-warning">
            {error}
          </p>
        )}
        {busy && <p role="status">正在写入恢复记录，请勿关闭窗口…</p>}
      </div>
    </div>
  )
}
