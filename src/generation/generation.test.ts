import { describe, expect, it } from 'vitest'
import { validateSpec, decodeSpec, inspectSpec, emptySpec } from './spec'
import { campusSpec, librarySpec } from './samples'
import { layoutSpec } from './layout'
import { compileSpec } from './compile'
import { applyCandidate, baselineOf } from './session'
import { EditorEngine } from '../core/editor'
import { campusSample } from '../core/samples'
import { clone, inspectDiagram, validateDiagram, worldPosition } from '../core/model'
import { isBoundaryAttachment } from '../core/geometry'
import { crossesNode } from './routing'
import { generationCases } from '../../tests/fixtures/generation-cases'

describe('offline use case structure', () => {
  it('rejects cyclic generalization while retaining include cycles as review hints', () => {
    const spec = campusSpec()
    const [a, b] = spec.usecases
    spec.relations = [
      { kind: 'generalization', source: a.id, target: b.id },
      { kind: 'generalization', source: b.id, target: a.id },
    ]
    expect(() => validateSpec(spec)).toThrow('泛化不能形成循环')
    spec.relations = spec.relations.map((r) => ({ ...r, kind: 'include' }))
    expect(inspectSpec(validateSpec(spec)).some((w) => w.includes('循环'))).toBe(true)
  })
  it('trims names without merging identities or inventing business', () => {
    const spec = campusSpec()
    spec.title = '  二手平台  '
    spec.actors.push({ id: 'another', name: ' 学生用户 ' })
    const result = validateSpec(spec)
    expect(result.title).toBe('二手平台')
    expect(result.actors).toHaveLength(3)
    expect(inspectSpec(result).some((w) => w.includes('同名'))).toBe(true)
    expect(result.relations).toEqual(spec.relations)
  })
  it('accepts only complete JSON or one fenced JSON object', () => {
    expect(decodeSpec(`\x60\x60\x60json\n${JSON.stringify(campusSpec())}\n\x60\x60\x60`)).toEqual(
      campusSpec(),
    )
    expect(() => decodeSpec(`这是结果${JSON.stringify(campusSpec())}`)).toThrow('完整 JSON')
    expect(() => decodeSpec('x'.repeat(131073))).toThrow('过大')
    expect(() => validateSpec({ ...campusSpec(), coordinates: [] })).toThrow()
  })
  it('rejects invalid references, repeated IDs, self loops and cross-kind generalization', () => {
    const cases = [
      { ...campusSpec(), actors: [{ id: 'u0', name: '重复' }] },
      { ...campusSpec(), relations: [{ kind: 'association', source: 'missing', target: 'u0' }] },
      { ...campusSpec(), relations: [{ kind: 'include', source: 'u0', target: 'u0' }] },
      { ...campusSpec(), relations: [{ kind: 'generalization', source: 'student', target: 'u0' }] },
      { ...campusSpec(), relations: [{ kind: 'include', source: 'student', target: 'u0' }] },
      { ...campusSpec(), relations: [{ kind: 'association', source: 'u0', target: 'student' }] },
    ]
    cases.forEach((spec) => expect(() => validateSpec(spec)).toThrow())
  })
  it('enforces all product limits before compiling', () => {
    expect(() => validateSpec(emptySpec())).toThrow()
    const spec = campusSpec()
    expect(() =>
      validateSpec({ ...spec, actors: Array.from({ length: 7 }, (_, i) => ({ id: `a${i}`, name: '人' })) }),
    ).toThrow()
    expect(() =>
      validateSpec({
        ...spec,
        usecases: Array.from({ length: 19 }, (_, i) => ({ id: `u${i}`, name: '功能' })),
      }),
    ).toThrow()
    expect(() => validateSpec({ ...spec, relations: Array(41).fill(spec.relations[0]) })).toThrow()
    expect(() => validateSpec({ ...spec, title: 'x'.repeat(101) })).toThrow()
    expect(() => validateSpec({ ...spec, actors: [{ id: 'a', name: '第一行\n第二行' }] })).toThrow()
  })
  it('reports cycles, duplicates and assumptions without deleting relations', () => {
    const spec = librarySpec()
    spec.relations.push({ kind: 'include', source: 'u3', target: 'u1' }, clone(spec.relations[0]))
    const checked = validateSpec(spec),
      warnings = inspectSpec(checked)
    expect(warnings.some((w) => w.includes('循环'))).toBe(true)
    expect(warnings.some((w) => w.includes('重复关系'))).toBe(true)
    expect(warnings.some((w) => w.includes('待确认'))).toBe(true)
    expect(checked.relations).toHaveLength(spec.relations.length)
  })
})

