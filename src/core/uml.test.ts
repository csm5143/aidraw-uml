import { describe, it, expect } from 'vitest'
import { emptyDiagram, makeNode, makeEdge, validateDiagram, clone } from './model'
import { diagramDefinitions, canConnect, specialRoute, edgeCaption } from './uml'
import { umlSample, umlTemplates } from './uml-samples'
import { EditorEngine } from './editor'
import { decodeDocument } from './migrations'
import { projectAttachment, isBoundaryAttachment } from './geometry'
import { nodeParts, contentSize } from './notation'
import { renderSvg } from '../export/export'
import { LibraryRepository, MemoryLibraryStore } from '../persistence/library'

describe('multi UML documents', () => {
  for (const type of ['class', 'activity', 'state', 'sequence'] as const) {
    it(`${type}: both templates survive source and editable library roundtrips`, async () => {
      const repo = new LibraryRepository(new MemoryLibraryStore())
      await repo.initialize()
      for (const variant of [0, 1]) {
        const d = umlSample(type, variant)
        expect(decodeDocument(JSON.parse(JSON.stringify(d)))).toEqual(d)
        const created = await repo.create(d)
        expect((await repo.scope(created.id).inspect()).document).toEqual(created)
      }
      const pack = await repo.backup()
      await repo.importProject(pack)
      expect(await repo.list()).toHaveLength(4)
    })
    it(`${type}: undo restores move, delete and paste without losing specialized fields`, () => {
      const d = umlSample(type),
        engine = new EditorEngine(d)
      engine.setSelection(d.nodes.map((n) => n.id))
      engine.moveSelection(40, 40)
      engine.undo()
      expect(engine.getSnapshot().document.nodes).toEqual(d.nodes)
      expect(engine.getSnapshot().document.edges).toEqual(d.edges)
      engine.copySelection()
      engine.paste()
      expect(engine.getSnapshot().document.nodes).toHaveLength(d.nodes.length * 2)
      engine.undo()
      expect(engine.getSnapshot().document.nodes).toEqual(d.nodes)
      engine.removeSelection()
      engine.undo()
      expect(engine.getSnapshot().document.nodes).toEqual(d.nodes)
    })
  }
  it('rejects cross-type shapes, connections and unversioned specialized data', () => {
    expect(() => validateDiagram({ ...umlSample('class'), schemaVersion: 2 })).toThrow()
    expect(() => validateDiagram({ ...umlSample('activity'), diagramType: 'class' })).toThrow()
    const d = umlSample('class')
    d.edges[0].kind = 'include'
    expect(() => validateDiagram(d)).toThrow()
    expect(() => decodeDocument({ ...d, schemaVersion: 99 })).toThrow()
  })
  it('allows self association and state loops while keeping illegal loops out', () => {
    expect(canConnect('class', 'class', 'class', 'association', true)).toBe(true)
    expect(canConnect('class', 'class', 'class', 'generalization', true)).toBe(false)
    expect(canConnect('state', 'state', 'state', 'transition', true)).toBe(true)
    expect(canConnect('activity', 'action', 'action', 'controlFlow', true)).toBe(false)
    const d = umlSample('class'),
      engine = new EditorEngine(d)
    engine.connect(d.nodes[0].id, d.nodes[0].id, 'association')
    const loop = engine.getSnapshot().document.edges.at(-1)!
    expect(loop.vertices).toHaveLength(2)
    expect(loop.sourceAnchor).not.toEqual(loop.targetAnchor)
  })
  it('preserves endpoint role, multiplicity and whole ownership when swapping', () => {
    const d = umlSample('class'),
      e = d.edges[0]
    Object.assign(e, { kind: 'composition', wholeEnd: 'source', sourceRole: 'owner', targetRole: 'items' })
    const engine = new EditorEngine(d)
    engine.reverseEdge(e.id)
    const next = engine.getSnapshot().document.edges[0]
    expect(next.sourceRole).toBe('items')
    expect(next.targetRole).toBe('owner')
    expect(next.wholeEnd).toBe('target')
    expect(next.sourceMultiplicity).toBe('0..*')
    engine.undo()
    expect(engine.getSnapshot().document.edges[0]).toEqual(e)
  })
  it('rejects class inheritance cycles and exports the diamond at the chosen whole end', () => {
    const d = umlSample('class'),
      a = d.nodes[0],
      b = d.nodes[1]
    d.edges = [{ ...makeEdge(a.id, b.id, 'generalization') }, { ...makeEdge(b.id, a.id, 'generalization') }]
    expect(() => validateDiagram(d)).toThrow('循环')
    d.edges = [{ ...makeEdge(a.id, b.id, 'composition'), wholeEnd: 'target' }]
    expect(renderSvg(d).svg).toContain('marker-end="url(#diamond-filled-end)"')
  })
  it('guards member IDs and auto grows compartments in a single edit transaction', () => {
    const d = umlSample('class'),
      n = d.nodes[0],
      engine = new EditorEngine(d)
    const classifier = clone(n.classifier!)
    classifier.attributes.push(
      ...Array.from({ length: 10 }, (_, i) => ({
        id: `m${i}`,
        name: `属性${i}`,
        type: 'String',
        visibility: '-' as const,
      })),
    )
    engine.updateNode(n.id, { classifier })
    expect(engine.getSnapshot().document.nodes[0].height).toBeGreaterThan(n.height)
    engine.undo()
    expect(engine.getSnapshot().document.nodes[0]).toEqual(n)
    classifier.attributes[0].id = classifier.attributes[1].id
    expect(() => engine.updateNode(n.id, { classifier })).toThrow('编号')
  })
  it('disallows initial input/final output and distinguishes flow/activity finals', () => {
    expect(canConnect('activity', 'initial', 'action', 'controlFlow')).toBe(true)
    expect(canConnect('activity', 'action', 'initial', 'controlFlow')).toBe(false)
    expect(canConnect('activity', 'flowFinal', 'action', 'controlFlow')).toBe(false)
    const a = makeNode('activityFinal', { x: 0, y: 0 }),
      b = makeNode('flowFinal', { x: 0, y: 0 })
    expect(nodeParts(a).filter((p) => p.tag === 'ellipse')).toHaveLength(2)
    expect(nodeParts(b).some((p) => p.tag === 'path')).toBe(true)
  })
  it('projects new circular and diamond entry points onto their real contours', () => {
    for (const kind of ['initial', 'activityFinal', 'decision', 'choice'] as const) {
      const n = makeNode(kind, { x: 0, y: 0 })
      for (const p of [
        { x: 1, y: 4 },
        { x: 200, y: 100 },
        { x: n.width / 2, y: n.height / 2 },
      ])
        expect(isBoundaryAttachment(n, projectAttachment(n, p))).toBe(true)
    }
  })
  it('state transition fields are independent, loops survive and events are not stripped', () => {
    const d = umlSample('state'),
      e = d.edges[1]
    Object.assign(e, { trigger: '提交', guard: '可用', effect: '更新' })
    expect(edgeCaption(e)).toBe('提交 [可用] / 更新')
    expect(decodeDocument(d).edges[1]).toEqual(e)
  })
  it('sequence routes stay horizontal, respect activations and render self messages', () => {
    const d = umlSample('sequence')
    const a = specialRoute(d, d.edges[0])!
    expect(a[0].y).toBe(a[1].y)
    expect(a[1].x).toBe(d.nodes[1].x + d.nodes[1].width / 2 - 7)
    expect(specialRoute(d, d.edges[2])).toHaveLength(4)
    const engine = new EditorEngine(d)
    engine.setSelection([d.nodes[1].id])
    engine.moveSelection(100, 0)
    const b = specialRoute(engine.getSnapshot().document, engine.getSnapshot().document.edges[0])!
    expect(b[1].x).toBe(a[1].x + 100)
  })
  it('reorders sequence messages with one history entry and rejects outside lifetime', () => {
    const d = umlSample('sequence'),
      engine = new EditorEngine(d)
    engine.shiftMessage(d.edges[1].id, -1)
    expect(engine.getSnapshot().document.edges[1].messageY).toBe(d.edges[0].messageY)
    engine.undo()
    expect(engine.getSnapshot().document.edges).toEqual(d.edges)
    expect(() => engine.updateEdge(d.edges[0].id, { messageY: 0 })).toThrow('生命线')
    expect(() => engine.updateNode(d.nodes[1].id, { height: 180 })).toThrow()
  })
  it('adds sequence messages and extends lifelines atomically, honors geometry locks', () => {
    const d = umlSample('sequence'),
      engine = new EditorEngine(d)
    for (let i = 0; i < 5; i++) engine.connect(d.nodes[0].id, d.nodes[1].id, 'async', { label: '通知' })
    expect(engine.getSnapshot().document.nodes[0].height).toBeGreaterThan(d.nodes[0].height)
    const other = new EditorEngine(d)
    other.updateNode(d.nodes[0].id, { locked: true })
    expect(() => other.connect(d.nodes[0].id, d.nodes[1].id, 'async')).toThrow('生命线')
  })
  it('appends a mixed list of class members in one history entry and rejects a partial batch', () => {
    const d = umlSample('class'),
      engine = new EditorEngine(d),
      node = d.nodes[0]
    expect(() => engine.appendClassMembers(node.id, '编号: String\n错误行')).toThrow('第 2 行')
    expect(engine.getSnapshot().document).toEqual(d)
    engine.appendClassMembers(
      node.id,
      ' # 状态：List<String>\r\n\r\n+ 审核(结果: String, 转换: (T) => U): Boolean',
    )
    const members = engine.getSnapshot().document.nodes[0].classifier!
    expect(members.attributes.slice(0, -1)).toEqual(node.classifier!.attributes)
    expect(members.attributes.at(-1)).toMatchObject({ name: '状态', type: 'List<String>', visibility: '#' })
    expect(members.operations.at(-1)).toMatchObject({
      name: '审核',
      parameters: '结果: String, 转换: (T) => U',
      type: 'Boolean',
    })
    expect(() => engine.appendClassMembers(node.id, Array(61).fill('编号: String').join('\n'))).toThrow('60')
    engine.undo()
    expect(engine.getSnapshot().document.nodes).toEqual(d.nodes)
  })
  it('inserts after a self-message and keeps fragment branches and activations in sync with one undo', () => {
    const d = umlSample('sequence')
    const service = d.nodes[2]
    const after = d.edges[2]
    const frame = d.nodes[3]
    d.edges[3].messageY = 288.5
    frame.y = 150
    frame.height = 440
    frame.fragment = { operator: 'alt', guard: '成功', elseGuard: '异常', divider: 222 }
    const engine = new EditorEngine(d)
    engine.connect(service.id, service.id, 'sync', { label: '补充核验' }, after.id)
    const updated = engine.getSnapshot().document
    const inserted = updated.edges.at(-1)!
    expect(inserted.messageY).toBe(336)
    expect(updated.edges[3].messageY).toBeGreaterThan(inserted.messageY! + 28)
    expect(updated.nodes[2].activations![0].end).toBeGreaterThan(service.activations![0].end)
    expect(updated.nodes[3].fragment!.divider - frame.fragment.divider).toBe(
      updated.edges[3].messageY! - d.edges[3].messageY!,
    )
    engine.undo()
    expect(engine.getSnapshot().document.nodes).toEqual(d.nodes)
    expect(engine.getSnapshot().document.edges).toEqual(d.edges)
    engine.updateNode(frame.id, { locked: true })
    const locked = engine.getSnapshot().document
    expect(() => engine.connect(service.id, service.id, 'sync', { label: '补充核验' }, after.id)).toThrow(
      '锁定',
    )
    expect(engine.getSnapshot().document).toEqual(locked)
  })
  it('all new shapes have exportable notation and strict type membership', () => {
    for (const type of ['class', 'activity', 'state', 'sequence'] as const) {
      for (const kind of diagramDefinitions[type].nodes) {
        const n = makeNode(kind, { x: 20, y: 20 }),
          d = emptyDiagram(type)
        d.nodes = [n]
        if (n.lanes) d.schemaVersion = 4
        expect(() => validateDiagram(d)).not.toThrow()
        expect(nodeParts(n).length).toBeGreaterThan(0)
        expect(renderSvg(d).svg).not.toMatch(/NaN|undefined/)
        if (n.classifier) expect(contentSize(n).height).toBeLessThanOrEqual(n.height)
      }
    }
    expect(umlTemplates).toHaveLength(10)
  })
})
