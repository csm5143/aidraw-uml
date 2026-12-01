import { expect, it } from 'vitest'
import { crossesNode } from '../core/checks'
import { EditorEngine } from '../core/editor'
import { emptyDiagram, makeEdge, validateDiagram } from '../core/model'
import { canConnect } from '../core/uml'
import { renderSvg } from '../export/export'
import { compileAiDraft } from './ai-draft'
import { applyLocalEdit, buildLocalEdit } from './ai-local-edit'
import { measureAiRoutes } from './ai-route-checks'

const library = {
  title: '图书借阅系统轮廓图',
  profile: { id: 'library', name: '借阅系统架构' },
  stereotypes: [
    {
      id: 'controller',
      name: '控制器',
      attributes: [{ name: '路由前缀', type: 'String', defaultValue: '/loans' }],
    },
    { id: 'entity', name: '持久化实体', constraints: ['实体必须声明唯一标识'] },
  ],
  metaclasses: [{ id: 'class', name: 'Class' }],
  extensions: [
    { source: 'controller', target: 'class' },
    { source: 'entity', target: 'class' },
  ],
}

it('compiles standard Profile notation with two distinct routes to the same metaclass', () => {
  const { document, warnings } = compileAiDraft('profile', library)
  const [frame, controller, entity, metaclass] = document.nodes
  expect(controller.parentId).toBe(frame.id)
  expect(entity.parentId).toBe(frame.id)
  expect(metaclass.parentId).toBeUndefined()
  expect(document.edges.map(({ kind, source, target }) => [kind, source, target])).toEqual([
    ['profileExtension', controller.id, metaclass.id],
    ['profileExtension', entity.id, metaclass.id],
  ])
  expect(warnings).toEqual([])
  expect(document.edges.some((edge) => crossesNode(document, edge))).toBe(false)
  expect(measureAiRoutes(document)).toMatchObject({ crossings: 0, overlap: 0 })
  const { svg } = renderSvg(document)
  for (const text of [
    '«profile»',
    '«stereotype»',
    '«Metaclass»',
    '路由前缀 : String = /loans',
    '{实体必须声明唯一标识}',
  ])
    expect(svg).toContain(text)
  expect(svg.match(/marker-end="url\(#solid-arrow\)"/gu)).toHaveLength(2)
  expect(validateDiagram(JSON.parse(JSON.stringify(document)))).toEqual(document)
})

it('enforces real metaclasses, correct direction, duplicate protection and palette containment', () => {
  expect(() =>
    compileAiDraft('profile', { ...library, metaclasses: [{ id: 'class', name: 'LibraryBook' }] }),
  ).toThrow('UML 2.5.1')
  expect(() =>
    compileAiDraft('profile', {
      ...library,
      extensions: [{ source: 'class', target: 'controller' }, library.extensions[1]],
    }),
  ).toThrow('扩展关系必须从构造型指向')

  const engine = new EditorEngine(emptyDiagram('free'))
  engine.addNode('profileFrame', { x: 12, y: 20 }, 'profile')
  const frame = engine.getSnapshot().document.nodes[0]
  engine.addNode('profileStereotype', { x: 100, y: 100 }, 'profile')
  engine.addNode('profileMetaclass', { x: 580, y: 100 }, 'profile')
  const document = engine.getSnapshot().document
  const [, stereo, meta] = document.nodes
  expect(stereo.parentId).toBe(frame.id)
  expect(canConnect('free', stereo.kind, meta.kind, 'profileExtension')).toBe(true)
  expect(canConnect('free', meta.kind, stereo.kind, 'profileExtension')).toBe(false)
  expect(canConnect('free', stereo.kind, meta.kind, 'extend')).toBe(false)
  expect(() =>
    validateDiagram({
      ...document,
      edges: [
        makeEdge(stereo.id, meta.id, 'profileExtension'),
        makeEdge(stereo.id, meta.id, 'profileExtension'),
      ],
    }),
  ).toThrow('只能有一条扩展')
})

it('patches one attribute while preserving its default value and supports endpoint changes with undo', () => {
  const { document } = compileAiDraft('profile', library)
  const [, controller, entity] = document.nodes
  const [attribute] = controller.stereotype!.attributes
  const edited = buildLocalEdit(document, [
    { type: 'setStereotypeAttribute', id: controller.id, attribute: attribute.id, fields: { type: 'URI' } },
  ])
  expect(edited.changes).toHaveLength(1)
  expect(edited.changes[0].label).toContain('路由前缀 : String = /loans → 路由前缀 : URI = /loans')
  expect(edited.document.nodes.find(({ id }) => id === entity.id)).toEqual(entity)
  expect(edited.document.edges).toEqual(document.edges)
  const edge = document.edges[0]
  const reconnected = buildLocalEdit(edited.document, [
    { type: 'addNode', kind: 'profileMetaclass', id: 'component', name: 'Component' },
    { type: 'reconnect', id: edge.id, target: 'component' },
  ])
  expect(reconnected.document.edges.find(({ id }) => id === edge.id)?.target).toBe('component')
  expect(reconnected.document.edges[1]).toEqual(document.edges[1])
  expect(() => buildLocalEdit(document, [{ type: 'reconnect', id: edge.id, target: entity.id }])).toThrow()
  const engine = new EditorEngine(edited.document)
  applyLocalEdit(engine, edited.document, reconnected)
  engine.undo()
  const restored = engine.getSnapshot().document
  expect(restored.nodes).toEqual(edited.document.nodes)
  expect(restored.edges).toEqual(edited.document.edges)
})

it('leaves the drawing intact if adding content would cover the next stereotype', () => {
  const { document } = compileAiDraft('profile', library)
  const [, controller] = document.nodes
  const longConstraint = '未归还该副本时不允许同一读者再次发起续借并且必须保留原有库存变化记录'.repeat(2)
  const engine = new EditorEngine(document)
  expect(() =>
    engine.updateNode(controller.id, {
      stereotype: {
        ...controller.stereotype!,
        constraints: [{ id: 'new-constraint', text: longConstraint }],
      },
    }),
  ).toThrow('请先移开相邻的构造型')
  expect(() =>
    buildLocalEdit(document, [{ type: 'setStereotypeConstraint', id: controller.id, text: longConstraint }]),
  ).toThrow('请先移开相邻的构造型')
  expect(engine.getSnapshot().document.nodes).toEqual(document.nodes)
})
