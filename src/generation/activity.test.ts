import { describe, expect, it } from 'vitest'
import { edgeAnnotations } from '../core/annotations'
import { crossesNode } from '../core/checks'
import { emptyDiagram, makeEdge, makeNode, validateDiagram } from '../core/model'
import { labelOverflows, wrapLabel } from '../core/text'
import { inspectUml } from '../core/uml-checks'
import { renderSvg } from '../export/export'
import { compileActivity } from './activity-compile'
import { routeActivity } from './activity-layout'
import { activitySamples } from './activity-samples'
import {
  END,
  NEXT,
  emptyActivity,
  removeActivityStep,
  validateActivity,
  validateActivityDraft,
  type ActivitySpec,
} from './activity-spec'

const linear = (targets: string[]): ActivitySpec => ({
  specVersion: 1,
  title: '顺序流程',
  mode: 'plain',
  roles: [],
  steps: targets.map((next, i) => ({ id: `s${i}`, label: `步骤 ${i + 1}`, kind: 'action', next })),
})

describe('activity structure', () => {
  it('wraps a long condition inside a narrow lane and preserves its text across SVG and JSON', () => {
    const doc = { ...emptyDiagram('activity'), schemaVersion: 4 as const }
    const group = {
      ...makeNode('swimlaneGroup', { x: 40, y: 40 }),
      width: 360,
      height: 600,
      lanes: [
        { id: 'student', name: '学生', width: 180 },
        { id: 'platform', name: '平台', width: 180 },
      ],
    }
    const start = {
      ...makeNode('decision', { x: 35, y: 140 }),
      parentId: group.id,
      laneId: 'student',
      width: 110,
      height: 54,
    }
    const next = { ...start, ...makeNode('action', { x: 35, y: 365 }), parentId: group.id, laneId: 'student' }
    const alternate = { ...next, id: 'alternate', x: 215, laneId: 'platform' }
    next.width = alternate.width = 110
    next.height = alternate.height = 54
    const first = { ...makeEdge(start.id, next.id, 'controlFlow'), guard: '有效'.repeat(9) }
    const second = { ...makeEdge(start.id, alternate.id, 'controlFlow'), guard: '其他' }
    doc.nodes = [group, start, next, alternate]
    doc.edges = [first, second]

    expect(
      routeActivity(
        doc,
        new Map([
          [first.id, 'bottom'],
          [second.id, 'right'],
        ]),
      ),
    ).toEqual({
      fallback: false,
      labelCrowded: false,
      labelOutside: false,
    })
    const saved = validateDiagram(JSON.parse(JSON.stringify(doc)))
    expect(saved.edges[0].guard).toBe(first.guard)
    const [caption] = edgeAnnotations(saved.edges[0])
    const lines = wrapLabel(caption.text, caption.width, 12)
    expect(lines.length).toBeGreaterThan(1)
    expect(renderSvg(saved).svg.match(/dy="17"/g)).toHaveLength(lines.length - 1)
  })
  it('resolves the draft-only next option without modifying the draft or accepting it as an input contract', () => {
    const draft = linear([NEXT, NEXT])
    expect(validateActivity(draft).problems).toHaveLength(2)
    expect(validateActivityDraft(draft).spec).toEqual(linear(['s1', END]))
    expect(draft).toEqual(linear([NEXT, NEXT]))
  })
  it('rejects unknown fields, false versions, dangling references and self loops', () => {
    expect(validateActivity({ ...linear([END]), geometry: [] }).spec).toBeUndefined()
    expect(validateActivity({ ...linear([END]), specVersion: 2 }).spec).toBeUndefined()
    expect(validateActivity(linear(['unknown'])).problems?.[0].field).toBe('steps.0.next')
    expect(validateActivity(linear(['s0'])).problems?.[0].message).toMatch(/不能连回/)
  })
  it('locates an orphan and rejects a reachable loop with no exit', () => {
    expect(validateActivity(linear([END, END])).problems?.[0]).toMatchObject({
      field: 'steps.1.label',
      message: expect.stringMatching(/无法到达/),
    })
    expect(
      validateActivity(linear(['s1', 's0'])).problems?.every((p) => p.message.includes('无法走到')),
    ).toBe(true)
    expect(validateActivity(activitySamples[1]).problems).toBeUndefined()
  })
  it('keeps explicit incoming references visibly unset after deleting a step', () => {
    const draft = removeActivityStep(activitySamples[1], 'fix')
    const decision = draft.steps[1]
    expect(decision.kind === 'decision' && decision.branches[1].target).toBe('')
    expect(validateActivityDraft(draft).problems).toContainEqual({
      field: 'steps.1.branches.1.target',
      message: '请选择去向',
    })
  })
  it('requires a valid role for each step, but switching to ordinary layout keeps roles in the draft', () => {
    const draft = emptyActivity()
    draft.title = '开始'
    draft.steps[0].label = '结束准备'
    draft.mode = 'lanes'
    draft.roles = [{ id: 'person', name: '学生' }]
    expect(validateActivityDraft(draft).problems?.[0].field).toBe('steps.0.roleId')
    expect(validateActivityDraft({ ...draft, mode: 'plain' }).spec?.roles).toEqual([])
    expect(draft.roles).toHaveLength(1)
  })
  it('rejects ambiguous branch conditions and duplicate destinations with field-level errors', () => {
    const spec = structuredClone(activitySamples[0])
    const d = spec.steps[1]
    if (d.kind !== 'decision') throw Error('Expected decision fixture')
    d.branches[1] = { ...d.branches[0] }
    expect(validateActivity(spec).problems?.map((p) => p.field)).toEqual([
      'steps.1.branches.1.target',
      'steps.1.branches.1.guard',
    ])
  })
})

