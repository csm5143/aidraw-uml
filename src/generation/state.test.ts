import { describe, expect, it } from 'vitest'
import equipment from '../../tests/fixtures/structured/v016-equipment-state-spec.json'
import repair from '../../tests/fixtures/structured/v016-repair-state-spec.json'
import { crossesNode } from '../core/checks'
import { EditorEngine } from '../core/editor'
import { isBoundaryAttachment, pathPoints } from '../core/geometry'
import { decodeDocument } from '../core/migrations'
import { edgeCaption } from '../core/uml'
import { renderSvg } from '../export/export'
import { compileState } from './state-compile'
import { stateSample } from './state-sample'
import { validateStateSpec } from './state-spec'

describe('state structured draft', () => {
  it('rejects duplicate IDs, missing endpoints and invalid initial or final transitions', () => {
    const spec = { ...stateSample, transitions: stateSample.transitions.map((edge) => ({ ...edge })) }
    expect(() => validateStateSpec({ ...spec, states: [...spec.states, spec.states[0]] })).toThrow('id 重复')
    expect(() => validateStateSpec({ ...spec, states: spec.states.slice(1) })).toThrow('一个初始节点')
    const extra = (edge: Record<string, string>) => () =>
      validateStateSpec({ ...spec, transitions: [...spec.transitions, edge] })
    expect(extra({ source: 'work', target: 'unknown' })).toThrow('第 8 条转移引用')
    expect(extra({ source: 'end', target: 'pending' })).toThrow('最终节点不能有出线')
    expect(extra({ source: 'working', target: 'start' })).toThrow('初始节点不能有入线')
    expect(extra({ source: 'start', target: 'working' })).toThrow('恰好一条出线')
    spec.transitions[0].trigger = '提交'
    expect(() => validateStateSpec(spec)).toThrow('触发和条件请留空')
  })
  it('requires distinct untriggered choice branches and accepts multiple incoming paths', () => {
    const adjust = (guard?: string, trigger?: string) => ({
      ...repair,
      transitions: repair.transitions.map((edge) =>
        edge.source === 'quality' && edge.target === 'work' ? { ...edge, guard, trigger } : edge,
      ),
    })
    expect(() => validateStateSpec(adjust())).toThrow('需要条件')
    expect(() => validateStateSpec(adjust('不合格', '验收'))).toThrow('触发请留空')
    expect(() => validateStateSpec(adjust('合格'))).toThrow('条件不能重复')
    const candidate = compileState({
      ...repair,
      transitions: [...repair.transitions, { source: 'work', target: 'quality', trigger: '申请复核' }],
    })
    expect(candidate.warnings.join('')).not.toContain('选择节点需要')
  })
  it('retains named unreachable states for review and permits a continuing lifecycle without a final symbol', () => {
    const { document, warnings } = compileState({
      ...stateSample,
      states: [...stateSample.states.slice(0, -1), { kind: 'state', id: 'extra', name: '待复核' }],
      transitions: stateSample.transitions.slice(0, -1),
    })
    expect(document.nodes.some((n) => n.label === '待复核')).toBe(true)
    expect(warnings).toContain('从初始节点无法到达：待复核。')
    expect(document.nodes.some((n) => n.kind === 'stateFinal')).toBe(false)
  })
  it.each([equipment, repair])(
    'keeps $title transitions, behaviors and drawn endpoint routes intact',
    (spec) => {
      const normalized = validateStateSpec(spec)
      const { document, warnings } = compileState(spec)
      const labels = new Map(document.nodes.map((node, i) => [normalized.states[i].id, node]))
      expect(warnings.filter((warning) => !warning.startsWith('待确认：'))).toEqual([])
      expect(document.nodes).toHaveLength(spec.states.length)
      expect(document.edges).toHaveLength(spec.transitions.length)
      const repeated = compileState(spec).document
      expect(repeated.nodes.map(({ x, y }) => ({ x, y }))).toEqual(
        document.nodes.map(({ x, y }) => ({ x, y })),
      )
      for (const [i, edge] of document.edges.entries()) {
        const t = normalized.transitions[i]
        const source = labels.get(t.source)!,
          target = labels.get(t.target)!
        expect(edge.source).toBe(source.id)
        expect(edge.target).toBe(target.id)
        expect(edge.trigger ?? '').toBe(t.trigger)
        expect(edge.guard ?? '').toBe(t.guard)
        expect(edge.effect ?? '').toBe(t.effect)
        expect(edge.vertices).toEqual(repeated.edges[i].vertices)
        expect(edge.labelPosition).toEqual(repeated.edges[i].labelPosition)
        expect(isBoundaryAttachment(source, edge.sourceAnchor)).toBe(true)
        expect(isBoundaryAttachment(target, edge.targetAnchor)).toBe(true)
        expect(crossesNode(document, edge)).toBe(false)
        if (edgeCaption(edge).trim()) expect(edge.labelPosition).not.toEqual({ distance: 0.5, offset: -12 })
      }
      expect(decodeDocument(JSON.parse(JSON.stringify(document)))).toEqual(document)
      const { svg } = renderSvg(document)
      expect(svg).toContain('marker-end="url(#arrow)"')
      expect(svg).toContain('entry / ')
      expect(svg).not.toMatch(/NaN|undefined/)
    },
  )
  it('keeps the repair loop attached when moved, edits a return vertex and restores both changes', () => {
    const { document } = compileState(repair)
    const engine = new EditorEngine(document)
    const loop = document.edges.find((e) => e.source === e.target)!
    expect(loop.sourceAnchor).not.toEqual(loop.targetAnchor)
    expect(loop.vertices.length).toBeGreaterThanOrEqual(2)
    engine.setSelection([loop.source])
    engine.moveSelection(24, 16)
    const moved = engine.getSnapshot().document
    const updated = moved.edges.find((e) => e.id === loop.id)!
    expect(
      pathPoints(
        moved,
        updated.source,
        updated.target,
        updated.sourceAnchor,
        updated.targetAnchor,
        updated.vertices,
      )[0].x,
    ).toBeCloseTo(
      pathPoints(document, loop.source, loop.target, loop.sourceAnchor, loop.targetAnchor, loop.vertices)[0]
        .x + 24,
    )
    const retry = moved.edges.find((e) => e.guard === '不合格')!
    expect(retry.vertices.length).toBeGreaterThan(0)
    engine.updateEdge(retry.id, { vertices: retry.vertices.map((p, i) => (i ? p : { x: p.x + 8, y: p.y })) })
    expect(engine.getSnapshot().document.edges.find((e) => e.id === retry.id)?.vertices).not.toEqual(
      retry.vertices,
    )
    engine.undo()
    expect(engine.getSnapshot().document.edges).toEqual(moved.edges)
    engine.undo()
    expect(engine.getSnapshot().document.edges).toEqual(document.edges)
  })
})
