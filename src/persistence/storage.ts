import { openDB } from 'idb'
import { clone, validateDiagram, type Diagram } from '../core/model'
import { decodeDocument, FutureDocumentError } from '../core/migrations'

export type Records = Record<string, unknown>
export type SavedRecord = { recordVersion: 1; savedAt: string; document: Diagram }
export type Startup = {
  status: 'empty' | 'loaded' | 'protected'
  document?: Diagram
  message: string
  records: Records
}
export interface RecordStore {
  read(): Promise<Records>
  write(records: Records): Promise<void>
}
const db = () =>
  openDB('aidraw-studio', 1, {
    upgrade(database) {
      database.createObjectStore('documents')
    },
  })
export const indexedStore: RecordStore = {
  async read() {
    const database = await db()
    try {
      const tx = database.transaction('documents', 'readonly')
      const keys = ['current', 'recovery', 'beforeRestore', 'quarantine']
      const values = await Promise.all(keys.map((key) => tx.store.get(key)))
      await tx.done
      return Object.fromEntries(keys.map((key, i) => [key, values[i]]))
    } finally {
      database.close()
    }
  },
  async write(records) {
    const database = await db()
    try {
      const tx = database.transaction('documents', 'readwrite')
      const done = tx.done
      void done.catch(() => {})
      try {
        for (const [key, value] of Object.entries(records)) await tx.store.put(value, key)
        await done
      } catch (error) {
        try {
          tx.abort()
        } catch {
          /* The transaction may already have aborted. */
        }
        await done.catch(() => {})
        throw error
      }
    } finally {
      database.close()
    }
  },
}
export function recordDocument(value: unknown): Diagram {
  if (value && typeof value === 'object' && 'recordVersion' in value) {
    const r = value as SavedRecord
    if (r.recordVersion !== 1) throw new FutureDocumentError('本机存档版本过新，请保留原记录')
    return decodeDocument(r.document)
  }
  return decodeDocument(value)
}
export const validRecord = (value: unknown) => {
  try {
    return recordDocument(value)
  } catch {
    return null
  }
}
export const savedRecord = (document: Diagram): SavedRecord => ({
  recordVersion: 1,
  savedAt: new Date().toISOString(),
  document: clone(validateDiagram(document)),
})
export function inspectRecords(records: Records): Startup {
  if (records.current === undefined) {
    if (
      records.recovery !== undefined ||
      records.beforeRestore !== undefined ||
      records.quarantine !== undefined
    )
      return { status: 'protected', records, message: '当前图纸缺失，请检查已有恢复副本，或先备份再新建。' }
    return { status: 'empty', records, message: '' }
  }
  try {
    return { status: 'loaded', document: recordDocument(records.current), records, message: '' }
  } catch (e) {
    return {
      status: 'protected',
      records,
      message:
        e instanceof FutureDocumentError
          ? e.message
          : '当前存档无法读取。旧记录已保留，请从本机存档选择恢复或备份后新建。',
    }
  }
}
export function planSave(records: Records, doc: Diagram): Records {
  const checked = validateDiagram(doc),
    previous = validRecord(records.current)
  if (
    previous &&
    JSON.stringify(previous) === JSON.stringify(checked) &&
    (records.current as SavedRecord)?.recordVersion === 1 &&
    (records.current as SavedRecord).document.schemaVersion === 2
  )
    return {}
  const changes: Records = { current: savedRecord(checked) }
  if (previous) {
    if (JSON.stringify(previous) !== JSON.stringify(checked)) changes.recovery = clone(records.current)
    const raw = records.current as { schemaVersion?: number; document?: { schemaVersion: number } }
    if ((raw.document?.schemaVersion ?? raw.schemaVersion) === 1)
      changes.beforeRestore = clone(records.current)
  } else if (records.current !== undefined) {
    throw new Error('旧记录无法校验，自动保存已停止；请先在本机存档中处理。')
  }
  return changes
}
export class DocumentRepository {
  constructor(private store: RecordStore = indexedStore) {}
  read = () => this.store.read()
  async inspect(): Promise<Startup> {
    return inspectRecords(await this.read())
  }
  async save(doc: Diagram) {
    const changes = planSave(await this.read(), doc)
    if (Object.keys(changes).length) await this.store.write(changes)
  }
  async replace(doc: Diagram, before?: Diagram) {
    const current = await this.read(),
      next: Records = { current: savedRecord(doc) }
    if (before) next.beforeRestore = savedRecord(before)
    else if (validRecord(current.current)) next.beforeRestore = clone(current.current)
    if (current.current !== undefined && !validRecord(current.current)) {
      if (current.quarantine !== undefined)
        throw new Error('已有隔离原记录。请先下载两份原始记录，避免覆盖恢复线索。')
      next.quarantine = clone(current.current)
    }
    await this.store.write(next)
  }
}
export const repository = new DocumentRepository()
export async function loadDocument() {
  const result = await repository.inspect()
  if (result.status === 'protected') throw new Error(result.message)
  return result.document ?? null
}
export const saveDocument = (doc: Diagram) => repository.save(doc)
export async function readSource(file: File): Promise<Diagram> {
  if (file.size > 5 * 1024 * 1024) throw new Error('源文件请控制在 5MB 以内')
  try {
    return decodeDocument(JSON.parse(await file.text()))
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error('这不是有效的 AIdraw 源文件')
    throw error
  }
}
export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob),
    link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}
export const safeFilename = (title: string) =>
  title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 90) || '用例图'
export function downloadSource(doc: Diagram) {
  downloadRaw(validateDiagram(doc), `${safeFilename(doc.title)}.aidraw.json`)
}
export function downloadRaw(value: unknown, filename: string) {
  const text = JSON.stringify(value, null, 2)
  if (text === undefined) throw new Error('此记录无法下载')
  downloadBlob(new Blob([text], { type: 'application/json;charset=utf-8' }), filename)
}
