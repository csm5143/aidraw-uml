import { describe, expect, it } from 'vitest'
import { clone, emptyDiagram, makeEdge, makeNode } from '../core/model'
import { renderSvg } from './export'
import { improvePaper, inspectPaper, type PaperSettings } from './paper-export'

const settings = { widthMm: 160, minPt: 8 }

function sample() {
  const doc = emptyDiagram('dfd')
  doc.nodes = [
    { ...makeNode('dfdExternal', { x: 80, y: 180 }), id: 'customer', label: '顾客' },
    { ...makeNode('dfdProcess', { x: 1080, y: 160 }), id: 'refund', label: '办理退款', dfdNumber: '1' },
  ]
  doc.edges = [
    {
      ...makeEdge('customer', 'refund', 'dfdFlow'),
      id: 'application',
      label: '退款申请',
      labelPosition: { distance: 0.45, offset: 0 },
    },
  ]
  return doc
}

const report = (
  doc: ReturnType<typeof sample>,
  paths: Record<string, string>,
  sheet: PaperSettings = settings,
) => {
  const rendered = renderSvg(doc, paths, { collectLayout: true, paperWidthMm: sheet.widthMm })
  return inspectPaper(doc, rendered.layout!, rendered.width, sheet)
}

describe('paper SVG export', () => {
  it('uses real millimeters while preserving the SVG viewBox and default pixel export', () => {
    const doc = sample()
    const standard = renderSvg(doc)
    const paper = renderSvg(doc, {}, { paperWidthMm: 160, collectLayout: true })
    expect(standard.svg).toContain(`width="${standard.width}" height="${standard.height}"`)
    expect(paper.svg).toContain('width="160mm"')
    expect(paper.svg.match(/viewBox="([^"]+)"/)?.[0]).toBe(standard.svg.match(/viewBox="([^"]+)"/)?.[0])
    expect(paper.svg).toContain(`height="${Number(((160 * paper.height) / paper.width).toFixed(6))}mm"`)
    expect(paper.layout?.texts.map(({ text }) => text)).toContain('退款申请')
    expect(report(doc, {}, { ...settings, widthMm: 80 }).smallestLink).toBeCloseTo(
      report(doc, {}).smallestLink! / 2,
      1,
    )
  })

  it('locates a caption obstruction and a short terminal segment from the exported path', () => {
    const doc = sample()
    const paths = { application: 'M 240 210 L 1078 210 L 1078 208 L 1080 208' }
    const found = report(doc, paths)
    expect(found.small).toContainEqual(expect.objectContaining({ cell: 'application', kind: '字号偏小' }))
    expect(found.crowding).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ cell: 'application', kind: '文字遮挡', text: '退款申请' }),
        expect.objectContaining({ cell: 'application', kind: '箭头拥挤' }),
      ]),
    )
  })

  it('fixes the caption on the SVG copy and preserves the drawing and its flow', () => {
    const doc = sample()
    const original = clone(doc)
    const paths = { application: 'M 240 212 L 1080 212' }
    const before = report(doc, paths)
    const output = improvePaper(doc, paths, settings)
    expect(doc).toEqual(original)
    expect(output.adjusted).toBeGreaterThan(0)
    expect(output.document.edges[0]).toMatchObject({
      source: 'customer',
      target: 'refund',
      kind: 'dfdFlow',
      label: '退款申请',
    })
    const after = report(output.document, output.paths)
    expect(after.smallestLink).toBeGreaterThanOrEqual(8)
    expect(after.small.length).toBeLessThan(before.small.length)
    expect(after.crowding).toEqual([])
  })

  it('keeps a larger Chen cardinality on the correct end and clear of its own line', () => {
    const doc = emptyDiagram('er')
    doc.nodes = [
      { ...makeNode('erEntity', { x: 80, y: 180 }), id: 'reader', label: '读者' },
      { ...makeNode('erRelationship', { x: 1740, y: 173 }), id: 'borrow', label: '借阅' },
    ]
    doc.edges = [
      { ...makeEdge('reader', 'borrow', 'erParticipation'), id: 'link', sourceMultiplicity: 'N' },
    ]
    const paths = { link: 'M 244 212 L 1740 212' }
    const improved = improvePaper(doc, paths, settings)
    const after = report(improved.document, improved.paths)
    expect(improved.document.edges[0].sourceMultiplicity).toBe('N')
    expect(improved.document.edges[0].targetMultiplicity).toBeUndefined()
    expect(after.smallestLink).toBeGreaterThanOrEqual(8)
    expect(after.crowding).toEqual([])
  })
})
