import { describe, expect, it, vi } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import { messageBottom, messageRange } from '../core/constraints'
import { buildLocalEdit, clarifySequenceReferences, localOperationsSchema } from './ai-local-edit'
import { sequenceBranches, sequenceCaptionConflicts, sequenceMessages } from './ai-local-sequence'
import { measureAiRoutes } from './ai-route-checks'
import { compileSequence } from './sequence-compile'
import { sequenceSample } from './sequence-sample'

describe('local sequence edits', () => {
  it('opens a tight first operand without moving earlier rows or changing any existing message branch', () => {
    const doc = compileSequence(sequenceSample).document
    const [open, request, first, last, failed] = sequenceMessages(doc)
    const frame = doc.nodes.find((node) => node.fragment)!
    const service = doc.nodes.find((node) => node.id === request.target)!
    service.activations = [
      { id: 'service-call', start: request.messageY! - service.y, end: failed.messageY! - service.y },
    ]
    const result = buildLocalEdit(doc, [
      {
        type: 'addRelation',
        id: 'audit',
        source: service.id,
        target: service.id,
        kind: 'sync',
        fields: { label: '在同一个分支中登记文档预览活动及其关联的审计细节以供追踪' },
        order: { reference: last.id, side: 'before' },
      },
    ])
    const changed = sequenceMessages(result.document)
    expect(changed.slice(0, 3)).toEqual([open, request, first])
    expect(changed.slice(3, 6).map(({ id }) => id)).toEqual(['audit', last.id, failed.id])
    expect(sequenceBranches(result.document, changed[3])).toEqual([{ fragment: frame.id, operand: 'first' }])
    for (const edge of doc.edges) {
      const after = changed.find(({ id }) => id === edge.id)!
      expect(after).toMatchObject({ source: edge.source, target: edge.target, kind: edge.kind })
      expect(sequenceBranches(result.document, after)).toEqual(sequenceBranches(doc, edge))
    }
    expect(messageBottom(changed[3])).toBeLessThan(changed[4].messageY!)
    expect(result.document.nodes.find(({ id }) => id === frame.id)!.fragment!.divider).toBeGreaterThan(
      frame.fragment!.divider,
    )
    expect(result.document.nodes.find(({ id }) => id === service.id)!.activations![0].end).toBe(
      changed[5].messageY! - service.y,
    )
    expect(result.changes.find(({ id }) => id === 'audit')?.label).toContain('第 4 条 · [文档可读取]')
    expect(measureAiRoutes(result.document)).toMatchObject({ crossings: 0, overlap: 0 })
  })

  it('adds to a named operand, keeps the next top-level row outside, and extends endpoints when needed', () => {
    const doc = compileSequence({
      ...sequenceSample,
      steps: [
        ...sequenceSample.steps,
        { type: 'message', kind: 'reply', source: 'service', target: 'reader', label: '结束' },
      ],
    }).document
    const frame = doc.nodes.find((node) => node.fragment)!
    const [reader, page] = doc.nodes
    const outside = sequenceMessages(doc).at(-1)!
    const operations = localOperationsSchema.parse(
      Array.from({ length: 8 }, (_, index) => ({
        type: 'addRelation',
        id: 'retry-' + index,
        kind: 'async',
        source: page.id,
        target: reader.id,
        fields: { label: '重试通知' + index },
        branch: { fragment: frame.id, operand: 'second' },
      })),
    )
    const { document } = buildLocalEdit(doc, operations)
    const tail = sequenceMessages(document).slice(-9)
    for (const [index, edge] of tail.slice(0, -1).entries()) {
      expect(edge.id).toBe('retry-' + index)
      expect(sequenceBranches(document, edge)).toEqual([{ fragment: frame.id, operand: 'second' }])
    }
    expect(tail.at(-1)!.id).toBe(outside.id)
    expect(sequenceBranches(document, tail.at(-1)!)).toEqual([])
    expect(tail.at(-1)!.messageY!).toBeLessThanOrEqual(messageRange(document, outside).max)
    expect(document.nodes.find(({ id }) => id === reader.id)!.height).toBeGreaterThan(reader.height)
  })

  it('asks before applying a model-chosen duplicate message, and recognizes an explicit operand', async () => {
    const document = compileSequence(sequenceSample).document
    const [, , first, , second] = sequenceMessages(document)
    first.label = second.label = '返回结果'
    const canvas = { document, selected: [] }
    const operations = localOperationsSchema.parse([
      { type: 'editRelation', id: second.id, fields: { label: '返回异常' } },
    ])
    expect(clarifySequenceReferences('把「返回结果」改名为「返回异常」', canvas, operations)).toContain(
      '有多条',
    )
    expect(
      clarifySequenceReferences('把「读取失败」分支的「返回结果」改名为「返回异常」', canvas, operations),
    ).toBeUndefined()
    expect(
      clarifySequenceReferences('把「文档可读取」分支的「返回结果」改名为「返回异常」', canvas, operations),
    ).toContain('有多条')
    const call = vi.fn(async () =>
      Response.json({ choices: [{ message: { content: JSON.stringify({ action: 'edit', operations }) } }] }),
    )
    const result = await generateWithAi(
      {
        mode: 'chat',
        prompt: '把「返回结果」改名为「返回异常」',
        history: [],
        attachments: [],
        current: { kind: 'sequence', title: document.title, canvas },
      },
      { baseUrl: 'https://api.deepseek.com', apiKey: 'test', model: 'test' },
      new AbortController().signal,
      call,
    )
    expect(result).toMatchObject({ action: 'question' })
    expect(call).toHaveBeenCalledTimes(1)
  })

  it('requires explicit cross-operand moves and checks matching conditions before appending', () => {
    const doc = compileSequence(sequenceSample).document
    const frame = doc.nodes.find((node) => node.fragment)!
    const [, , first, , second] = sequenceMessages(doc)
    const move = { type: 'moveMessage', id: first.id, reference: second.id, side: 'before' }
    expect(() => buildLocalEdit(doc, [move])).toThrow('跨越')
    expect(() =>
      buildLocalEdit(doc, [{ ...move, branch: { fragment: frame.id, operand: 'first' } }]),
    ).toThrow('参考消息不在')
    const { document } = buildLocalEdit(doc, [{ ...move, branch: { fragment: frame.id, operand: 'second' } }])
    expect(sequenceBranches(document, document.edges.find(({ id }) => id === first.id)!)).toEqual([
      { fragment: frame.id, operand: 'second' },
    ])
    frame.fragment!.guard = frame.fragment!.elseGuard
    const ops = localOperationsSchema.parse([
      {
        type: 'addRelation',
        id: 'notice',
        kind: 'sync',
        source: first.source,
        target: first.target,
        branch: { fragment: frame.id, operand: 'first' },
      },
    ])
    expect(
      clarifySequenceReferences('在「读取失败」分支追加通知', { document: doc, selected: [] }, ops),
    ).toContain('这个条件')
    frame.fragment!.guard = '文档可读取'
    expect(
      clarifySequenceReferences('在「读取失败」分支追加通知', { document: doc, selected: [] }, ops),
    ).toContain('请确认参考消息或分支条件')
  })

  it('keeps a new caption off the middle lifeline on a message spanning three participants', () => {
    const base = compileSequence(sequenceSample).document
    const [reader, , service] = base.nodes
    const frame = base.nodes.find((node) => node.fragment)!
    const preview = buildLocalEdit(base, [
      {
        type: 'addRelation',
        id: 'notice',
        kind: 'async',
        source: service.id,
        target: reader.id,
        fields: { label: '通知读者' },
        branch: { fragment: frame.id, operand: 'second' },
      },
    ])
    expect(preview.document.edges.find(({ id }) => id === 'notice')!.labelPosition.distance).not.toBe(0.5)
    expect(sequenceCaptionConflicts(preview.document)).toEqual([])
  })
})
