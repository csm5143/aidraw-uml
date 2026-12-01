import { expect, it, vi } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import { crossesNode } from '../core/checks'
import { portPoint } from '../core/contours'
import { EditorEngine } from '../core/editor'
import { emptyDiagram, validateDiagram, worldPosition } from '../core/model'
import { nodeParts } from '../core/notation'
import { edgeCaption } from '../core/uml'
import { renderSvg } from '../export/export'
import { selectionDocument } from '../export/selection'
import { compileAiDraft } from './ai-draft'
import { chatTarget } from './ai-chat-target'
import { applyLocalEdit, buildLocalEdit, resolveSelectedContainment } from './ai-local-edit'
import { measureAiRoutes } from './ai-route-checks'
import { validatePackageDraft } from './package-draft'

const coursework = {
  title: '校园二手交易平台包图',
  packages: [
    { id: 'market', name: 'marketplace' },
    { id: 'web', name: 'web', parent: 'market' },
    { id: 'order', name: 'order', parent: 'market' },
    { id: 'audit', name: 'audit', parent: 'market' },
    { id: 'domain', name: 'domain' },
    { id: 'contracts', name: 'contracts' },
  ],
  relations: [
    { kind: 'dependency', source: 'web', target: 'order' },
    { kind: 'dependency', source: 'order', target: 'domain' },
    { kind: 'packageImport', source: 'audit', target: 'contracts' },
  ],
}
const book = {
  title: '图书续借包图',
  packages: [
    { id: 'lib', name: 'library' },
    { id: 'domain', name: 'domain', parent: 'lib' },
    { id: 'api', name: 'api', parent: 'lib' },
    { id: 'external', name: 'external' },
    { id: 'extapi', name: 'api', parent: 'external' },
    { id: 'legacy', name: 'legacy' },
  ],
  relations: [
    { kind: 'dependency', source: 'api', target: 'domain' },
    { kind: 'packageAccess', source: 'domain', target: 'extapi' },
    { kind: 'packageMerge', source: 'external', target: 'legacy' },
  ],
}

it('validates nesting and distinguished relationship kinds before layout', () => {
  const { packages, relations } = coursework
  expect(validatePackageDraft({ ...coursework, relations: [...relations, relations[0]] }).relations).toEqual(
    relations,
  )
  expect(() =>
    validatePackageDraft({
      ...coursework,
      packages: [...packages, { id: 'bad', name: 'web', parent: 'market' }],
    }),
  ).toThrow('重复的包名')
  expect(() =>
    validatePackageDraft({
      ...coursework,
      packages: [{ ...packages[0], parent: 'web' }, ...packages.slice(1)],
    }),
  ).toThrow('循环')
  expect(() =>
    validatePackageDraft({
      ...coursework,
      relations: [{ kind: 'packageMerge', source: 'market', target: 'order' }],
    }),
  ).toThrow('父包和子包')
  expect(() =>
    validatePackageDraft({
      ...coursework,
      relations: [
        { kind: 'packageMerge', source: 'market', target: 'domain' },
        { kind: 'packageMerge', source: 'domain', target: 'market' },
      ],
    }),
  ).toThrow('合并关系不能形成循环')
})

it.each([coursework, book])('lays out and exports $title with correctly placed tab labels', (input) => {
  const { document } = compileAiDraft('package', input)
  expect(document.edges.some((edge) => crossesNode(document, edge))).toBe(false)
  expect(measureAiRoutes(document)).toMatchObject({ crossings: 0, overlap: 0 })
  expect(validateDiagram(JSON.parse(JSON.stringify(document)))).toEqual(document)
  const parent = document.nodes.find((n) => n.label === input.packages[0].name)!
  const child = document.nodes.find((n) => n.id !== parent.id && n.parentId === parent.id)!
  const parentName = nodeParts(parent, true).find((part) => part.text === parent.label)!
  const childName = nodeParts(child, false).find((part) => part.text === child.label)!
  expect(parentName.attrs.textAnchor).toBe('start')
  expect(childName.attrs.textAnchor).toBe('middle')
  expect(portPoint(child, 'top-right')).toMatchObject({ x: child.width })
  expect(portPoint(child, 'top-right').y).toBeGreaterThan(0)
  expect(selectionDocument(document, [parent.id]).nodes.map((n) => n.id)).toContain(child.id)
  const { svg } = renderSvg(document)
  expect(svg.indexOf(parent.id)).toBeLessThan(svg.indexOf(child.id))
  for (const edge of document.edges.filter((edge) => edge.kind !== 'dependency'))
    expect(svg).toContain(edgeCaption(edge))
})

