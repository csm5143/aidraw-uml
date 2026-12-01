import { edgeAnnotations } from './annotations'
import { describe, it, expect } from 'vitest'
import { umlSample } from './uml-samples'
import { EditorEngine } from './editor'
import { clone, emptyDiagram, makeNode, makeEdge, validateDiagram } from './model'
import { activationRange, messageRange } from './constraints'
import { inspectDrawing } from './checks'
import { LibraryRepository, MemoryLibraryStore } from '../persistence/library'
import { savedRecord } from '../persistence/storage'
import { decodeProject, readImportFile } from '../persistence/import'
import { ImportCommittedError } from '../persistence/import'
import { WorkspaceSession } from '../workspace/session'

describe('v0.6 sequence boundaries and transactions', () => {
  it('accepts exact normal and self-message limits including shifted headers', () => {
    for (const self of [false, true]) {
      const d = umlSample('sequence'),
        e = d.edges[0]
      d.edges = [e]
      if (self) e.target = e.source
      for (const n of d.nodes.filter((n) => n.kind === 'lifeline')) n.y += 90
      const r = messageRange(d, e)
      for (const y of [r.min, r.max]) {
        e.messageY = y
        expect(() => validateDiagram(d)).not.toThrow()
      }
      for (const y of [r.min - 0.01, r.max + 0.01]) {
        e.messageY = y
        expect(() => validateDiagram(d)).toThrow('范围')
      }
    }
  })
  it('places messages below the actual headers and honors explicit valid time', () => {
    const d = umlSample('sequence')
    d.edges = []
    d.nodes
      .filter((n) => n.kind === 'lifeline')
      .forEach((n) => {
        n.y = 500
      })
    const e = new EditorEngine(d),
      [a, b] = d.nodes
    e.connect(a.id, b.id, 'sync')
    expect(e.getSnapshot().document.edges[0].messageY).toBe(572)
    e.connect(a.id, b.id, 'sync', { messageY: 600 })
    expect(e.getSnapshot().document.edges[1].messageY).toBe(600)
    expect(() => e.connect('missing', b.id, 'sync')).toThrow('端点')
  })
  it('keeps old narrow activations legal and prevents locked activation edits', () => {
    const d = umlSample('sequence'),
      n = d.nodes[0]
    n.activations = [{ id: 'short', start: 90, end: 91 }]
    expect(activationRange(n).min).toBeLessThanOrEqual(90)
    expect(() => validateDiagram(d)).not.toThrow()
    n.locked = true
    expect(() => new EditorEngine(d).updateNode(n.id, { activations: [] })).toThrow('锁定')
  })
  it('inserts a gap with crossing activations and fragments as one undoable edit', () => {
    const d = umlSample('sequence'),
      first = d.edges[0],
      cut = first.messageY! + 1
    const line = d.nodes.find((n) => n.kind === 'lifeline')!
    line.activations = [
      { id: 'cross', start: 80, end: 180 },
      { id: 'later', start: 220, end: 260 },
    ]
    const f = d.nodes.find((n) => n.fragment)!
    Object.assign(f, { y: cut - 60, height: 500 })
    f.fragment!.divider = 150
    const e = new EditorEngine(d)
    e.insertMessageGap(first.id)
    const next = e.getSnapshot().document
    expect(next.edges[0].messageY).toBe(first.messageY)
    expect(next.edges[1].messageY).toBe(d.edges[1].messageY! + 48)
    expect(next.nodes[0].activations![0].end).toBe(228)
    expect(next.nodes[0].activations![1].start).toBe(268)
    expect(next.nodes.find((n) => n.id === f.id)!.height).toBe(548)
    expect(next.nodes.find((n) => n.id === f.id)!.fragment!.divider).toBe(198)
    e.undo()
    expect(e.getSnapshot().document.nodes).toEqual(d.nodes)
    expect(e.getSnapshot().document.edges).toEqual(d.edges)
    e.redo()
    expect(e.getSnapshot().document.nodes).toEqual(next.nodes)
  })
  it('rolls back the whole gap if a crossing activation is locked', () => {
    const d = umlSample('sequence')
    d.nodes[1].locked = true
    const e = new EditorEngine(d)
    expect(() => e.insertMessageGap(d.edges[0].id)).toThrow('锁定')
    expect(e.getSnapshot().document).toEqual(d)
    expect(e.getSnapshot().canUndo).toBe(false)
  })
  it('rejects a gap crossing a fragment title without mutation', () => {
    const d = umlSample('sequence'),
      f = d.nodes.find((n) => n.fragment)!
    f.y = d.edges[0].messageY! - 10
    const e = new EditorEngine(d)
    expect(() => e.insertMessageGap(d.edges[0].id)).toThrow('标题')
    expect(e.getSnapshot().document).toEqual(d)
  })
  it('rejects an impossible swap atomically when lifelines start at different times', () => {
    const d = umlSample('sequence')
    d.edges = d.edges.slice(0, 2)
    const later = makeNode('lifeline', { x: 800, y: 300 })
    d.nodes.push(later)
    d.edges[1].target = later.id
    d.edges[1].messageY = 400
    const e = new EditorEngine(d)
    expect(() => e.shiftMessage(d.edges[1].id, -1)).toThrow('范围')
    expect(e.getSnapshot().document).toEqual(d)
  })
})

