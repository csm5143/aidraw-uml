import { collectionSchema, decodeProject, decodeProjectCollections, type DiagramCollection } from './import'
import { openDB } from 'idb'
import { z } from 'zod'
import { clone, newId, validateDiagram, type Diagram } from '../core/model'
import { DocumentRepository, inspectRecords, savedRecord, type Records, type RecordStore } from './storage'

const INDEX = 'library-v1',
  LEGACY = 'library-legacy-backup-v1',
  TEMPLATES = 'library-templates-v1'
export const LIBRARY_DIAGRAM_LIMIT = 100
export const WORKSPACE_TAB_LIMIT = 5
const key = (id: string) => `library-diagram:${id}`
const indexSchema = z
  .object({
    libraryVersion: z.literal(1),
    order: z.array(z.string()).max(LIBRARY_DIAGRAM_LIMIT),
    drafts: z.array(z.string()).max(WORKSPACE_TAB_LIMIT).optional(),
    openTabs: z.array(z.string()).max(WORKSPACE_TAB_LIMIT).optional(),
    activeId: z.string().optional(),
    collections: z.array(collectionSchema).max(LIBRARY_DIAGRAM_LIMIT).optional(),
  })
  .strict()
export type LibraryIndex = z.infer<typeof indexSchema>
export type LibraryEntry = { records: Records; updatedAt: string; trashedAt?: string }
export type LocalTemplate = { id: string; title: string; document: Diagram; trashedAt?: string }
export type LibrarySummary = {
  id: string
  title: string
  diagramType?: Diagram['diagramType']
  updatedAt: string
  trashedAt?: string
  protected: boolean
  unavailable?: string
  nodes: number
  edges: number
  collection?: { id: string; title: string; position: number }
}
async function readLibraryKeys(selected?: string[], databaseName = 'aidraw-studio'): Promise<Records> {
  const db = await openDB(databaseName, 1, {
    upgrade(db) {
      db.createObjectStore('documents')
    },
  })
  try {
    const tx = db.transaction('documents', 'readonly'),
      keys = selected ?? (await tx.store.getAllKeys()),
      values = selected ? await Promise.all(selected.map((k) => tx.store.get(k))) : await tx.store.getAll()
    await tx.done
    return Object.fromEntries(keys.map((k, i) => [String(k), values[i]]))
  } finally {
    db.close()
  }
}
export function createLibraryStore(databaseName: string): RecordStore {
  return {
    read: () => readLibraryKeys(undefined, databaseName),
    async write(changes) {
      const db = await openDB(databaseName, 1, {
        upgrade(db) {
          db.createObjectStore('documents')
        },
      })
      try {
        const tx = db.transaction('documents', 'readwrite'),
          done = tx.done
        void done.catch(() => {})
        try {
          for (const [k, v] of Object.entries(changes)) {
            if (v === undefined) await tx.store.delete(k)
            else await tx.store.put(v, k)
          }
          await done
        } catch (e) {
          try {
            tx.abort()
          } catch {
            /* already aborted */
          }
          await done.catch(() => {})
          throw e
        }
      } finally {
        db.close()
      }
    },
  }
}
export const libraryStore = createLibraryStore('aidraw-studio')
export class MemoryLibraryStore implements RecordStore {
  constructor(public data: Records = {}) {}
  async read() {
    return clone(this.data)
  }
  async write(changes: Records) {
    this.data = { ...this.data, ...clone(changes) }
    for (const [k, v] of Object.entries(changes)) if (v === undefined) delete this.data[k]
  }
}
function indexOf(records: Records): LibraryIndex {
  const index = indexSchema.parse(records[INDEX])
  const ids = [...index.order, ...(index.drafts ?? [])]
  if (new Set(ids).size !== ids.length) throw Error('图纸库索引重复，已保留原记录')
  return index
}
function withoutDiagrams(index: LibraryIndex, removed: ReadonlySet<string>): LibraryIndex {
  return {
    ...index,
    order: index.order.filter((id) => !removed.has(id)),
    ...(index.openTabs && { openTabs: index.openTabs.filter((id) => !removed.has(id)) }),
    ...(index.collections && {
      collections: index.collections.flatMap((group) => {
        const diagramIds = group.diagramIds.filter((id) => !removed.has(id))
        return diagramIds.length ? [{ ...group, diagramIds }] : []
      }),
    }),
    activeId: index.activeId && removed.has(index.activeId) ? undefined : index.activeId,
  }
}
function entryOf(records: Records, id: string): LibraryEntry {
  const e = records[key(id)] as LibraryEntry | undefined
  if (
    !e ||
    typeof e !== 'object' ||
    Array.isArray(e) ||
    !e.records ||
    typeof e.records !== 'object' ||
    Array.isArray(e.records) ||
    typeof e.updatedAt !== 'string' ||
    !Number.isFinite(Date.parse(e.updatedAt)) ||
    (e.trashedAt !== undefined &&
      (typeof e.trashedAt !== 'string' || !Number.isFinite(Date.parse(e.trashedAt))))
  )
    throw Error('图纸记录缺失或不兼容，原记录已保留')
  return e
}
function summaryOf(records: Records, id: string): LibrarySummary {
  try {
    const entry = entryOf(records, id),
      state = inspectRecords(entry.records),
      doc = state.document
    if (doc && doc.id !== id) throw Error('图纸身份不匹配，原记录受保护')
    return {
      id,
      title: doc?.title ?? '受保护的图纸',
      diagramType: doc?.diagramType,
      updatedAt: entry.updatedAt,
      trashedAt: entry.trashedAt,
      protected: state.status !== 'loaded',
      nodes: doc?.nodes.length ?? 0,
      edges: doc?.edges.length ?? 0,
    }
  } catch (error) {
    return {
      id,
      title: '受保护的图纸',
      updatedAt: '',
      protected: true,
      nodes: 0,
      edges: 0,
      unavailable: error instanceof Error ? error.message : '记录不可用',
    }
  }
}
export class LibraryRepository {
  private tail: Promise<unknown> = Promise.resolve()
  private cancelled = false
  cancel() {
    this.cancelled = true
  }
  constructor(private store: RecordStore = libraryStore) {}
  private read(keys?: string[]) {
    return this.store === libraryStore ? readLibraryKeys(keys) : this.store.read()
  }
  private edit<T>(fn: (r: Records) => { changes: Records; result: T }, keys?: string[]): Promise<T> {
    const next = this.tail
      .catch(() => {})
      .then(async () => {
        const plan = fn(await this.read(keys))
        if (this.cancelled) throw Error('图纸库操作已取消，原记录保留')
        await this.store.write(plan.changes)
        return plan.result
      })
    this.tail = next
    return next
  }
  async initialize() {
    return this.edit((r) => {
      if (r[INDEX] !== undefined) {
        const i = indexOf(r)
        const removed = new Set(
          i.order.filter(
            (id) => !!(r[key(id)] as LibraryEntry | undefined)?.trashedAt && !!summaryOf(r, id).trashedAt,
          ),
        )
        if (!removed.size) return { changes: {}, result: i }
        // Keep legacy deleted records available in the raw backup without counting them as live diagrams.
        const index = withoutDiagrams(i, removed)
        return { changes: { [INDEX]: index }, result: index }
      }
      const legacy = Object.fromEntries(
        ['current', 'recovery', 'beforeRestore', 'quarantine'].map((k) => [k, r[k]]),
      )
      const state = inspectRecords(legacy),
        hasLegacy = Object.values(legacy).some((v) => v !== undefined)
      const id = state.document?.id ?? newId(),
        index: LibraryIndex = {
          libraryVersion: 1,
          order: hasLegacy ? [id] : [],
          ...(hasLegacy ? { activeId: id } : {}),
        }
      return {
        changes: {
          [INDEX]: index,
          [LEGACY]: clone(legacy),
          ...(hasLegacy
            ? { [key(id)]: { records: clone(legacy), updatedAt: new Date().toISOString() } }
            : {}),
        },
        result: index,
      }
    })
  }
  async list() {
    const records = await this.store.read(),
      index = indexOf(records)
    const collections = new Map(
      (index.collections ?? []).flatMap(({ id, title, diagramIds }) =>
        diagramIds.map((diagramId, position) => [diagramId, { id, title, position }] as const),
      ),
    )
    return index.order
      .map((id) => ({ ...summaryOf(records, id), collection: collections.get(id) }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }
  async index() {
    return indexOf(await this.read([INDEX]))
  }
  async raw() {
    return this.store.read()
  }
  async records(id: string) {
    const records = await this.read([key(id)]),
      item = summaryOf(records, id)
    if (item.unavailable) throw Error(item.unavailable)
    if (item.trashedAt) throw Error('图纸已删除')
    return clone(entryOf(records, id).records)
  }
  scope(id: string) {
    return new DocumentRepository({
      read: async () => {
        const raw = await this.read([key(id)])
        const item = summaryOf(raw, id)
        if (item.unavailable) throw Error(item.unavailable)
        const entry = entryOf(raw, id)
        if (entry.trashedAt) throw Error('图纸已删除，不能继续保存')
        return clone(entry.records)
      },
      write: (changes) =>
        this.edit(
          (r) => {
            const e = entryOf(r, id)
            if (e.trashedAt) throw Error('图纸已删除，不能继续保存')
            const current = changes.current
            if (current !== undefined) {
              const state = inspectRecords({ current })
              if (!state.document || state.document.id !== id) throw Error('保存目标与图纸身份不一致')
            }
            return {
              changes: {
                [key(id)]: {
                  ...e,
                  records: { ...e.records, ...clone(changes) },
                  updatedAt: new Date().toISOString(),
                },
              },
              result: undefined,
            }
          },
          [key(id)],
        ),
    })
  }
  async create(source: Diagram, asDraft = false) {
    const document = validateDiagram({ ...clone(source), id: newId(), revision: 0 })
    await this.edit((r) => {
      const index = indexOf(r)
      const entries = asDraft ? (index.drafts ?? []) : index.order
      if (asDraft && entries.length >= WORKSPACE_TAB_LIMIT) throw Error('请先保存或关闭一张草稿')
      if (!asDraft && entries.length >= LIBRARY_DIAGRAM_LIMIT)
        throw Error(`本机图纸库最多保留 ${LIBRARY_DIAGRAM_LIMIT} 张图，请先备份`)
      return {
        changes: {
          [INDEX]: {
            ...index,
            [asDraft ? 'drafts' : 'order']: [document.id, ...entries],
            activeId: document.id,
          },
          [key(document.id)]: {
            records: { current: savedRecord(document) },
            updatedAt: new Date().toISOString(),
          },
        },
        result: undefined,
      }
    })
    return document
  }
  async saveCollection(id: string, title: string, sources: Diagram[]) {
    const documents = sources.map((doc) => validateDiagram({ ...clone(doc), revision: 0 }))
    const incoming = collectionSchema.parse({ id, title, diagramIds: documents.map((doc) => doc.id) })
    if (new Set(incoming.diagramIds).size !== documents.length) throw Error('整套图纸包含重复编号')
    return this.edit((r) => {
      const index = indexOf(r)
      const collections = index.collections ?? []
      const existing = collections.find((group) => group.id === id)
      const existingIds = new Set(existing?.diagramIds)
      const added = documents.filter((doc) => !existingIds.has(doc.id))
      if (
        added.some(
          (doc) =>
            r[key(doc.id)] !== undefined || index.order.includes(doc.id) || index.drafts?.includes(doc.id),
        )
      )
        throw Error('整套图纸的编号与已有图纸冲突')
      if (index.order.length + added.length > LIBRARY_DIAGRAM_LIMIT)
        throw Error(`本机图纸库最多保留 ${LIBRARY_DIAGRAM_LIMIT} 张图`)
      const group = collectionSchema.parse({
        ...incoming,
        diagramIds: [...existingIds, ...added.map((doc) => doc.id)],
      })
      const updatedAt = new Date().toISOString()
      return {
        changes: {
          ...Object.fromEntries(
            added.map((doc) => [key(doc.id), { records: { current: savedRecord(doc) }, updatedAt }]),
          ),
          [INDEX]: {
            ...index,
            order: [...added.map((doc) => doc.id), ...index.order],
            collections: [...collections.filter((item) => item.id !== id), group],
          },
        },
        result: group,
      }
    })
  }
  async activate(id: string, openTabs?: string[]) {
    await this.edit((r) => {
      const i = indexOf(r)
      const drafts = i.drafts ?? []
      const isDraft = drafts.includes(id)
      if ((!isDraft && !i.order.includes(id)) || entryOf(r, id).trashedAt) throw Error('目标图纸不可用')
      return {
        changes: {
          [INDEX]: {
            ...i,
            ...(isDraft ? { drafts: [id, ...drafts.filter((draftId) => draftId !== id)] } : {}),
            ...(openTabs && { openTabs }),
            activeId: id,
          },
        },
        result: undefined,
      }
    })
  }
  async setOpenTabs(openTabs: string[]) {
    await this.edit(
      (r) => {
        const index = indexOf(r)
        const known = new Set([...index.order, ...(index.drafts ?? [])])
        if (
          openTabs.length > WORKSPACE_TAB_LIMIT ||
          new Set(openTabs).size !== openTabs.length ||
          openTabs.some((id) => !known.has(id))
        )
          throw Error('无法保存当前图纸标签顺序')
        return { changes: { [INDEX]: { ...index, openTabs } }, result: undefined }
      },
      [INDEX],
    )
  }
  async saveDraft(id: string) {
    await this.edit((records) => {
      const index = indexOf(records)
      if (!index.drafts?.includes(id) || summaryOf(records, id).protected) throw Error('草稿暂时无法保存')
      if (index.order.length >= LIBRARY_DIAGRAM_LIMIT)
        throw Error(`本机图纸库最多保留 ${LIBRARY_DIAGRAM_LIMIT} 张图`)
      return {
        changes: {
          [INDEX]: {
            ...index,
            order: [id, ...index.order],
            drafts: index.drafts.filter((draft) => draft !== id),
            activeId: id,
          },
          [key(id)]: { ...entryOf(records, id), updatedAt: new Date().toISOString() },
        },
        result: undefined,
      }
    })
  }
  async discardDraft(id: string, nextId?: string, replacement?: Diagram) {
    const blank = replacement && validateDiagram(replacement)
    await this.edit((records) => {
      const index = indexOf(records)
      if (!index.drafts?.includes(id)) throw Error('找不到要关闭的草稿')
      const drafts = index.drafts.filter((entry) => entry !== id)
      return {
        changes: {
          [INDEX]: {
            ...index,
            drafts: blank ? [blank.id, ...drafts] : drafts,
            ...(index.openTabs && {
              openTabs: index.openTabs.flatMap((tab) => (tab === id ? (blank ? [blank.id] : []) : [tab])),
            }),
            activeId: index.activeId === id ? (blank?.id ?? nextId) : index.activeId,
          },
          [key(id)]: undefined,
          ...(blank
            ? {
                [key(blank.id)]: {
                  records: { current: savedRecord(blank) },
                  updatedAt: new Date().toISOString(),
                },
              }
            : {}),
        },
        result: undefined,
      }
    })
  }
  async deleteDiagram(id: string) {
    return this.edit((r) => {
      const previous = indexOf(r)
      if (!previous.order.includes(id)) throw Error('找不到要删除的图纸')
      if (summaryOf(r, id).protected) throw Error('图纸记录受保护，请先备份本机原始记录')
      const index = withoutDiagrams(previous, new Set([id]))
      if (previous.activeId === id) {
        index.activeId = index.order.find((other) => {
          const item = summaryOf(r, other)
          return !item.trashedAt && !item.protected
        })
      }
      return {
        changes: { [key(id)]: undefined, [INDEX]: index },
        result: index.activeId,
      }
    })
  }
  async templates(): Promise<LocalTemplate[]> {
    const r = await this.store.read(),
      raw = r[TEMPLATES] ?? []
    if (!Array.isArray(raw)) throw Error('本机模板格式不兼容')
    return raw
      .filter((t) => !t.trashedAt)
      .map((t) => {
        if (typeof t.id !== 'string' || typeof t.title !== 'string') throw Error('模板记录无效')
        return { ...t, document: validateDiagram(t.document) }
      })
  }
  async saveTemplate(document: Diagram) {
    const doc = validateDiagram(clone(document))
    await this.edit((r) => {
      const list = (r[TEMPLATES] ?? []) as LocalTemplate[]
      if (!Array.isArray(list) || list.filter((template) => !template.trashedAt).length >= 50)
        throw Error('本机模板最多保留 50 份')
      return {
        changes: { [TEMPLATES]: [{ id: newId(), title: doc.title, document: doc }, ...list] },
        result: undefined,
      }
    })
  }
  async renameTemplate(id: string, name: string) {
    const title = z.string().trim().min(1).max(100).parse(name)
    await this.edit((r) => {
      const list = (r[TEMPLATES] ?? []) as LocalTemplate[]
      if (!Array.isArray(list)) throw Error('模板记录无效')
      return {
        changes: {
          [TEMPLATES]: list.map((t) =>
            t.id === id && !t.trashedAt ? { ...t, title, document: { ...t.document, title } } : t,
          ),
        },
        result: undefined,
      }
    })
  }
  async deleteTemplate(id: string) {
    await this.edit((r) => {
      const list = (r[TEMPLATES] ?? []) as LocalTemplate[]
      if (!Array.isArray(list)) throw Error('模板记录无效')
      if (!list.some((t) => t.id === id && !t.trashedAt)) throw Error('找不到要删除的模板')
      return {
        changes: { [TEMPLATES]: list.filter((t) => t.id !== id || t.trashedAt) },
        result: undefined,
      }
    })
  }
  async backup(skipProtected = false) {
    const r = await this.store.read(),
      i = indexOf(r)
    const result = {
      projectVersion: 1 as const,
      collections: undefined as DiagramCollection[] | undefined,
      diagrams: i.order
        .filter((id) => {
          const item = summaryOf(r, id)
          if (item.trashedAt) return false
          if (item.protected && !skipProtected)
            throw Error('存在受保护的图纸，请选择仅备份正常图，并另存本机原始记录')
          return !item.trashedAt && !(skipProtected && item.protected)
        })
        .map((id) => {
          const s = inspectRecords(entryOf(r, id).records)
          if (!s.document) throw Error('存在受保护的图纸，请先处理或单独备份原始记录')
          return s.document
        }),
    }
    if (!result.diagrams.length) throw Error('没有正常图纸可备份，请先创建或恢复图纸')
    const included = new Set(result.diagrams.map((doc) => doc.id))
    const collections = (i.collections ?? [])
      .map((group) => ({ ...group, diagramIds: group.diagramIds.filter((id) => included.has(id)) }))
      .filter((group) => group.diagramIds.length)
    if (collections.length) result.collections = collections
    if (new TextEncoder().encode(JSON.stringify(result, null, 2)).length > 20 * 1024 * 1024)
      throw Error('整套备份超过 20MB，请先分别下载图纸源文件')
    return result
  }
  async importProject(input: unknown) {
    const source = decodeProject(input)
    const docs = source.map((d) => ({ ...d, id: newId(), revision: 0 }))
    const ids = new Map(source.map((doc, index) => [doc.id, docs[index].id]))
    const collections = decodeProjectCollections(input, source)?.map((group) => ({
      ...group,
      id: newId(),
      diagramIds: group.diagramIds.map((id) => ids.get(id)!),
    }))
    await this.edit((r) => {
      const i = indexOf(r)
      if (i.order.length + docs.length > LIBRARY_DIAGRAM_LIMIT)
        throw Error(`导入后超过图纸库 ${LIBRARY_DIAGRAM_LIMIT} 张上限`)
      return {
        changes: {
          [INDEX]: {
            ...i,
            order: [...docs.map((d) => d.id), ...i.order],
            activeId: docs[0].id,
            ...(collections && { collections: [...(i.collections ?? []), ...collections] }),
          },
          ...Object.fromEntries(
            docs.map((d) => [
              key(d.id),
              { records: { current: savedRecord(d) }, updatedAt: new Date().toISOString() },
            ]),
          ),
        },
        result: undefined,
      }
    })
    return docs
  }
}
