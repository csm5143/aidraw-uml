import { describe, expect, it } from 'vitest'
import { EditorEngine } from './editor'
import { bankSample, campusSample } from './samples'
import { clone, emptyDiagram, makeEdge, validateDiagram, worldPosition } from './model'
import { decodeDocument } from './migrations'
import { renderSvg } from '../export/export'
import { selectionDocument } from '../export/selection'
import { freeLinePoints, freeLinePresets } from './free-lines'
import { commonShapeKinds } from './common-shapes'

describe('document transactions', () => {
  it('keeps an unfinished UML relationship through source export, undo and typed-chart validation', () => {
    const engine = new EditorEngine(bankSample())
    engine.addPendingRelation({ x: 100, y: 500 }, { x: 260, y: 500 }, 'include')
    const initial = engine.getSnapshot().document
    const edge = initial.edges.at(-1)!
    expect(initial.diagramType).toBe('usecase')
    expect(edge).toMatchObject({ pendingRelation: 'include', source: '', target: '' })
    expect(renderSvg(selectionDocument(initial, [edge.id])).svg).toContain('«include»')
    expect(decodeDocument(JSON.parse(JSON.stringify(initial))).edges.at(-1)).toEqual(edge)
    expect(() => engine.updateEdge(edge.id, { source: 'user', sourcePoint: undefined })).toThrow('端点')
    expect(engine.getSnapshot().document).toBe(initial)
    engine.updateEdge(edge.id, { source: 'login', sourcePoint: undefined })
    expect(engine.getSnapshot().document.edges.at(-1)?.source).toBe('login')
    engine.undo()
    expect(engine.getSnapshot().document.edges.at(-1)).toEqual(edge)
  })

  it('roundtrips a free line, keeps its attached end on a moved shape, and detaches on shape deletion', () => {
    const engine = new EditorEngine(emptyDiagram('free'))
    engine.addFreeLine({ x: 50, y: 70 }, { x: 400, y: 160 }, freeLinePresets[2])
    const edgeId = engine.getSnapshot().selection[0]
    expect(renderSvg(selectionDocument(engine.getSnapshot().document, [edgeId])).svg).toContain(
      'marker-start="url(#free-solid)"',
    )
    engine.addNode('ellipse', { x: 280, y: 125 }, 'free')
    const shapeId = engine.getSnapshot().selection[0]
    engine.updateEdge(edgeId, {
      target: shapeId,
      targetPoint: undefined,
      targetAnchor: { mode: 'fixed', x: 0, y: 0.5 },
    })
    engine.moveSelection(15, 25)
    const moved = engine.getSnapshot().document
    expect(freeLinePoints(moved, moved.edges[0])).toEqual([
      { x: 50, y: 70 },
      { x: 295, y: 188 },
    ])
    expect(decodeDocument(JSON.parse(JSON.stringify(moved)))).toEqual(JSON.parse(JSON.stringify(moved)))
    engine.removeSelection()
    const detached = engine.getSnapshot().document
    expect(detached.edges[0]).toMatchObject({ target: '', targetPoint: { x: 295, y: 188 } })
    engine.undo()
    expect(engine.getSnapshot().document.edges[0].target).toBe(shapeId)
    engine.setSelection([edgeId])
    expect(engine.copySelection()).toBe(true)
    expect(engine.paste({ x: 500, y: 600 })).toBe(true)
    expect(engine.getSnapshot().document.edges.at(-1)?.sourcePoint).toEqual({ x: 500, y: 600 })
  })

  it('creates and exports every common shape on a free drawing', () => {
    const engine = new EditorEngine(emptyDiagram('free'))
    for (const [i, kind] of commonShapeKinds.entries()) engine.addNode(kind, { x: i * 180, y: 0 }, 'free')
    const doc = decodeDocument(engine.getSnapshot().document)
    expect(doc.nodes.map((node) => node.kind)).toEqual(commonShapeKinds)
    expect(renderSvg(doc).svg).not.toMatch(/NaN|undefined/)
  })

  it('keeps common annotations editable and exportable on a typed diagram', () => {
    const engine = new EditorEngine(bankSample())
    engine.addNode('gridTable', { x: 480, y: 80 }, 'free')
    const tableId = engine.getSnapshot().selection[0]
    const initialTable = engine.getSnapshot().document.nodes.find(({ id }) => id === tableId)!
    const tableCells = [
      ['项目', '内容', '备注', '负责人'],
      ['备菜', '清单确认后通知家庭成员'.repeat(8), '当日处理', '菜单创建者'],
    ]
    engine.updateNode(tableId, { tableCells })
    const table = engine.getSnapshot().document.nodes.find(({ id }) => id === tableId)!
    expect(table.tableCells).toEqual(tableCells)
    expect(table.width).toBeGreaterThan(initialTable.width)
    expect(table.height).toBeGreaterThan(initialTable.height)
    engine.undo()
    expect(engine.getSnapshot().document.nodes.find(({ id }) => id === tableId)).toEqual(initialTable)
    engine.redo()

    engine.addNode('hyperlink', { x: 480, y: 380 }, 'free')
    const linkId = engine.getSnapshot().selection[0]
    engine.updateNode(linkId, { label: '参考资料', href: 'https://example.com/?a=1&b=2' })
    engine.addNode('bulletList', { x: 480, y: 450 }, 'free')
    engine.updateNode(engine.getSnapshot().selection[0], { label: '创建菜单\n确认清单' })
    const doc = decodeDocument(JSON.parse(JSON.stringify(engine.getSnapshot().document)))
    expect(doc.diagramType).toBe('usecase')
    const { svg } = renderSvg(doc)
    expect(svg).toContain('href="https://example.com/?a=1&amp;b=2"')
    expect(svg).toContain('参考资料')
    expect(svg).toContain('负责人')
    expect(svg).toContain('•')
    expect(() => engine.updateNode(linkId, { href: 'javascript:void(0)' })).toThrow()
    expect(engine.getSnapshot().document.nodes.find(({ id }) => id === linkId)?.href).toBe('https://example.com/?a=1&b=2')
  })

  it('adds independent text and titled notes as editable, exportable canvas objects', () => {
    const engine = new EditorEngine(emptyDiagram('free'))
    engine.addNode('text', { x: 40, y: 50 }, 'free')
    const plain = engine.getSnapshot().selection[0]
    engine.updateNode(plain, { label: '仅限在校学生提交' })
    engine.addNode('textbox', { x: 280, y: 50 }, 'free')
    const box = engine.getSnapshot().selection[0]
    engine.updateNode(box, { label: '验收说明\n维修完成后由学生确认。' })
    const doc = engine.getSnapshot().document
    const { svg } = renderSvg(decodeDocument(JSON.parse(JSON.stringify(doc))))
    expect(svg).toContain('仅限在校学生提交')
    expect(svg).toContain('验收说明')
    expect(svg).toContain('维修完成后由学生确认。')
    expect(() => engine.connect(plain, box, 'association')).toThrow()
    engine.undo()
    expect(engine.getSnapshot().document.nodes[1].label).toBe('标题\n双击编辑正文')
  })

  it('adopts the first palette node’s diagram type in the same undo step', () => {
    const blank = emptyDiagram()
    const engine = new EditorEngine(blank)
    engine.addNode('swimlaneGroup', { x: 10, y: 20 }, 'activity')
    const activity = engine.getSnapshot().document
    expect(activity).toMatchObject({
      id: blank.id,
      diagramType: 'activity',
      title: '未命名活动图',
      schemaVersion: 4,
    })
    expect(activity.nodes[0].kind).toBe('swimlaneGroup')
    engine.undo()
    expect(engine.getSnapshot().document).toMatchObject({
      id: blank.id,
      diagramType: 'usecase',
      title: blank.title,
      nodes: [],
    })
    engine.redo()
    expect(engine.getSnapshot().document.nodes).toEqual(activity.nodes)
  })

  it('preserves the original document while adopting a foreign palette node', () => {
    const engine = new EditorEngine({ ...emptyDiagram(), title: '宿舍报修' })
    engine.addNode('lifeline', { x: 30, y: 20 }, 'sequence')
    const snapshot = engine.getSnapshot()
    expect(snapshot.document).toMatchObject({ diagramType: 'sequence', title: '宿舍报修' })
    engine.addNode('actor', { x: 0, y: 0 }, 'usecase')
    expect(engine.getSnapshot().document).toMatchObject({
      id: snapshot.document.id,
      title: '宿舍报修',
      diagramType: 'free',
      schemaVersion: 5,
    })
    expect(engine.getSnapshot().document.nodes[0]).toEqual(snapshot.document.nodes[0])
    engine.undo()
    expect(engine.getSnapshot().document.diagramType).toBe('sequence')
    expect(engine.getSnapshot().document.nodes).toEqual(snapshot.document.nodes)
  })

  it('draws shapes, swimlanes and sequence messages together and reopens the editable source', () => {
    const engine = new EditorEngine(emptyDiagram('free'))
    const add = (...args: Parameters<EditorEngine['addNode']>) => {
      engine.addNode(...args)
      return engine.getSnapshot().selection[0]
    }
    const actor = add('actor', { x: 10, y: 10 }, 'usecase')
    const group = add('swimlaneGroup', { x: 900, y: 0 }, 'activity')
    const action = add('action', { x: 940, y: 140 }, 'activity')
    const a = add('lifeline', { x: 230, y: 0 }, 'sequence')
    const b = add('lifeline', { x: 460, y: 0 }, 'sequence')
    add('class', { x: 600, y: 540 }, 'class')
    add('state', { x: 800, y: 540 }, 'state')
    engine.connect(actor, action, 'association')
    engine.connect(a, b, 'sync', { messageY: 150 })
    expect(() => engine.connect(actor, action, 'include')).toThrow()
    const doc = engine.getSnapshot().document
    expect(doc).toMatchObject({ diagramType: 'free', schemaVersion: 5, title: '未命名图纸' })
    expect(doc.nodes.find((node) => node.id === action)?.parentId).toBe(group)
    expect(doc.edges.map((edge) => edge.messageY)).toEqual([undefined, 150])
    expect(decodeDocument(JSON.parse(JSON.stringify(doc)))).toEqual(doc)
    expect(renderSvg(doc).svg).not.toMatch(/NaN|undefined/)
  })

  it('rejects illegal UML relations without changing the document or history', () => {
    const engine = new EditorEngine(campusSample()),
      initial = engine.getSnapshot()
    expect(() => engine.connect('student', 'admin', 'association')).toThrow('关联')
    expect(engine.getSnapshot()).toBe(initial)
    expect(initial.canUndo).toBe(false)
  })
  it('undoes and redoes while revisions always increase, then clears redo on a new edit', () => {
    const engine = new EditorEngine(campusSample())
    engine.updateNode('browse', { label: '浏览闲置物品' })
    const first = engine.getSnapshot().document.revision
    engine.undo()
    expect(engine.getSnapshot().document.nodes.find((n) => n.id === 'browse')?.label).toBe('浏览商品')
    expect(engine.getSnapshot().document.revision).toBeGreaterThan(first)
    engine.redo()
    expect(engine.getSnapshot().document.nodes.find((n) => n.id === 'browse')?.label).toBe('浏览闲置物品')
    engine.undo()
    engine.updateNode('browse', { label: '发现商品' })
    expect(engine.getSnapshot().canRedo).toBe(false)
  })
  it('rolls back a boundary resize that would leave children outside', () => {
    const engine = new EditorEngine(campusSample()),
      initial = engine.getSnapshot()
    expect(() => engine.updateNode('campus', { width: 300 })).toThrow('容纳')
    expect(engine.getSnapshot()).toBe(initial)
  })
  it('loads another document as one reversible operation', () => {
    const engine = new EditorEngine(campusSample())
    engine.replace(bankSample())
    engine.undo()
    expect(engine.getSnapshot().document.id).toBe('campus-project')
    engine.redo()
    expect(engine.getSnapshot().document.id).toBe('bank-project')
  })
})