describe('deterministic candidate geometry', () => {
  it.each(generationCases)('compiles a reviewed domain case: $requirement', ({ spec }) => {
    const { document } = compileSpec(spec)
    expect(document.nodes).toHaveLength(spec.actors.length + spec.usecases.length + 1)
    expect(document.edges.map((e) => e.kind)).toEqual(spec.relations.map((r) => r.kind))
    const bySpecId = new Map([...spec.actors, ...spec.usecases].map((n) => [n.id, n.name]))
    document.edges.forEach((edge, i) => {
      expect(document.nodes.find((n) => n.id === edge.source)?.label).toBe(
        bySpecId.get(spec.relations[i].source),
      )
      expect(document.nodes.find((n) => n.id === edge.target)?.label).toBe(
        bySpecId.get(spec.relations[i].target),
      )
    })
    expect(inspectDiagram(document).some((w) => w.message.includes('名称较长'))).toBe(false)
  })
  it('routes all crowded campus associations without crossing unrelated nodes', () => {
    const spec = campusSpec()
    const { document } = compileSpec(spec)
    expect(document.edges).toHaveLength(spec.relations.length)
    expect(document.edges.some((e) => crossesNode(document, e))).toBe(false)
  })
  it('repeats geometry without mutating its input', () => {
    const spec = librarySpec(),
      before = clone(spec)
    expect(layoutSpec(spec)).toEqual(layoutSpec(spec))
    expect(spec).toEqual(before)
  })
  it('places long Chinese labels within the existing renderer constraints', () => {
    const spec = campusSpec()
    spec.title = '系统'.repeat(50)
    spec.actors[0].name = '参与'.repeat(50)
    spec.usecases[0].name = '复杂用例名称'.repeat(16)
    spec.usecases[1].name = '一\n二\n三\n四\n五\n六\n七\n八'
    const { document } = compileSpec(spec)
    expect(inspectDiagram(document).filter((w) => w.message.includes('名称较长'))).toEqual([])
    expect(validateDiagram(document)).toEqual(document)
  })
  it('fits the maximum product-sized structure with no overlapping nodes', () => {
    const spec = validateSpec({
      specVersion: 1,
      title: '最大结构',
      actors: Array.from({ length: 6 }, (_, i) => ({ id: `a${i}`, name: `参与者${i}` })),
      usecases: Array.from({ length: 18 }, (_, i) => ({ id: `u${i}`, name: `用例${i}中文名称` })),
      relations: Array.from({ length: 18 }, (_, i) => ({
        kind: 'association',
        source: `a${i % 6}`,
        target: `u${i}`,
      })),
      assumptions: [],
    })
    const { document } = compileSpec(spec)
    const nodes = document.nodes.filter((n) => n.kind !== 'boundary')
    for (const a of nodes)
      for (const b of nodes) {
        if (a.id === b.id) continue
        const p = worldPosition(a, document.nodes),
          q = worldPosition(b, document.nodes)
        expect(
          p.x < q.x + b.width && p.x + a.width > q.x && p.y < q.y + b.height && p.y + a.height > q.y,
        ).toBe(false)
      }
    const boundary = document.nodes.find((n) => n.kind === 'boundary')!
    for (const actor of document.nodes.filter((n) => n.kind === 'actor'))
      expect(actor.x + actor.width < boundary.x || actor.x > boundary.x + boundary.width).toBe(true)
  })
  it('keeps all relationships and assigns valid distinct fixed terminals', () => {
    const spec = librarySpec()
    spec.relations.push(clone(spec.relations[0]))
    const { document } = compileSpec(spec)
    expect(document.schemaVersion).toBe(2)
    expect(document.edges).toHaveLength(spec.relations.length)
    for (const e of document.edges) {
      expect(isBoundaryAttachment(document.nodes.find((n) => n.id === e.source)!, e.sourceAnchor)).toBe(true)
      expect(isBoundaryAttachment(document.nodes.find((n) => n.id === e.target)!, e.targetAnchor)).toBe(true)
    }
    expect(document.edges[0].sourceAnchor).not.toEqual(document.edges.at(-1)!.sourceAnchor)
  })
  it('creates fresh internal IDs once without changing the original structure references', () => {
    const spec = campusSpec(),
      a = compileSpec(spec),
      b = compileSpec(spec)
    expect(a.document.id).not.toBe(b.document.id)
    expect(a.document.nodes.map((n) => n.id).some((id) => spec.actors.some((a) => a.id === id))).toBe(false)
    expect(
      a.document.nodes.map(({ x, y, width, height, label }) => ({ x, y, width, height, label })),
    ).toEqual(b.document.nodes.map(({ x, y, width, height, label }) => ({ x, y, width, height, label })))
  })
})

