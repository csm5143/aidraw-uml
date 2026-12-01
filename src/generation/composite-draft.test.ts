import { expect, it, vi } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import { crossesNode } from '../core/checks'
import { compositePortPosition } from '../core/composite'
import { EditorEngine } from '../core/editor'
import { attachmentPoint } from '../core/geometry'
import { validateDiagram } from '../core/model'
import { renderSvg } from '../export/export'
import { compileAiDraft } from './ai-draft'
import { chatTarget } from './ai-chat-target'
import { applyLocalEdit, buildLocalEdit, resolveCompositeReconnect } from './ai-local-edit'
import { measureAiRoutes } from './ai-route-checks'
import { readCompositeComponentReference, validateCompositeDraft } from './composite-draft'

const library = {
  title: '借阅服务组合结构图',
  owner: { id: 'service', name: '借阅服务' },
  parts: [
    { id: 'entry', name: '请求分发' },
    { id: 'rules', name: '规则校验' },
    { id: 'repo', name: '记录存储', type: '借阅仓库' },
  ],
  ports: [
    { id: 'in', name: '借阅入口', owner: 'service', side: 'left' },
    { id: 'repo-in', name: '写入端', owner: 'repo', side: 'left' },
  ],
  connectors: [
    { kind: 'delegationConnector', source: 'in', target: 'entry' },
    { kind: 'assemblyConnector', source: 'rules', target: 'repo-in' },
  ],
}

it('builds one frame with correctly typed connectors and portable port geometry', () => {
  const { document } = compileAiDraft('composite', {
    ...library,
    connectors: [...library.connectors, { kind: 'assemblyConnector', source: 'repo-in', target: 'rules' }],
  })
  const frame = document.nodes.find((node) => node.kind === 'compositeFrame')!
  const port = document.nodes.find((node) => node.label === '借阅入口')!
  expect(port).toMatchObject({ parentId: frame.id, x: -8, width: 16, port: { side: 'left' } })
  expect(document.edges).toHaveLength(2)
  expect(document.edges.some((edge) => crossesNode(document, edge))).toBe(false)
  expect(measureAiRoutes(document)).toMatchObject({ crossings: 0, overlap: 0 })
  const { svg } = renderSvg(document)
  expect(svg).toContain('借阅入口')
  expect(svg).toContain('«delegate»')
  expect(svg).toContain('记录存储 : 借阅仓库')
  expect(validateDiagram(JSON.parse(JSON.stringify(document)))).toEqual(document)
  expect(() =>
    validateCompositeDraft({
      ...library,
      connectors: [{ kind: 'assemblyConnector', source: 'in', target: 'repo' }],
    }),
  ).toThrow('组装连接')
  expect(() =>
    validateCompositeDraft({
      ...library,
      connectors: [{ kind: 'delegationConnector', source: 'service', target: 'repo' }],
    }),
  ).toThrow('两个不同')
})

it('keeps both ends attached after resizing, moving, and targeted reconnection', () => {
  const { document } = compileAiDraft('composite', library)
  const frame = document.nodes.find((node) => node.kind === 'compositeFrame')!
  const port = document.nodes.find((node) => node.label === '借阅入口')!
  const repo = document.nodes.find((node) => node.label === '记录存储')!
  const repoPort = document.nodes.find((node) => node.label === '写入端')!
  const engine = new EditorEngine(document)
  engine.updateNode(frame.id, { height: frame.height + 80 })
  engine.setSelection([repo.id])
  engine.moveSelection(24, 18)
  const edited = engine.getSnapshot().document
  const updated = edited.nodes.find((node) => node.id === port.id)!
  const currentFrame = edited.nodes.find((node) => node.id === frame.id)!
  expect(updated).toMatchObject(compositePortPosition(updated.port!, currentFrame))
  expect(updated.y).toBeGreaterThan(port.y)
  const movedPort = edited.nodes.find((node) => node.id === repoPort.id)!
  expect(movedPort.parentId).toBe(repo.id)
  const assembly = edited.edges.find((edge) => edge.kind === 'assemblyConnector')!
  const target = attachmentPoint(
    movedPort,
    assembly.targetAnchor,
    edited.nodes.find((node) => node.id === assembly.source)!,
    edited.nodes,
  )
  expect(Number.isFinite(target.x)).toBe(true)
  const op = resolveCompositeReconnect('把借阅入口改接到规则校验部件', { document: edited, selected: [] })
  if (op?.action !== 'edit') throw Error('没有匹配到委派连接')
  const preview = buildLocalEdit(edited, op.operations)
  expect(preview.changes).toHaveLength(1)
  expect(preview.document.edges.find((edge) => edge.id === assembly.id)).toEqual(assembly)
  expect(preview.document.edges[0].target).toBe(edited.nodes.find((node) => node.label === '规则校验')?.id)
  applyLocalEdit(engine, edited, preview)
  engine.undo()
  expect(engine.getSnapshot().document.edges).toEqual(edited.edges)
})

it('routes component expansion with source evidence and allows a focused clarification', async () => {
  const component = compileAiDraft('component', {
    title: '图书馆组件图',
    nodes: [{ id: 's', kind: 'component', name: '借阅服务' }],
    relations: [],
  }).document
  const prompt = '展开组件图里的借阅服务，根据材料画出内部结构'
  expect(chatTarget(prompt, [], { id: component.id, title: component.title, kind: 'component' })).toEqual({
    action: 'new',
  })
  const reference = readCompositeComponentReference(component, '借阅服务')
  const provider = vi.fn<typeof fetch>(async (_url, init) => {
    const { messages } = JSON.parse(String(init?.body))
    const request = JSON.parse(messages[1].content)
    expect(request.compositeComponentReference.focus).toBe('借阅服务')
    const content = request.files.length ? library : { question: '借阅服务内部有哪些部件？' }
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }))
  })
  const config = { baseUrl: 'https://example.test/v1', model: 'test', apiKey: 'test' }
  const request = { mode: 'chat', history: [], prompt, compositeComponentReference: reference }
  const signal = new AbortController().signal
  const clarified = await generateWithAi({ ...request, attachments: [] }, config, signal, provider)
  expect(clarified).toMatchObject({ action: 'question' })
  const answer = await generateWithAi(
    {
      ...request,
      attachments: [{ type: 'text', name: '课设.txt', text: '内部有请求分发、规则校验、记录存储。' }],
    },
    config,
    signal,
    provider,
  )
  expect(answer).toMatchObject({ action: 'generate', diagramType: 'composite' })
})