describe('geometry and ownership', () => {
  it('moves a selected parent and selected child exactly once, including internal manual paths', () => {
    const doc = bankSample(),
      internal = doc.edges.find((e) => e.source === 'login' && e.target === 'password')!
    internal.routing = 'manual'
    internal.vertices = [{ x: 470, y: 180 }]
    const engine = new EditorEngine(doc)
    engine.setSelection(['bank-system', 'login'])
    engine.moveSelection(40, 20)
    const moved = engine.getSnapshot().document,
      login = moved.nodes.find((n) => n.id === 'login')!
    expect(worldPosition(login, moved.nodes)).toEqual({ x: 320, y: 175 })
    expect(login.x).toBe(80)
    expect(moved.edges.find((e) => e.id === internal.id)?.vertices).toEqual([{ x: 510, y: 200 }])
    engine.undo()
    expect(engine.getSnapshot().document.edges.find((e) => e.id === internal.id)?.vertices).toEqual([
      { x: 470, y: 180 },
    ])
  })
  it('leaves locked selected nodes and their manual paths in place', () => {
    const doc = bankSample()
    doc.nodes.find((n) => n.id === 'bank-system')!.locked = true
    const e = doc.edges.find((n) => n.kind === 'include')!
    e.vertices = [{ x: 400, y: 160 }]
    const engine = new EditorEngine(doc)
    engine.setSelection(['bank-system'])
    expect(() => engine.moveSelection(50, 0)).toThrow('锁定')
    expect(engine.getSnapshot().document).toEqual(doc)
    expect(engine.getSnapshot().canUndo).toBe(false)
  })
  it('retains world coordinates and relations when deleting only a boundary', () => {
    const doc = campusSample(),
      engine = new EditorEngine(doc)
    engine.setSelection(['campus'])
    engine.removeSelection()
    const after = engine.getSnapshot().document,
      node = after.nodes.find((n) => n.id === 'browse')!
    expect(node.parentId).toBeUndefined()
    expect({ x: node.x, y: node.y }).toEqual({ x: 300, y: 150 })
    expect(after.edges.length).toBe(doc.edges.length)
    engine.undo()
    expect(engine.getSnapshot().document.nodes.find((n) => n.id === 'browse')?.parentId).toBe('campus')
  })
  it('deletes incident edges with a node and restores them on undo', () => {
    const engine = new EditorEngine(campusSample())
    engine.setSelection(['student'])
    engine.removeSelection()
    expect(engine.getSnapshot().document.edges.length).toBe(2)
    engine.undo()
    expect(engine.getSnapshot().document.edges.length).toBe(8)
  })
  it('uses local coordinates for newly added children and global coordinates for detached ones', () => {
    const engine = new EditorEngine(campusSample())
    engine.addNode('usecase', { x: 400, y: 400 })
    const node = engine.getSnapshot().document.nodes.at(-1)!
    expect(node.parentId).toBe('campus')
    expect(node.x).toBe(180)
    expect(node.y).toBe(350)
    engine.addNode('usecase', { x: 20, y: 20 })
    expect(engine.getSnapshot().document.nodes.at(-1)?.parentId).toBeUndefined()
  })
  it('aligns children with different parents in world coordinates and ignores locked nodes', () => {
    const doc = campusSample(),
      browse = doc.nodes.find((n) => n.id === 'browse')!
    browse.locked = true
    const engine = new EditorEngine(doc)
    engine.setSelection(['browse', 'search', 'manage'])
    engine.align('left')
    const after = engine.getSnapshot().document
    expect(after.nodes.find((n) => n.id === 'manage')?.x).toBe(80)
    expect(after.nodes.find((n) => n.id === 'browse')).toEqual(browse)
  })
})

