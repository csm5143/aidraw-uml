import { describe, expect, it } from 'vitest'
import { EditorEngine } from './editor'
import { erCrowMarker, inferErRelation, parseErCardinality } from './er'
import { decodeDocument } from './migrations'
import { emptyDiagram, makeNode } from './model'
import { relationTools } from './uml'
import { renderSvg } from '../export/export'

describe('manual E-R connector', () => {
  it('offers a single tool and resolves the same relationship in either drawing direction', () => {
    expect(relationTools('er')).toEqual(['erAuto'])
    expect(relationTools('free').filter((kind) => kind.startsWith('er'))).toEqual(['erAuto'])
    for (const [a, b, kind] of [
      ['erAttribute', 'erEntity', 'erAttributeLink'],
      ['erRelationship', 'erAttribute', 'erAttributeLink'],
      ['erEntity', 'erRelationship', 'erParticipation'],
      ['erTable', 'erTable', 'erForeignKey'],
    ] as const) {
      expect(inferErRelation(a, b)).toBe(kind)
      expect(inferErRelation(b, a)).toBe(kind)
    }
    expect(inferErRelation('erTable', 'erTable', true)).toBe('erForeignKey')
    expect(inferErRelation('erEntity', 'erEntity')).toBeUndefined()
    expect(inferErRelation('erAttribute', 'erTable')).toBeUndefined()
  })

  it('recognizes E-R endpoints with the default tool on a free canvas and preserves ordinary associations', () => {
    const a = makeNode('erEntity', { x: 0, y: 0 })
    const b = makeNode('erRelationship', { x: 400, y: 0 })
    const actor = makeNode('actor', { x: 0, y: 300 })
    const usecase = makeNode('usecase', { x: 400, y: 300 })
    const engine = new EditorEngine({ ...emptyDiagram('free'), nodes: [a, b, actor, usecase] })
    engine.connect(a.id, b.id, 'association')
    engine.connect(actor.id, usecase.id, 'association')
    expect(engine.getSnapshot().document.edges.map(({ kind }) => kind)).toEqual(['erParticipation', 'association'])
  })

  it('can start a blank drawing with a connector and reopen a partially attached line', () => {
    const engine = new EditorEngine(emptyDiagram())
    engine.addPendingRelation({ x: 30, y: 30 }, { x: 200, y: 30 }, 'erAuto')
    const line = engine.getSnapshot().selection[0]
    engine.addNode('erEntity', { x: 10, y: 20 })
    engine.updateEdge(line, { source: engine.getSnapshot().selection[0], sourcePoint: undefined })
    const doc = engine.getSnapshot().document
    expect(doc.diagramType).toBe('er')
    expect(decodeDocument(JSON.parse(JSON.stringify(doc))).edges).toEqual(doc.edges)
    expect(doc.edges[0].pendingRelation).toBe('erAuto')
    engine.undo()
    expect(engine.getSnapshot().document.edges[0].source).toBe('')
  })

  it('retains a typed n in the source and exported text and maps it to the many marker', () => {
    const a = makeNode('erTable', { x: 0, y: 0 })
    const b = makeNode('erTable', { x: 500, y: 0 })
    const engine = new EditorEngine({ ...emptyDiagram('er'), nodes: [a, b] })
    engine.connect(a.id, b.id, 'erAuto')
    const line = engine.getSnapshot().selection[0]
    engine.updateEdge(line, {
      sourceMultiplicity: '1',
      targetMultiplicity: parseErCardinality('n', 'erForeignKey'),
    })
    const doc = decodeDocument(JSON.parse(JSON.stringify(engine.getSnapshot().document)))
    expect(doc.edges[0]).toMatchObject({
      kind: 'erForeignKey',
      sourceMultiplicity: '1',
      targetMultiplicity: 'n',
    })
    const { svg } = renderSvg(doc)
    expect(svg).toContain('marker-end="url(#er-many)"')
    expect(svg).toContain('>n</tspan>')
    expect(erCrowMarker(parseErCardinality('0..n', 'erForeignKey'))).toBe('er-optional-many')
    expect(parseErCardinality(' ', 'erParticipation')).toBeUndefined()
    expect(() => parseErCardinality('invalid', 'erForeignKey')).toThrow('基数')
  })
})
