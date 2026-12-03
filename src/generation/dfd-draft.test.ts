import { describe, expect, it, vi } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import { compareDfdBoundary, dfdBoundary, inspectDfdParent, readDfdContext, readDfdProcessContext, requestedDfdLevel } from '../core/dfd'
import { inspectDrawing } from '../core/checks'
import { EditorEngine } from '../core/editor'
import { canConnect } from '../core/uml'
import { validateDiagram } from '../core/model'
import { renderSvg } from '../export/export'
import { chatTarget, dfdDecompositionRequest } from './ai-chat-target'
import { compileAiDraft } from './ai-draft'
import { buildLocalEdit } from './ai-local-edit'
import { assertDfdDraft, compileDfd } from './dfd-draft'
import { measureAiRoutes, routePoints } from './ai-route-checks'
import { ecommerceDfd, ecommerceDfdPrompt } from './dfd-complex.fixture'

const context = {
  title: '器材登记上下文图',
  level: 'context',
  nodes: [
    { id: 'member', kind: 'external', name: '领用人' },
    { id: 'system', kind: 'process', name: '器材登记系统' },
    { id: 'admin', kind: 'external', name: '库管员' },
  ],
  flows: [
    { source: 'member', target: 'system', name: '登记资料' },
    { source: 'system', target: 'member', name: '领用凭证' },
    { source: 'system', target: 'admin', name: '出库清单' },
  ],
}
const child = {
  title: '器材登记一级数据流图',
  level: 'level1',
  nodes: [
    { id: 'member', kind: 'external', name: '领用人' },
    { id: 'admin', kind: 'external', name: '库管员' },
    { id: 'receive', kind: 'process', name: '接收登记' },
    { id: 'write', kind: 'process', name: '登记出库' },
    { id: 'store', kind: 'store', name: '器材台账' },
  ],
  flows: [
    { source: 'member', target: 'receive', name: '登记资料' },
    { source: 'receive', target: 'write', name: '已核对登记资料' },
    { source: 'write', target: 'member', name: '领用凭证' },
    { source: 'write', target: 'admin', name: '出库清单' },
    { source: 'write', target: 'store', name: '出库记录' },
  ],
}