describe('copy and paste', () => {
  it('remaps copied container, children and internal edges without copying external edges', () => {
    const doc = bankSample(),
      engine = new EditorEngine(doc)
    engine.setSelection(['bank-system'])
    expect(engine.copySelection()).toBe(true)
    engine.paste()
    const after = engine.getSnapshot().document,
      originalIds = new Set([...doc.nodes, ...doc.edges].map((n) => n.id))
    const copies = after.nodes.filter((n) => !originalIds.has(n.id)),
      container = copies.find((n) => n.kind === 'boundary')!
    expect(copies).toHaveLength(10)
    expect(copies.filter((n) => n.parentId === container.id)).toHaveLength(9)
    expect(container.x).toBe(232)
    expect(container.y).toBe(67)
    const copyIds = new Set(copies.map((n) => n.id)),
      edges = after.edges.filter((e) => !originalIds.has(e.id))
    expect(edges).toHaveLength(6)
    expect(edges.every((e) => copyIds.has(e.source) && copyIds.has(e.target))).toBe(true)
    expect(new Set([...after.nodes, ...after.edges].map((n) => n.id)).size).toBe(
      after.nodes.length + after.edges.length,
    )
    engine.undo()
    expect(engine.getSnapshot().document.nodes.length).toBe(doc.nodes.length)
  })
  it('detaches a copied child when its parent was not copied', () => {
    const engine = new EditorEngine(campusSample())
    engine.setSelection(['browse'])
    engine.copySelection()
    engine.paste()
    const pasted = engine.getSnapshot().document.nodes.at(-1)!
    expect(pasted.parentId).toBeUndefined()
    expect(pasted.x).toBe(332)
    expect(pasted.y).toBe(182)
    expect(engine.getSnapshot().selection).toEqual([pasted.id])
  })
})

