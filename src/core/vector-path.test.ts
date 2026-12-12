import { describe, expect, it } from 'vitest'
import { renderSvg } from '../export/export'
import { EditorEngine } from './editor'
import { decodeDocument } from './migrations'
import { emptyDiagram, makeEdge, makeNode, validateDiagram } from './model'
import { vectorPathSchema } from './vector-path'

function makePath(d: string, fill: string) {
  const node = makeNode('vectorPath', { x: 20, y: 30 })
  return {
    ...node,
    width: 18,
    height: 4,
    style: { ...node.style, fill, stroke: '#122343' },
    vectorPath: vectorPathSchema.parse({
      d,
      width: 18,
      height: 4,
      transform: [1, 0, 0, 1, 0, 0],
      strokeWidth: 2.5,
      lineJoin: 'round',
      fillRule: 'evenodd',
    }),
  }
}

describe('native vector paths', () => {
  it('round-trips small paths and maintains their paint order after recoloring and undo', () => {
    const back = makePath('M0 2 C4 0 12 4 18 2 Z', '#6699cc')
    const front = makePath('M1 2 Q4 5 9 2 Z', '#ffbc93')
    const base = { ...emptyDiagram('free'), nodes: [back, front] }
    const engine = new EditorEngine(decodeDocument(JSON.parse(JSON.stringify(base))))
    engine.updateNode(front.id, { style: { ...front.style, fill: '#dd2255' } })
    const edited = engine.getSnapshot().document
    expect(edited.nodes[0]).toEqual(back)
    const { svg } = renderSvg(edited)
    expect(svg.indexOf(back.id)).toBeLessThan(svg.indexOf(front.id))
    expect(svg).toContain('d="M0 2 C4 0 12 4 18 2 Z"')
    expect(svg).toContain('d="M1 2 Q4 5 9 2 Z"')
    expect(svg).toContain('fill="#dd2255"')
    expect(svg).toContain('stroke="#122343"')
    expect(svg).toContain('stroke-width="2.5"')
    expect(svg).toContain('fill-rule="evenodd"')
    engine.undo()
    expect(engine.getSnapshot().document.nodes).toEqual(base.nodes)
  })

  it('rejects paths on structured diagrams, edge endpoints, and non-path data', () => {
    const path = makePath('M0 0 L4 4 Z', '#112233')
    expect(() => validateDiagram({ ...emptyDiagram('class'), nodes: [path] })).toThrow()
    const shape = makeNode('rectangle', { x: 120, y: 30 })
    expect(() =>
      validateDiagram({
        ...emptyDiagram('free'),
        nodes: [path, shape],
        edges: [makeEdge(path.id, shape.id, 'freeLine')],
      }),
    ).toThrow('连线端点')
    expect(vectorPathSchema.safeParse({ ...path.vectorPath, d: 'M0 0 <image />' }).success).toBe(false)
  })
})
