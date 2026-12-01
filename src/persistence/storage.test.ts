import { describe, expect, it } from 'vitest'
import bank from '../../tests/fixtures/bank-v1.json'
import { bankSample, campusSample } from '../core/samples'
import { clone } from '../core/model'
import {
  DocumentRepository,
  inspectRecords,
  planSave,
  recordDocument,
  savedRecord,
  type Records,
  type RecordStore,
} from './storage'
import { Autosave } from './autosave'

class MemoryStore implements RecordStore {
  values: Records = {}
  fail = false
  writes = 0
  async read() {
    return clone(this.values)
  }
  async write(records: Records) {
    if (this.fail) throw new Error('quota')
    this.values = { ...this.values, ...clone(records) }
    this.writes++
  }
}
describe('safe storage', () => {
  it('separates empty, damaged and future startup without changing storage', () => {
    expect(inspectRecords({}).status).toBe('empty')
    const broken = { current: { schemaVersion: 999 }, recovery: savedRecord(bankSample()) },
      before = clone(broken)
    expect(inspectRecords(broken).status).toBe('protected')
    expect(broken).toEqual(before)
    expect(inspectRecords({ recovery: bank }).status).toBe('protected')
  })
  it('backs up the exact legacy record when migrating, then avoids rotating on identical save', async () => {
    const store = new MemoryStore()
    store.values = { current: clone(bank) }
    const repo = new DocumentRepository(store)
    const doc = recordDocument(bank)
    await repo.save(doc)
    expect(store.values.beforeRestore).toEqual(bank)
    expect(recordDocument(store.values.current)).toEqual(doc)
    const count = store.writes
    await repo.save(doc)
    expect(store.writes).toBe(count)
  })
  it('never rotates an invalid current over a good recovery', () => {
    const records = { current: { bad: true }, recovery: bank }
    expect(() => planSave(records, bankSample())).toThrow('自动保存已停止')
    expect(records.recovery).toEqual(bank)
  })
  it('replaces current and beforeRestore atomically, quarantines corrupt records and refuses a second quarantine overwrite', async () => {
    const store = new MemoryStore(),
      repo = new DocumentRepository(store),
      before = campusSample(),
      candidate = bankSample()
    store.values = { current: { invalid: true }, recovery: savedRecord(before) }
    await repo.replace(candidate, before)
    expect(store.values.quarantine).toEqual({ invalid: true })
    expect(recordDocument(store.values.beforeRestore)).toEqual(before)
    store.values.current = { newInvalid: true }
    const snapshot = clone(store.values)
    await expect(repo.replace(candidate, before)).rejects.toThrow('隔离')
    expect(store.values).toEqual(snapshot)
    store.fail = true
    await expect(repo.replace(candidate, before)).rejects.toThrow()
    expect(store.values).toEqual(snapshot)
  })
  it('keeps current and recovery unchanged after a failed write', async () => {
    const store = new MemoryStore()
    store.values = { current: savedRecord(bankSample()) }
    store.fail = true
    const repo = new DocumentRepository(store),
      before = clone(store.values)
    await expect(repo.save(campusSample())).rejects.toThrow('quota')
    expect(store.values).toEqual(before)
  })
})
describe('save coordination', () => {
  it('coalesces queued edits and never shows saved while a newer request is waiting', async () => {
    const store = new MemoryStore(),
      repo = new DocumentRepository(store),
      saver = new Autosave(repo, true, null, 60000)
    let release!: () => void
    const original = store.write.bind(store)
    let gate = true
    store.write = async (r) => {
      if (gate) {
        gate = false
        await new Promise<void>((res) => {
          release = res
        })
      }
      await original(r)
    }
    const a = bankSample(),
      b = campusSample()
    saver.schedule(a)
    const first = saver.flush()
    await new Promise((r) => setTimeout(r, 0))
    saver.schedule(b)
    const second = saver.flush()
    release()
    await first
    expect(saver.getSnapshot()).not.toBe('已保存到本机')
    await second
    expect(recordDocument(store.values.current)).toEqual(b)
    expect(saver.getSnapshot()).toBe('已保存到本机')
    saver.dispose()
  })
  it('retains pending edits on failure and supports a successful explicit retry', async () => {
    const store = new MemoryStore(),
      repo = new DocumentRepository(store),
      saver = new Autosave(repo, true, null, 60000),
      doc = bankSample()
    store.fail = true
    saver.schedule(doc)
    await saver.flush()
    expect(saver.getSnapshot()).toBe('保存失败')
    expect(saver.dirty).toBe(true)
    store.fail = false
    await saver.flush()
    expect(saver.getSnapshot()).toBe('已保存到本机')
    expect(recordDocument(store.values.current)).toEqual(doc)
    saver.dispose()
  })
  it('does not write in protected mode and restore failure does not apply a document', async () => {
    const store = new MemoryStore(),
      repo = new DocumentRepository(store),
      saver = new Autosave(repo, false, null, 60000)
    saver.schedule(bankSample())
    await saver.flush()
    expect(store.writes).toBe(0)
    store.fail = true
    let applied = false
    await expect(
      saver.replace(bankSample(), undefined, () => {
        applied = true
        return bankSample()
      }),
    ).rejects.toThrow()
    expect(applied).toBe(false)
    expect(saver.enabled).toBe(false)
    saver.dispose()
  })
})

