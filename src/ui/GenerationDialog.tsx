import { CreatedDocumentError } from '../workspace/session'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Plus, Trash2, X } from 'lucide-react'
import type { EditorEngine } from '../core/editor'
import { newId, relationNames } from '../core/model'
import { downloadSource } from '../persistence/storage'
import { compileSpec, type Candidate } from '../generation/compile'
import { GENERATION_LIMITS, decodeSpec, type UseCaseSpec, type SpecRelation } from '../generation/spec'
import { campusSpec, librarySpec } from '../generation/samples'
import { baselineOf, matchesBaseline, type Baseline } from '../generation/session'
import { GenerationPreview } from './GenerationPreview'
import { useAddedRow, useViewChange } from './change-feedback'
import { useDialogExit } from './useDialogExit'

type Preview = { candidate: Candidate; baseline: Baseline }
export function GenerationDialog({
  engine,
  draft,
  onDraft,
  onApply,
  onClose,
  protectedStorage,
  onCreate,
  onReadCurrent,
  onOpenCreated,
}: {
  engine: EditorEngine
  draft: UseCaseSpec
  onDraft: (spec: UseCaseSpec) => void
  onApply: (candidate: Candidate, baseline: Baseline) => void | Promise<void>
  onCreate?: (candidate: Candidate) => Promise<void>
  onReadCurrent?: () => UseCaseSpec
  onOpenCreated?: (id: string) => Promise<void>
  onClose: () => void
  protectedStorage: boolean
}) {
  const snapshot = useSyncExternalStore(engine.subscribe, engine.getSnapshot)
  const [preview, setPreview] = useState<Preview | null>(null),
    [error, setError] = useState(''),
    [working, setWorking] = useState(false)
  const [createdId, setCreatedId] = useState<string>()
  const [advanced, setAdvanced] = useState(false),
    [json, setJson] = useState('')
  const root = useRef<HTMLDivElement>(null),
    composing = useRef(false),
    adopting = useRef(false),
    request = useRef(0),
    timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const { closing, dismiss } = useDialogExit(root)
  const markAdded = useAddedRow(root)
  useViewChange(root, preview ? 'preview' : 'edit', '.generation-review, .generation-form')
  const all = [...draft.actors, ...draft.usecases],
    stale = !!preview && !matchesBaseline(snapshot.document, preview.baseline)
  const close = () => {
    if (adopting.current) return
    if (composing.current) {
      setError('请先完成输入法组词，再关闭窗口')
      return
    }
    request.current++
    clearTimeout(timer.current)
    dismiss(onClose)
  }
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    root.current?.querySelector<HTMLElement>('input')?.focus()
    return () => {
      request.current++
      clearTimeout(timer.current)
      previous?.focus()
    }
  }, [])
  const change = (next: UseCaseSpec) => {
    request.current++
    clearTimeout(timer.current)
    setWorking(false)
    onDraft(next)
    setError('')
  }
  const remove = (id: string, kind: 'actors' | 'usecases') =>
    change({
      ...draft,
      [kind]: draft[kind].filter((n) => n.id !== id),
      relations: draft.relations.filter((r) => r.source !== id && r.target !== id),
    })
  const updateRelation = (index: number, update: Partial<SpecRelation>) =>
    change({
      ...draft,
      relations: draft.relations.map((r, i) => {
        if (i !== index) return r
        const next = { ...r, ...update }
        const sources = next.kind === 'generalization' ? all : draft.usecases
        if (!sources.some((n) => n.id === next.source)) next.source = sources[0]?.id ?? ''
        const targets =
          next.kind === 'generalization' && draft.actors.some((n) => n.id === next.source)
            ? draft.actors
            : draft.usecases
        if (!targets.some((n) => n.id === next.target && n.id !== next.source))
          next.target = targets.find((n) => n.id !== next.source)?.id ?? ''
        return next
      }),
    })
  const generate = () => {
    if (composing.current) {
      setError('请先完成输入法组词，再生成预览')
      return
    }
    const token = ++request.current,
      spec = structuredClone(draft),
      baseline = baselineOf(engine.getSnapshot().document)
    setWorking(true)
    setError('')
    timer.current = setTimeout(() => {
      if (request.current !== token) return
      try {
        setPreview({ candidate: compileSpec(spec), baseline })
      } catch (e) {
        setError(e instanceof Error ? e.message : '排版失败')
      } finally {
        if (request.current === token) setWorking(false)
      }
    }, 0)
  }
  const association = (actor: string, usecase: string, checked: boolean) =>
    change({
      ...draft,
      relations: checked
        ? [...draft.relations, { kind: 'association', source: actor, target: usecase }]
        : draft.relations.filter(
            (r) => !(r.kind === 'association' && r.source === actor && r.target === usecase),
          ),
    })
  return (
    <div className="modal-backdrop generation-backdrop" data-dialog-scrim={closing ? 'closing' : 'open'}>
      <div
        className="generation-dialog"
        data-dialog-phase={closing ? 'closing' : 'open'}
        inert={closing}
        ref={root}
        role="dialog"
        aria-modal="true"
        aria-labelledby="generation-title"
        onCompositionStartCapture={() => {
          composing.current = true
        }}
        onCompositionEndCapture={() => {
          composing.current = false
        }}
        onKeyDown={(event) => {
          event.stopPropagation()
          if (event.key === 'Escape') {
            if (!event.nativeEvent.isComposing && !composing.current) {
              event.preventDefault()
              close()
            }
            return
          }
          if (event.key === 'Tab') {
            const elements = [
              ...root.current!.querySelectorAll<HTMLElement>(
                'button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[tabindex="0"]',
              ),
            ].filter((e) => e.getClientRects().length)
            const first = elements[0],
              last = elements.at(-1)
            if (event.shiftKey && document.activeElement === first) {
              event.preventDefault()
              last?.focus()
            } else if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault()
              first?.focus()
            }
          }
        }}
      >
        <header className="generation-heading">
          <div>
            <span className="phase-pill">离线工具 · 无需联网</span>
            <h2 id="generation-title">{preview ? '检查候选用例图' : '填写结构，自动排版'}</h2>
            <p>填写参与者、用例和关系，自动排版。</p>
          </div>
          <button type="button" className="tool" aria-label="关闭结构排版" data-close-draft onClick={close}>
            <X size={20} />
          </button>
        </header>
        {preview ? (
          <div className="generation-review">
            <GenerationPreview candidate={preview.candidate} />
            <aside className="generation-summary">
              <h3>{preview.candidate.document.title}</h3>
              <p>
                {preview.candidate.document.nodes.filter((n) => n.kind === 'actor').length} 个参与者 ·{' '}
                {preview.candidate.document.nodes.filter((n) => n.kind === 'usecase').length} 个用例 ·{' '}
                {preview.candidate.document.edges.length} 条关系
              </p>
              <h4>需要核对</h4>
              <p>请检查业务是否完整、关系方向是否正确；应用后可以手动调整。</p>
              {preview.candidate.warnings.length ? (
                <ul>
                  {preview.candidate.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              ) : (
                <p>结构检查通过，仍需核对实际业务。</p>
              )}
              <div className="generation-adoption">
                <strong>
                  {snapshot.document.nodes.length
                    ? onCreate
                      ? '可另存为新图，或替换当前图后一次撤销'
                      : '将替换当前图，可一次撤销'
                    : '将应用到当前画布，可一次撤销'}
                </strong>
                <p>采用前不会改动当前图或本机存档。</p>
                <button
                  type="button"
                  className="button"
                  onClick={() => {
                    try {
                      downloadSource(engine.getSnapshot().document)
                    } catch (e) {
                      setError(String(e))
                    }
                  }}
                >
                  下载当前图备份
                </button>
              </div>
              {stale && (
                <div className="generation-error" role="status">
                  <p>当前图已更新，先核对当前版本再采用。</p>
                  <button
                    type="button"
                    className="button"
                    onClick={() =>
                      setPreview({ ...preview, baseline: baselineOf(engine.getSnapshot().document) })
                    }
                  >
                    以当前版本重新确认
                  </button>
                </div>
              )}
              {protectedStorage && (
                <p className="generation-error">
                  本机存档处于保护状态。请先关闭本窗口，在“本机存档”中恢复或新建，再应用。
                </p>
              )}
            </aside>
          </div>
        ) : (
          <div className="generation-form">
            <div className="generation-quick">
              {onReadCurrent && (
                <button
                  type="button"
                  className="button"
                  onClick={() => {
                    if (composing.current) return
                    try {
                      change(onReadCurrent())
                    } catch (e) {
                      setError(e instanceof Error ? e.message : '无法读取当前图结构')
                    }
                  }}
                >
                  从当前图读取结构
                </button>
              )}
              <span>从结构示例开始</span>
              <button type="button" className="button" onClick={() => change(campusSpec())}>
                校园二手
              </button>
              <button type="button" className="button" onClick={() => change(librarySpec())}>
                图书借阅
              </button>
              <small>只填写本窗口，不改当前图</small>
            </div>
            <label className="generation-field">
              系统名称
              <input
                maxLength={100}
                value={draft.title}
                onChange={(e) => change({ ...draft, title: e.target.value })}
                placeholder="例如：校园二手交易平台"
              />
            </label>
            <section>
              <div className="generation-section-title">
                <h3>
                  1. 参与者 <small>{draft.actors.length} / 6</small>
                </h3>
                <button
                  type="button"
                  className="button"
                  disabled={draft.actors.length >= GENERATION_LIMITS.actors}
                  onClick={() => {
                    markAdded('.generation-actors > :last-child')
                    change({ ...draft, actors: [...draft.actors, { id: newId(), name: '' }] })
                  }}
                >
                  <Plus size={14} />
                  添加参与者
                </button>
              </div>
              <p className="subtle">填写使用系统的人或外部系统，例如学生用户、管理员。</p>
              <div className="generation-actors">
                {draft.actors.map((a, i) => (
                  <div key={a.id}>
                    <input
                      aria-label={`参与者 ${i + 1} 名称`}
                      maxLength={100}
                      value={a.name}
                      onChange={(e) =>
                        change({
                          ...draft,
                          actors: draft.actors.map((n) =>
                            n.id === a.id ? { ...n, name: e.target.value } : n,
                          ),
                        })
                      }
                      placeholder="参与者名称"
                    />
                    <button
                      type="button"
                      className="tool"
                      disabled={draft.actors.length <= 1}
                      aria-label={`删除参与者 ${i + 1}`}
                      title="删除后同时移除该参与者的关系"
                      onClick={() => remove(a.id, 'actors')}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                ))}
              </div>
            </section>
            <section>
              <div className="generation-section-title">
                <h3>
                  2. 用例与使用者 <small>{draft.usecases.length} / 18</small>
                </h3>
                <button
                  type="button"
                  className="button"
                  disabled={draft.usecases.length >= GENERATION_LIMITS.usecases}
                  onClick={() => {
                    markAdded('.generation-usecase:last-child')
                    change({ ...draft, usecases: [...draft.usecases, { id: newId(), name: '' }] })
                  }}
                >
                  <Plus size={14} />
                  添加用例
                </button>
              </div>
              <p className="subtle">每个用例表达一种能力；勾选哪些参与者会使用它。辅助用例可以不勾选。</p>
              <div className="generation-usecases">
                {draft.usecases.map((u, i) => (
                  <div className="generation-usecase" key={u.id}>
                    <div>
                      <span>{i + 1}</span>
                      <textarea
                        rows={1}
                        aria-label={`用例 ${i + 1} 名称`}
                        maxLength={100}
                        value={u.name}
                        onChange={(e) =>
                          change({
                            ...draft,
                            usecases: draft.usecases.map((n) =>
                              n.id === u.id ? { ...n, name: e.target.value } : n,
                            ),
                          })
                        }
                        placeholder="例如：发布商品"
                      />
                      <button
                        type="button"
                        className="tool"
                        disabled={draft.usecases.length <= 1}
                        aria-label={`删除用例 ${i + 1}`}
                        title="删除后同时移除该用例的关系"
                        onClick={() => remove(u.id, 'usecases')}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                    <div className="generation-checkboxes">
                      {draft.actors.map((a, j) => (
                        <label key={a.id}>
                          <input
                            type="checkbox"
                            checked={draft.relations.some(
                              (r) => r.kind === 'association' && r.source === a.id && r.target === u.id,
                            )}
                            disabled={
                              !draft.relations.some(
                                (r) => r.kind === 'association' && r.source === a.id && r.target === u.id,
                              ) && draft.relations.length >= GENERATION_LIMITS.relations
                            }
                            onChange={(e) => association(a.id, u.id, e.target.checked)}
                          />
                          {a.name.trim() || `参与者 ${j + 1}`}
                        </label>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </section>
            <section>
              <div className="generation-section-title">
                <h3>
                  3. 其他关系 <small>可选</small>
                </h3>
                <button
                  type="button"
                  className="button"
                  disabled={
                    draft.relations.length >= GENERATION_LIMITS.relations || draft.usecases.length < 2
                  }
                  onClick={() => {
                    markAdded('.generation-relation:last-of-type')
                    change({
                      ...draft,
                      relations: [
                        ...draft.relations,
                        { kind: 'include', source: draft.usecases[0].id, target: draft.usecases[1].id },
                      ],
                    })
                  }}
                >
                  <Plus size={14} />
                  添加关系
                </button>
              </div>
              <p className="subtle">
                包含：主用例 → 被包含用例；扩展：扩展用例 → 基础用例；泛化：具体 →
                一般。不要用关系表示操作先后。
              </p>
              {draft.relations.map(
                (r, index) =>
                  r.kind !== 'association' && (
                    <div className="generation-relation" key={index}>
                      <select
                        aria-label={`关系 ${index + 1} 类型`}
                        value={r.kind}
                        onChange={(e) =>
                          updateRelation(index, { kind: e.target.value as SpecRelation['kind'] })
                        }
                      >
                        {(['include', 'extend', 'generalization'] as const).map((k) => (
                          <option key={k} value={k}>
                            {relationNames[k]}
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label={`关系 ${index + 1} 起点`}
                        value={r.source}
                        onChange={(e) => updateRelation(index, { source: e.target.value })}
                      >
                        {(r.kind === 'generalization' ? all : draft.usecases).map((n) => (
                          <option key={n.id} value={n.id}>
                            {n.name || '未命名'}
                          </option>
                        ))}
                      </select>
                      <span>→</span>
                      <select
                        aria-label={`关系 ${index + 1} 终点`}
                        value={r.target}
                        onChange={(e) => updateRelation(index, { target: e.target.value })}
                      >
                        {(r.kind === 'generalization' && draft.actors.some((a) => a.id === r.source)
                          ? draft.actors
                          : draft.usecases
                        ).map((n) => (
                          <option key={n.id} value={n.id} disabled={n.id === r.source}>
                            {n.name || '未命名'}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="tool"
                        aria-label={`删除关系 ${index + 1}`}
                        onClick={() =>
                          change({ ...draft, relations: draft.relations.filter((_, i) => i !== index) })
                        }
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  ),
              )}
              <p className="subtle">
                总关系数 {draft.relations.length} / 40。删除图形会同时移除这里与其相关的关系。
              </p>
            </section>
            {!!draft.assumptions.length && (
              <section>
                <h3>待确认说明</h3>
                {draft.assumptions.map((a, i) => (
                  <div className="generation-assumption" key={i}>
                    <textarea
                      aria-label={`待确认说明 ${i + 1}`}
                      maxLength={300}
                      value={a}
                      onChange={(e) =>
                        change({
                          ...draft,
                          assumptions: draft.assumptions.map((s, j) => (i === j ? e.target.value : s)),
                        })
                      }
                    />
                    <button
                      type="button"
                      className="tool"
                      aria-label={`删除说明 ${i + 1}`}
                      onClick={() =>
                        change({ ...draft, assumptions: draft.assumptions.filter((_, j) => i !== j) })
                      }
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                ))}
              </section>
            )}
            <section className="generation-advanced">
              <button
                type="button"
                className="button"
                aria-expanded={advanced}
                onClick={() => setAdvanced(!advanced)}
              >
                高级：读取结构 JSON
              </button>
              {advanced && (
                <>
                  <p className="subtle">仅用于已准备好的结构，和可编辑源文件不同。读取只更新本窗口。</p>
                  <textarea
                    aria-label="结构 JSON"
                    value={json}
                    onChange={(e) => setJson(e.target.value)}
                    placeholder="粘贴 UseCaseSpec v1 JSON"
                  />
                  <button
                    type="button"
                    className="button"
                    onClick={() => {
                      if (composing.current) return
                      try {
                        change(decodeSpec(json))
                        setAdvanced(false)
                      } catch (e) {
                        setError(e instanceof Error ? e.message : '读取失败')
                      }
                    }}
                  >
                    读取到表单
                  </button>
                </>
              )}
            </section>
          </div>
        )}
        <footer className="generation-footer">
          {error && (
            <p className="generation-error" role="alert">
              {error}
            </p>
          )}
          <div>
            <span className="subtle">草稿只保留在本次页面会话；刷新后不保留。</span>
            <div>
              {preview ? (
                <>
                  <button
                    type="button"
                    className="button"
                    disabled={!!createdId}
                    onClick={() => {
                      setPreview(null)
                      setError('')
                    }}
                  >
                    返回修改结构
                  </button>
                  <button
                    type="button"
                    className={onCreate ? 'button' : 'button primary'}
                    disabled={stale || protectedStorage || working || !!createdId}
                    onClick={async () => {
                      if (working) return
                      adopting.current = true
                      setWorking(true)
                      try {
                        await onApply(preview.candidate, preview.baseline)
                        dismiss(onClose)
                      } catch (e) {
                        setError(e instanceof Error ? e.message : '应用失败')
                      } finally {
                        adopting.current = false
                        setWorking(false)
                      }
                    }}
                  >
                    {onCreate ? '替换当前图（可撤销）' : '应用到画布'}
                  </button>
                  {onCreate && (
                    <button
                      type="button"
                      className="button primary"
                      disabled={working || (stale && !createdId)}
                      onClick={async () => {
                        if (working) return
                        adopting.current = true
                        setWorking(true)
                        try {
                          if (createdId) await onOpenCreated?.(createdId)
                          else await onCreate(preview.candidate)
                          dismiss(onClose)
                        } catch (e) {
                          if (e instanceof CreatedDocumentError) setCreatedId(e.createdId)
                          setError(e instanceof Error ? e.message : '新图创建失败')
                        } finally {
                          adopting.current = false
                          setWorking(false)
                        }
                      }}
                    >
                      {createdId ? '重试打开已创建图' : '保存为新图并打开'}
                    </button>
                  )}
                </>
              ) : (
                <button type="button" className="button primary" disabled={working} onClick={generate}>
                  {working ? '正在排版…' : '生成预览'}
                </button>
              )}
            </div>
          </div>
        </footer>
      </div>
    </div>
  )
}
