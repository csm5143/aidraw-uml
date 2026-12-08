import { describe, expect, it } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import { inspectDfd } from '../core/dfd'
import { inspectEr } from '../core/er'
import { EditorEngine } from '../core/editor'
import { type Diagram } from '../core/model'
import { compileAiDraft, type AiDiagramKind } from './ai-draft'
import { applyLocalEdit, buildLocalEdit } from './ai-local-edit'
import { sequenceBranches, sequenceGuard, sequenceMessages } from './ai-local-sequence'
import {
  equipmentCoursework,
  libraryCoursework,
  refundCoursework,
  repairCoursework,
} from './coursework-acceptance.fixture'
import {
  inspectCourseworkCoverage,
  previewCourseworkFill,
  readCourseworkRequirements,
  reconcileCourseworkRequirements,
  type CourseworkRequirements,
} from './coursework-coverage'

const config = { baseUrl: 'https://model.example', apiKey: 'fixture', model: 'fixture' }
const byLabel = (doc: Diagram, label: string) => doc.nodes.find((node) => node.label === label)!.id
const connection = ({ edges, nodes }: Diagram) => {
  const names = new Map(nodes.map(({ id, label }) => [id, label]))
  return edges.map(({ source, target, label }) => [names.get(source), names.get(target), label])
}
const semantics = ({ edges }: Diagram) =>
  edges.map(
    ({
      id,
      source,
      target,
      kind,
      label,
      guard,
      trigger,
      effect,
      sourceMultiplicity,
      targetMultiplicity,
    }) => ({
      id,
      source,
      target,
      kind,
      label,
      guard,
      trigger,
      effect,
      sourceMultiplicity,
      targetMultiplicity,
    }),
  )

function model(answer: unknown) {
  return async () => Response.json({ choices: [{ message: { content: JSON.stringify(answer) } }] })
}

async function edit(doc: Diagram, prompt: string, operations: unknown) {
  const result = await generateWithAi(
    {
      mode: 'chat',
      prompt,
      history: [],
      attachments: [],
      current: { title: doc.title, kind: doc.diagramType, canvas: { document: doc, selected: [] } },
    },
    config,
    new AbortController().signal,
    model({ action: 'edit', operations }),
  )
  expect(result).toMatchObject({ action: 'edit' })
  if (!('operations' in result)) throw Error('expected edit')
  return buildLocalEdit(doc, result.operations).document
}