describe('save cancellation and dirty state', () => {
  it('cancels a pending edit when returning to the saved snapshot before a write', async () => {
    const store = new MemoryStore(),
      a = bankSample(),
      b = campusSample(),
      saver = new Autosave(new DocumentRepository(store), true, a, 60000)
    saver.schedule(b)
    saver.schedule(a)
    await saver.flush()
    expect(store.writes).toBe(0)
    expect(saver.dirty).toBe(false)
    saver.dispose()
  })
  it('writes the saved snapshot again if an older in-flight edit would otherwise replace it', async () => {
    const store = new MemoryStore(),
      a = bankSample(),
      b = campusSample(),
      saver = new Autosave(new DocumentRepository(store), true, a, 60000)
    let release!: () => void
    const original = store.write.bind(store)
    let gate = true
    store.write = async (records) => {
      if (gate) {
        gate = false
        await new Promise<void>((r) => (release = r))
      }
      await original(records)
    }
    saver.schedule(b)
    const first = saver.flush()
    await new Promise((r) => setTimeout(r, 0))
    saver.schedule(a)
    const second = saver.flush()
    expect(saver.dirty).toBe(true)
    release()
    await first
    await second
    expect(recordDocument(store.values.current)).toEqual(a)
    expect(saver.dirty).toBe(false)
    saver.dispose()
  })
})

describe('overlapping failure and page shutdown', () => {
  it('clears a retry left by a failed old save when the queued latest save succeeds', async () => {
    const store = new MemoryStore(),
      saver = new Autosave(new DocumentRepository(store), true, null, 60000),
      a = bankSample(),
      b = campusSample()
    let release!: () => void
    const write = store.write.bind(store)
    let first = true
    store.write = async (r) => {
      if (first) {
        first = false
        await new Promise<void>((resolve) => (release = resolve))
        throw Error('old request failed')
      }
      await write(r)
    }
    saver.schedule(a)
    const old = saver.flush()
    await new Promise((r) => setTimeout(r, 0))
    saver.schedule(b)
    const latest = saver.flush()
    release()
    await old
    await latest
    expect(recordDocument(store.values.current)).toEqual(b)
    expect(saver.getSnapshot()).toBe('已保存到本机')
    expect(saver.dirty).toBe(false)
    saver.dispose()
  })
  it('waits for an active write and skips queued old-session writes before releasing the lease', async () => {
    const store = new MemoryStore(),
      saver = new Autosave(new DocumentRepository(store), true, null, 60000),
      a = bankSample(),
      b = campusSample()
    let release!: () => void
    const write = store.write.bind(store)
    store.write = async (r) => {
      await new Promise<void>((resolve) => (release = resolve))
      await write(r)
    }
    saver.schedule(a)
    const old = saver.flush()
    await new Promise((r) => setTimeout(r, 0))
    saver.schedule(b)
    const queued = saver.flush()
    let unlocked = false
    const shutdown = saver.shutdown().then(() => {
      unlocked = true
    })
    expect(unlocked).toBe(false)
    release()
    await old
    await queued
    await shutdown
    expect(unlocked).toBe(true)
    expect(store.writes).toBe(1)
    expect(recordDocument(store.values.current)).toEqual(a)
  })
})
