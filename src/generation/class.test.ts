import { describe, expect, it, vi } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import { compileAiDraft } from './ai-draft'
import { inspectPaper, thesisFigureFit } from '../export/paper-export'
import { measureAiRoutes } from './ai-route-checks'
import equipment from '../../tests/fixtures/structured/v014-equipment-class-spec.json'
import library from '../../tests/fixtures/structured/v014-library-class-spec.json'
import { crossesNode } from '../core/checks'
import { EditorEngine } from '../core/editor'
import { pathPoints } from '../core/geometry'
import { contentSize, nodeParts } from '../core/notation'
import { decodeDocument } from '../core/migrations'
import { emptyDiagram, type Diagram } from '../core/model'
import { relationVisual } from '../core/uml'
import { renderSvg } from '../export/export'
import { LibraryRepository, MemoryLibraryStore } from '../persistence/library'
import { CreatedDocumentError, WorkspaceSession } from '../workspace/session'
import { compileClass } from './class-compile'
import { classSample } from './class-sample'
import { readClassSpec, validateClassSpec } from './class-spec'

const basic = {
  specVersion: 1,
  diagramType: 'class',
  title: '类图',
  classifiers: [
    { id: 'a', kind: 'class', name: 'A' },
    { id: 'b', kind: 'class', name: 'B' },
    { id: 'i', kind: 'interface', name: 'I' },
  ],
  relations: [] as unknown[],
}
const connection = (kind: string, source = 'a', target = 'b', options = {}) => ({
  kind,
  source,
  target,
  ...options,
})
const layout = (d: Diagram) => ({
  nodes: d.nodes.map(({ label, x, y, width, height }) => ({ label, x, y, width, height })),
  paths: d.edges.map((e) => pathPoints(d, e.source, e.target, e.sourceAnchor, e.targetAnchor, e.vertices)),
})