describe('v0.24 coursework acceptance', () => {
  it('recovers an explicit approval condition on its own transition without another model request', () => {
    const rules = readCourseworkRequirements('state', [
      '教师检查资料：资料齐全则批准，进入「已批准」并结束；否则退回，进入「待补正」。',
    ])
    expect(rules).toEqual([{ kind: 'transitionGuard', target: '已批准', condition: '资料齐全', event: '批准' }])
    const doc = compileAiDraft('state', {
      specVersion: 1, diagramType: 'state', title: '借用申请',
      states: [{ kind: 'stateInitial', id: 'i' }, { kind: 'state', id: 'p', name: '待审批' },
        { kind: 'state', id: 'a', name: '已批准' }, { kind: 'stateFinal', id: 'f' }],
      transitions: [{ source: 'i', target: 'p' }, { source: 'p', target: 'a', trigger: '批准' }, { source: 'a', target: 'f' }],
    }).document
    const target = doc.edges.find((edge) => edge.trigger === '批准')!
    expect(inspectCourseworkCoverage(doc, rules)[0].cells).toEqual([target.id])
    const filled = previewCourseworkFill(doc, rules, 0).document
    expect(filled.edges.find((edge) => edge.id === target.id)?.guard).toBe('资料齐全')
    expect(inspectCourseworkCoverage(filled, rules)).toEqual([])
    expect(filled.nodes).toEqual(doc.nodes)
    expect(filled.edges.filter((e) => e.id !== target.id)).toEqual(doc.edges.filter((e) => e.id !== target.id))
    const conflicting = readCourseworkRequirements('state', ['已获授权则批准，进入「已批准」。'])
    expect(inspectCourseworkCoverage(filled, conflicting)[0].operations).toBeUndefined()
    expect(inspectCourseworkCoverage(doc, [...rules, ...conflicting]).every((gap) => !gap.operations)).toBe(true)
  })

  it('keeps the dense refund ledger and the direction of both critical refund flows across two edits', async () => {
    const { draft, prompt, edits, mustKeep } = refundCoursework
    const document = compileAiDraft('dfd', draft).document
    const facts = readCourseworkRequirements('dfd', [prompt])
    expect(facts).toHaveLength(draft.flows.length)
    expect(inspectCourseworkCoverage(document, facts)).toEqual([])
    expect(connection(document)).toEqual(expect.arrayContaining([...mustKeep]))
    expect(inspectDfd(document)).toEqual([])
    const target = document.edges.find(({ label }) => label === mustKeep[1][2])!
    let edited = document
    const names = ['退款执行指令', '退款申请执行凭证']
    for (let i = 0; i < edits.length; i++) {
      edited = await edit(edited, edits[i], [
        { type: 'editRelation', id: target.id, fields: { label: names[i] } },
      ])
      expect(inspectDfd(edited)).toEqual([])
      expect(semantics(edited).filter(({ id }) => id !== target.id)).toEqual(
        semantics(document).filter(({ id }) => id !== target.id),
      )
      expect(edited.edges.find(({ id }) => id === target.id)).toMatchObject({
        source: target.source,
        target: target.target,
        label: names[i],
      })
    }
  }, 30_000)

  it('keeps the system scope, E-R attribute owner and each relationship cardinality across two edits', async () => {
    const { draft, prompt, edits } = libraryCoursework
    const document = compileAiDraft('er', draft).document
    const facts = readCourseworkRequirements('er', [prompt])
    expect(facts).toHaveLength(6)
    expect(inspectCourseworkCoverage(document, facts)).toEqual([])
    expect(document.erScope).toBe('system')
    const owner = byLabel(document, '借阅')
    const added = await edit(document, edits[0], [
      { type: 'addNode', kind: 'erAttribute', id: 'actual-date', name: '实际归还日期', near: owner },
      {
        type: 'addRelation',
        kind: 'erAttributeLink',
        id: 'actual-date-link',
        source: owner,
        target: 'actual-date',
      },
    ])
    const renamed = await edit(added, edits[1], [
      { type: 'rename', id: byLabel(added, '应还日期'), name: '计划归还日期' },
    ])
    expect(renamed.edges.find(({ id }) => id === 'actual-date-link')).toMatchObject({
      source: owner,
      target: 'actual-date',
    })
    expect(byLabel(renamed, '计划归还日期')).toBe(byLabel(document, '应还日期'))
    expect(semantics(renamed).filter(({ kind }) => kind === 'erParticipation')).toEqual(
      semantics(document).filter(({ kind }) => kind === 'erParticipation'),
    )
    expect(renamed.erScope).toBe('system')
  })

  it('changes the dorm repair rejection outcome twice without touching the accepted route', async () => {
    const { draft, edits } = repairCoursework
    const doc = compileAiDraft('state', draft).document
    const failed = doc.edges.find(({ guard }) => guard === '不合格')!
    expect(failed.target).toBe(byLabel(doc, '维修中'))
    const first = await edit(doc, edits[0], [
      { type: 'editRelation', id: failed.id, fields: { effect: '通知维修员' } },
    ])
    const second = await edit(first, edits[1], [
      { type: 'reconnect', id: failed.id, target: byLabel(doc, '待派工') },
    ])
    expect(second.edges.find(({ id }) => id === failed.id)).toMatchObject({
      target: byLabel(doc, '待派工'),
      effect: '通知维修员',
    })
    expect(semantics(second).filter(({ id }) => id !== failed.id)).toEqual(
      semantics(doc).filter(({ id }) => id !== failed.id),
    )
    const engine = new EditorEngine(first)
    const candidate = buildLocalEdit(first, [
      { type: 'reconnect', id: failed.id, target: byLabel(doc, '待派工') },
    ])
    expect(applyLocalEdit(engine, first, candidate)).toBe(true)
    engine.undo()
    expect(semantics(engine.getSnapshot().document)).toEqual(semantics(first))
    engine.redo()
    expect(semantics(engine.getSnapshot().document)).toEqual(semantics(second))
  })

  it('adds a pre-inspection check and a damage-only repair message without reordering unchanged messages', async () => {
    const { draft, edits } = equipmentCoursework
    const doc = compileAiDraft('sequence', draft).document
    const byMessage = (label: string) => doc.edges.find((edge) => edge.label === label)!.id
    const system = byLabel(doc, '借用系统')
    const first = await edit(doc, edits[0], [
      {
        type: 'addRelation',
        kind: 'sync',
        id: 'late-check',
        source: system,
        target: system,
        fields: { label: '逾期检查' },
        order: { reference: byMessage('请求验收'), side: 'before' },
      },
    ])
    const second = await edit(first, edits[1], [
      {
        type: 'addRelation',
        kind: 'sync',
        id: 'ticket',
        source: system,
        target: system,
        fields: { label: '创建维修单' },
        order: { reference: byMessage('登记损坏'), side: 'after' },
      },
    ])
    const ordered = sequenceMessages(second)
    expect(ordered.map(({ label }) => label)).toEqual([
      '提交归还',
      '逾期检查',
      '请求验收',
      '登记归还',
      '通知已归还',
      '登记损坏',
      '创建维修单',
      '返回损坏结果',
    ])
    expect(sequenceBranches(second, ordered[6]).map((branch) => sequenceGuard(second, branch))).toEqual([
      '设备损坏',
    ])
    expect(semantics(second).filter(({ id }) => id !== 'late-check' && id !== 'ticket')).toEqual(
      semantics(doc),
    )
  })

  it.each<AiDiagramKind>(['dfd', 'er'])(
    'ships only application-derived %s requirements and prepares an additive preview',
    async (kind) => {
      const dfd = kind === 'dfd'
      const prompt = dfd
        ? '画退款数据流图。顾客向退款系统提交「退款申请」。退款系统向顾客返回「退款结果」。退款系统向顾客发送「退款回执」。'
        : libraryCoursework.prompt.replace('图书借阅系统 E-R 图', '图书借阅模块 E-R 图')
      const spec = dfd
        ? {
            title: '退款数据流图',
            level: 'context',
            nodes: [
              { id: 'customer', kind: 'external', name: '顾客' },
              { id: 'system', kind: 'process', name: '退款系统' },
            ],
            flows: [
              { source: 'customer', target: 'system', name: '退款申请' },
              { source: 'system', target: 'customer', name: '退款结果' },
            ],
          }
        : {
            ...libraryCoursework.draft,
            scope: 'module',
            relationships: libraryCoursework.draft.relationships.map((relation) => ({
              ...relation,
              attributes: relation.attributes?.filter(({ name }) => name !== '应还日期'),
            })),
          }
      const answer = await generateWithAi(
        { mode: 'chat', prompt, history: [], attachments: [] },
        config,
        new AbortController().signal,
        model(spec),
      )
      expect(answer).toMatchObject({ action: 'generate' })
      if (!('action' in answer) || answer.action !== 'generate' || !('coverageRequirements' in answer) || !answer.coverageRequirements)
        throw Error('expected generated requirements')
      const doc = compileAiDraft(kind, answer.spec).document
      const roundTrip = JSON.parse(JSON.stringify({ doc, requirements: answer.coverageRequirements })) as {
        doc: Diagram
        requirements: CourseworkRequirements
      }
      const gaps = inspectCourseworkCoverage(roundTrip.doc, roundTrip.requirements)
      expect(gaps).toHaveLength(1)
      expect(gaps[0].message).toContain(dfd ? '退款回执' : '应还日期')
      const filled = previewCourseworkFill(roundTrip.doc, roundTrip.requirements, gaps[0].index)
      expect(semantics(filled.document).filter(({ id }) => doc.edges.some((edge) => edge.id === id))).toEqual(
        semantics(doc),
      )
      expect(inspectCourseworkCoverage(filled.document, roundTrip.requirements)).toEqual([])
      expect(() => previewCourseworkFill(filled.document, roundTrip.requirements, gaps[0].index)).toThrow(
        '明确目标',
      )
    },
  )

  it('locates a reversed DFD direction and withholds a patch when an endpoint is ambiguous', () => {
    const doc = compileAiDraft('dfd', {
      title: '退款数据流图',
      level: 'context',
      nodes: [
        { id: 'customer', kind: 'external', name: '顾客' },
        { id: 'system', kind: 'process', name: '退款系统' },
      ],
      flows: [
        { source: 'customer', target: 'system', name: '退款申请' },
        { source: 'system', target: 'customer', name: '退款结果' },
      ],
    }).document
    const facts = readCourseworkRequirements('dfd', [
      '退款系统向顾客发送「退款申请」。退款系统向顾客发送「退款回执」。不用让退款系统向顾客发送「营销资料」。',
    ])
    expect(facts).toHaveLength(2)
    expect(inspectCourseworkCoverage(doc, facts)[0]).toMatchObject({
      cells: [doc.edges[0].id],
      message: expect.stringContaining('方向与题面相反'),
    })
    doc.nodes.push({ ...doc.nodes.find(({ label }) => label === '顾客')!, id: 'another-customer' })
    const missing = inspectCourseworkCoverage(doc, facts)[1]
    expect(missing.message).toContain('请确认')
    expect(missing.operations).toBeUndefined()
  })

  it('keeps a misplaced Chen attribute and a contradictory cardinality as questions for review', () => {
    const doc = compileAiDraft('er', libraryCoursework.draft).document
    const facts = readCourseworkRequirements('er', [libraryCoursework.prompt])
    const attribute = byLabel(doc, '应还日期')
    doc.edges.find(({ target }) => target === attribute)!.source = byLabel(doc, '图书')
    const reader = doc.edges.find(
      ({ source, kind }) => kind === 'erParticipation' && source === byLabel(doc, '读者'),
    )!
    const book = doc.edges.find(
      ({ source, target }) => source === byLabel(doc, '图书') && target === byLabel(doc, '借阅'),
    )!
    reader.sourceMultiplicity = '1'
    delete book.sourceMultiplicity
    const omissions = inspectCourseworkCoverage(doc, facts)
    expect(omissions).toHaveLength(3)
    expect(omissions[0]).toMatchObject({
      message: expect.stringContaining('未归属'),
      cells: [byLabel(doc, '借阅'), attribute],
    })
    expect(omissions[0].operations).toBeUndefined()
    expect(omissions[1].operations).toBeUndefined()
    expect(inspectEr(doc)).toContainEqual(
      expect.objectContaining({ id: book.id, code: 'er.unspecified-cardinality' }),
    )
    const filled = previewCourseworkFill(doc, facts, omissions[2].index).document
    expect(filled.edges.find(({ id }) => id === book.id)?.sourceMultiplicity).toBe('N')
    expect(filled.edges.find(({ id }) => id === reader.id)?.sourceMultiplicity).toBe('1')
  })

  it('updates the preview requirement after an explicit rename succeeds at the same owner', () => {
    const before = compileAiDraft('er', libraryCoursework.draft).document
    const previous = readCourseworkRequirements('er', [libraryCoursework.prompt])
    const prompt = libraryCoursework.edits[1]
    const after = buildLocalEdit(before, [
      { type: 'rename', id: byLabel(before, '应还日期'), name: '计划归还日期' },
    ]).document
    const renamed = reconcileCourseworkRequirements(previous, previous, prompt, before, after)
    expect(renamed).toContainEqual({
      kind: 'attribute',
      owner: '借阅',
      ownerKind: 'relationship',
      name: '计划归还日期',
    })
    expect(inspectCourseworkCoverage(after, renamed)).toEqual([])
    expect(reconcileCourseworkRequirements(previous, previous, prompt, before, before)).toEqual(previous)
  })
})
