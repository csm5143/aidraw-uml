import { describe, it, expect } from 'vitest'
import { LibraryRepository, MemoryLibraryStore } from './library'
import { WorkspaceSession } from '../workspace/session'
import { campusSample, bankSample } from '../core/samples'
import { clone } from '../core/model'
import { savedRecord } from './storage'

class FaultStore extends MemoryLibraryStore {
  fail = false
  override async write(r: Record<string, unknown>) {
    if (this.fail) throw Error('disk full')
    return super.write(r)
  }
}
describe('library persistence and migration', () => {
  it('migrates raw legacy records once and retains exact originals', async () => {
    const old = {
        current: savedRecord(campusSample()),
        recovery: savedRecord(bankSample()),
        quarantine: { unreadable: true },
      },
      store = new MemoryLibraryStore(clone(old)),
      repo = new LibraryRepository(store)
    const first = await repo.initialize()
    await repo.initialize()
    expect((await repo.list()).map((d) => d.id)).toEqual([first.activeId])
    expect(store.data['library-legacy-backup-v1']).toEqual(old)
    expect(store.data.current).toEqual(old.current)
    expect(await repo.records(first.activeId!)).toEqual(old)
  })
  it('retains corrupt current as a protected entry instead of overwriting it', async () => {
    const store = new MemoryLibraryStore({ current: { schemaVersion: 999 } }),
      repo = new LibraryRepository(store)
    await repo.initialize()
    expect((await repo.list())[0].protected).toBe(true)
    expect(store.data.current).toEqual({ schemaVersion: 999 })
  })
  it('does not partially initialize or import on failed writes', async () => {
    const store = new FaultStore(),
      repo = new LibraryRepository(store)
    store.fail = true
    await expect(repo.initialize()).rejects.toThrow()
    expect(store.data).toEqual({})
    store.fail = false
    await repo.initialize()
    const before = clone(store.data)
    store.fail = true
    await expect(
      repo.importProject({ projectVersion: 1, diagrams: [campusSample(), bankSample()] }),
    ).rejects.toThrow()
    expect(store.data).toEqual(before)
  })
  it('assigns unique diagram identities and isolates backups', async () => {
    const repo = new LibraryRepository(new MemoryLibraryStore())
    await repo.initialize()
    const a = await repo.create(campusSample()),
      b = await repo.create(campusSample())
    expect(a.id).not.toBe(b.id)
    const changed = { ...a, title: 'A改名', revision: 1 }
    await repo.scope(a.id).save(changed)
    expect((await repo.records(b.id)).current).toMatchObject({ document: b })
    expect((await repo.records(a.id)).recovery).toMatchObject({ document: a })
    await expect(repo.scope(a.id).save(b)).rejects.toThrow('身份')
  })
  it('serializes concurrent new diagrams without losing either index entry', async () => {
    const repo = new LibraryRepository(new MemoryLibraryStore())
    await repo.initialize()
    await Promise.all([repo.create(campusSample()), repo.create(bankSample())])
    expect(await repo.list()).toHaveLength(2)
  })
  it('saves and restores a collection atomically, without duplicating already saved diagrams', async () => {
    const store = new FaultStore()
    const repo = new LibraryRepository(store)
    await repo.initialize()
    const a = campusSample(),
      b = bankSample()
    store.fail = true
    await expect(repo.saveCollection('set', '课设练习', [a, b])).rejects.toThrow('disk full')
    expect(await repo.list()).toEqual([])
    store.fail = false
    await repo.saveCollection('set', '课设练习', [a])
    await repo.saveCollection('set', '课设练习', [a, b])
    const list = await repo.list()
    expect(list).toHaveLength(2)
    expect(list.find((item) => item.id === b.id)?.collection).toEqual({
      id: 'set',
      title: '课设练习',
      position: 1,
    })
    const backup = await repo.backup()
    const restored = new LibraryRepository(new MemoryLibraryStore())
    await restored.initialize()
    const restoredDocs = await restored.importProject(backup)
    expect((await restored.index()).collections).toMatchObject([
      { title: '课设练习', diagramIds: restoredDocs.map((doc) => doc.id).toReversed() },
    ])
    expect(restoredDocs.every((doc) => doc.id !== a.id && doc.id !== b.id)).toBe(true)
  })

  it('switches a collection at the tab limit and keeps each member’s editing session', async () => {
    const repo = new LibraryRepository(new MemoryLibraryStore())
    const ws = new WorkspaceSession(repo, true)
    await ws.start(true)
    const a = campusSample(),
      b = bankSample()
    await ws.saveCollection('set', '课设练习', [a, b])
    const first = await ws.open(a.id)
    first.engine.commit('改名', (doc) => {
      doc.title = '课堂练习'
    })
    for (let i = 0; i < 3; i++) await ws.createDraft()
    expect(ws.getSnapshot().tabs).toHaveLength(5)
    await ws.open(b.id)
    expect(ws.getSnapshot().tabs).toHaveLength(5)
    expect((await repo.index()).openTabs).toContain(b.id)
    expect((await repo.index()).openTabs).not.toContain(a.id)
    expect(await ws.open(a.id)).toBe(first)
    expect(first.engine.getSnapshot().document.title).toBe('课堂练习')
    await ws.closeCollection(a.id)
    expect(ws.getSnapshot().tabs).toHaveLength(4)
    expect((await repo.list()).filter((item) => item.collection?.id === 'set')).toHaveLength(2)
    await ws.dispose()
  })
  it('retains legacy deleted drawings in the raw backup and removes newly deleted drawings from the collection', async () => {
    const store = new FaultStore()
    const repo = new LibraryRepository(store)
    await repo.initialize()
    const a = campusSample(),
      b = bankSample()
    await repo.saveCollection('set', '课设练习', [a, b])
    const firstKey = 'library-diagram:' + a.id
    const legacy = { ...(store.data[firstKey] as object), trashedAt: '2026-01-01T00:00:00.000Z' }
    store.data[firstKey] = legacy
    await repo.initialize()
    expect((await repo.list()).map(({ id }) => id)).toEqual([b.id])
    expect((await repo.index()).collections?.[0].diagramIds).toEqual([b.id])
    expect((await repo.raw())[firstKey]).toEqual(legacy)
    await expect(repo.records(a.id)).rejects.toThrow('已删除')
    await repo.activate(b.id)
    store.fail = true
    await expect(repo.deleteDiagram(b.id)).rejects.toThrow('disk full')
    expect((await repo.index()).activeId).toBe(b.id)
    store.fail = false
    await repo.deleteDiagram(b.id)
    expect(await repo.list()).toEqual([])
    expect(await repo.index()).toMatchObject({ activeId: undefined, collections: [] })
    expect((await repo.raw())['library-diagram:' + b.id]).toBeUndefined()
    expect((await repo.raw())[firstKey]).toEqual(legacy)
  })
  it('imports whole bundles atomically, with fresh IDs and no collision overwrites', async () => {
    const repo = new LibraryRepository(new MemoryLibraryStore())
    await repo.initialize()
    const a = await repo.create(campusSample()),
      before = await repo.backup()
    const bad = bankSample()
    bad.edges[0].target = 'missing'
    await expect(repo.importProject({ projectVersion: 1, diagrams: [campusSample(), bad] })).rejects.toThrow()
    expect(await repo.backup()).toEqual(before)
    await repo.importProject(before)
    expect(await repo.list()).toHaveLength(2)
    expect((await repo.backup()).diagrams.every((d) => d.id !== a.id || d.title === a.title)).toBe(true)
  })
  it('deletes only the selected active template and keeps legacy deleted templates in the raw backup', async () => {
    const store = new MemoryLibraryStore(),
      repo = new LibraryRepository(store),
      doc = campusSample()
    await repo.initialize()
    await repo.saveTemplate(doc)
    doc.nodes[0].label = '已变更'
    const template = (await repo.templates())[0]
    expect(template.document.nodes[0].label).not.toBe('已变更')
    const legacy = { ...template, id: 'old-template', trashedAt: '2026-01-01T00:00:00.000Z' }
    store.data['library-templates-v1'] = [template, legacy]
    expect(await repo.templates()).toHaveLength(1)
    await repo.renameTemplate(template.id, '我的模板')
    expect((await repo.templates())[0].title).toBe('我的模板')
    await repo.deleteTemplate(template.id)
    expect(await repo.templates()).toEqual([])
    expect((await repo.raw())['library-templates-v1']).toEqual([legacy])
  })
  it('cancels late initialization before any mutation', async () => {
    let release!: () => void
    const wait = new Promise<void>((r) => (release = r)),
      store = new MemoryLibraryStore()
    const repo = new LibraryRepository({
      read: async () => {
        await wait
        return {}
      },
      write: (r) => store.write(r),
    })
    const promise = repo.initialize()
    repo.cancel()
    release()
    await expect(promise).rejects.toThrow('取消')
    expect(store.data).toEqual({})
  })
})
describe('workspace sessions', () => {
  it('restores the reordered mix of saved and draft tabs without publishing copies or reopening closed tabs', async () => {
    const store = new MemoryLibraryStore()
    const workspace = new WorkspaceSession(new LibraryRepository(store), true)
    await workspace.start(true)
    const first = workspace.getSnapshot().active!
    await workspace.renameTab(first.id, '设备流转')
    first.engine.addNode('actor', { x: 100, y: 100 })
    const draftCopy = await workspace.duplicateTab(first.id)
    expect(draftCopy.isDraft).toBe(true)
    expect(draftCopy.engine.getSnapshot().document).toMatchObject({
      title: '设备流转 副本',
      nodes: first.engine.getSnapshot().document.nodes,
    })
    await workspace.saveActive()
    const savedCopy = await workspace.duplicateTab(draftCopy.id)
    expect(savedCopy.isDraft).toBe(false)
    await workspace.moveTab(savedCopy.id, first.id, 'before')
    expect(workspace.getSnapshot().tabs.map(({ id }) => id)).toEqual([savedCopy.id, first.id, draftCopy.id])
    await workspace.close(draftCopy.id)
    await workspace.dispose()

    const reopened = new WorkspaceSession(new LibraryRepository(store), true)
    await reopened.start(true)
    expect(reopened.getSnapshot().tabs.map(({ id }) => id)).toEqual([savedCopy.id, first.id])
    expect(reopened.getSnapshot().active?.id).toBe(savedCopy.id)
    await reopened.deleteDiagram(savedCopy.id)
    expect(reopened.getSnapshot().active?.id).toBe(first.id)
    expect(reopened.getSnapshot().items.find((item) => item.id === savedCopy.id)).toBeUndefined()
    expect(reopened.getSnapshot().items.find((item) => item.id === first.id)).toBeUndefined()
    expect(reopened.getSnapshot().items.find((item) => item.id === draftCopy.id)).toBeDefined()
    await reopened.dispose()
  })
  it('restores edited drafts across reloads without listing them until explicitly saved', async () => {
    const store = new MemoryLibraryStore()
    const repo = new LibraryRepository(store)
    await repo.initialize()
    const saved = await repo.create(campusSample())
    const workspace = new WorkspaceSession(repo, true)
    await workspace.start(true)
    const blank = workspace.getSnapshot().active!
    expect(blank.engine.getSnapshot().document).toMatchObject({ diagramType: 'free', nodes: [], edges: [] })
    expect(blank.id).not.toBe(saved.id)
    blank.engine.addNode('actor', { x: 150, y: 260 })
    const edited = blank.engine.getSnapshot().document
    const second = await workspace.createDraft()
    await workspace.open(blank.id)
    await workspace.dispose()

    const reopened = new WorkspaceSession(new LibraryRepository(store), true)
    await reopened.start(true)
    expect(reopened.getSnapshot().active?.id).toBe(blank.id)
    expect(reopened.getSnapshot().active?.isDraft).toBe(true)
    expect(reopened.getSnapshot().active?.engine.getSnapshot().document).toEqual(edited)
    expect(reopened.getSnapshot().tabs.map((tab) => tab.id)).toContain(second.id)
    expect(reopened.getSnapshot().items.map((item) => item.id)).toEqual([saved.id])
    await reopened.saveActive()
    await reopened.saveActive()
    expect(reopened.getSnapshot().active?.id).toBe(blank.id)
    expect(reopened.getSnapshot().active?.isDraft).toBe(false)
    expect(reopened.getSnapshot().items.map((item) => item.id)).toEqual([blank.id, saved.id])
    expect((await reopened.repository.index()).drafts).toEqual([second.id])
    expect(await reopened.readDiagramForReview(saved.id)).toEqual(saved)
    await reopened.dispose()
  })
  it('replaces a discarded draft with a blank draft and keeps saved tabs in the library on close', async () => {
    const workspace = new WorkspaceSession(new LibraryRepository(new MemoryLibraryStore()), true)
    await workspace.start(true)
    const edited = workspace.getSnapshot().active!
    edited.engine.commit('改名', (doc) => {
      doc.title = '保存的课设图'
    })
    await workspace.close(edited.id)
    const blank = workspace.getSnapshot().active!
    expect(workspace.getSnapshot().tabs).toEqual([blank])
    expect(blank.id).not.toBe(edited.id)
    await expect(workspace.readDiagramForReview(edited.id)).rejects.toThrow()
    expect(workspace.getSnapshot().items).toHaveLength(0)

    await workspace.close(blank.id)
    expect(workspace.getSnapshot().active?.id).toBe(blank.id)
    await workspace.saveActive()
    await workspace.close(blank.id)
    const draft = workspace.getSnapshot().active!
    expect(draft.id).not.toBe(blank.id)
    expect(workspace.getSnapshot().items.map((item) => item.id)).toEqual([blank.id])
    await workspace.open(blank.id)
    await workspace.deleteDiagram(blank.id)
    expect(workspace.getSnapshot().active?.engine.getSnapshot().document).toMatchObject({
      diagramType: 'free',
      title: '未命名图纸',
      nodes: [],
      edges: [],
    })
    expect(workspace.getSnapshot().active?.id).toBe(draft.id)
    expect(workspace.getSnapshot().items.find((item) => item.id === blank.id)).toBeUndefined()
    await workspace.dispose()
  })
  it('keeps existing sessions and history if target activation fails', async () => {
    const store = new FaultStore(),
      ws = new WorkspaceSession(new LibraryRepository(store), true)
    await ws.start()
    const a = await ws.create(campusSample()),
      b = await ws.create(bankSample())
    a.engine.commit('改名', (d) => {
      d.title = 'A历史'
    })
    await a.autosave.flush()
    store.fail = true
    await expect(ws.open(a.id)).rejects.toThrow()
    expect(ws.getSnapshot().active).toBe(b)
    expect(ws.getSnapshot().tabs).toContain(a)
    expect(a.engine.getSnapshot().canUndo).toBe(true)
    store.fail = false
    await ws.dispose()
  })
  it('protects changed read-only sessions from close and delete until latest source backup', async () => {
    const ws = new WorkspaceSession(new LibraryRepository(new MemoryLibraryStore()), false)
    await ws.start()
    const a = await ws.create(campusSample())
    a.engine.commit('改名', (d) => {
      d.title = '内存改动'
    })
    await expect(ws.close(a.id)).rejects.toThrow('源文件')
    await expect(ws.deleteDiagram(a.id)).rejects.toThrow('源文件')
    expect((await ws.backup()).diagrams[0].title).toBe('内存改动')
    a.downloadedRevision = a.engine.getSnapshot().document.revision
    await ws.close(a.id)
    expect(ws.getSnapshot().tabs).toHaveLength(0)
    await ws.dispose()
  })
  it('isolates content, drafts, view and undo across switches', async () => {
    const ws = new WorkspaceSession(new LibraryRepository(new MemoryLibraryStore()), true)
    await ws.start()
    const a = await ws.create(campusSample())
    a.engine.commit('改A', (d) => {
      d.title = 'A'
    })
    a.draft.title = 'A草稿'
    a.view = { zoom: 0.5, x: 10, y: 20 }
    const b = await ws.create(bankSample())
    b.engine.commit('改B', (d) => {
      d.title = 'B'
    })
    await ws.open(a.id)
    expect(ws.getSnapshot().active).toBe(a)
    expect(a.engine.getSnapshot().canUndo).toBe(true)
    expect(a.draft.title).toBe('A草稿')
    a.engine.undo()
    expect(b.engine.getSnapshot().document.title).toBe('B')
    await ws.dispose()
  })
  it('does not switch when draft or disk errors occur, then retries correctly', async () => {
    const store = new FaultStore(),
      repo = new LibraryRepository(store),
      ws = new WorkspaceSession(repo, true)
    await ws.start()
    const a = await ws.create(campusSample()),
      b = await ws.create(bankSample())
    await ws.open(a.id)
    a.engine.pendingEdit = {
      commit: () => {
        throw Error('组词')
      },
      cancel: () => {},
    }
    await expect(ws.open(b.id)).rejects.toThrow('组词')
    a.engine.cancelEdit()
    a.engine.commit('修改', (d) => {
      d.title = '未保存A'
    })
    store.fail = true
    await expect(ws.open(b.id)).rejects.toThrow('尚未保存')
    expect(ws.getSnapshot().active).toBe(a)
    store.fail = false
    await ws.open(b.id)
    expect((await repo.records(a.id)).current).toMatchObject({ document: { title: '未保存A' } })
    await ws.dispose()
  })
  it('closes a tab without deleting the document and drops only its history', async () => {
    const ws = new WorkspaceSession(new LibraryRepository(new MemoryLibraryStore()), true)
    await ws.start()
    const a = await ws.create(campusSample())
    a.engine.commit('改名', (d) => {
      d.title = '保留图'
    })
    await ws.close(a.id)
    expect(ws.getSnapshot().active).toBeUndefined()
    await ws.open(a.id)
    expect(ws.getSnapshot().active!.engine).not.toBe(a.engine)
    expect(ws.getSnapshot().active!.engine.getSnapshot().canUndo).toBe(false)
    expect(ws.getSnapshot().active!.engine.getSnapshot().document.title).toBe('保留图')
    await ws.dispose()
  })
  it('limits opened sessions before creating an extra document', async () => {
    const ws = new WorkspaceSession(new LibraryRepository(new MemoryLibraryStore()), true)
    await ws.start()
    for (let i = 0; i < 5; i++) await ws.create()
    await expect(ws.create()).rejects.toThrow('关闭')
    expect(ws.getSnapshot().items).toHaveLength(5)
    await ws.dispose()
  })
})