describe('v0.6 modeling hints do not reject valid drafts', () => {
  it('pads endpoint annotations away from short class edges without moving the main caption', () => {
    const e = umlSample('class').edges[0],
      annotations = edgeAnnotations(e, 100)
    expect(annotations[0].distance).toBe(e.labelPosition.distance)
    expect(annotations.find((a) => a.text === '0..*')!.distance).toBeLessThan(0.92)
    expect(annotations.find((a) => a.text === '1')!.distance).toBeGreaterThan(0.08)
  })
  it('allows overloads while finding exact duplicate parameter texts', () => {
    const d = umlSample('class'),
      n = d.nodes[0],
      op = n.classifier!.operations[0]
    n.classifier!.operations.push({ ...op, id: 'overload', parameters: 'id: Long' })
    expect(inspectDrawing(d).some((i) => i.code === 'class.duplicate-operation')).toBe(false)
    n.classifier!.operations.push({ ...op, id: 'duplicate' })
    expect(inspectDrawing(d).some((i) => i.code === 'class.duplicate-operation')).toBe(true)
  })
  it('supports common multiplicities and only hints on unusual text', () => {
    const d = umlSample('class')
    for (const v of ['', '1', '0..1', '0..*', '*']) {
      d.edges[0].sourceMultiplicity = v
      expect(inspectDrawing(d).filter((i) => i.code?.startsWith('class.sourceMultiplicity'))).toHaveLength(0)
    }
    d.edges[0].sourceMultiplicity = '3..1'
    expect(inspectDrawing(d).some((i) => i.code === 'class.sourceMultiplicity.range')).toBe(true)
    expect(() => validateDiagram(d)).not.toThrow()
  })
  it('finds missing guards and unreachable nodes without blocking incomplete diagrams', () => {
    const d = umlSample('activity')
    d.edges.forEach((e) => {
      e.guard = ''
    })
    d.nodes.push(makeNode('action', { x: 900, y: 100 }))
    const issues = inspectDrawing(d)
    expect(issues.some((i) => i.code === 'flow.missing-guard' && i.ids!.length > 1)).toBe(true)
    expect(issues.some((i) => i.code === 'flow.unreachable')).toBe(true)
    expect(() => validateDiagram(d)).not.toThrow()
  })
  it('does not mark multiple activity starts, completion transitions or missing finals as illegal', () => {
    const d = emptyDiagram('activity')
    d.nodes = [makeNode('initial', { x: 0, y: 0 }), makeNode('initial', { x: 80, y: 0 })]
    expect(inspectDrawing(d).some((i) => i.code === 'state.multiple-initial')).toBe(false)
    const state = emptyDiagram('state'),
      a = makeNode('state', { x: 0, y: 0 }),
      b = makeNode('state', { x: 300, y: 0 })
    b.label = '结束处理'
    state.nodes = [a, b]
    state.edges = [makeEdge(a.id, b.id, 'transition')]
    expect(() => validateDiagram(state)).not.toThrow()
    expect(inspectDrawing(state).filter((i) => i.severity === 'warning')).toHaveLength(0)
  })
  it('same-time sequence messages remain legal and get visual hints only when overlapping', () => {
    const d = umlSample('sequence')
    d.edges[1].messageY = d.edges[0].messageY
    expect(() => validateDiagram(d)).not.toThrow()
    expect(inspectDrawing(d).some((i) => i.code === 'sequence.message-spacing')).toBe(true)
  })
})

