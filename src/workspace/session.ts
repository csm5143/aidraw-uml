import {
  assertExistingCurrent,
  validateIncrementalCandidate,
  type IncrementalCandidate,
} from '../generation/reconcile'
import type { ExistingEdit } from '../generation/existing-draft'
import { EditorEngine } from '../core/editor'
import { emptyDiagram, type Diagram } from '../core/model'
import { emptySpec, type UseCaseSpec } from '../generation/spec'
import type { ActivityForm } from '../generation/activity-spec'
import type { StructuredDraftForm } from '../generation/structured-draft'
import { Autosave } from '../persistence/autosave'
import { inspectRecords, type Startup } from '../persistence/storage'
import { LibraryRepository, WORKSPACE_TAB_LIMIT, type LibrarySummary } from '../persistence/library'
import { ImportCommittedError } from '../persistence/import'

export type DiagramSession = {
  id: string
  isDraft?: boolean
  engine: EditorEngine
  autosave: Autosave
  startup: Startup
  structureEdit?: ExistingEdit
  activityForm?: ActivityForm
  structuredForm?: StructuredDraftForm
  draft: UseCaseSpec
  view?: { zoom: number; x: number; y: number }
  guard?: () => void
  downloadedRevision?: number
  unsubscribe?: () => void
}
export function hasDraftContent(session: DiagramSession) {
  const doc = session.engine.getSnapshot().document
  return doc.nodes.length > 0 || doc.edges.length > 0 || doc.title !== emptyDiagram(doc.diagramType).title
}
export class CreatedDocumentError extends ImportCommittedError {
  constructor(public createdId: string) {
    super('新图已创建，但暂时无法打开；请重试打开已创建图，勿重复另存。')
  }
}
export class WorkspaceSession {
  private sessions = new Map<string, DiagramSession>()
  private collectionTabs = new Map<string, string>()
  private listeners = new Set<() => void>()
  private keepCanvasOpen = false
  private snapshot: {
    active?: DiagramSession
    tabs: DiagramSession[]
    items: LibrarySummary[]
    busy: boolean
  } = { tabs: [], items: [], busy: false }
  constructor(
    public repository: LibraryRepository,
    public writable: boolean,
  ) {}
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }
  getSnapshot = () => this.snapshot
  private slot(id: string) {
    return this.snapshot.items.find((item) => item.id === id)?.collection?.id ?? id
  }
  private visibleTabs(selected?: string) {
    const slots = new Map<string, DiagramSession>()
    for (const [id, tab] of this.sessions) {
      const slot = this.slot(id)
      if (
        !slots.has(slot) ||
        id === (selected && this.slot(selected) === slot ? selected : this.collectionTabs.get(slot))
      )
        slots.set(slot, tab)
    }
    return [...slots.values()]
  }
  private emit(patch: Partial<typeof this.snapshot>) {
    this.snapshot = { ...this.snapshot, ...patch }
    this.snapshot = { ...this.snapshot, tabs: this.visibleTabs(this.snapshot.active?.id) }
    this.listeners.forEach((fn) => fn())
  }
  async refresh() {
    this.emit({
      items: (await this.repository.list()).map((item) => {
        const doc = this.sessions.get(item.id)?.engine.getSnapshot().document
        return doc
          ? {
              ...item,
              title: doc.title,
              diagramType: doc.diagramType,
              nodes: doc.nodes.length,
              edges: doc.edges.length,
            }
          : item
      }),
    })
  }
  async backup(skipProtected = false) {
    await this.prepare()
    const pack = await this.repository.backup(skipProtected)
    pack.diagrams = pack.diagrams.map((d) => this.sessions.get(d.id)?.engine.getSnapshot().document ?? d)
    if (new TextEncoder().encode(JSON.stringify(pack, null, 2)).length > 20 * 1024 * 1024)
      throw Error('整套备份超过 20MB，请分别下载图纸源文件')
    return pack
  }
  private async run<T>(fn: () => Promise<T>) {
    if (this.snapshot.busy) throw Error('正在切换或保存，请稍候')
    this.emit({ busy: true })
    try {
      return await fn()
    } finally {
      this.emit({ busy: false })
    }
  }
  async prepare(skipGuard = false) {
    const s = this.snapshot.active
    if (!s) return
    if (!skipGuard) s.guard?.()
    s.engine.flushEdit()
    s.autosave.schedule(s.engine.getSnapshot().document)
    await s.autosave.flush()
    if (this.writable && s.autosave.dirty) throw Error('当前图尚未保存，请重试保存或下载备份后继续')
  }
  private async load(id: string, { draft = false, background = false } = {}) {
    let s = this.sessions.get(id)
    const existing = !!s
    if (!s) {
      if (
        this.visibleTabs().length >= WORKSPACE_TAB_LIMIT &&
        !this.visibleTabs().some((tab) => this.slot(tab.id) === this.slot(id))
      )
        throw Error('最多同时打开 5 张图，请先关闭一个标签（会结束该图的撤销历史）')
      const records = await this.repository.records(id),
        inspected = inspectRecords(records),
        startup: Startup =
          inspected.status === 'empty'
            ? {
                ...inspected,
                status: 'protected',
                message: '图纸内容缺失，原记录已保留；请先备份或选择恢复副本。',
              }
            : inspected,
        doc = startup.document ?? { ...emptyDiagram(), id }
      if (doc.id !== id) throw Error('图纸身份不匹配')
      const engine = new EditorEngine(doc),
        autosave = new Autosave(
          this.repository.scope(id),
          this.writable && startup.status !== 'protected',
          engine.getSnapshot().document,
          draft ? 0 : undefined,
        )
      s = { id, isDraft: draft, engine, autosave, startup, draft: emptySpec() }
      this.sessions.set(id, s)
      s.unsubscribe = engine.subscribe(() => {
        autosave.schedule(engine.getSnapshot().document)
        this.emit({})
      })
    }
    if (background) return s
    try {
      await this.repository.activate(
        id,
        this.keepCanvasOpen ? this.visibleTabs(id).map((tab) => tab.id) : undefined,
      )
    } catch (error) {
      if (!existing) {
        s.unsubscribe?.()
        s.autosave.dispose()
        this.sessions.delete(id)
      }
      throw error
    }
    if (this.slot(id) !== id) this.collectionTabs.set(this.slot(id), id)
    this.emit({ active: s })
    await this.refresh()
    return s
  }
  open(id: string) {
    return this.run(async () => {
      await this.prepare()
      return this.load(id)
    })
  }
  async readDiagramForReview(id: string) {
    const live = this.sessions.get(id)
    if (live) {
      live.guard?.()
      live.engine.flushEdit()
      if (live.startup.status !== 'protected') return live.engine.getSnapshot().document
    } else {
      const stored = inspectRecords(await this.repository.records(id))
      if (stored.document?.id === id && stored.status !== 'protected') return stored.document
    }
    throw Error('有一张图纸无法读取，请在图纸库中检查。')
  }
  private async loadNewDraft(doc = emptyDiagram('free')) {
    const created = await this.repository.create(doc, true)
    return this.load(created.id, { draft: true })
  }
  async start(openCanvas = false) {
    const index = await this.repository.initialize()
    await this.refresh()
    this.keepCanvasOpen = openCanvas
    if (openCanvas) {
      const drafts = index.drafts ?? []
      const draftIds = new Set(drafts)
      const available = new Set(
        this.snapshot.items
          .filter((item) => !item.trashedAt && !item.unavailable && !item.protected)
          .map(({ id }) => id),
      )
      const tabs = Array.from(
        new Set([
          ...(index.openTabs ?? []).filter((id) => draftIds.has(id) || available.has(id)),
          ...[...drafts].reverse(),
        ]),
      ).slice(0, WORKSPACE_TAB_LIMIT)
      if (!tabs.length) {
        await this.loadNewDraft()
      } else {
        for (const id of tabs) await this.load(id, { draft: draftIds.has(id), background: true })
        const activeTab =
          index.activeId && tabs.includes(index.activeId)
            ? index.activeId
            : (drafts.find((id) => tabs.includes(id)) ?? tabs[0])
        await this.load(activeTab)
      }
      return
    }
    const available = this.snapshot.items.filter((i) => !i.trashedAt && !i.protected)
    const id = available.find((i) => i.id === index.activeId)?.id ?? available[0]?.id
    if (id) await this.open(id)
  }
  createDraft(doc = emptyDiagram('free')) {
    return this.run(async () => {
      await this.prepare()
      if (this.visibleTabs().length >= WORKSPACE_TAB_LIMIT) throw Error('请先关闭一个图纸标签，再新建')
      return this.loadNewDraft(doc)
    })
  }
  moveTab(id: string, anchor: string, side: 'before' | 'after') {
    return this.run(async () => {
      if (id === anchor || !this.sessions.has(id) || !this.sessions.has(anchor)) return
      const order = this.visibleTabs()
        .map((tab) => tab.id)
        .filter((key) => key !== id)
      order.splice(order.indexOf(anchor) + Number(side === 'after'), 0, id)
      if (order.every((key, index) => key === this.snapshot.tabs[index]?.id)) return
      if (this.keepCanvasOpen) await this.repository.setOpenTabs(order)
      const slots = new Map(order.map((key, i) => [this.slot(key), i]))
      this.sessions = new Map(
        [...this.sessions].sort(([a], [b]) => slots.get(this.slot(a))! - slots.get(this.slot(b))!),
      )
      this.emit({})
    })
  }
  renameTab(id: string, name: string) {
    return this.run(async () => {
      const tab = this.sessions.get(id)
      if (!tab || !this.writable || !tab.autosave.enabled) throw Error('这张图纸无法重命名')
      const title = name.trim()
      if (!title || title.length > 100) throw Error('请输入 1 至 100 个字符的图纸名称')
      tab.guard?.()
      tab.engine.flushEdit()
      tab.engine.commit('重命名图纸', (doc) => {
        doc.title = title
      })
      await tab.autosave.flush()
      if (tab.autosave.dirty) throw Error('新名称尚未保存到本机，请重试')
      await this.refresh()
    })
  }
  duplicateTab(id: string) {
    return this.run(async () => {
      const tab = this.sessions.get(id)
      if (!tab || !this.writable || tab.startup.status === 'protected') throw Error('这张图纸无法复制')
      if (this.visibleTabs().length >= WORKSPACE_TAB_LIMIT) throw Error('请先关闭一个图纸标签，再复制')
      await this.prepare()
      tab.guard?.()
      tab.engine.flushEdit()
      const doc = tab.engine.getSnapshot().document
      const copy = { ...doc, title: doc.title.slice(0, 96) + ' 副本' }
      if (tab.isDraft) return this.loadNewDraft(copy)
      const created = await this.repository.create(copy)
      try {
        return await this.load(created.id)
      } catch {
        await this.refresh().catch(() => {})
        throw new CreatedDocumentError(created.id)
      }
    })
  }
  saveActive() {
    return this.run(async () => {
      const active = this.snapshot.active
      if (!active || !this.writable || !active.autosave.enabled) throw Error('当前图纸无法写入本机')
      await this.prepare()
      if (!active.isDraft) return
      await this.repository.saveDraft(active.id)
      active.isDraft = false
      this.emit({})
      await this.refresh()
    })
  }
  create(doc: Diagram = emptyDiagram(), fromDialog = false, importing = false, verify?: () => void) {
    return this.run(async () => {
      await this.prepare(fromDialog)
      if (this.visibleTabs().length >= WORKSPACE_TAB_LIMIT) throw Error('请先关闭一个图纸标签，再新建')
      verify?.()
      const created = await this.repository.create(doc)
      try {
        return await this.load(created.id)
      } catch (error) {
        if (importing) {
          await this.refresh().catch(() => {})
          throw new ImportCommittedError(
            '图纸已导入，可从图纸库重试打开；请勿重复导入。' + (error instanceof Error ? error.message : ''),
          )
        }
        await this.refresh().catch(() => {})
        throw new CreatedDocumentError(created.id)
      }
    })
  }
  saveCollection(id: string, title: string, documents: Diagram[]) {
    return this.run(async () => {
      if (!this.writable) throw Error('当前图纸库无法写入本机')
      const collection = await this.repository.saveCollection(id, title, documents)
      await this.refresh()
      return collection.diagramIds
    })
  }
  createExisting(candidate: IncrementalCandidate, edit: ExistingEdit, engine: EditorEngine) {
    const source = this.snapshot.active
    const verify = () => {
      if (!this.writable || source?.engine !== engine || this.snapshot.active !== source)
        throw Error('当前会话不可另存，请重新打开结构修改')
      assertExistingCurrent(engine, edit, candidate)
      validateIncrementalCandidate(edit, candidate)
    }
    verify()
    return this.create(candidate.document, true, false, verify)
  }
  openCreated(id: string) {
    return this.run(async () => {
      await this.prepare(true)
      return this.load(id)
    })
  }
  saveTemplate() {
    return this.run(async () => {
      await this.prepare()
      const active = this.snapshot.active
      if (!active) throw Error('请先打开一张图纸')
      await this.repository.saveTemplate(active.engine.getSnapshot().document)
    })
  }
  private neighbor(id: string) {
    const tabs = this.visibleTabs()
    const index = tabs.findIndex((tab) => tab.id === id)
    return index >= 0 ? (tabs[index + 1] ?? tabs[index - 1]) : tabs.at(-1)
  }
  close(id: string, discardEmpty = false) {
    return this.run(async () => {
      const s = this.sessions.get(id)
      if (!s) return
      if (s === this.snapshot.active) await this.prepare()
      else {
        await s.autosave.flush()
        if (this.writable && s.autosave.dirty) throw Error('该图仍有未保存内容')
      }
      if (
        !this.writable &&
        s.autosave.dirty &&
        s.downloadedRevision !== s.engine.getSnapshot().document.revision
      )
        throw Error('此图仅在内存且有改动，请先下载最新源文件再关闭标签')
      const next = this.neighbor(id)
      const active = this.snapshot.active === s
      let replacement: Diagram | undefined
      if (s.isDraft) {
        if (active && !next && this.keepCanvasOpen) {
          if (!discardEmpty && !hasDraftContent(s) && s.engine.getSnapshot().document.diagramType === 'free')
            return
          replacement = emptyDiagram('free')
        }
        await this.repository.discardDraft(id, next?.id, replacement)
      } else if (active) {
        if (next) await this.repository.activate(next.id)
        else if (this.keepCanvasOpen) await this.loadNewDraft()
      }
      s.unsubscribe?.()
      s.autosave.dispose()
      this.sessions.delete(id)
      if (replacement) {
        this.emit({ active: undefined })
        await this.load(replacement.id, { draft: true })
      } else if (this.snapshot.active === s) {
        this.emit({ active: next })
      } else this.emit({})
      if (this.keepCanvasOpen) await this.repository.setOpenTabs(this.visibleTabs().map((tab) => tab.id))
    })
  }
  closeCollection(id: string) {
    return this.run(async () => {
      const slot = this.slot(id)
      const closing = [...this.sessions.values()].filter((tab) => this.slot(tab.id) === slot)
      if (!closing.length) return
      const previousActive = this.snapshot.active
      const active = closing.some((tab) => tab === previousActive)
      const next = this.neighbor(id)
      if (active) await this.prepare()
      for (const tab of closing) {
        await tab.autosave.flush()
        if (tab.autosave.dirty) throw Error('集合中有图纸尚未保存，请保存后再关闭')
      }
      const previousSessions = this.sessions
      this.sessions = new Map([...previousSessions].filter(([tabId]) => this.slot(tabId) !== slot))
      try {
        if (active && next) await this.load(next.id)
        else if (active && this.keepCanvasOpen) await this.loadNewDraft()
        else {
          if (this.keepCanvasOpen) await this.repository.setOpenTabs(this.visibleTabs().map((tab) => tab.id))
          this.emit(active ? { active: undefined } : {})
        }
      } catch (error) {
        for (const [tabId, tab] of this.sessions) {
          if (previousSessions.has(tabId)) continue
          tab.unsubscribe?.()
          tab.autosave.dispose()
        }
        this.sessions = previousSessions
        this.emit({ active: previousActive })
        throw error
      }
      this.collectionTabs.delete(slot)
      for (const tab of closing) {
        tab.unsubscribe?.()
        tab.autosave.dispose()
      }
    })
  }
  deleteDiagram(id: string) {
    return this.run(async () => {
      await this.prepare()
      const target = this.sessions.get(id)
      if (target) {
        if (target !== this.snapshot.active) {
          target.guard?.()
          target.engine.flushEdit()
          target.autosave.schedule(target.engine.getSnapshot().document)
        }
        await target.autosave.flush()
        if (
          target.autosave.dirty &&
          (this.writable || target.downloadedRevision !== target.engine.getSnapshot().document.revision)
        )
          throw Error('此图有未保存改动，请先保存或下载最新源文件再删除')
      }
      const active = this.snapshot.active?.id === id
      const adjacent = this.neighbor(id)
      const slot = this.slot(id)
      const next = await this.repository.deleteDiagram(id)
      target?.unsubscribe?.()
      target?.autosave.dispose()
      this.sessions.delete(id)
      if (this.collectionTabs.get(slot) === id) this.collectionTabs.delete(slot)
      if (active) this.emit({ active: undefined })
      await this.refresh()
      if (active) {
        const openTab = adjacent ?? this.visibleTabs().at(-1)
        if (openTab) await this.load(openTab.id)
        else if (this.keepCanvasOpen) await this.loadNewDraft()
        else if (next) await this.load(next)
      }
    })
  }
  async dispose() {
    await Promise.all(
      [...this.sessions.values()].map(async (s) => {
        s.unsubscribe?.()
        await s.autosave.flush()
        await s.autosave.shutdown()
      }),
    )
    this.sessions.clear()
    this.listeners.clear()
  }
  get dirty() {
    return [...this.sessions.values()].some((s) => s.autosave.dirty || s.engine.hasDraft)
  }
}