describe('candidate adoption transactions', () => {
  it('adopts once and restores exact content through undo/redo with increasing revisions', () => {
    const engine = new EditorEngine(campusSample()),
      before = clone(engine.getSnapshot().document),
      candidate = compileSpec(librarySpec()),
      baseline = baselineOf(before)
    applyCandidate(engine, candidate, baseline)
    expect(engine.getSnapshot().lastAction).toBe('应用结构排版图')
    expect(engine.getSnapshot().document.nodes).toEqual(candidate.document.nodes)
    expect(() => applyCandidate(engine, candidate, baseline)).toThrow('当前图已更新')
    engine.undo()
    expect(engine.getSnapshot().document).toEqual({ ...before, revision: 2 })
    expect(engine.getSnapshot().canUndo).toBe(false)
    engine.redo()
    expect(engine.getSnapshot().document).toEqual({ ...candidate.document, revision: 3 })
  })
  it('rejects stale baselines and pending edits without discarding either document', () => {
    const engine = new EditorEngine(campusSample()),
      candidate = compileSpec(librarySpec()),
      baseline = baselineOf(engine.getSnapshot().document)
    engine.pendingEdit = {
      commit: () => {
        engine.commit('未提交文字', (d) => {
          d.title = '我的修改'
        })
      },
      cancel: () => {},
    }
    expect(() => applyCandidate(engine, candidate, baseline)).toThrow('当前图已更新')
    expect(engine.getSnapshot().document.title).toBe('我的修改')
    engine.pendingEdit = {
      commit: () => {
        throw Error('组词未完成')
      },
      cancel: () => {},
    }
    expect(() => applyCandidate(engine, candidate, baselineOf(engine.getSnapshot().document))).toThrow(
      '组词未完成',
    )
    expect(engine.hasDraft).toBe(true)
  })
  it('rejects malformed candidates atomically', () => {
    const engine = new EditorEngine(campusSample()),
      before = engine.getSnapshot().document,
      candidate = compileSpec(librarySpec())
    candidate.document.edges[0].target = 'missing'
    expect(() => applyCandidate(engine, candidate, baselineOf(before))).toThrow()
    expect(engine.getSnapshot().document).toBe(before)
    expect(engine.getSnapshot().canUndo).toBe(false)
  })
})
