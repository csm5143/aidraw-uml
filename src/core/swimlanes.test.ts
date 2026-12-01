import { describe, expect, it } from 'vitest'
import { clone, emptyDiagram, makeNode, makeEdge, validateDiagram, worldPosition } from './model'
import { swimlaneSample } from './uml-samples'
import { changeLane, resolveLaneDrop } from './swimlanes'
import { EditorEngine } from './editor'
import { decodeDocument, FutureDocumentError } from './migrations'
import { inspectDrawing } from './checks'
import { selectionDocument } from '../export/selection'
import { renderSvg } from '../export/export'
import { LibraryRepository, MemoryLibraryStore } from '../persistence/library'

describe('activity swimlanes', () => {
  it('promotes on first add and undo restores the original format', () => {
    const engine = new EditorEngine(emptyDiagram('activity'))
    engine.addNode('swimlaneGroup', { x: 0, y: 0 })
    expect(engine.getSnapshot().document.schemaVersion).toBe(4)
    engine.undo()
    expect(engine.getSnapshot().document.schemaVersion).toBe(3)
    engine.redo()
    engine.setSelection([engine.getSnapshot().document.nodes[0].id])
    engine.removeSelection()
    expect(engine.getSnapshot().document.nodes).toHaveLength(0)
    expect(engine.getSnapshot().document.schemaVersion).toBe(4)
  })
  it('requires v4, activity type, matching columns and full member containment', () => {
    const base = swimlaneSample()
    expect(() => decodeDocument({ ...base, schemaVersion: 3 })).toThrow('v4')
    expect(() => decodeDocument({ ...base, diagramType: 'class' })).toThrow()
    const changes = [
      (d: typeof base) => {
        d.nodes[1].laneId = 'missing'
      },
      (d: typeof base) => {
        delete d.nodes[1].laneId
      },
      (d: typeof base) => {
        d.nodes[0].width++
      },
      (d: typeof base) => {
        d.nodes[0].lanes![1].id = d.nodes[0].lanes![0].id
      },
      (d: typeof base) => {
        d.nodes[1].x = 0
      },
      (d: typeof base) => {
        d.nodes[0].parentId = d.nodes[1].id
      },
    ]
    for (const change of changes) {
      const d = clone(base)
      change(d)
      expect(() => validateDiagram(d)).toThrow()
    }
    expect(() => decodeDocument({ ...base, schemaVersion: 6 })).toThrow(FutureDocumentError)
  })
  it('rejects group overlaps and control flows targeting a group without partial edits', () => {
    const d = swimlaneSample(),
      e = new EditorEngine(d)
    expect(() => e.addNode('swimlaneGroup', { x: 100, y: 100 })).toThrow('重叠')
    expect(() => e.connect(d.nodes[0].id, d.nodes[1].id, 'controlFlow')).toThrow()
    expect(e.getSnapshot().document).toEqual(d)
    expect(e.getSnapshot().canUndo).toBe(false)
  })
  it('moves a parent and selected child once and translates internal bends once', () => {
    const d = swimlaneSample(),
      g = d.nodes[0],
      a = d.nodes[1],
      b = d.nodes[2]
    a.locked = true
    d.edges = [{ ...makeEdge(a.id, b.id, 'controlFlow'), routing: 'manual', vertices: [{ x: 220, y: 190 }] }]
    const e = new EditorEngine(d)
    e.setSelection([g.id])
    e.moveSelection(40, 25)
    expect(e.getSnapshot().document.nodes[1].x).toBe(a.x)
    expect(worldPosition(e.getSnapshot().document.nodes[1], e.getSnapshot().document.nodes)).toEqual({
      x: g.x + a.x + 40,
      y: g.y + a.y + 25,
    })
    expect(e.getSnapshot().document.edges[0].vertices).toEqual([{ x: 260, y: 215 }])
    e.undo()
    expect(e.getSnapshot().document.nodes).toEqual(d.nodes)
    a.locked = false
    const both = new EditorEngine(d)
    both.setSelection([g.id, a.id])
    both.moveSelection(40, 0)
    expect(both.getSnapshot().document.nodes[1].x).toBe(a.x)
  })
  it('resizes a column and reorders by stable identity preserving lane-local positions', () => {
    const d = swimlaneSample(),
      g = d.nodes[0],
      third = d.nodes.find((n) => n.laneId === g.lanes![2].id)!,
      e = new EditorEngine(d)
    e.editLane(g.id, { id: g.lanes![0].id, width: 300 })
    expect(e.getSnapshot().document.nodes.find((n) => n.id === third.id)!.x).toBe(third.x + 40)
    e.undo()
    e.editLane(g.id, { id: g.lanes![2].id, shift: -1 })
    expect(e.getSnapshot().document.nodes[0].lanes![1].id).toBe(g.lanes![2].id)
    expect(e.getSnapshot().document.nodes.find((n) => n.id === third.id)!.x).toBe(third.x - 260)
    e.undo()
    expect(e.getSnapshot().document.nodes).toEqual(d.nodes)
  })
  it('blocks narrowing, locked descendants and maximum columns atomically', () => {
    const d = swimlaneSample(),
      g = d.nodes[0],
      e = new EditorEngine(d)
    expect(() => e.editLane(g.id, { id: g.lanes![0].id, width: 180 })).toThrow('列宽')
    e.updateNode(d.nodes.find((n) => n.laneId === g.lanes![1].id)!.id, { locked: true })
    const before = clone(e.getSnapshot().document)
    expect(() => e.editLane(g.id, { id: g.lanes![0].id, width: 300 })).toThrow('锁定')
    expect(e.getSnapshot().document).toEqual(before)
    const empty = emptyDiagram('activity'),
      g2 = makeNode('swimlaneGroup', { x: 0, y: 0 })
    empty.nodes = [g2]
    empty.schemaVersion = 4
    for (let i = 0; i < 5; i++) changeLane(empty, g2.id, { add: true })
    expect(() => changeLane(empty, g2.id, { add: true })).toThrow('8')
  })
  it('removes a populated column preserving detached world geometry and incident edges', () => {
    const d = swimlaneSample(),
      g = d.nodes[0],
      member = d.nodes[2],
      p = worldPosition(member, d.nodes),
      e = new EditorEngine(d)
    e.editLane(g.id, { id: member.laneId, remove: true })
    const n = e.getSnapshot().document.nodes.find((n) => n.id === member.id)!
    expect(n.parentId).toBeUndefined()
    expect(n.laneId).toBeUndefined()
    expect({ x: n.x, y: n.y }).toEqual(p)
    expect(e.getSnapshot().document.edges).toHaveLength(d.edges.length)
    e.undo()
    expect(e.getSnapshot().document.nodes).toEqual(d.nodes)
  })
  it('deletes a group retaining children, edges and exact world positions; supports mixed selection', () => {
    const d = swimlaneSample(),
      e = new EditorEngine(d),
      positions = d.nodes.slice(1).map((n) => worldPosition(n, d.nodes))
    e.setSelection([d.nodes[0].id])
    e.removeSelection()
    expect(e.getSnapshot().document.nodes.map((n) => ({ x: n.x, y: n.y }))).toEqual(positions)
    expect(e.getSnapshot().document.nodes.every((n) => !n.parentId && !n.laneId)).toBe(true)
    expect(e.getSnapshot().document.edges).toEqual(d.edges)
    e.undo()
    e.setSelection([d.nodes[0].id, d.nodes[1].id])
    e.removeSelection()
    expect(e.getSnapshot().document.nodes).toHaveLength(d.nodes.length - 2)
    expect(
      e.getSnapshot().document.edges.some((a) => a.source === d.nodes[1].id || a.target === d.nodes[1].id),
    ).toBe(false)
  })
  it('remaps whole-group copies and detaches separately copied members', () => {
    const d = swimlaneSample(),
      g = d.nodes[0],
      e = new EditorEngine(d)
    e.setSelection([g.id])
    e.copySelection()
    e.paste()
    const next = e.getSnapshot().document,
      newGroup = next.nodes.find((n) => n.lanes && n.id !== g.id)!
    expect(newGroup.lanes!.every((l) => !g.lanes!.some((old) => old.id === l.id))).toBe(true)
    const children = next.nodes.filter((n) => n.parentId === newGroup.id)
    expect(children).toHaveLength(d.nodes.length - 1)
    expect(children.every((n) => newGroup.lanes!.some((l) => l.id === n.laneId))).toBe(true)
    e.undo()
    e.setSelection([d.nodes[1].id])
    e.copySelection()
    e.paste()
    const single = e.getSnapshot().document.nodes.at(-1)!
    expect(single.parentId).toBeUndefined()
    expect(single.laneId).toBeUndefined()
  })
  it('resolves drop across columns and outside while rejecting partial containment and mixed origins', () => {
    const before = swimlaneSample(),
      d = clone(before),
      a = d.nodes[2],
      g = d.nodes[0]
    a.x += 260
    resolveLaneDrop(before, d, [a.id])
    expect(a.laneId).toBe(g.lanes![1].id)
    expect(() => validateDiagram(d)).not.toThrow()
    const outside = clone(before),
      n = outside.nodes[2]
    n.x = -250
    resolveLaneDrop(before, outside, [n.id])
    expect(n.parentId).toBeUndefined()
    expect(n.x).toBe(before.nodes[0].x - 250)
    const bad = clone(before)
    bad.nodes[2].x = 245
    expect(() => resolveLaneDrop(before, bad, [bad.nodes[2].id])).toThrow('放不下')
    const mixed = clone(before)
    mixed.nodes[2].x += 260
    mixed.nodes[3].x += 260
    expect(() => resolveLaneDrop(before, mixed, [mixed.nodes[2].id, mixed.nodes[3].id])).toThrow('分批')
  })
  it('exports selected groups with internal flows, and standalone children without orphaned memberships', () => {
    const d = swimlaneSample(),
      all = selectionDocument(d, [d.nodes[0].id])
    expect(all.nodes).toEqual(d.nodes)
    expect(all.edges).toEqual(d.edges)
    const child = selectionDocument(d, [d.nodes[2].id])
    expect(child.nodes[0].parentId).toBeUndefined()
    expect(child.nodes[0].laneId).toBeUndefined()
    const svg = renderSvg(all).svg
    expect(svg).toContain('管理员')
    expect(svg).toContain('发布商品')
    expect(svg).not.toMatch(/NaN|undefined/)
    expect(svg.indexOf('管理员')).toBeLessThan(svg.indexOf('发布商品'))
  })
  it('excludes containers from flow reachability and crossing diagnostics', () => {
    expect(inspectDrawing(swimlaneSample(1)).filter((i) => i.message.includes('名称较长'))).toEqual([])
    const d = swimlaneSample(),
      issues = inspectDrawing(d)
    expect(issues.some((i) => i.code === 'flow.unreachable' && i.ids?.includes(d.nodes[0].id))).toBe(false)
    const pair = emptyDiagram('activity'),
      g = makeNode('swimlaneGroup', { x: 0, y: 0 }),
      a = makeNode('action', { x: 40, y: 140 }),
      b = makeNode('action', { x: 300, y: 240 })
    a.parentId = b.parentId = g.id
    a.laneId = g.lanes![0].id
    b.laneId = g.lanes![1].id
    pair.schemaVersion = 4
    pair.nodes = [g, a, b]
    pair.edges = [makeEdge(a.id, b.id, 'controlFlow')]
    expect(inspectDrawing(pair).some((i) => i.message.includes('经过其他'))).toBe(false)
  })
  it('roundtrips both templates, library, backup and future format protection', async () => {
    const repo = new LibraryRepository(new MemoryLibraryStore())
    await repo.initialize()
    for (const variant of [0, 1]) {
      const d = swimlaneSample(variant)
      expect(decodeDocument(JSON.parse(JSON.stringify(d)))).toEqual(d)
      await repo.create(d)
      await repo.saveTemplate(d)
    }
    const pack = await repo.backup()
    await repo.importProject(pack)
    expect(await repo.list()).toHaveLength(4)
    expect((await repo.templates())[0].document.schemaVersion).toBe(4)
  })
  it('explicit reassignment preserves y and local offset, detaching preserves world coordinates', () => {
    const d = swimlaneSample(),
      g = d.nodes[0],
      n = d.nodes[2],
      e = new EditorEngine(d)
    e.setLane(n.id, g.id, g.lanes![1].id)
    const next = e.getSnapshot().document.nodes[2]
    expect(next.x).toBe(n.x + 260)
    expect(next.y).toBe(n.y)
    const p = worldPosition(next, e.getSnapshot().document.nodes)
    e.setLane(n.id)
    expect(e.getSnapshot().document.nodes[2].x).toBe(p.x)
    expect(e.getSnapshot().document.nodes[2].laneId).toBeUndefined()
  })
})
