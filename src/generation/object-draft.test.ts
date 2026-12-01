import { expect, it, vi } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import { crossesNode } from '../core/checks'
import { EditorEngine } from '../core/editor'
import { validateDiagram } from '../core/model'
import { nodeParts } from '../core/notation'
import { relationVisual } from '../core/uml'
import { renderSvg } from '../export/export'
import { compileAiDraft } from './ai-draft'
import { chatTarget } from './ai-chat-target'
import { applyLocalEdit, buildLocalEdit, resolveObjectSlotEdit } from './ai-local-edit'
import { measureAiRoutes } from './ai-route-checks'
import { readObjectClassReference, validateObjectDraft } from './object-draft'

const library = {
  title: '图书借阅对象图',
  instances: [
    { id: 'r', name: '小明', className: '读者' },
    { id: 'l', name: '借阅记录001', className: '借阅记录', slots: [{ name: '状态', value: '借阅中' }] },
    { id: 'b', name: '副本007', className: '馆藏副本' },
  ],
  links: [
    { source: 'r', target: 'l', label: '借阅人' },
    { source: 'l', target: 'b' },
  ],
}

it('compiles object notation, collapses reversed duplicate links and round-trips source data', () => {
  const { document } = compileAiDraft('object', {
    ...library,
    links: [...library.links, { source: 'b', target: 'l' }],
  })
  expect(document.edges).toHaveLength(2)
  expect(relationVisual(document.edges[0])).toMatchObject({ none: true, dashed: false })
  expect(document.edges.some((edge) => crossesNode(document, edge))).toBe(false)
  expect(measureAiRoutes(document)).toMatchObject({ crossings: 0, overlap: 0 })
  expect(
    nodeParts(document.nodes[1]).find((part) => part.text === '借阅记录001 : 借阅记录')?.attrs.textDecoration,
  ).toBe('underline')
  const { svg } = renderSvg(document)
  expect(svg).toContain('状态 = 借阅中')
  expect(svg).toContain('text-decoration="underline"')
  expect(validateDiagram(JSON.parse(JSON.stringify(document)))).toEqual(document)
  expect(() => validateObjectDraft({ ...library, links: [{ source: 'r', target: 'missing' }] })).toThrow(
    '不存在的端点',
  )
  expect(() => validateObjectDraft({ ...library, links: [{ source: 'r', target: 'r' }] })).toThrow('两个不同')
})

it('distinguishes identical instance names by selection and applies one reversible value edit', () => {
  const { document } = compileAiDraft('object', {
    ...library,
    instances: [...library.instances, { ...library.instances[1], id: 'other' }],
  })
  const prompt = '把借阅记录001的状态改为已归还'
  const target = document.nodes[1]
  expect(resolveObjectSlotEdit(prompt, { document, selected: [] })?.action).toBe('question')
  const op = resolveObjectSlotEdit(prompt, { document, selected: [target.id] })
  if (op?.action !== 'edit') throw Error('未识别属性修改')
  const preview = buildLocalEdit(document, op.operations)
  expect(preview.changes).toHaveLength(1)
  expect(preview.changes[0].label).toContain('状态 = 借阅中 → 状态 = 已归还')
  expect(preview.document.edges).toEqual(document.edges)
  expect(preview.document.nodes.filter((node) => node.id !== target.id)).toEqual(
    document.nodes.filter((node) => node.id !== target.id),
  )
  const engine = new EditorEngine(document)
  applyLocalEdit(engine, document, preview)
  engine.undo()
  expect(engine.getSnapshot().document.nodes[1].instance).toEqual(target.instance)
})

it('sends a class reference to the generation branch and resolves a simple follow-up locally', async () => {
  const classes = compileAiDraft('class', {
    specVersion: 1,
    diagramType: 'class',
    title: '图书借阅类图',
    classifiers: [
      { id: 'r', kind: 'class', name: '读者' },
      { id: 'l', kind: 'class', name: '借阅记录', attributes: [{ name: '状态' }] },
      { id: 'b', kind: 'class', name: '馆藏副本' },
    ],
    relations: [
      { kind: 'association', source: 'r', target: 'l' },
      { kind: 'association', source: 'l', target: 'b' },
    ],
  }).document
  const prompt = '根据当前类图画对象图，小明借了副本007，借阅记录001的状态是借阅中。'
  expect(chatTarget(prompt, [], { id: classes.id, title: classes.title, kind: 'class' })).toEqual({
    action: 'new',
  })
  const config = { baseUrl: 'https://example.test/v1', model: 'test', apiKey: 'test' }
  const provider = vi.fn<typeof fetch>(async (_input, init) => {
    const { messages } = JSON.parse(String(init?.body))
    const payload = JSON.parse(messages[1].content)
    expect(payload.objectClassReference.classes).toContainEqual({
      id: 'c2',
      name: '借阅记录',
      attributes: ['状态'],
    })
    expect(payload.current).toBeUndefined()
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(library) } }] }))
  })
  const base = { mode: 'chat', history: [], attachments: [] }
  const first = await generateWithAi(
    { ...base, prompt, objectClassReference: readObjectClassReference(classes) },
    config,
    new AbortController().signal,
    provider,
  )
  expect(first).toMatchObject({ action: 'generate', diagramType: 'object' })
  const { document } = compileAiDraft('object', library)
  const edit = await generateWithAi(
    {
      ...base,
      prompt: '把借阅记录001的状态改为已归还',
      current: { title: document.title, kind: 'object', canvas: { document, selected: [] } },
    },
    config,
    new AbortController().signal,
    provider,
  )
  expect(edit).toMatchObject({ action: 'edit', operations: [{ type: 'editObjectSlot', value: '已归还' }] })
  expect(provider).toHaveBeenCalledTimes(1)
})