describe('DFD generation and balancing', () => {
  it('keeps all 32 named flows in a dense project while sharing an external entity across its boxes', () => {
    const { document } = compileDfd(assertDfdDraft(ecommerceDfd, undefined, ecommerceDfdPrompt))
    const logicalNames = new Map(document.nodes.map(({ id, label }) => [id, label]))
    const draftNames = new Map<string, string>(ecommerceDfd.nodes.map(({ id, name }) => [id, name]))
    expect(document.edges.map(({ source, target, label }) => [logicalNames.get(source), logicalNames.get(target), label]))
      .toEqual(ecommerceDfd.flows.map(({ source, target, name }) => [draftNames.get(source), draftNames.get(target), name]))
    expect(measureAiRoutes(document).crossings).toBeLessThan(20)
    expect(measureAiRoutes(document).overlap).toBeLessThan(74)
    expect(inspectDrawing(document).filter(({ code }) => code === 'drawing.edge-through-shape')).toEqual([])
    const customers = document.nodes.filter(({ label }) => label === '顾客')
    expect(customers).toHaveLength(2)
    expect(customers[0].dfdEntityId).toBeTruthy()
    expect(customers[1].dfdEntityId).toBe(customers[0].dfdEntityId)
    const editor = new EditorEngine(document)
    editor.updateNode(customers[1].id, { label: '购买者' })
    const labels = () => editor.getSnapshot().document.nodes.filter((node) => node.dfdEntityId === customers[0].dfdEntityId).map(({ label }) => label)
    expect(labels()).toEqual(['购买者', '购买者'])
    editor.undo()
    expect(labels()).toEqual(['顾客', '顾客'])
    editor.redo()
    expect(labels()).toEqual(['购买者', '购买者'])
  })

  it('rejects missing and reversed edges in a user-provided flow list even when both ends remain connected', () => {
    const changed = {
      ...ecommerceDfd,
      flows: ecommerceDfd.flows.map((flow) => flow.name === '支付回执' ? { ...flow, source: flow.target, target: flow.source } : flow),
    }
    expect(() => assertDfdDraft(changed, undefined, ecommerceDfdPrompt))
      .toThrow('缺少 支付平台 → 处理付款（支付回执）。多出 处理付款 → 支付平台（支付回执）')
  })

  it('draws one system process and named directional flows on a context diagram', () => {
    const { document } = compileAiDraft('dfd', context)
    expect(document.diagramType).toBe('dfd')
    expect(document.nodes.find(({ kind }) => kind === 'dfdProcess')?.dfdNumber).toBe('0')
    expect(readDfdContext(document)?.flows).toEqual([
      { entity: '领用人', direction: 'in', name: '登记资料' },
      { entity: '领用人', direction: 'out', name: '领用凭证' },
      { entity: '库管员', direction: 'out', name: '出库清单' },
    ])
    const svg = renderSvg(document, {}).svg
    expect(svg).toContain('rx="12"')
    expect(svg).toContain('领用凭证')
    expect(svg).toContain('marker-end="url(#arrow)"')
  })

  it('draws parallel data stores and attaches flow arrows to the actual bubble boundary', () => {
    const { document } = compileDfd({ ...child, notation: 'yourdon' })
    const store = document.nodes.find(({ kind }) => kind === 'dfdStore')!
    const process = document.nodes.find(({ label }) => label === '接收登记')!
    const first = document.edges.find(({ target }) => target === process.id)!
    const end = routePoints(document, first).at(-1)!
    const svg = renderSvg(document, {}).svg
    expect(svg).toContain(`d="M0 0H${store.width}M0 ${store.height}H${store.width}"`)
    expect(process.width).toBe(process.height)
    expect(Math.hypot(end.x - process.x - process.width / 2, end.y - process.y - process.height / 2)).toBeCloseTo(process.width / 2)
    const storageFlow = document.edges.find(({ target }) => target === store.id)!
    const storeEnd = routePoints(document, storageFlow).at(-1)!
    expect([store.y, store.y + store.height]).toContain(storeEnd.y)
    const lead = routePoints(document, storageFlow).at(-2)!
    expect(lead.x).toBeCloseTo(storeEnd.x, 2)
    expect(Math.abs(lead.y - storeEnd.y)).toBeGreaterThanOrEqual(25)
    expect(inspectDrawing(document).filter(({ code }) => code === 'drawing.edge-through-shape')).toEqual([])
    expect(measureAiRoutes(document)).toMatchObject({ crossings: 0, overlap: 0 })
  })

  it('preserves the rounded notation for explicit requests and pre-existing documents', () => {
    const classic = compileDfd({ ...child, notation: 'ganeSarson' }).document
    expect(renderSvg(classic, {}).svg).toContain('rx="12"')
    for (const node of classic.nodes) delete node.dfdNotation
    expect(renderSvg(validateDiagram(classic), {}).svg).toContain('rx="12"')
    const oldParent = compileDfd({ ...context, notation: 'ganeSarson' }).document
    for (const node of oldParent.nodes) delete node.dfdNotation
    const continued = compileDfd({
      ...child,
      context: readDfdContext(oldParent),
      nodes: child.nodes.map((node) => node.kind === 'store' ? { ...node, number: 'DB1' } : node),
    }).document
    expect(continued.nodes.find(({ kind }) => kind === 'dfdProcess')?.dfdNotation).toBe('ganeSarson')
    expect(continued.nodes.find(({ kind }) => kind === 'dfdStore')?.dfdNumber).toBe('DB1')
  })

  it('distinguishes a zero-layer context diagram from alternate naming of the first decomposition', () => {
    expect(requestedDfdLevel('绘制 0 层数据流图')).toBe('level1')
    expect(requestedDfdLevel('绘制 0 层数据流图，只用一个加工概括系统。')).toBe('context')
    expect(requestedDfdLevel('把当前上下文图分解成 0 层数据流图')).toBe('level1')
    expect(requestedDfdLevel('把当前第 0 层图分解为第 1 层数据流图')).toBe('level1')
    expect(requestedDfdLevel('把当前上下文图分解')).toBe('level1')
    expect(requestedDfdLevel('绘制第２层数据流图')).toBe('subprocess')
    expect(requestedDfdLevel('画一张数据流图，覆盖一层宿舍和二层宿舍。')).toBeUndefined()
    expect(chatTarget('画一张 0 层数据流图', [])?.action).toBe('new')
    expect(dfdDecompositionRequest('把当前 0 层图分解成 1 层数据流图，登记报修将「待派工记录」交给分派工单。'))
      .toEqual({ title: undefined, current: true, requiresContext: true })
    expect(dfdDecompositionRequest('根据「设备领用」绘制一级数据流图')?.title).toBe('设备领用')
    expect(dfdDecompositionRequest('画一张一级数据流图')?.requiresContext).toBe(false)
    expect(dfdDecompositionRequest('把当前数据流图里的 P3.1 加工分解成第2层数据流图')).toMatchObject({ process: 'P3.1' })
  })

  it('expands only the chosen process and preserves boundary entities, sibling processes and shared stores', () => {
    const parent = compileDfd(assertDfdDraft(child, undefined, '使用 P3.1「登记出库」和 D4「器材台账」。')).document
    const reference = readDfdProcessContext(parent, 'p3.1')
    const subprocess = {
      title: '出库加工细化',
      level: 'subprocess',
      nodes: [
        { id: 'receive', kind: 'external', name: '接收登记' },
        { id: 'member', kind: 'external', name: '领用人' },
        { id: 'admin', kind: 'external', name: '库管员' },
        { id: 'store', kind: 'store', name: '器材台账' },
        { id: 'record', kind: 'process', name: '记录出库' },
        { id: 'notify', kind: 'process', name: '发送凭证' },
      ],
      flows: [
        { source: 'receive', target: 'record', name: '已核对登记资料' },
        { source: 'record', target: 'notify', name: '已登记资料' },
        { source: 'record', target: 'store', name: '出库记录' },
        { source: 'notify', target: 'member', name: '领用凭证' },
        { source: 'notify', target: 'admin', name: '出库清单' },
      ],
    }
    const { document } = compileDfd(assertDfdDraft(subprocess, reference))
    expect(document.nodes.filter(({ kind }) => kind === 'dfdProcess').map(({ dfdNumber }) => dfdNumber)).toEqual(['P3.1.1', 'P3.1.2'])
    expect(document.nodes.find(({ label }) => label === '接收登记')).toMatchObject({ dfdBoundaryProcess: true })
    expect(document.nodes.find(({ label }) => label === '器材台账')).toMatchObject({ dfdNumber: 'D4' })
    expect(compareDfdBoundary(reference.flows, dfdBoundary(document))).toEqual({ missing: [], extra: [] })
    expect(() => assertDfdDraft({
      ...subprocess,
      flows: subprocess.flows.map((flow) => flow.target === 'store' ? { ...flow, source: 'store', target: 'record' } : flow),
    }, reference)).toThrow('与父加工「P3.1」的外部输入／输出不一致')
  })

  it('flags control labels, duplicate numbers and internal loops disconnected from the boundary', () => {
    expect(() => compileDfd({ ...context, nodes: context.nodes.map((node) => node.kind === 'process' ? { ...node, number: '1' } : node) }))
      .toThrow('编号应为 0')
    expect(() => compileDfd({ ...child, flows: child.flows.map((edge) => edge.name === '出库记录' ? { ...edge, name: '下一步' } : edge) }))
      .toThrow('控制指令')
    const { document } = compileDfd(child)
    document.nodes.filter(({ kind }) => kind === 'dfdProcess').forEach((node) => { node.dfdNumber = '1' })
    expect(inspectDrawing(document).some(({ code }) => code === 'dfd.duplicate-number')).toBe(true)
    expect(() => compileDfd({
      ...child,
      nodes: [...child.nodes, { id: 'p3', kind: 'process', name: '结算账单' }, { id: 'p4', kind: 'process', name: '检核账单' }],
      flows: [...child.flows, { source: 'p3', target: 'p4', name: '账单' }, { source: 'p4', target: 'p3', name: '检核结果' }],
    })).toThrow('与任何外部实体都没有连接')
  })

  it('keeps the decomposition boundary in the editable document and catches later manual edits', () => {
    const reference = readDfdContext(compileDfd(context).document)!
    const { document } = compileDfd(assertDfdDraft(child, reference))
    expect(document.dfdContext).toEqual(reference)
    expect(document.nodes.find(({ kind }) => kind === 'dfdStore')?.dfdNumber).toBe('D1')
    expect(inspectDrawing(document).filter(({ code }) => code?.startsWith('dfd.'))).toEqual([])
    const saved = validateDiagram(JSON.parse(JSON.stringify(document)))
    const receipt = saved.edges.find(({ label }) => label === '领用凭证')!
    expect(() =>
      buildLocalEdit(saved, [{ type: 'editRelation', id: receipt.id, fields: { label: '别的凭证' } }]),
    ).toThrow('外部输入／输出不一致')
    receipt.label = '别的凭证'
    expect(inspectDrawing(saved)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'dfd.unbalanced', message: expect.stringContaining('领用凭证') }),
      ]),
    )
  })

  it('uses the live parent boundary after it changes, with a snapshot fallback if it is unavailable', () => {
    const parent = compileDfd(context).document
    const reference = readDfdContext(parent)!
    const decomposition = validateDiagram(compileDfd(assertDfdDraft(child, reference)).document)
    expect(decomposition.dfdContext?.parentDiagramId).toBe(parent.id)
    expect(inspectDfdParent(decomposition, parent)).toBeUndefined()
    const receipt = parent.edges.find((edge) => edge.label === '领用凭证')!
    receipt.label = '取用回执'
    const issue = inspectDfdParent(decomposition, parent)
    expect(issue?.message).toContain('缺少 系统 → 领用人（取用回执）')
    expect(issue?.message).toContain('多出 系统 → 领用人（领用凭证）')
    expect(inspectDrawing(decomposition, parent).some(({ code }) => code === 'dfd.parent-boundary')).toBe(true)
    decomposition.edges.find((edge) => edge.label === '领用凭证')!.label = '取用回执'
    expect(inspectDrawing(decomposition, parent).filter(({ code }) => code?.startsWith('dfd.') && code !== 'dfd.crowded-caption')).toEqual([])
    parent.edges = parent.edges.filter((edge) => edge !== receipt)
    expect(inspectDfdParent(decomposition, parent)?.message).toContain('多出 系统 → 领用人（取用回执）')
    expect(inspectDfdParent(decomposition, null)?.message).toContain('边界快照')
  })

  it('rejects reversed or missing boundary flows and illegal direct links', () => {
    const reference = readDfdContext(compileDfd(context).document)!
    const reversed = {
      ...child,
      flows: [
        ...child.flows.filter(({ name }) => name !== '领用凭证'),
        { source: 'member', target: 'write', name: '领用凭证' },
      ],
    }
    expect(() => assertDfdDraft(reversed, reference)).toThrow('缺少 系统 → 领用人（领用凭证）')
    expect(compareDfdBoundary(reference.flows, []).missing).toHaveLength(3)
    expect(canConnect('dfd', 'dfdExternal', 'dfdStore', 'dfdFlow')).toBe(false)
    expect(() =>
      compileDfd({ ...child, flows: [...child.flows, { source: 'member', target: 'store', name: '直写' }] }),
    ).toThrow('经过处理')
    expect(() =>
      compileDfd({ ...context, nodes: [...context.nodes, { id: 'store', kind: 'store', name: '内部记录' }] }),
    ).toThrow('内部数据存储')
  })

  it('retries an unbalanced model response against the actual source context', async () => {
    const reference = readDfdContext(compileDfd(context).document)!
    const model = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  ...child,
                  flows: child.flows.map((flow) =>
                    flow.name === '出库清单' ? { ...flow, name: '清单' } : flow,
                  ),
                }),
              },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: JSON.stringify({
        ...child,
        parentDiagramId: 'model-supplied-id',
        dfdContextReference: { flows: [] },
      }) } }] }))
    const prompt = '把当前上下文图分解成一级数据流图'
    const answer = await generateWithAi(
      { mode: 'chat', history: [], attachments: [], prompt, dfdContextReference: reference },
      { baseUrl: 'https://model.example', apiKey: 'test', model: 'test' },
      new AbortController().signal,
      model,
    )
    expect(answer).toMatchObject({
      action: 'generate',
      diagramType: 'dfd',
      spec: { level: 'level1', context: reference },
    })
    expect(model).toHaveBeenCalledTimes(2)
    expect(JSON.parse(model.mock.calls[0][1].body).messages.at(-1).content).not.toContain(reference.parentDiagramId)
    expect(JSON.parse(model.mock.calls[1][1].body).messages.at(-1).content).toContain('外部输入／输出不一致')
    expect(chatTarget(prompt, [])?.action).toBe('new')
  })
})