describe('source validation', () => {
  it('rejects duplicate IDs, dangling endpoints, cyclic parents and non-finite geometry', () => {
    const original = campusSample()
    const duplicate = clone(original)
    duplicate.nodes[1].id = duplicate.nodes[0].id
    expect(() => validateDiagram(duplicate)).toThrow('编号重复')
    const dangling = clone(original)
    dangling.edges[0].source = 'missing'
    expect(() => validateDiagram(dangling)).toThrow('已有图形')
    const cycle = clone(original)
    cycle.nodes[0].parentId = cycle.nodes[0].id
    expect(() => validateDiagram(cycle)).toThrow('循环')
    const invalid = clone(original)
    invalid.nodes[0].x = Infinity
    expect(() => validateDiagram(invalid)).toThrow('不合法')
  })
  it('checks include/extend endpoints and refuses unknown future file versions', () => {
    const doc = campusSample()
    doc.edges.push(makeEdge('student', 'browse', 'include'))
    expect(() => validateDiagram(doc)).toThrow('两个用例')
    expect(() => validateDiagram({ ...campusSample(), schemaVersion: 6 })).toThrow('不兼容')
  })
})

describe('replacement snapshots', () => {
  it('prepares the exact persisted revision before an undoable replacement', () => {
    const engine = new EditorEngine(campusSample()),
      prepared = engine.prepareReplacement(bankSample())
    engine.replace(prepared, '恢复存档')
    expect(engine.getSnapshot().document).toEqual(prepared)
    const noChange = engine.prepareReplacement(engine.getSnapshot().document)
    expect(noChange).toEqual(engine.getSnapshot().document)
    engine.replace(noChange)
    engine.undo()
    expect(engine.getSnapshot().document.title).toBe('校园二手交易平台')
  })
})

