import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Plus, Trash2, X } from 'lucide-react'
import { newId, relationNames } from '../core/model'
import type { EditorEngine } from '../core/editor'
import {
  readExisting,
  removeDraftNode,
  type ExistingEdit,
  type ExistingUseCaseDraft,
  type ExistingRelation,
} from '../generation/existing-draft'
import { reconcile, assertExistingCurrent, type IncrementalCandidate } from '../generation/reconcile'
import { CreatedDocumentError } from '../workspace/session'
import { GenerationPreview } from './GenerationPreview'
import { useAddedRow, useViewChange } from './change-feedback'
import { useDialogExit } from './useDialogExit'
export function StructureEditDialog({
  engine,
  edit,
  onChange,
  onApply,
  onCreate,
  onOpenCreated,
  onClose,
  protectedStorage,
}: {
  engine: EditorEngine
  edit: ExistingEdit
  onChange: (edit: ExistingEdit) => void
  onApply: (candidate: IncrementalCandidate) => void
  onCreate?: (candidate: IncrementalCandidate) => Promise<void>
  onOpenCreated?: (id: string) => Promise<void>
  onClose: (applied: boolean) => void
  protectedStorage: boolean
}) {
  const snapshot = useSyncExternalStore(engine.subscribe, engine.getSnapshot),
    root = useRef<HTMLDivElement>(null),
    composing = useRef(false),
    request = useRef(0),
    adopting = useRef(false)
  const [preview, setPreview] = useState<IncrementalCandidate | null>(null),
    [error, setError] = useState(''),
    [working, setWorking] = useState(false),
    [focus, setFocus] = useState<string[]>([]),
    [resetting, setResetting] = useState(false),
    [createdId, setCreatedId] = useState<string | undefined>(edit.createdId)
  const { closing, dismiss } = useDialogExit(root)
  const markAdded = useAddedRow(root)
  useViewChange(root, preview ? 'preview' : 'edit', '.generation-review, .structure-form')
  const stale = snapshot.document.id !== edit.base.id || snapshot.document.revision !== edit.base.revision,
    d = edit.draft,
    all = [...d.actors, ...d.usecases]
  const removedEdges = edit.base.edges.filter((e) => !d.relations.some((r) => r.existingId === e.id)),
    removedNodes = edit.base.nodes.filter(
      (n) => n.id !== edit.boundaryId && !all.some((r) => r.existingId === n.id),
    )
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    root.current?.querySelector<HTMLElement>('input,button')?.focus()
    return () => {
      request.current++
      before?.focus()
    }
  }, [])
  const fail = (e: unknown) => {
    const message = e instanceof Error ? e.message : '操作失败'
    setError(message)
    const name = /^(参与者|用例) (\d+)/.exec(message),
      relation = /第 (\d+) 条关系/.exec(message)
    const invalid = [...d.actors, ...d.usecases].find((n) => !n.name.trim())
    const label = name
      ? `${name[1]} ${name[2]} 名称`
      : relation
        ? `关系 ${relation[1]} 类型`
        : invalid
          ? `${d.actors.includes(invalid) ? '参与者' : '用例'} ${(d.actors.includes(invalid) ? d.actors : d.usecases).indexOf(invalid) + 1} 名称`
          : ''
    if (label)
      requestAnimationFrame(() =>
        root.current?.querySelector<HTMLElement>(`[aria-label="${label}"]`)?.focus(),
      )
  }
  const change = (draft: ExistingUseCaseDraft) => {
    if (adopting.current) return
    request.current++
    setPreview(null)
    setFocus([])
    setError('')
    setWorking(false)
    onChange({ ...edit, draft, draftRevision: edit.draftRevision + 1 })
  }
  const close = () => {
    if (adopting.current) return
    if (composing.current) {
      setError('请先完成输入法组词')
      return
    }
    request.current++
    dismiss(() => onClose(false))
  }
  const generate = () => {
    if (composing.current || adopting.current) {
      setError('请先完成输入法组词或当前操作')
      return
    }
    try {
      assertExistingCurrent(engine, edit)
    } catch (e) {
      fail(e)
      return
    }
    const token = ++request.current
    setWorking(true)
    setError('')
    setTimeout(() => {
      if (token !== request.current) return
      try {
        assertExistingCurrent(engine, edit)
        const c = reconcile(edit)
        if (token === request.current) setPreview(c)
      } catch (e) {
        fail(e)
      } finally {
        if (token === request.current) setWorking(false)
      }
    }, 0)
  }
  const adopt = async (mode: 'apply' | 'create' | 'open') => {
    if (adopting.current || composing.current || (mode !== 'open' && !preview)) return
    adopting.current = true
    setWorking(true)
    setError('')
    try {
      if (mode === 'open') await onOpenCreated?.(createdId!)
      else {
        assertExistingCurrent(engine, edit, preview!)
        if (protectedStorage) throw Error('请先处理受保护的本机存档')
        if (mode === 'create') await onCreate?.(preview!)
        else onApply(preview!)
      }
      dismiss(() => onClose(true))
    } catch (e) {
      if (e instanceof CreatedDocumentError) {
        setCreatedId(e.createdId)
        onChange({ ...edit, createdId: e.createdId })
      }
      fail(e)
    } finally {
      adopting.current = false
      setWorking(false)
    }
  }
  const addRelation = () => {
    const available = d.actors
      .flatMap((a) => d.usecases.map((u) => ({ a, u })))
      .find(
        ({ a, u }) =>
          !d.relations.some(
            (r) =>
              r.kind === 'association' &&
              ((r.source === a.rowId && r.target === u.rowId) ||
                (r.target === a.rowId && r.source === u.rowId)),
          ),
      )
    const a = available?.a ?? d.actors[0],
      u = available?.u ?? d.usecases[0]
    if (!a || !u) return
    markAdded('.structure-relation:last-child')
    change({
      ...d,
      relations: [...d.relations, { rowId: newId(), kind: 'association', source: a.rowId, target: u.rowId }],
    })
  }
  const sources = (r: ExistingRelation) =>
    r.existingId || r.kind === 'generalization' ? all : r.kind === 'association' ? d.actors : d.usecases
  const targets = (r: ExistingRelation) =>
    r.existingId
      ? all
      : r.kind === 'generalization' && d.actors.some((n) => n.rowId === r.source)
        ? d.actors
        : d.usecases
  const updateRelation = (r: ExistingRelation, patch: Partial<ExistingRelation>) => {
    const next = { ...r, ...patch }
    if (!sources(next).some((n) => n.rowId === next.source)) next.source = sources(next)[0]?.rowId ?? ''
    if (!targets(next).some((n) => n.rowId === next.target && n.rowId !== next.source))
      next.target = targets(next).find((n) => n.rowId !== next.source)?.rowId ?? ''
    change({ ...d, relations: d.relations.map((a) => (a.rowId === r.rowId ? next : a)) })
  }
  return (
    <div className="modal-backdrop generation-backdrop" data-dialog-scrim={closing ? 'closing' : 'open'}>
      <div
        className="generation-dialog structure-dialog"
        data-dialog-phase={closing ? 'closing' : 'open'}
        inert={closing}
        role="dialog"
        aria-modal="true"
        aria-labelledby="structure-title"
        ref={root}
        onCompositionStartCapture={() => {
          composing.current = true
        }}
        onCompositionEndCapture={() => {
          composing.current = false
        }}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Escape') {
            if (!e.nativeEvent.isComposing && !composing.current) {
              e.preventDefault()
              close()
            }
            return
          }
          if (e.key === 'Tab') {
            const fields = [
                ...root.current!.querySelectorAll<HTMLElement>(
                  'button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled)',
                ),
              ].filter((n) => n.getClientRects().length),
              first = fields[0],
              last = fields.at(-1)
            if (e.shiftKey && document.activeElement === first) {
              e.preventDefault()
              last?.focus()
            } else if (!e.shiftKey && document.activeElement === last) {
              e.preventDefault()
              first?.focus()
            }
          }
        }}
      >
        <header className="generation-heading">
          <div>
            <span className="phase-pill">保留布局</span>
            <h2 id="structure-title">{preview ? '预览结构修改' : '修改当前图结构'}</h2>
            <p>保留原图位置，只安排新增对象。</p>
          </div>
          <button
            type="button"
            className="tool"
            aria-label="关闭结构修改"
            data-close-draft
            disabled={working && adopting.current}
            onClick={close}
          >
            <X size={20} />
          </button>
        </header>
        {stale && !createdId && (
          <div className="structure-stale" role="status">
            <span>当前图已更新，旧草稿不可采用。</span>
            <button className="button" disabled={working} onClick={() => setResetting(true)}>
              重新读取当前图
            </button>
            {resetting && (
              <div>
                <p>将放弃此结构草稿，重新读取当前图。</p>
                <button
                  className="button"
                  onClick={() => {
                    if (composing.current) {
                      setError('请先完成输入法组词')
                      return
                    }
                    try {
                      engine.flushEdit()
                      const next = readExisting(engine.getSnapshot().document)
                      request.current++
                      onChange(next)
                      setPreview(null)
                      setResetting(false)
                      setError('')
                    } catch (e) {
                      fail(e)
                    }
                  }}
                >
                  放弃草稿并重新读取
                </button>
                <button className="button" onClick={() => setResetting(false)}>
                  保留草稿
                </button>
              </div>
            )}
          </div>
        )}
        {preview ? (
          <div className="generation-review">
            <GenerationPreview candidate={preview} focusIds={focus} />
            <aside className="generation-summary structure-summary">
              <h3>{edit.base.title}</h3>
              <p>
                {preview.changes.length
                  ? `${preview.changes.length} 项变化 · 保留 ${preview.preserved} 个原图形`
                  : '没有改动'}
              </p>
              <div className="structure-diff" aria-label="结构变化列表">
                {preview.changes.map((c) => (
                  <button
                    className={`structure-change ${c.action === '删除' ? 'removed' : ''}`}
                    key={c.id}
                    disabled={c.action === '删除'}
                    onClick={() => setFocus([c.id])}
                  >
                    <span>
                      {c.action}
                      {c.kind}
                      {c.cascade ? ' · 连带删除' : ''}
                    </span>
                    <strong>{c.label || '未命名'}</strong>
                    {c.action === '删除' && <small>源图已删除项</small>}
                  </button>
                ))}
              </div>
              <p className="subtle">
                删除 {preview.changes.filter((c) => c.action === '删除').length}{' '}
                项；新增关系使用默认路径。应用后可一次撤销。
              </p>
              {!!preview.warnings.length && (
                <details>
                  <summary>需要核对 · {preview.warnings.length}</summary>
                  <ul>
                    {preview.warnings.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                </details>
              )}
            </aside>
          </div>
        ) : (
          <fieldset className="structure-form" disabled={stale || working || !!createdId}>
            <div className="structure-context">
              <strong>{edit.base.title}</strong>
              <span>系统：{edit.base.nodes.find((n) => n.id === edit.boundaryId)?.label || edit.base.title}</span>
            </div>
            {(['actors', 'usecases'] as const).map((kind) => (
              <section key={kind}>
                <div className="generation-section-title">
                  <h3>
                    {kind === 'actors' ? '参与者' : '用例'}{' '}
                    <small>
                      {d[kind].length} / {kind === 'actors' ? 6 : 18}
                    </small>
                  </h3>
                  <button
                    className="button"
                    disabled={d[kind].length >= (kind === 'actors' ? 6 : 18)}
                    onClick={() => {
                      markAdded(`[data-row-list="${kind}"] > :last-child`)
                      change({ ...d, [kind]: [...d[kind], { rowId: newId(), name: '' }] })
                    }}
                  >
                    <Plus size={14} />
                    添加{kind === 'actors' ? '参与者' : '用例'}
                  </button>
                </div>
                <div className="structure-node-list" data-row-list={kind}>
                  {d[kind].map((n, i) => (
                    <div className="structure-node" key={n.rowId}>
                      <span className="structure-row-kind">{n.existingId ? '原有' : '新增'}</span>
                      <textarea
                        rows={1}
                        maxLength={100}
                        aria-label={`${kind === 'actors' ? '参与者' : '用例'} ${i + 1} 名称`}
                        value={n.name}
                        onChange={(e) =>
                          change({
                            ...d,
                            [kind]: d[kind].map((a) =>
                              a.rowId === n.rowId ? { ...a, name: e.target.value } : a,
                            ),
                          })
                        }
                      />
                      <button
                        className="tool"
                        aria-label={`删除${kind === 'actors' ? '参与者' : '用例'} ${i + 1}`}
                        title={`同时移除 ${d.relations.filter((r) => r.source === n.rowId || r.target === n.rowId).length} 条关系`}
                        onClick={() => change(removeDraftNode(d, n.rowId))}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            ))}
            <section>
              <div className="generation-section-title">
                <h3>
                  关系 <small>{d.relations.length} / 40</small>
                </h3>
                <button
                  className="button"
                  disabled={d.relations.length >= 40 || !d.actors.length || !d.usecases.length}
                  onClick={addRelation}
                >
                  <Plus size={14} />
                  添加关系
                </button>
              </div>
              <div className="structure-relations">
                {d.relations.map((r, i) => (
                  <div className="structure-relation" key={r.rowId}>
                    <select
                      aria-label={`关系 ${i + 1} 类型`}
                      disabled={!!r.existingId}
                      value={r.kind}
                      onChange={(e) =>
                        updateRelation(r, { kind: e.target.value as ExistingRelation['kind'] })
                      }
                    >
                      {(['association', 'include', 'extend', 'generalization'] as const).map((k) => (
                        <option key={k} value={k}>
                          {relationNames[k]}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label={`关系 ${i + 1} 起点`}
                      disabled={!!r.existingId}
                      value={r.source}
                      onChange={(e) => updateRelation(r, { source: e.target.value })}
                    >
                      {sources(r).map((n) => (
                        <option key={n.rowId} value={n.rowId}>
                          {n.name || '未命名'}
                        </option>
                      ))}
                    </select>
                    <span>→</span>
                    <select
                      aria-label={`关系 ${i + 1} 终点`}
                      disabled={!!r.existingId}
                      value={r.target}
                      onChange={(e) => updateRelation(r, { target: e.target.value })}
                    >
                      {targets(r).map((n) => (
                        <option
                          key={n.rowId}
                          value={n.rowId}
                          disabled={!r.existingId && n.rowId === r.source}
                        >
                          {n.name || '未命名'}
                        </option>
                      ))}
                    </select>
                    <button
                      className="tool"
                      aria-label={`删除关系 ${i + 1}`}
                      onClick={() =>
                        change({ ...d, relations: d.relations.filter((a) => a.rowId !== r.rowId) })
                      }
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                ))}
              </div>
              <p className="subtle">原关系端点和类型保留；需要更换时删除后添加。</p>
            </section>
            {!!(removedNodes.length || removedEdges.length) && (
              <p className="structure-deletion" role="status">
                将删除 {removedNodes.length} 个原图形、{removedEdges.length}{' '}
                条原关系（含连带删除）。预览中可逐项核对。
              </p>
            )}
          </fieldset>
        )}
        <footer className="generation-footer">
          {error && (
            <p className="generation-error" role="alert">
              {error}
            </p>
          )}
          {createdId && <p role="status">新图已创建，请勿重复另存。可重试打开，或关闭窗口后到图纸库查找。</p>}
          <div>
            <span className="subtle">{working ? '正在处理…' : '草稿保留在当前图会话中'}</span>
            <div>
              {createdId ? (
                <button
                  className="button primary"
                  disabled={working || !onOpenCreated}
                  onClick={() => void adopt('open')}
                >
                  重试打开已创建图
                </button>
              ) : preview ? (
                <>
                  <button
                    className="button"
                    disabled={working}
                    onClick={() => {
                      request.current++
                      setPreview(null)
                      setError('')
                    }}
                  >
                    返回修改
                  </button>
                  <button
                    className="button primary"
                    disabled={stale || working || protectedStorage || !preview.changes.length}
                    onClick={() => void adopt('apply')}
                  >
                    应用到当前图（可撤销）
                  </button>
                  {onCreate && (
                    <button
                      className="button"
                      disabled={stale || working || protectedStorage || !preview.changes.length}
                      onClick={() => void adopt('create')}
                    >
                      另存为新图
                    </button>
                  )}
                </>
              ) : (
                <button
                  className="button primary"
                  disabled={stale || working || protectedStorage}
                  onClick={generate}
                >
                  预览修改
                </button>
              )}
            </div>
          </div>
        </footer>
      </div>
    </div>
  )
}
