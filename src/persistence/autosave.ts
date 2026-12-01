import type { Diagram } from '../core/model'
import { DocumentRepository } from './storage'

export class Autosave {
  private listeners = new Set<() => void>()
  private status: string
  private pending: Diagram | null = null
  private saved: Diagram | null
  private timer: ReturnType<typeof setTimeout> | undefined
  private running: Promise<void> = Promise.resolve()
  private epoch = 0
  private disposed = false
  private paused = false
  private desired: Diagram | null = null
  private outstanding = 0
  constructor(
    public readonly repo: DocumentRepository,
    public enabled: boolean,
    saved: Diagram | null,
    private delay = 500,
  ) {
    this.saved = saved
    this.status = enabled ? (saved ? '已保存到本机' : '等待编辑') : '本机保存已保护'
  }
  getSnapshot = () => this.status
  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
  private emit(status: string) {
    if (this.disposed) return
    this.status = status
    this.listeners.forEach((fn) => fn())
  }
  get dirty() {
    return !!this.pending || this.outstanding > 0 || (this.desired !== null && this.desired !== this.saved)
  }
  schedule(doc: Diagram) {
    if (this.disposed || this.paused || doc === this.desired) return
    this.desired = doc
    if (doc === this.saved && !this.outstanding) {
      this.pending = null
      clearTimeout(this.timer)
      this.emit(this.enabled ? '已保存到本机' : '本机保存已保护')
      return
    }
    this.pending = doc
    if (!this.enabled) return
    clearTimeout(this.timer)
    this.emit('待保存')
    if (this.delay === 0) {
      void this.flush()
      return
    }
    this.timer = setTimeout(() => {
      void this.flush()
    }, this.delay)
  }
  async flush() {
    clearTimeout(this.timer)
    if (!this.enabled || this.paused || this.disposed) return
    const doc = this.pending,
      epoch = this.epoch
    if (!doc) return this.running
    this.pending = null
    this.outstanding++
    this.running = this.running
      .catch(() => {})
      .then(async () => {
        if (epoch !== this.epoch || this.disposed) {
          this.outstanding--
          return
        }
        this.emit('保存中')
        try {
          await this.repo.save(doc)
          this.saved = doc
          if (this.pending === doc) this.pending = null
          if (epoch === this.epoch) this.emit(this.desired !== doc ? '待保存' : '已保存到本机')
        } catch {
          if (epoch === this.epoch) {
            this.pending ??= this.desired ?? doc
            this.emit('保存失败')
          }
        } finally {
          this.outstanding--
        }
      })
    await this.running
  }
  async replace(doc: Diagram, before: Diagram | undefined, apply: () => Diagram) {
    clearTimeout(this.timer)
    this.paused = true
    this.epoch++
    const pending = this.pending
    this.pending = null
    await this.running
    try {
      await this.repo.replace(doc, before)
      this.saved = apply()
      this.desired = this.saved
      this.enabled = true
      this.emit('已保存到本机')
    } catch (e) {
      this.pending = pending
      this.emit(this.enabled ? '保存失败' : '本机保存已保护')
      throw e
    } finally {
      this.paused = false
    }
  }
  shutdown() {
    this.enabled = false
    this.dispose()
    return this.running
  }
  dispose() {
    this.disposed = true
    this.epoch++
    clearTimeout(this.timer)
    this.listeners.clear()
  }
}

export type WriteLease = { writable: boolean; reason: string; release: () => void }
export async function acquireWriter(): Promise<WriteLease> {
  if (!globalThis.navigator?.locks)
    return { writable: false, reason: '浏览器不支持本机存档写锁。仍可编辑和下载源文件。', release() {} }
  return new Promise((resolve) => {
    let settled = false
    const done = (lease: WriteLease) => {
      if (!settled) {
        settled = true
        resolve(lease)
      }
    }
    void navigator.locks
      .request('aidraw-documents-v2', { ifAvailable: true }, (lock) => {
        if (!lock) {
          done({
            writable: false,
            reason: '另一个窗口正在保存。此窗口可以编辑和下载，关闭另一窗口后重新读取接管。',
            release() {},
          })
          return
        }
        return new Promise<void>((release) => done({ writable: true, reason: '', release }))
      })
      .catch(() =>
        done({ writable: false, reason: '无法取得本机保存权限，可继续编辑并下载源文件。', release() {} }),
      )
  })
}