describe('generated activities', () => {
  it.each(activitySamples)(
    '$title uses real editable nodes, clear connections and valid activity degrees',
    (spec) => {
      const result = compileActivity(spec)
      const d = validateDiagram(result.document)
      expect(d.schemaVersion).toBe(spec.mode === 'lanes' ? 4 : 3)
      expect(d.nodes.filter((n) => n.kind === 'activityFinal')).toHaveLength(1)
      expect(d.nodes.filter((n) => n.kind === 'merge')).toHaveLength(1)
      expect(inspectUml(d)).toEqual([])
      expect(d.edges.filter((e) => crossesNode(d, e))).toEqual([])
      expect(result.warnings).toEqual([])
      const decision = d.nodes.find((n) => n.kind === 'decision')!
      const branches = d.edges.filter((e) => e.source === decision.id)
      expect(branches).toHaveLength(2)
      expect(branches[0].sourceAnchor).not.toEqual(branches[1].sourceAnchor)
      for (const action of d.nodes.filter((n) => n.kind === 'action')) {
        const incoming = d.edges.find((e) => e.target === action.id)
        const outgoing = d.edges.find((e) => e.source === action.id)
        expect(incoming?.targetAnchor).not.toEqual(outgoing?.sourceAnchor)
      }
      expect(branches.map((e) => e.guard)).toEqual(
        spec.steps.flatMap((s) => (s.kind === 'decision' ? s.branches.map((b) => b.guard) : [])),
      )
      if (spec.mode === 'lanes') {
        const group = d.nodes.find((n) => n.kind === 'swimlaneGroup')!
        for (const s of spec.steps) {
          const n = d.nodes.find((n) => n.label === s.label)!
          expect(n.laneId).toBe(group.lanes?.[spec.roles.findIndex((r) => r.id === s.roleId)].id)
        }
        const action = d.nodes.find((n) => n.label === spec.steps[2].label)!
        const merge = d.nodes.find((n) => n.kind === 'merge')!
        const loop = d.edges.find((e) => e.source === action.id && e.target === merge.id)!
        expect(loop.vertices.length).toBeGreaterThan(0)
      }
    },
  )
  it('keeps the same layout across runs without reusing editable graph identities', () => {
    const a = compileActivity(activitySamples[1]).document
    const b = compileActivity(activitySamples[1]).document
    expect(a.id).not.toBe(b.id)
    expect(a.nodes.map(({ x, y, width, height }) => [x, y, width, height])).toEqual(
      b.nodes.map(({ x, y, width, height }) => [x, y, width, height]),
    )
    expect(a.edges.map(({ vertices, labelPosition }) => [vertices, labelPosition])).toEqual(
      b.edges.map(({ vertices, labelPosition }) => [vertices, labelPosition]),
    )
  })
  it('lays out the full 16-step five-lane limit without clipping long action labels', () => {
    const spec = linear(Array.from({ length: 16 }, (_, i) => (i < 15 ? `s${i + 1}` : END)))
    spec.mode = 'lanes'
    spec.roles = Array.from({ length: 5 }, (_, i) => ({ id: `role${i}`, name: `责任方 ${i + 1}` }))
    spec.steps.forEach((s, i) => {
      s.roleId = spec.roles[i % 5].id
      s.label = '长'.repeat(36)
    })
    const d = compileActivity(spec).document
    expect(d.nodes.filter((n) => n.kind === 'action' && labelOverflows(n))).toEqual([])
    expect(d.edges.some((e) => crossesNode(d, e))).toBe(false)
  })
})