describe('class draft', () => {
  it('reads plain JSON and fenced clipboard JSON, and enforces a byte boundary', () => {
    const text = JSON.stringify(classSample)
    expect(readClassSpec('\uFEFF' + text)).toEqual(classSample)
    expect(readClassSpec('```json\r\n' + text + '\r\n```')).toEqual(classSample)
    expect(() => readClassSpec('解释文字\n' + text)).toThrow('JSON')
    expect(() => readClassSpec('类'.repeat(44000))).toThrow('128 KiB')
    expect(() => validateClassSpec({ ...basic, nodes: [] })).toThrow('nodes')
  })
  it('validates classifier IDs, existing endpoints and realization direction', () => {
    expect(() =>
      validateClassSpec({ ...basic, classifiers: [...basic.classifiers, basic.classifiers[0]] }),
    ).toThrow('id 重复')
    expect(() =>
      validateClassSpec({ ...basic, relations: [connection('dependency', 'a', 'unknown')] }),
    ).toThrow('第 1 条')
    expect(() => validateClassSpec({ ...basic, relations: [connection('realization', 'i', 'a')] })).toThrow(
      '从类指向接口',
    )
    expect(() =>
      validateClassSpec({ ...basic, relations: [connection('generalization', 'a', 'i')] }),
    ).toThrow('父类')
    expect(() =>
      validateClassSpec({
        ...basic,
        relations: [connection('generalization'), connection('generalization', 'b', 'a')],
      }),
    ).toThrow('循环')
  })
  it('keeps multiplicity and ownership attached to explicitly chosen ends', () => {
    expect(() => compileClass({ ...basic, relations: [connection('composition')] })).toThrow('wholeEnd')
    expect(() =>
      compileClass({
        ...basic,
        relations: [connection('aggregation', 'a', 'b', { wholeEnd: 'source', sourceMultiplicity: '4..2' })],
      }),
    ).toThrow('起点多重性')
    expect(() =>
      compileClass({
        ...basic,
        relations: [connection('composition', 'a', 'b', { wholeEnd: 'target', targetMultiplicity: '*' })],
      }),
    ).toThrow('整体端最多为 1')
    expect(() =>
      compileClass({ ...basic, relations: [connection('dependency', 'a', 'b', { sourceRole: '发起者' })] }),
    ).toThrow('多重性用于')
    const { document } = compileClass({
      ...basic,
      relations: [
        connection('composition', 'a', 'b', {
          wholeEnd: 'target',
          sourceMultiplicity: '0..*',
          targetMultiplicity: '0..1',
          sourceRole: '部件',
          targetRole: '整体',
        }),
      ],
    })
    expect(document.edges[0]).toMatchObject({
      source: document.nodes[0].id,
      target: document.nodes[1].id,
      wholeEnd: 'target',
      sourceMultiplicity: '0..*',
      targetMultiplicity: '0..1',
      sourceRole: '部件',
      targetRole: '整体',
    })
    expect(relationVisual(document.edges[0])).toMatchObject({ filled: true, diamond: true, whole: 'target' })
  })
  it.each([equipment, library])(
    'compiles $title to stable, editable geometry with no through-box routes',
    (spec) => {
      const { document, warnings } = compileClass(spec)
      expect(document.schemaVersion).toBe(3)
      expect(warnings.filter((w) => !w.startsWith('待确认'))).toEqual([])
      expect(layout(compileClass(spec).document)).toEqual(layout(document))
      expect(document.nodes).toHaveLength(spec.classifiers.length)
      expect(document.edges).toHaveLength(spec.relations.length)
      for (const [i, e] of document.edges.entries()) {
        const r = validateClassSpec(spec).relations[i]
        const from = document.nodes.find((n) => n.id === e.source)!
        const to = document.nodes.find((n) => n.id === e.target)!
        expect(e).toMatchObject({ kind: r.kind })
        expect(from.label).toBe(spec.classifiers.find((n) => n.id === r.source)?.name)
        expect(to.label).toBe(spec.classifiers.find((n) => n.id === r.target)?.name)
        expect(e.sourceMultiplicity).toBe(r.sourceMultiplicity)
        expect(e.targetMultiplicity).toBe(r.targetMultiplicity)
        expect(crossesNode(document, e)).toBe(false)
        if (r.kind === 'generalization' || r.kind === 'realization') {
          expect(from.y).toBeGreaterThan(to.y + to.height)
          expect(relationVisual(e)).toMatchObject({ triangle: true, dashed: r.kind === 'realization' })
        }
      }
      for (const n of document.nodes) expect(n.height).toBeGreaterThanOrEqual(contentSize(n).height)
      const saved = decodeDocument(JSON.parse(JSON.stringify(document)))
      expect(saved).toEqual(document)
      const engine = new EditorEngine(saved)
      engine.setSelection([saved.nodes[0].id])
      engine.moveSelection(24, 0)
      expect(engine.getSnapshot().document.nodes[0].x).toBe(saved.nodes[0].x + 24)
      engine.undo()
      expect(engine.getSnapshot().document.nodes).toEqual(saved.nodes)
      const { svg } = renderSvg(saved)
      expect(svg).not.toMatch(/NaN|undefined/)
      expect(svg).toContain('0..*')
    },
  )
  it('keeps self associations, parallel roles and long member rows legible as editable objects', () => {
    const extra = {
      ...basic.classifiers[0],
      attributes: [{ name: '测量记录'.repeat(12), type: 'List<测量结果>', static: true }],
    }
    const { document, warnings } = compileClass({
      ...basic,
      classifiers: [extra, ...basic.classifiers.slice(1)],
      relations: [
        connection('association', 'a', 'a', {
          sourceRole: '上级',
          targetRole: '下级',
          sourceMultiplicity: '0..1',
        }),
        connection('association', 'a', 'b', { sourceRole: '申请方' }),
        connection('association', 'a', 'b', { sourceRole: '替代申请方' }),
      ],
    })
    expect(warnings).toEqual([])
    const [loop, a, b] = document.edges
    expect(loop.vertices.length).toBeGreaterThanOrEqual(2)
    expect(loop.sourceAnchor).not.toEqual(loop.targetAnchor)
    expect(a.sourceAnchor).not.toEqual(b.sourceAnchor)
    expect(document.nodes[0].classifier?.attributes[0].static).toBe(true)
    expect(document.nodes[0].height).toBeGreaterThanOrEqual(contentSize(document.nodes[0]).height)
  })
  it('recovers an already saved draft without creating another document or replacing the current diagram', async () => {
    const repo = new LibraryRepository(new MemoryLibraryStore())
    const workspace = new WorkspaceSession(repo, true)
    await workspace.start()
    try {
      const original = await workspace.create({ ...emptyDiagram('class'), title: '我的类图' })
      const before = original.engine.getSnapshot().document
      const { document } = compileClass(equipment)
      vi.spyOn(repo, 'activate').mockRejectedValueOnce(new Error('临时打开失败'))
      await expect(workspace.create(document, true)).rejects.toBeInstanceOf(CreatedDocumentError)
      expect(workspace.getSnapshot().active).toBe(original)
      expect(original.engine.getSnapshot().document).toEqual(before)
      const pending = (await repo.list()).find((item) => item.title === document.title)!
      await workspace.openCreated(pending.id)
      expect(workspace.getSnapshot().active?.engine.getSnapshot().document.edges).toEqual(document.edges)
      expect(await repo.list()).toHaveLength(2)
    } finally {
      vi.restoreAllMocks()
      await workspace.dispose()
    }
  })
})

