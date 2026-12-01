import { expect, it, vi } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import { communicationCaption, communicationDirection } from '../core/communication'
import { crossesNode } from '../core/checks'
import { EditorEngine } from '../core/editor'
import { validateDiagram } from '../core/model'
import { renderSvg } from '../export/export'
import { compileAiDraft } from './ai-draft'
import { chatTarget } from './ai-chat-target'
import { applyLocalEdit, buildLocalEdit, resolveCommunicationEdit } from './ai-local-edit'
import { measureAiRoutes } from './ai-route-checks'
import {
  checkCommunicationReference,
  readCommunicationSequenceReference,
  validateCommunicationDraft,
} from './communication-draft'

const figures = [
  { id: 'p1', name: '读者' },
  { id: 'p2', name: '借阅服务' },
  { id: 'p3', name: '借阅仓库' },
]
const borrower = {
  title: '图书借阅通信图',
  participants: figures,
  messages: [
    { number: '1', source: 'p1', target: 'p2', label: '提交借阅' },
    { number: '1.1', source: 'p2', target: 'p3', label: '核对库存' },
    { number: '1.2', source: 'p2', target: 'p3', label: '录入记录' },
    { number: '1.2.1', source: 'p3', target: 'p2', label: '返回记录', kind: 'reply' },
    { number: '2', source: 'p2', target: 'p1', label: '返回结果', kind: 'reply' },
  ],
}
const seqInput = (steps: unknown[]) => ({
  specVersion: 1,
  diagramType: 'sequence',
  title: '图书借阅时序图',
  lifelines: figures,
  steps,
})
const message = (source: string, target: string, label: string, kind = 'sync') => ({
  type: 'message',
  source,
  target,
  label,
  kind,
})
const baseRequest = { mode: 'chat', history: [], attachments: [] }
const config = { baseUrl: 'https://example.test/v1', model: 'test', apiKey: 'test' }

it('groups bidirectional messages on one link, checks layout, and exports directions', () => {
  const { document } = compileAiDraft('communication', borrower)
  expect(document.edges).toHaveLength(2)
  expect(document.edges.map((edge) => edge.messages?.length)).toEqual([2, 3])
  expect(document.edges[0].messages?.[1]).toMatchObject({ direction: 'reverse', kind: 'reply' })
  const caption = communicationCaption(document.edges[0], { x: 1, y: 0 })
  expect(caption).toBe('→ 1: 提交借阅\n← 2: 返回结果')
  const vector = communicationDirection(document, document.edges[0])
  expect(renderSvg(document).svg).toContain(communicationCaption(document.edges[0], vector).split('\n')[0])
  expect(document.edges.some((edge) => crossesNode(document, edge))).toBe(false)
  expect(measureAiRoutes(document)).toMatchObject({ crossings: 0, overlap: 0 })
  expect(validateDiagram(JSON.parse(JSON.stringify(document)))).toEqual(document)
  expect(() =>
    validateCommunicationDraft({ ...borrower, messages: [...borrower.messages, borrower.messages[0]] }),
  ).toThrow('序号 1 重复')
})

it('previews a single numbered edit and inserts without losing sibling order or descendants', () => {
  const { document } = compileAiDraft('communication', borrower)
  const rename = resolveCommunicationEdit('把第 1.2 条消息改为「创建借阅记录」', { document, selected: [] })
  if (rename?.action !== 'edit') throw Error('没有返回消息修改')
  const renamed = buildLocalEdit(document, rename.operations)
  expect(renamed.changes).toHaveLength(1)
  expect(renamed.changes[0].label).toContain('1.2: 录入记录 → 1.2: 创建借阅记录')
  expect(renamed.document.nodes).toEqual(document.nodes)
  expect(renamed.document.edges[0]).toEqual(document.edges[0])
  const insert = resolveCommunicationEdit('在第 1.1 条消息后插入「锁定副本」', {
    document: renamed.document,
    selected: [],
  })
  if (insert?.action !== 'edit') throw Error('没有返回插入操作')
  const inserted = buildLocalEdit(renamed.document, insert.operations)
  expect(inserted.document.edges[1].messages).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ number: '1.2', label: '锁定副本' }),
      expect.objectContaining({ number: '1.3', label: '创建借阅记录' }),
      expect.objectContaining({ number: '1.3.1', label: '返回记录' }),
    ]),
  )
  const engine = new EditorEngine(renamed.document)
  applyLocalEdit(engine, renamed.document, inserted)
  engine.reverseEdge(document.edges[0].id)
  const edge = engine.getSnapshot().document.edges[0]
  expect(edge.messages![0].direction).toBe('reverse')
  engine.undo()
  engine.undo()
  expect(engine.getSnapshot().document.edges).toEqual(renamed.document.edges)
})

it('converts a simple current sequence locally and asks about unspecified branches', async () => {
  const provider = vi.fn<typeof fetch>()
  const steps = [
    message('p1', 'p2', '提交借阅'),
    message('p2', 'p3', '创建借阅记录'),
    message('p2', 'p1', '返回结果', 'reply'),
  ]
  const source = compileAiDraft('sequence', seqInput(steps)).document
  const prompt = '根据当前时序图生成通信图'
  expect(chatTarget(prompt, [], { id: source.id, title: source.title, kind: 'sequence' })).toEqual({
    action: 'new',
  })
  const answer = await generateWithAi(
    { ...baseRequest, prompt, communicationSequenceReference: readCommunicationSequenceReference(source) },
    config,
    new AbortController().signal,
    provider,
  )
  expect(answer).toMatchObject({
    action: 'generate',
    diagramType: 'communication',
    spec: {
      messages: [
        { number: '1', label: '提交借阅' },
        { number: '2', label: '创建借阅记录' },
        { number: '3', label: '返回结果' },
      ],
    },
  })
  const branch = compileAiDraft(
    'sequence',
    seqInput([
      steps[0],
      {
        type: 'fragment',
        operator: 'alt',
        operands: [
          { guard: '库存充足', messages: [steps[1]] },
          { guard: '库存不足', messages: [message('p2', 'p1', '拒绝借阅', 'reply')] },
        ],
      },
    ]),
  ).document
  const ref = readCommunicationSequenceReference(branch)
  expect(ref.steps.filter((step) => !!step.guard).map((step) => step.guard)).toEqual(['库存充足', '库存不足'])
  const clarification = await generateWithAi(
    { ...baseRequest, prompt, communicationSequenceReference: ref },
    config,
    new AbortController().signal,
    provider,
  )
  expect(clarification).toMatchObject({ action: 'question' })
  expect(provider).not.toHaveBeenCalled()
  expect(() =>
    checkCommunicationReference(
      validateCommunicationDraft({
        ...borrower,
        messages: [{ number: '1', source: 'p2', target: 'p1', label: '提交借阅' }],
      }),
      ref,
    ),
  ).toThrow('方向')
})
