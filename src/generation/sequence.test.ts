import { describe, expect, it } from 'vitest'
import equipment from '../../tests/fixtures/structured/v015-equipment-sequence-spec.json'
import moodle from '../../tests/fixtures/structured/v015-moodle-sequence-spec.json'
import { EditorEngine } from '../core/editor'
import { messageBottom, messageRange } from '../core/constraints'
import { decodeDocument } from '../core/migrations'
import { specialRoute } from '../core/uml'
import { thesisFigureFontWarning } from '../export/paper-export'
import { renderSvg } from '../export/export'
import { compileAiSequence, compileSequence } from './sequence-compile'
import { sequenceSample } from './sequence-sample'
import { validateSequenceSpec, type SequenceMessage } from './sequence-spec'

describe('sequence structured draft', () => {
  it('requires unique lifelines, preserves exact reference errors and refuses layout fields', () => {
    const line = sequenceSample.lifelines[0]
    expect(() => validateSequenceSpec({ ...sequenceSample, lifelines: [line, line] })).toThrow('id 重复')
    expect(() => validateSequenceSpec({ ...sequenceSample, lifelines: [{ ...line, y: 10 }] })).toThrow(
      '不支持字段 y',
    )
    const invalid = structuredClone(sequenceSample)
    const frag = invalid.steps[2]
    if (frag.type !== 'fragment') throw Error('测试样本缺少 alt')
    frag.operands[1].messages[0].target = 'unknown'
    expect(() => compileSequence(invalid)).toThrow('第 3 项分支 2 的第 1 条消息引用了不存在的生命线')
  })
  it('rejects empty, mismatched and nested operands without flattening the source', () => {
    const frag = sequenceSample.steps[2]
    if (frag.type !== 'fragment') throw Error('测试样本缺少 alt')
    const check = (step: unknown) => () => compileSequence({ ...sequenceSample, steps: [step] })
    expect(check({ ...frag, operands: frag.operands.slice(0, 1) })).toThrow('alt 片段需要 2 个分支')
    expect(check({ ...frag, operator: 'loop' })).toThrow('loop 片段需要 1 个分支')
    expect(check({ ...frag, operator: 'opt', operands: [{ guard: '可选', messages: [frag] }] })).toThrow(
      'messages',
    )
    expect(check({ ...frag, operands: [{ guard: '', messages: [] }] })).toThrow('operands')
  })
  it('enforces the overall diagram count across all operands', () => {
    const msg = sequenceSample.steps[0]
    const steps = Array.from({ length: 7 }, () => ({
      type: 'fragment',
      operator: 'loop',
      operands: [{ guard: '仍需继续', messages: Array(6).fill(msg) }],
    }))
    expect(() => compileSequence({ ...sequenceSample, steps })).toThrow('40 条消息')
  })
  it.each([equipment, moodle])(
    'preserves endpoints, order, guard sections and dimensions for $title',
    (input) => {
      const spec = validateSequenceSpec(input)
      const { document, warnings } = compileSequence(spec)
      const lookup = new Map(document.nodes.map((n) => [n.id, n]))
      const names = new Map(spec.lifelines.map(({ id, name }) => [id, name]))
      const fragments = document.nodes.filter((n) => n.kind === 'fragment')
      expect(warnings.filter((w) => !w.startsWith('待确认'))).toEqual([])
      expect(document.nodes.filter((n) => n.kind === 'lifeline').map((n) => n.label)).toEqual([
        ...names.values(),
      ])
      let next = 0,
        frames = 0
      const verify = ({ source, target, label, kind }: SequenceMessage) => {
        const edge = document.edges[next++]
        expect([
          lookup.get(edge.source)?.label,
          lookup.get(edge.target)?.label,
          edge.label,
          edge.kind,
        ]).toEqual([names.get(source), names.get(target), label, kind])
        const range = messageRange(document, edge)
        expect(edge.messageY).toBeGreaterThanOrEqual(range.min)
        expect(edge.messageY).toBeLessThanOrEqual(range.max)
        if (next > 1) expect(edge.messageY).toBeGreaterThan(messageBottom(document.edges[next - 2]) + 22)
        if (edge.source === edge.target) expect(specialRoute(document, edge)).toHaveLength(4)
        return edge
      }
      for (const step of spec.steps) {
        if (step.type === 'message') {
          verify(step)
          continue
        }
        const frame = fragments[frames++]
        expect(frame.fragment?.operator).toBe(step.operator)
        for (const [i, operand] of step.operands.entries()) {
          expect(i ? frame.fragment?.elseGuard : frame.fragment?.guard).toBe(operand.guard)
          for (const msg of operand.messages) {
            const edge = verify(msg)
            const split = frame.y + frame.fragment!.divider
            expect(edge.messageY).toBeGreaterThan(i ? split + 24 : frame.y + 42)
            expect(messageBottom(edge)).toBeLessThan(i ? frame.y + frame.height : split)
            for (const p of specialRoute(document, edge)!)
              expect(p.x >= frame.x && p.x <= frame.x + frame.width).toBe(true)
          }
        }
      }
      expect(next).toBe(document.edges.length)
      expect(frames).toBe(fragments.length)
      expect(decodeDocument(JSON.parse(JSON.stringify(document)))).toEqual(document)
      expect(renderSvg(document).svg).toContain('stroke-dasharray="5 4"')
    },
  )
  it('keeps a message inserted at the end of the first alt branch on the same side of the divider', () => {
    const { document } = compileSequence(sequenceSample)
    const selected = document.edges[3]
    const frame = document.nodes.find((n) => n.fragment)!
    const engine = new EditorEngine(document)
    engine.connect(selected.source, selected.target, 'async', { label: '补充通知' }, selected.id)
    const draft = engine.getSnapshot().document
    const updated = draft.nodes.find((n) => n.id === frame.id)!
    const added = draft.edges.at(-1)!
    const delta = updated.fragment!.divider - frame.fragment!.divider
    expect(delta).toBeGreaterThan(0)
    expect(added.messageY).toBeGreaterThan(selected.messageY!)
    expect(messageBottom(added)).toBeLessThan(updated.y + updated.fragment!.divider)
    expect(draft.edges[4].messageY).toBe(document.edges[4].messageY! + delta)
    engine.undo()
    expect(engine.getSnapshot().document.edges).toEqual(document.edges)
    expect(engine.getSnapshot().document.nodes).toEqual(document.nodes)
  })
})


it('fits a detailed generated sequence into the thesis page without removing its messages', () => {
  const lifelines = Array.from({ length: 6 }, (_, index) => ({ id: 'line-' + index, name: '业务对象' + index }))
  const steps = Array.from({ length: 34 }, (_, i) => ({
    type: 'message', kind: 'sync', source: lifelines[i % 5].id, target: lifelines[i % 5 + 1].id,
    label: '处理任务并记录结果' + i,
  }))
  const spec = { specVersion: 1, diagramType: 'sequence', title: '任务处理时序图', lifelines, steps }
  const { document } = compileAiSequence(spec)
  expect(thesisFigureFontWarning(compileSequence(spec).document)).toContain('低于 6 pt')
  expect(thesisFigureFontWarning(document)).toBeUndefined()
  expect(document.edges.map(({ label }) => label)).toEqual(steps.map(({ label }) => label))
})