describe('explicit edge and parent commands', () => {
  it('reverses fixed endpoints, vertices and label sides in one undoable command', () => {
    const doc = bankSample(),
      edge = doc.edges.find((e) => e.id === 'login-password')!
    Object.assign(edge, {
      sourceAnchor: { mode: 'fixed', x: 1, y: 0.5 },
      targetAnchor: { mode: 'fixed', x: 0, y: 0.5 },
      routing: 'manual',
      vertices: [
        { x: 470, y: 150 },
        { x: 470, y: 130 },
      ],
      labelPosition: { distance: 0.2, offset: 30 },
    })
    const engine = new EditorEngine(doc)
    engine.reverseEdge(edge.id)
    const after = engine.getSnapshot().document.edges.find((e) => e.id === edge.id)!
    expect(after).toEqual({
      ...edge,
      source: edge.target,
      target: edge.source,
      sourceAnchor: edge.targetAnchor,
      targetAnchor: edge.sourceAnchor,
      vertices: [...edge.vertices].reverse(),
      labelPosition: { distance: 0.8, offset: -30 },
    })
    engine.undo()
    expect(engine.getSnapshot().document.edges.find((e) => e.id === edge.id)).toEqual(edge)
    expect(engine.getSnapshot().canUndo).toBe(false)
  })
  it('resets only path fields and restores every field on undo', () => {
    const doc = bankSample(),
      edge = doc.edges.find((e) => e.id === 'login-password')!
    edge.routing = 'manual'
    edge.vertices = [{ x: 520, y: 140 }]
    edge.labelPosition = { distance: 1, offset: 80 }
    edge.targetAnchor = { mode: 'fixed', x: 0.5, y: 1 }
    const engine = new EditorEngine(doc)
    engine.resetEdgePath(edge.id)
    const after = engine.getSnapshot().document.edges.find((e) => e.id === edge.id)!
    expect(after).toEqual({
      ...edge,
      routing: 'straight',
      vertices: [],
      sourceAnchor: { mode: 'auto' },
      targetAnchor: { mode: 'auto' },
      labelPosition: { distance: 0.5, offset: -12 },
    })
    engine.undo()
    expect(engine.getSnapshot().document.edges.find((e) => e.id === edge.id)).toEqual(edge)
  })
  it('reparents without changing world positions and rejects unknown parents without a partial transaction', () => {
    const engine = new EditorEngine(campusSample())
    const before = engine.getSnapshot().document.nodes.find((n) => n.id === 'browse')!
    engine.reparentNode('browse')
    let after = engine.getSnapshot().document.nodes.find((n) => n.id === 'browse')!
    expect(after.parentId).toBeUndefined()
    expect({ x: after.x, y: after.y }).toEqual({ x: 300, y: 150 })
    engine.reparentNode('browse', 'campus')
    after = engine.getSnapshot().document.nodes.find((n) => n.id === 'browse')!
    expect(after).toEqual(before)
    const state = engine.getSnapshot()
    expect(() => engine.reparentNode('browse', 'missing')).toThrow('找不到')
    expect(engine.getSnapshot()).toBe(state)
  })
  it('explains the minimum container size when a numeric resize would exclude contents', () => {
    const engine = new EditorEngine(bankSample()),
      before = engine.getSnapshot()
    expect(() => engine.updateNode('bank-system', { width: 550 })).toThrow('558 × 768')
    expect(engine.getSnapshot()).toBe(before)
  })
})