describe('v0.6 library isolation and import preflight', () => {
  it('does not silently treat an indexed empty record as a new writable document', async () => {
    const store = new MemoryLibraryStore(),
      repo = new LibraryRepository(store)
    await repo.initialize()
    const doc = await repo.create(umlSample('class'))
    const entry = store.data[`library-diagram:${doc.id}`] as { records: Record<string, unknown> }
    entry.records = {}
    const before = clone(store.data),
      ws = new WorkspaceSession(repo, true)
    await ws.start()
    expect(ws.getSnapshot().active).toBeUndefined()
    await ws.open(doc.id)
    expect(ws.getSnapshot().active!.startup.status).toBe('protected')
    expect(store.data[`library-diagram:${doc.id}`]).toEqual(before[`library-diagram:${doc.id}`])
    await ws.dispose()
  })
  it('reports a committed import distinctly when opening the new tab fails', async () => {
    class FailingOpen extends LibraryRepository {
      override async activate() {
        throw Error('打开失败')
      }
    }
    const repo = new FailingOpen(new MemoryLibraryStore()),
      ws = new WorkspaceSession(repo, true)
    await ws.start()
    await expect(ws.create(umlSample('class'), true, true)).rejects.toBeInstanceOf(ImportCommittedError)
    expect(await repo.list()).toHaveLength(1)
    expect(ws.getSnapshot().active).toBeUndefined()
    await ws.dispose()
  })
  it('keeps healthy documents accessible beside missing and mismatched records', async () => {
    const store = new MemoryLibraryStore(),
      repo = new LibraryRepository(store)
    await repo.initialize()
    const good = await repo.create(umlSample('class'))
    const index = store.data['library-v1'] as { order: string[]; activeId: string }
    index.order.unshift('missing', 'wrong')
    index.activeId = 'missing'
    store.data['library-diagram:wrong'] = {
      records: { current: savedRecord(umlSample('state')) },
      updatedAt: new Date().toISOString(),
    }
    const before = clone(store.data)
    await repo.initialize()
    const list = await repo.list()
    expect(list.filter((i) => i.protected)).toHaveLength(2)
    expect((await repo.records(good.id)).current).toBeDefined()
    expect(store.data).toEqual(before)
    await expect(repo.records('wrong')).rejects.toThrow('身份')
    await expect(repo.backup()).rejects.toThrow('受保护')
    expect((await repo.backup(true)).diagrams).toHaveLength(1)
    const workspace = new WorkspaceSession(repo, true)
    await workspace.start()
    expect(workspace.getSnapshot().active?.id).toBe(good.id)
    await workspace.dispose()
  })
  it('protects an invalid index instead of resetting the library', async () => {
    const store = new MemoryLibraryStore({ 'library-v1': { libraryVersion: 99 } }),
      before = clone(store.data)
    await expect(new LibraryRepository(store).initialize()).rejects.toThrow()
    expect(store.data).toEqual(before)
  })
  it('preflights mixed types without writes and rejects a bad diagram with its index', async () => {
    const store = new MemoryLibraryStore(),
      repo = new LibraryRepository(store)
    await repo.initialize()
    const pack = { projectVersion: 1, diagrams: [umlSample('class'), umlSample('sequence')] },
      before = clone(store.data)
    const plan = await readImportFile(new File([JSON.stringify(pack)], 'mixed.json'))
    expect(plan.kind).toBe('project')
    expect(plan.documents).toHaveLength(2)
    expect(store.data).toEqual(before)
    pack.diagrams[1].schemaVersion = 99 as never
    expect(() => decodeProject(pack)).toThrow('第 2 张')
    await expect(repo.importProject(pack)).rejects.toThrow()
    expect(store.data).toEqual(before)
  })
  it('rechecks capacity at commit and writes nothing when full', async () => {
    const store = new MemoryLibraryStore(),
      repo = new LibraryRepository(store)
    await repo.initialize()
    const index = store.data['library-v1'] as { order: string[] }
    index.order = Array.from({ length: 100 }, (_, i) => String(i))
    const before = clone(store.data)
    await expect(repo.importProject({ projectVersion: 1, diagrams: [umlSample('state')] })).rejects.toThrow(
      '100',
    )
    expect(store.data).toEqual(before)
  })
})
