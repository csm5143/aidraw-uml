import { describe, expect, it } from 'vitest'
import {
  absolutePosition,
  attachmentPoint,
  isBoundaryAttachment,
  pathPoints,
  presetAnchor,
  minimumResizeSize,
  renderOrder,
  projectAttachment,
} from './geometry'
import { bankSample } from './samples'
import { clone, makeNode, validateDiagram } from './model'

describe('attachment geometry', () => {
  it('projects off-center points to the actual ellipse contour across sizes', () => {
    for (const [width, height] of [
      [48, 40],
      [142, 62],
      [900, 80],
    ]) {
      const node = { ...makeNode('usecase', { x: 0, y: 0 }), width, height }
      for (let angle = 0; angle < Math.PI * 2; angle += 0.17) {
        const fixed = projectAttachment(node, {
          x: width * (0.5 + Math.cos(angle)),
          y: height * (0.5 + Math.sin(angle)),
        })
        expect(isBoundaryAttachment(node, fixed)).toBe(true)
        if (fixed.mode === 'fixed') {
          expect(fixed.x).toBeGreaterThanOrEqual(0)
          expect(fixed.y).toBeLessThanOrEqual(1)
        }
      }
    }
  })
  it('provides finite deterministic attachment points for overlapping centers', () => {
    const doc = bankSample(),
      a = doc.nodes.find((n) => n.id === 'login')!,
      b = doc.nodes.find((n) => n.id === 'password')!
    Object.assign(b, { x: a.x, y: a.y, width: a.width, height: a.height })
    const points = pathPoints(doc, a.id, b.id, { mode: 'auto' }, { mode: 'auto' }, [])
    expect(points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true)
    expect(projectAttachment(a, { x: a.width / 2, y: a.height / 2 })).toEqual(presetAnchor('right'))
  })
  it('tracks fixed relative positions in world coordinates through nested boundaries', () => {
    const root = makeNode('boundary', { x: 100, y: 70 }),
      nested = makeNode('boundary', { x: 30, y: 60 }),
      child = makeNode('usecase', { x: 40, y: 80 })
    nested.parentId = root.id
    child.parentId = nested.id
    const nodes = [root, nested, child],
      pos = absolutePosition(child, nodes)
    expect(pos).toEqual({ x: 170, y: 210 })
    expect(attachmentPoint(child, presetAnchor('bottom'), { x: 0, y: 0 }, nodes)).toEqual({ x: 241, y: 272 })
  })
  it('rejects fixed points in the center and out of range without changing a valid document', () => {
    const doc = bankSample(),
      snapshot = clone(doc)
    doc.edges[0].targetAnchor = { mode: 'fixed', x: 0.5, y: 0.5 }
    expect(() => validateDiagram(doc)).toThrow('边界')
    doc.edges[0].targetAnchor = { mode: 'fixed', x: 1.2, y: 0.5 }
    expect(() => validateDiagram(doc)).toThrow()
    expect(() => validateDiagram(snapshot)).not.toThrow()
  })
})

describe('resize limits and center fallback', () => {
  it('keeps a previous attachment near the center instead of amplifying subpixel noise', () => {
    const node = makeNode('usecase', { x: 0, y: 0 }),
      previous = { mode: 'fixed' as const, x: 0, y: 0.5 }
    expect(projectAttachment(node, { x: node.width / 2 + 0.3, y: node.height / 2 - 0.4 }, previous)).toEqual(
      previous,
    )
  })
  it('computes container minimums from the actual direct contents', () => {
    const doc = bankSample(),
      node = doc.nodes.find((n) => n.id === 'bank-system')!
    expect(minimumResizeSize(node, doc.nodes)).toEqual({ width: 558, height: 768 })
    expect(minimumResizeSize(makeNode('actor', { x: 0, y: 0 }), [])).toEqual({ width: 54, height: 90 })
  })
})

describe('legacy nested draw order', () => {
  it('places outer boundaries behind inner boundaries without reordering stored nodes', () => {
    const outer = { ...makeNode('boundary', { x: 0, y: 0 }), id: 'outer' },
      inner = { ...makeNode('boundary', { x: 30, y: 60 }), id: 'inner', parentId: 'outer' },
      child = { ...makeNode('usecase', { x: 40, y: 80 }), id: 'child', parentId: 'inner' }
    const nodes = [child, inner, outer]
    expect(renderOrder(nodes).map((n) => n.id)).toEqual(['outer', 'inner', 'child'])
    expect(nodes.map((n) => n.id)).toEqual(['child', 'inner', 'outer'])
  })
})
