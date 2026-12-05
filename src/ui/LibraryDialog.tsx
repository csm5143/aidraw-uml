import { ImportDialog } from './ImportDialog'
import { useDialogExit } from './useDialogExit'
import { useViewChange } from './change-feedback'
import { readImportFile, ImportCommittedError, type ImportPlan } from '../persistence/import'
import { umlTemplates } from '../core/uml-samples'
import { diagramDefinitions } from '../core/uml'
import { emptyDiagram, type Diagram, type DiagramType } from '../core/model'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { ChevronDown, Copy, FileText, Folder, FolderOpen, Layers, Pencil, Search, Trash2, X } from 'lucide-react'
import { WorkspaceSession } from '../workspace/session'
import { compileSpec } from '../generation/compile'
import { generationCases } from '../generation/catalogue'
import { GenerationPreview } from './GenerationPreview'
import { downloadRaw } from '../persistence/storage'
import type { LocalTemplate } from '../persistence/library'

const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })
const formatDate = (date?: string) =>
  date && Number.isFinite(Date.parse(date)) ? dateFormat.format(new Date(date)) : ''

function LibraryCard({
  title,
  meta,
  note,
  children,
}: {
  title: string
  meta: string
  note?: string
  children: ReactNode
}) {
  return (
    <article>
      <div className="library-card-heading">
        <span className="library-item-icon">
          <FileText size={18} aria-hidden="true" />
        </span>
        <div>
          <strong title={title}>{title}</strong>
          <small>{meta}</small>
        </div>
      </div>
      {note && <p>{note}</p>}
      <div className="library-card-actions">{children}</div>
    </article>
  )
}