it('grounds AI class multiplicities and the interface relationship in the supplied text', async () => {
  const model = {
    title: '订单领域类图',
    classifiers: [
      { id: 'u', kind: 'class', name: '用户' },
      { id: 'o', kind: 'class', name: '订单', attributes: [{ name: 'total', type: 'Decimal' }],
        operations: [{ name: 'getTotal' }, { name: '确认收货' }, { name: '确认收货' }, { name: 'ship' }, { name: 'Ship' }] },
      { id: 'p', kind: 'interface', name: '支付渠道' },
      { id: 'c', kind: 'class', name: '银行卡渠道' },
    ],
    relations: [
      { kind: 'association', source: 'o', target: 'u', eachSourceHasTargets: '0..*', eachTargetHasSources: '1', label: '关联' },
      { kind: 'dependency', source: 'c', target: 'p', label: '依赖' },
    ],
  }
  const provider = vi.fn(async () => Response.json({
    choices: [{ message: { content: JSON.stringify(model) }, finish_reason:'stop' }],
  }))
  const answer = await generateWithAi({
    mode: 'chat', collectionMode:'class',
    prompt: '画订单领域类图。每个用户可以创建多笔订单，每笔订单只属于一个用户。银行卡渠道实现支付渠道。',
    history: [], attachments: [],
  }, { baseUrl:'https://model.example', apiKey:'fixture', model:'fixture' }, new AbortController().signal, provider)
  const spec = 'spec' in answer && validateClassSpec(answer.spec)
  expect(spec && spec.relations).toEqual([
    { kind: 'association', source: 'o', target: 'u', sourceMultiplicity: '0..*', targetMultiplicity: '1', label: undefined },
    { kind: 'realization', source: 'c', target: 'p', sourceMultiplicity: undefined, targetMultiplicity: undefined, label: undefined },
  ])
  expect(spec && spec.classifiers.find((node) => node.id === 'o')?.operations.map(({ name }) => name)).toEqual(['确认收货', 'ship', 'Ship'])
  expect(provider).toHaveBeenCalledTimes(1)
})

it('preserves distinct parallel roles and an editable open arrow on the named navigable end', () => {
  const { document } = compileAiDraft('class', {
    ...basic,
    relations: [
      connection('association', 'a', 'b', { navigability:'target', sourceMultiplicity:'0..*', targetRole:'买方', targetMultiplicity:'1' }),
      connection('association', 'b', 'a', { navigability:'source', targetMultiplicity:'0..*', sourceRole:'买方', sourceMultiplicity:'1' }),
      connection('association', 'a', 'b', { navigability:'target', targetRole:'卖方' }),
    ],
  })
  expect(document.edges).toHaveLength(2)
  const association = document.edges.find((edge) => edge.targetRole === '买方')!
  const engine = new EditorEngine(decodeDocument(JSON.parse(JSON.stringify(document))))
  engine.reverseEdge(association.id)
  const reversed = engine.getSnapshot().document.edges.find(({ id }) => id === association.id)!
  expect(reversed).toMatchObject({ source:association.target, navigability:'source', sourceRole:'买方', sourceMultiplicity:'1' })
  expect(renderSvg(engine.getSnapshot().document).svg).toContain('marker-start="url(#arrow)"')
  engine.undo()
  expect(engine.getSnapshot().document.edges).toEqual(document.edges)
  expect(nodeParts(document.nodes[0]).filter(({ tag }) => tag === 'path')).toHaveLength(0)
})

it('makes the library class diagram denser without obstructing its labels or merging its links', () => {
  const { document } = compileAiDraft('class', library, { repairLayout: true })
  const { width, height, layout } = renderSvg(document, {}, { collectLayout: true })
  const report = inspectPaper(document, layout!, width, {
    ...thesisFigureFit, widthMm:Math.min(thesisFigureFit.widthMm, thesisFigureFit.heightMm * width / height),
  })
  expect(report.smallest).toBeGreaterThan(5)
  expect(report.crowding.filter(({ kind }) => kind === '文字遮挡')).toEqual([])
  expect(measureAiRoutes(document).overlap).toBe(0)
  expect(document.edges).toHaveLength(library.relations.length)
})