it('lets nested packages move together, and local top-level move keeps the relationship and undo history', () => {
  const { document } = compileAiDraft('package', coursework)
  const engine = new EditorEngine(document)
  const parent = document.nodes.find((n) => n.label === 'marketplace')!
  const child = document.nodes.find((n) => n.label === 'audit')!
  engine.setSelection([parent.id])
  engine.moveSelection(32, 45)
  let doc = engine.getSnapshot().document
  const moved = doc.nodes.find((n) => n.id === child.id)!
  const old = worldPosition(child, document.nodes)
  expect(worldPosition(moved, doc.nodes)).toEqual({ x: old.x + 32, y: old.y + 45 })
  const op = resolveSelectedContainment('把选中的包移到顶层', { document: doc, selected: [child.id] })
  if (op?.action !== 'edit') throw Error('未识别移动选中包')
  const candidate = buildLocalEdit(doc, op.operations)
  expect(candidate.changes.find((row) => row.id === child.id)?.label).toContain('所属包：顶层包')
  applyLocalEdit(engine, doc, candidate)
  doc = engine.getSnapshot().document
  const top = doc.nodes.find((n) => n.id === child.id)!
  expect(top.parentId).toBeUndefined()
  expect(top.x).toBeGreaterThanOrEqual(parent.x + 32 + parent.width)
  expect(doc.edges.map(({ id }) => id)).toEqual(document.edges.map(({ id }) => id))
  engine.undo()
  expect(engine.getSnapshot().document.nodes.find((n) => n.id === child.id)?.parentId).toBe(parent.id)
})

it('supports manual nesting on the free canvas and rejects mixing packages with class dependencies', () => {
  const engine = new EditorEngine(emptyDiagram('free'))
  engine.addNode('package', { x: 0, y: 0 })
  const [parent] = engine.getSnapshot().document.nodes
  engine.updateNode(parent.id, { width: 400, height: 270 })
  engine.addNode('package', { x: 30, y: 65 })
  engine.addNode('class', { x: 500, y: 100 })
  const [, child, other] = engine.getSnapshot().document.nodes
  expect(child.parentId).toBe(parent.id)
  expect(() => engine.connect(child.id, other.id, 'dependency')).toThrow()
  engine.setSelection([parent.id])
  engine.removeSelection()
  expect(engine.getSnapshot().document.nodes[0]).toMatchObject({ id: child.id, x: 30, y: 65 })
  expect(engine.getSnapshot().document.nodes[0].parentId).toBeUndefined()
})

it('continues the component and deployment context when a code directory arrives in the same chat', async () => {
  expect(chatTarget('根据同一份材料再画包图', [])?.action).toBe('new')
  const call = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
    const raw = String(init?.body)
    expect(raw).toContain('校园二手交易平台组件图')
    expect(raw).toContain('校园二手交易平台部署图')
    expect(raw).toContain('marketplace/order')
    return Response.json({ choices: [{ message: { content: JSON.stringify(coursework) } }] })
  })
  const schemaResult = await generateWithAi(
    {
      mode: 'chat',
      prompt: '根据附件画包图',
      history: [{ role: 'user', text: '以校园二手交易为题' }],
      coursework: {
        brief: '校园二手交易平台',
        rules: [],
        drawings: [
          { title: '校园二手交易平台组件图', kind: 'component' },
          { title: '校园二手交易平台部署图', kind: 'deployment' },
        ],
      },
      attachments: [
        {
          type: 'text',
          name: '代码目录说明.txt',
          text: 'marketplace/web、marketplace/order、marketplace/audit，顶层有 domain 与 contracts。web 依赖 order，order 依赖 domain，audit 公开导入 contracts。',
        },
      ],
    },
    { baseUrl: 'https://example.test/v1', apiKey: 'fixture', model: 'fixture' },
    new AbortController().signal,
    call,
  )
  expect(schemaResult).toMatchObject({ action: 'generate', diagramType: 'package' })
  expect(call).toHaveBeenCalledOnce()
})