export function LibraryDialog({
  workspace,
  onClose,
  initialTab = 'diagrams',
}: {
  workspace: WorkspaceSession
  onClose: () => void
  initialTab?: 'diagrams' | 'templates'
}) {
  const state = useSyncExternalStore(workspace.subscribe, workspace.getSnapshot)
  const [tab, setTab] = useState<'diagrams' | 'templates'>(initialTab),
    [query, setQuery] = useState(''),
    [type, setType] = useState<DiagramType | ''>(''),
    [error, setError] = useState(''),
    [working, setWorking] = useState(false),
    [templates, setTemplates] = useState<LocalTemplate[]>([]),
    [preview, setPreview] = useState<{ document: Diagram; warnings: string[] } | null>(null)
  const [importPlan, setImportPlan] = useState<ImportPlan | null>(null)
  const file = useRef<HTMLInputElement>(null),
    importTrigger = useRef<HTMLButtonElement>(null),
    dialog = useRef<HTMLDivElement>(null),
    previewTrigger = useRef<{ id: string; scrollTop: number } | null>(null),
    list = useRef<HTMLDivElement>(null),
    composing = useRef(false),
    alive = useRef(true)
  const { closing, dismiss } = useDialogExit(dialog)
  useViewChange(dialog, preview ? 'preview' : tab, '.library-content-area, .library-template-preview')
  const closeLibrary = () => dismiss(onClose)
  useEffect(() => {
    alive.current = true
    const prior = document.activeElement as HTMLElement
    dialog.current?.querySelector<HTMLElement>('button')?.focus()
    void workspace.refresh().catch((e) => setError(e.message))
    void workspace.repository
      .templates()
      .then(setTemplates)
      .catch((e) => setError(e.message))
    return () => {
      alive.current = false
      prior?.focus()
    }
  }, [workspace])
  const wasImporting = useRef(false)
  useLayoutEffect(() => {
    if (!importPlan && wasImporting.current) importTrigger.current?.focus({ preventScroll: true })
    wasImporting.current = !!importPlan
  }, [importPlan])
  useLayoutEffect(() => {
    if (preview) dialog.current?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true })
    else if (previewTrigger.current !== null) {
      const { id, scrollTop } = previewTrigger.current
      if (list.current) list.current.scrollTop = scrollTop
      list.current?.querySelector<HTMLElement>(`[data-template="${CSS.escape(id)}"]`)?.focus({ preventScroll: true })
      previewTrigger.current = null
    }
  }, [preview])
  const run = async (fn: () => unknown) => {
    if (composing.current) {
      setError('请先完成输入法组词')
      return
    }
    if (working || state.busy) return
    setWorking(true)
    setError('')
    try {
      await fn()
      if (alive.current) {
        await workspace.refresh()
        setTemplates(await workspace.repository.templates())
      }
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : '操作失败')
    } finally {
      if (alive.current) setWorking(false)
    }
  }
  const close = () => {
    if (composing.current) {
      setError('请先完成输入法组词')
      return
    }
    if (!working && !state.busy) closeLibrary()
  }
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null)
  const search = query.trim().toLocaleLowerCase()
  const matches = (title: string, kind?: DiagramType) =>
    (!type || type === kind) &&
    (title.toLocaleLowerCase().includes(search) || (!!kind && diagramDefinitions[kind].name.includes(search)))
  const diagrams = state.items.filter(
    (item) =>
      !item.trashedAt &&
      (matches(item.title, item.diagramType) ||
        (!!item.collection && matches(item.collection.title, item.diagramType))),
  )
  const folders = new Map<string, typeof diagrams>()
  const standalone: typeof diagrams = []
  for (const item of diagrams) {
    if (item.collection) {
      const folder = folders.get(item.collection.id)
      if (folder) folder.push(item)
      else folders.set(item.collection.id, [item])
    } else standalone.push(item)
  }
  const diagramCard = (item: (typeof diagrams)[number]) => {
    const kind = item.diagramType ? diagramDefinitions[item.diagramType].name : '受保护图纸'
    const date = formatDate(item.updatedAt)
    return (
      <LibraryCard
        key={item.id}
        title={item.title}
        meta={[kind, date].filter(Boolean).join(' · ')}
        note={item.protected ? (item.unavailable ?? '原始记录受保护') : undefined}
      >
        <button
          className="button library-open-diagram"
          disabled={working || state.busy || !!item.unavailable}
          onClick={() =>
            void run(async () => {
              await workspace.open(item.id)
              closeLibrary()
            })
          }
        >
          打开
        </button>
        <div className="library-card-tools">
          <button
            className="tool"
            aria-label="复制图纸"
            title="复制图纸"
            disabled={working || state.busy || item.protected}
            onClick={() =>
              void run(async () => {
                const doc = await workspace.readDiagramForReview(item.id)
                await workspace.create({ ...doc, title: doc.title.slice(0, 96) + ' 副本' })
                closeLibrary()
              })
            }
          >
            <Copy size={16} aria-hidden="true" />
          </button>
          <button
            className="tool"
            aria-label="重命名图纸"
            title="重命名图纸"
            disabled={working || state.busy || item.protected}
            onClick={() => setRenaming({ id: item.id, name: item.title })}
          >
            <Pencil size={16} aria-hidden="true" />
          </button>
          <button
            className="tool library-delete"
            aria-label="删除图纸"
            title="删除图纸"
            disabled={working || state.busy || !workspace.writable || item.protected}
            onClick={() => {
              if (window.confirm(`确定永久删除图纸「${item.title}」？`))
                void run(() => workspace.deleteDiagram(item.id))
            }}
          >
            <Trash2 size={16} aria-hidden="true" />
          </button>
        </div>
      </LibraryCard>
    )
  }
  const localTemplates = templates.filter((item) => matches(item.title, item.document.diagramType))
  const examples =
    tab === 'templates'
      ? [
          ...generationCases.map(({ spec }) => ({
            title: spec.title,
            type: 'usecase' as const,
            compile: () => compileSpec(spec),
          })),
          ...umlTemplates.map(({ type, title, create }) => ({
            title,
            type,
            compile: () => ({ document: create(), warnings: [] }),
          })),
        ].filter((sample) => matches(sample.title, sample.type))
      : []
  const openPreview = (trigger: HTMLButtonElement, compile: () => NonNullable<typeof preview>) => {
    try {
      const candidate = compile()
      if (trigger.dataset.template) {
        previewTrigger.current = { id: trigger.dataset.template, scrollTop: list.current?.scrollTop ?? 0 }
      }
      setError('')
      setPreview(candidate)
    } catch (e) {
      setError(e instanceof Error ? e.message : '无法打开模板')
    }
  }
  const EmptyIcon = tab === 'templates' ? Layers : FileText
  const filtered = Boolean(search || type)
  if (importPlan)
    return (
      <ImportDialog
        plan={importPlan}
        count={state.items.length}
        tabs={state.tabs.length}
        close={() => setImportPlan(null)}
        onImported={importPlan.kind === 'single' ? onClose : () => setImportPlan(null)}
        commit={async () => {
          await workspace.prepare()
          if (importPlan.kind === 'project') {
            await workspace.repository.importProject({
              projectVersion: 1,
              diagrams: importPlan.documents,
              ...(importPlan.collections && { collections: importPlan.collections }),
            })
            try {
              await workspace.refresh()
            } catch {
              throw new ImportCommittedError(
                '图纸已导入，列表读取失败；请关闭后重新打开图纸库，避免重复导入。',
              )
            }
          } else {
            await workspace.create(importPlan.documents[0], false, true)
          }
        }}
      />
    )
  return (
    <div className="modal-backdrop" data-dialog-scrim={closing ? 'closing' : 'open'}>
      <div
        ref={dialog}
        className="library-dialog"
        data-dialog-phase={closing ? 'closing' : 'open'}
        inert={closing}
        role="dialog"
        aria-modal="true"
        aria-labelledby="library-dialog-title"
        onCompositionStartCapture={() => {
          composing.current = true
        }}
        onCompositionEndCapture={() => {
          composing.current = false
        }}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
            e.preventDefault()
            const backup = dialog.current?.querySelector<HTMLDetailsElement>('.library-backup[open]')
            if (backup) {
              backup.open = false
              backup.querySelector('summary')?.focus()
            } else if (preview) setPreview(null)
            else close()
          }
          if (e.key === 'Tab') {
            const list = [
              ...dialog.current!.querySelectorAll<HTMLElement>(
                'button:not(:disabled),input:not(:disabled),select:not(:disabled),summary,[tabindex="0"]',
              ),
            ].filter((n) => n.getClientRects().length)
            if (e.shiftKey && document.activeElement === list[0]) {
              e.preventDefault()
              list.at(-1)?.focus()
            } else if (!e.shiftKey && document.activeElement === list.at(-1)) {
              e.preventDefault()
              list[0]?.focus()
            }
          }
        }}
      >
        <header className="library-heading">
          <h2 id="library-dialog-title" tabIndex={-1}>
            {preview ? preview.document.title : '图纸库'}
          </h2>
          <button className="tool" disabled={working || state.busy} aria-label="关闭图纸库" onClick={close}>
            <X size={20} />
          </button>
        </header>
        {preview ? (
          <>
            <div className="library-template-preview">
              <GenerationPreview candidate={preview} />
            </div>
            {preview.warnings.length > 0 && (
              <div className="library-error" role="status">
                {preview.warnings.map((warning, i) => (
                  <p key={i}>{warning}</p>
                ))}
              </div>
            )}
            <footer>
              <button className="button" onClick={() => setPreview(null)}>
                返回模板库
              </button>
              <button
                className="button primary"
                disabled={working}
                onClick={() =>
                  void run(async () => {
                    await workspace.create(preview.document)
                    closeLibrary()
                  })
                }
              >
                从模板创建新图
              </button>
            </footer>
          </>
        ) : (
          <>
            <div className="library-controls">
              <nav aria-label="图纸库视图">
                {(
                  [
                    ['diagrams', '图纸'],
                    ['templates', '模板'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    className={tab === id ? 'selected' : ''}
                    aria-pressed={tab === id}
                    onClick={() => {
                      setTab(id)
                      setRenaming(null)
                    }}
                  >
                    {label}
                  </button>
                ))}
              </nav>
              <label className="library-search">
                <Search size={15} aria-hidden="true" />
                <input
                  type="search"
                  aria-label="搜索图纸或模板"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索名称…"
                />
              </label>
              <select
                aria-label="图种"
                value={type}
                onChange={(e) => setType(e.target.value as DiagramType | '')}
              >
                <option value="">全部图种</option>
                {(Object.keys(diagramDefinitions) as DiagramType[]).map((t) => (
                  <option key={t} value={t}>
                    {diagramDefinitions[t].name}
                  </option>
                ))}
              </select>
              {tab === 'diagrams' && (
                <button
                  className="button primary"
                  disabled={working || state.busy}
                  onClick={() =>
                    void run(async () => {
                      await workspace.createDraft(emptyDiagram(type || 'free'))
                      closeLibrary()
                    })
                  }
                >
                  新建空白图
                </button>
              )}
            </div>
            <div className="library-content-area" ref={list}>
              {tab === 'templates' ? (
                <>
                  {localTemplates.length > 0 && (
                    <section className="library-section" aria-label="我的模板">
                      {examples.length > 0 && <h3>我的模板</h3>}
                      <div className="library-cards">
                        {localTemplates.map((template) => (
                          <LibraryCard
                            key={template.id}
                            title={template.title}
                            meta={diagramDefinitions[template.document.diagramType].name}
                          >
                            <button
                              className="button primary"
                              data-template={template.id}
                              onClick={(e) =>
                                openPreview(e.currentTarget, () => ({
                                  document: template.document,
                                  warnings: [],
                                }))
                              }
                            >
                              预览模板
                            </button>
                            <button
                              className="button"
                              disabled={working}
                              onClick={() => setRenaming({ id: template.id, name: template.title })}
                            >
                              改名
                            </button>
                            <button
                              className="button danger"
                              disabled={working || state.busy || !workspace.writable}
                              onClick={() => {
                                if (window.confirm(`确定永久删除模板「${template.title}」？`))
                                  void run(() => workspace.repository.deleteTemplate(template.id))
                              }}
                            >
                              删除模板
                            </button>
                          </LibraryCard>
                        ))}
                      </div>
                    </section>
                  )}
                  {examples.length > 0 && (
                    <section className="library-section" aria-label="内置模板">
                      {localTemplates.length > 0 && <h3>内置模板</h3>}
                      <div className="library-cards">
                        {examples.map((example) => (
                          <LibraryCard
                            key={example.title}
                            title={example.title}
                            meta={diagramDefinitions[example.type].name}
                          >
                            <button
                              className="button"
                              data-template={example.title}
                              onClick={(e) => openPreview(e.currentTarget, example.compile)}
                            >
                              预览模板
                            </button>
                          </LibraryCard>
                        ))}
                      </div>
                    </section>
                  )}
                </>
              ) : (
                <>
                  {folders.size > 0 && (
                    <section className="library-section" aria-labelledby="library-folders-title">
                      <h3 id="library-folders-title">文件夹</h3>
                      <div className="library-folders">
                        {[...folders].map(([id, items]) => {
                          const title = items[0].collection!.title
                          return (
                            <details key={id} className="library-collection" open={!!search || !!type}>
                              <summary>
                                <span className="library-item-icon library-folder-icon">
                                  <Folder size={20} aria-hidden="true" />
                                  <FolderOpen size={20} aria-hidden="true" />
                                </span>
                                <strong title={title}>{title}</strong>
                                <span className="library-folder-count">{items.length} 张图</span>
                                <ChevronDown className="library-folder-chevron" size={16} aria-hidden="true" />
                              </summary>
                              <div className="library-cards">
                                {items
                                  .sort((a, b) => a.collection!.position - b.collection!.position)
                                  .map(diagramCard)}
                              </div>
                            </details>
                          )
                        })}
                      </div>
                    </section>
                  )}
                  {standalone.length > 0 && (
                    <section className="library-section" aria-labelledby="library-diagrams-title">
                      <h3 id="library-diagrams-title">独立图纸</h3>
                      <div className="library-cards">{standalone.map(diagramCard)}</div>
                    </section>
                  )}
                </>
              )}
              {(tab === 'templates'
                ? examples.length === 0 && localTemplates.length === 0
                : diagrams.length === 0) && (
                <div className="library-empty" role="status">
                  <EmptyIcon size={24} aria-hidden="true" />
                  <p>{filtered ? '没有匹配的内容' : tab === 'templates' ? '暂无模板' : '暂无图纸'}</p>
                  {filtered && (
                    <button
                      className="button"
                      onClick={() => {
                        setQuery('')
                        setType('')
                      }}
                    >
                      清除筛选
                    </button>
                  )}
                </div>
              )}
              {renaming && (
                <div className="library-rename">
                  <input
                    autoFocus
                    aria-label="新的图纸或模板名称"
                    maxLength={100}
                    value={renaming.name}
                    onChange={(e) => setRenaming({ ...renaming, name: e.target.value })}
                  />
                  <button
                    className="button primary"
                    disabled={working}
                    onClick={() =>
                      void run(async () => {
                        const name = renaming.name.trim()
                        if (!name) throw Error('名称不能为空')
                        if (tab === 'templates') await workspace.repository.renameTemplate(renaming.id, name)
                        else {
                          await workspace.open(renaming.id)
                          const s = workspace.getSnapshot().active!
                          s.engine.commit('修改图纸名称', (d) => {
                            d.title = name
                          })
                          await s.autosave.flush()
                          if (workspace.writable && s.autosave.dirty) throw Error('改名尚未保存，请重试')
                        }
                        setRenaming(null)
                      })
                    }
                  >
                    保存名称
                  </button>
                  <button className="button" onClick={() => setRenaming(null)}>
                    取消改名
                  </button>
                </div>
              )}
            </div>
            {tab === 'diagrams' && (
              <footer>
                <button
                  className="button"
                  title="支持图纸源文件和整套备份"
                  ref={importTrigger}
                  disabled={working}
                  onClick={() => file.current?.click()}
                >
                  导入
                </button>
                <details
                  className="library-backup"
                  onBlur={(e) => {
                    if (!working && !e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false
                  }}
                >
                  <summary className="button">
                    备份 <ChevronDown size={14} aria-hidden="true" />
                  </summary>
                  <div className="library-backup-options">
                    <button
                      className="button"
                      disabled={working || state.busy}
                      title="包含正常图纸"
                      onClick={() =>
                        void run(async () => {
                          downloadRaw(await workspace.backup(), 'AIdraw图纸备份.aidraw-project.json')
                        })
                      }
                    >
                      下载整套源文件
                    </button>
                    {state.items.some((i) => i.protected) && (
                      <button
                        className="button"
                        disabled={working}
                        onClick={() =>
                          void run(async () =>
                            downloadRaw(
                              await workspace.backup(true),
                              'AIdraw正常图纸备份.aidraw-project.json',
                            ),
                          )
                        }
                      >
                        仅下载正常图
                      </button>
                    )}
                    <button
                      className="button"
                      disabled={working}
                      onClick={() =>
                        void run(async () =>
                          downloadRaw(await workspace.repository.raw(), 'AIdraw本机原始记录.json'),
                        )
                      }
                    >
                      下载本机原始记录
                    </button>
                  </div>
                </details>
              </footer>
            )}
            <input
              ref={file}
              type="file"
              hidden
              accept=".json"
              onChange={(e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (!f) return
                void run(async () => {
                  const plan = await readImportFile(f)
                  if (alive.current) setImportPlan(plan)
                })
              }}
            />
          </>
        )}
        {error && (
          <p role="alert" className="library-error">
            {error}
          </p>
        )}
        {!workspace.writable && (
          <p className="library-error">
            此窗口仅在内存编辑，图纸库变化不会写入本机。请下载备份，关闭主窗口后重新读取接管。
          </p>
        )}
      </div>
    </div>
  )
}
