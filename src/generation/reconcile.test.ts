import { describe, expect, it, vi } from 'vitest'
import { campusSample } from '../core/samples'
import { makeNode, clone, newId } from '../core/model'
import { EditorEngine } from '../core/editor'
import { readExisting, removeDraftNode, type ExistingEdit } from './existing-draft'
import { reconcile, applyExisting } from './reconcile'
import { LibraryRepository, MemoryLibraryStore } from '../persistence/library'
import { WorkspaceSession, CreatedDocumentError } from '../workspace/session'
const addedCase = (edit: ExistingEdit, name = '审核举报') => {
  const rowId = newId()
  edit.draft.usecases.push({ rowId, name })
  return rowId
}
const renamed = () => {
  const e = readExisting(campusSample())
  e.draft.actors[0].name = '学生'
  e.draftRevision++
  return e
}
describe('preserving layout while editing structure', () => {
  it('is an exact no-op, including reversed and duplicate relations and whitespace', () => {
    const d = campusSample()
    d.nodes[1].label = ' 学生用户 '
    d.edges[0].source = 'browse'
    d.edges[0].target = 'student'
    d.edges.push({ ...clone(d.edges[0]), id: newId() })
    d.title = '项目名称'
    const edit = readExisting(d),
      c = reconcile(edit),
      engine = new EditorEngine(d)
    expect(c.document).toEqual(d)
    expect(c.changes).toEqual([])
    expect(applyExisting(engine, edit, c)).toBe(false)
    expect(engine.getSnapshot().canUndo).toBe(false)
    expect(engine.getSnapshot().document.revision).toBe(0)
  })
  it('changes only the label and preserves lock, geometry, boundary title and all edge fields', () => {
    const d = campusSample()
    d.nodes[1].locked = true
    d.nodes[1].style.fontSize = 18
    d.edges[0] = {
      ...d.edges[0],
      routing: 'manual',
      vertices: [{ x: 170, y: 150 }],
      sourceAnchor: { mode: 'fixed', x: 1, y: 0.5 },
      label: '自定义',
      labelPosition: { distance: 0.3, offset: 17 },
    }
    d.title = '报告用图'
    const e = readExisting(d)
    e.draft.actors[0].name = '学生'
    const c = reconcile(e)
    expect(c.document.nodes).toEqual(d.nodes.map((n) => (n.id === 'student' ? { ...n, label: '学生' } : n)))
    expect(c.document.edges).toEqual(d.edges)
    expect(c.document.title).toBe('报告用图')
    expect(c.changes).toHaveLength(1)
  })
  it('separates same-name identities and preserves ordering when draft rows reorder', () => {
    const d = campusSample()
    d.nodes[4].label = d.nodes[3].label
    const e = readExisting(d)
    e.draft.usecases.reverse()
    e.draft.usecases.find((n) => n.existingId === 'browse')!.name = '浏览二手商品'
    expect(reconcile(e).document.nodes.map((n) => n.id)).toEqual(d.nodes.map((n) => n.id))
    expect(reconcile(e).document.nodes.find((n) => n.id === 'search')!.label).toBe(d.nodes[3].label)
  })
  it('removes one duplicate edge without touching its twin', () => {
    const d = campusSample()
    d.edges.push({ ...clone(d.edges[0]), id: 'twin' })
    const e = readExisting(d)
    e.draft.relations = e.draft.relations.filter((r) => r.existingId !== d.edges[0].id)
    const c = reconcile(e)
    expect(c.document.edges).toContainEqual(d.edges.at(-1))
    expect(c.changes.filter((r) => r.kind === '关系')).toHaveLength(1)
  })
  it('lists cascading deletion and replaces deleted/re-added names with fresh identities', () => {
    const e = readExisting(campusSample())
    e.draft = removeDraftNode(e.draft, 'favorite')
    const id = addedCase(e, '收藏商品'),
      c = reconcile(e)
    expect(c.document.nodes.some((n) => n.id === 'favorite')).toBe(false)
    expect(c.document.nodes.some((n) => n.id === id)).toBe(true)
    expect(c.changes.some((r) => r.cascade)).toBe(true)
    expect(e.base.nodes.some((n) => n.id === 'favorite')).toBe(true)
  })
  it('appends deterministic new cases, expands only height, and routes only new relations', () => {
    const e = readExisting(campusSample()),
      old = clone(e.base),
      id = addedCase(e)
    e.draft.relations.push({ rowId: newId(), kind: 'association', source: 'admin', target: id })
    const c = reconcile(e)
    expect(reconcile(e).document).toEqual(c.document)
    expect(c.document.nodes[0].height).toBeGreaterThan(old.nodes[0].height)
    expect(c.document.nodes.slice(1, -1)).toEqual(old.nodes.slice(1))
    expect(c.document.edges.slice(0, old.edges.length)).toEqual(old.edges)
    expect(e.base).toEqual(old)
  })
  it('uses rows and existing space, never expands for actor-only additions or deletion', () => {
    const e = readExisting(campusSample())
    e.base.nodes[0].height = 1200
    addedCase(e, '申请复核')
    addedCase(e, '查看结果')
    addedCase(e, '记录结果')
    addedCase(e, '取消申请')
    const c = reconcile(e)
    expect(c.document.nodes[0].height).toBe(1200)
    const cases = c.document.nodes.slice(-4)
    expect(cases[3].y).toBeGreaterThan(cases[0].y)
    const actors = readExisting(campusSample())
    actors.draft.actors.push({ rowId: newId(), name: '访客' })
    const a = reconcile(actors)
    expect(a.document.nodes[0]).toEqual(actors.base.nodes[0])
    expect(a.document.nodes.at(-1)!.x + a.document.nodes.at(-1)!.width).toBe(actors.base.nodes[0].x - 64)
  })
  it('blocks locked growth, but permits additions fitting inside a locked boundary', () => {
    const e = readExisting(campusSample())
    e.base.nodes[0].locked = true
    addedCase(e)
    expect(() => reconcile(e)).toThrow('解锁')
    e.base.nodes[0].height = 1200
    expect(() => reconcile(e)).not.toThrow()
  })
  it('rejects narrow boundaries and growth newly covering an outside actor', () => {
    const e = readExisting(campusSample())
    e.base.nodes[0].width = 150
    addedCase(e)
    expect(() => reconcile(e)).toThrow('过窄')
    const hit = readExisting(campusSample())
    hit.base.nodes.find((n) => n.id === 'admin')!.x = 300
    hit.base.nodes.find((n) => n.id === 'admin')!.y = 680
    addedCase(hit)
    expect(() => reconcile(hit)).toThrow('覆盖')
  })
  it('rejects unsupported diagrams instead of truncating or flattening', () => {
    const d = campusSample()
    d.nodes.push({ ...makeNode('boundary', { x: 2000, y: 0 }), id: 'second' })
    expect(() => readExisting(d)).toThrow('单个')
    const unowned = campusSample()
    delete unowned.nodes[3].parentId
    unowned.nodes[3].x = 300
    unowned.nodes[3].y = 200
    expect(() => readExisting(unowned)).toThrow('归属')
    const excessive = campusSample()
    excessive.nodes[1].label = '字'.repeat(101)
    expect(() => readExisting(excessive)).toThrow('100')
  })
  it('rejects forged IDs, reused original IDs and mutation of existing relation endpoints', () => {
    const e = renamed()
    e.draft.actors[0].existingId = 'missing'
    expect(() => reconcile(e)).toThrow('身份')
    const x = renamed()
    x.draft.usecases.push({ rowId: 'student', name: '伪造' })
    expect(() => reconcile(x)).toThrow('重复')
    const r = renamed()
    r.draft.relations[0].target = 'review'
    expect(() => reconcile(r)).toThrow('端点')
  })
  it('rejects invalid or repeated new relations, missing endpoints and generalization cycles', () => {
    const e = renamed()
    e.draft.relations.push({ ...e.draft.relations[0], rowId: newId(), existingId: undefined })
    expect(() => reconcile(e)).toThrow('重复')
    e.draft.relations.pop()
    e.draft.relations.push({ rowId: newId(), kind: 'include', source: 'browse', target: 'missing' })
    expect(() => reconcile(e)).toThrow('不存在')
    e.draft.relations.pop()
    e.draft.relations.push(
      { rowId: newId(), kind: 'generalization', source: 'browse', target: 'search' },
      { rowId: newId(), kind: 'generalization', source: 'search', target: 'browse' },
    )
    expect(() => reconcile(e)).toThrow('循环')
  })
  it('rejects an empty draft and retains long renamed node dimensions with a warning', () => {
    const e = renamed()
    e.draft.actors = []
    expect(() => reconcile(e)).toThrow('1～6')
    const long = renamed()
    long.draft.usecases[0].name = '需要人工检查的很长用例名称'.repeat(4)
    const c = reconcile(long)
    expect(c.document.nodes.find((n) => n.id === 'browse')!.width).toBe(
      long.base.nodes.find((n) => n.id === 'browse')!.width,
    )
    expect(c.warnings.some((w) => w.includes('名称较长'))).toBe(true)
  })
  it('applies one transaction, retains selection, and restores fields through undo and redo', () => {
    const e = renamed(),
      engine = new EditorEngine(e.base),
      c = reconcile(e)
    engine.setSelection(['student', 'browse'])
    applyExisting(engine, e, c)
    expect(engine.getSnapshot().selection).toEqual(['student', 'browse'])
    engine.undo()
    expect({ ...engine.getSnapshot().document, revision: 0 }).toEqual(e.base)
    expect(engine.getSnapshot().canUndo).toBe(false)
    engine.redo()
    expect(engine.getSnapshot().document.nodes[1].label).toBe('学生')
  })
  it('rejects stale source, stale draft, wrong token and a mutated candidate without history', () => {
    const e = renamed(),
      c = reconcile(e),
      engine = new EditorEngine(e.base)
    engine.updateNode('student', { label: '新版本' })
    expect(() => applyExisting(engine, e, c)).toThrow('已更新')
    engine.undo()
    expect(() => applyExisting(engine, e, c)).toThrow('已更新')
    const fresh = new EditorEngine(e.base)
    e.draftRevision++
    expect(() => applyExisting(fresh, e, c)).toThrow('已更新')
    e.draftRevision--
    const token = c.token
    c.token = 'another-session'
    expect(() => applyExisting(fresh, e, c)).toThrow('已更新')
    c.token = token
    c.document.nodes[1].x++
    expect(() => applyExisting(fresh, e, c)).toThrow('不一致')
    expect(fresh.getSnapshot().canUndo).toBe(false)
  })
  it('creates an independent identity without changing source history and handles committed-open failure once', async () => {
    const repo = new LibraryRepository(new MemoryLibraryStore()),
      ws = new WorkspaceSession(repo, true)
    await ws.start()
    const s = await ws.create(campusSample()),
      e = readExisting(s.engine.getSnapshot().document)
    e.draft.actors[0].name = '学生'
    const c = reconcile(e),
      activate = vi.spyOn(repo, 'activate').mockRejectedValueOnce(Error('activation failure'))
    let committed: CreatedDocumentError | undefined
    try {
      await ws.createExisting(c, e, s.engine)
    } catch (error) {
      committed = error as CreatedDocumentError
    }
    expect(committed).toBeInstanceOf(CreatedDocumentError)
    expect(await repo.list()).toHaveLength(2)
    activate.mockRestore()
    const reopened = await ws.openCreated(committed!.createdId)
    expect(reopened.id).not.toBe(s.id)
    expect(s.engine.getSnapshot().canUndo).toBe(false)
    expect(reopened.engine.getSnapshot().document.nodes[1].label).toBe('学生')
    expect(await repo.list()).toHaveLength(2)
    await ws.dispose()
  })
  it('checks source again after async save preparation, and blocks memory-only creation', async () => {
    const repo = new LibraryRepository(new MemoryLibraryStore()),
      ws = new WorkspaceSession(repo, true)
    await ws.start()
    const s = await ws.create(campusSample()),
      e = readExisting(s.engine.getSnapshot().document),
      c = reconcile(e)
    const original = s.autosave.flush.bind(s.autosave)
    const spy = vi.spyOn(s.autosave, 'flush').mockImplementationOnce(async () => {
      await original()
      s.engine.updateNode('student', { label: '晚到编辑' })
      await original()
    })
    await expect(ws.createExisting(c, e, s.engine)).rejects.toThrow('已更新')
    expect(await repo.list()).toHaveLength(1)
    spy.mockRestore()
    ws.writable = false
    expect(() => ws.createExisting(c, e, s.engine)).toThrow('不可另存')
    await ws.dispose()
  })
})
