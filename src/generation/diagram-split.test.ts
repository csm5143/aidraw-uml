import { describe, expect, it } from 'vitest'
import { readDfdProcessContext } from '../core/dfd'
import { compileDfd } from './dfd-draft'
import { compileEr } from './er-draft'
import { asksToSplitDrawing, describeSplit, splitErDrawing } from './diagram-split'

describe('diagram split planning', () => {
  it('offers each DFD process with the exact directed boundary and stable parent identifiers', () => {
    const { document } = compileDfd({
      title: '售后流程',
      level: 'level1',
      nodes: [
        { id: 'user', name: '顾客', kind: 'external' },
        { id: 'check', name: '核对退款', kind: 'process', number: '1' },
        { id: 'refund', name: '办理退款', kind: 'process', number: '2' },
      ],
      flows: [
        { source: 'user', target: 'check', name: '退款申请' },
        { source: 'check', target: 'refund', name: '待退款资料' },
        { source: 'refund', target: 'user', name: '退款结果' },
      ],
    })
    expect(asksToSplitDrawing('这张退款数据流图太挤，帮我按加工拆开。')).toBe(true)
    const plan = describeSplit(document)
    expect(plan?.items).toHaveLength(2)
    expect(plan?.items[0].boundary).toEqual(readDfdProcessContext(document, '1'))
    expect(plan?.items[0].boundary?.flows).toEqual([
      { direction: 'in', entity: '顾客', name: '退款申请' },
      { direction: 'out', entity: '办理退款', name: '待退款资料', peerKind: 'process' },
    ])
    expect(plan?.items[0].boundary?.parentDiagramId).toBe(document.id)
    document.nodes.find(({ label }) => label === '办理退款')!.label = '1'
    expect(() => readDfdProcessContext(document, '1')).toThrow('多个同名加工')
    expect(describeSplit(document)?.items[0].boundary?.system).toBe('核对退款')
    expect(describeSplit(document)?.items[1].boundary?.system).toBe('1')
  })

  it('only opens a split plan for a matching drawing and a positive command', () => {
    expect(asksToSplitDrawing('先别拆开这张图，帮我看看退款的走线。', 'dfd')).toBe(false)
    expect(asksToSplitDrawing('这张图不太好看，帮我按加工拆开。', 'dfd')).toBe(true)
    expect(asksToSplitDrawing('把数据流图拆开', 'er')).toBe(false)
    expect(asksToSplitDrawing('把 E-R 图按实体拆开。', 'er')).toBe(true)
  })

  it('outputs an E-R overview and a separate entity attribute drawing, preserving all cardinalities and keys', () => {
    const { document } = compileEr({
      title: '图书馆系统 E-R 图',
      scope: 'system',
      entities: [
        {
          id: 'reader',
          name: '读者',
          module: '人员',
          attributes: [{ name: '读者编号', key: 'pk' }, { name: '姓名' }],
        },
        { id: 'book', name: '图书', module: '馆藏', attributes: [{ name: '图书编号', key: 'pk' }] },
      ],
      relationships: [
        {
          name: '借阅',
          participants: [
            { entity: 'reader', cardinality: 'M' },
            { entity: 'book', cardinality: 'N' },
          ],
          attributes: [{ name: '借出日期' }],
        },
      ],
    })
    const snapshot = structuredClone(document)
    const plan = describeSplit(document)!
    const overview = splitErDrawing(document, 'overview').document
    expect(overview.id).not.toBe(document.id)
    expect(
      overview.edges.map(({ source, target, sourceMultiplicity }) => [source, target, sourceMultiplicity]),
    ).toEqual(
      document.edges
        .filter(({ kind }) => kind === 'erParticipation')
        .map(({ source, target, sourceMultiplicity }) => [source, target, sourceMultiplicity]),
    )
    expect(overview.nodes.every(({ kind }) => kind !== 'erAttribute')).toBe(true)
    const attributes = splitErDrawing(document, plan.items.find(({ title }) => title === '读者')!.id).document
    expect(attributes.nodes.map(({ label }) => label)).toEqual(['读者', '读者编号', '姓名'])
    expect(attributes.nodes.find(({ label }) => label === '读者编号')?.erKey).toBe('pk')
    const relationship = splitErDrawing(
      document,
      plan.items.find(({ title }) => title === '借阅')!.id,
    ).document
    expect(relationship.nodes.map(({ label }) => label)).toEqual(['借阅', '借出日期'])
    expect(document).toEqual(snapshot)

    const reader = document.nodes.find(({ label }) => label === '读者')!
    for (const edge of document.edges) {
      if (edge.source === reader.id) edge.source = 'overview'
      if (edge.target === reader.id) edge.target = 'overview'
    }
    reader.id = 'overview'
    const [overviewItem, ...items] = describeSplit(document)!.items
    const readerItem = items.find(({ id }) => id === 'overview')!
    expect(overviewItem.id).not.toBe(readerItem.id)
    expect(splitErDrawing(document, overviewItem.id).document.edges.map(({ source, target, sourceMultiplicity }) => [source, target, sourceMultiplicity]))
      .toEqual(document.edges.filter(({ kind }) => kind === 'erParticipation').map(({ source, target, sourceMultiplicity }) => [source, target, sourceMultiplicity]))
    expect(splitErDrawing(document, readerItem.id).document.nodes.map(({ label }) => label)).toEqual(['读者', '读者编号', '姓名'])
  })
})
