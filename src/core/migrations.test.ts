import { describe, expect, it } from 'vitest'
import bank from '../../tests/fixtures/bank-v1.json'
import campus from '../../tests/fixtures/campus-v1.json'
import { decodeDocument, FutureDocumentError } from './migrations'
import { clone, validateDiagram } from './model'
import { isBoundaryAttachment, pathPoints, presetAnchor, projectAttachment } from './geometry'

describe('document migration and fixed connections', () => {
  it('keeps original v1 input intact and preserves all business fields', () => {
    const original = clone(bank),
      next = decodeDocument(bank)
    expect(bank).toEqual(original)
    expect(next.schemaVersion).toBe(2)
    expect(next.nodes).toEqual(bank.nodes)
    expect(next.edges.map(({ sourceAnchor: _s, targetAnchor: _t, ...edge }) => edge)).toEqual(
      bank.edges.map(({ sourceAnchor: _s, targetAnchor: _t, ...edge }) => edge),
    )
    expect(decodeDocument(JSON.parse(JSON.stringify(next)))).toEqual(next)
  })
  it('migrates all four legacy connection directions without layout changes', () => {
    const old = clone(campus)
    for (const direction of ['left', 'right', 'top', 'bottom']) {
      old.edges[0].sourceAnchor = direction
      old.edges[0].targetAnchor = direction
      const migrated = decodeDocument(old)
      expect(migrated.edges[0].sourceAnchor).toEqual(presetAnchor(direction))
      expect(migrated.edges[0].targetAnchor).toEqual(presetAnchor(direction))
    }
  })
  it('strictly rejects bad legacy input, unknown fields, future versions and invalid fixed coordinates', () => {
    const invalid = clone(bank)
    invalid.edges[0].sourceAnchor = 'unknown'
    expect(() => decodeDocument(invalid)).toThrow()
    expect(() => decodeDocument({ ...bank, script: 'bad' })).toThrow()
    expect(() => decodeDocument({ ...bank, schemaVersion: 100 })).toThrow(FutureDocumentError)
    const next = decodeDocument(bank)
    next.edges[0].targetAnchor = { mode: 'fixed', x: 0.5, y: 0.5 }
    expect(() => validateDiagram(next)).toThrow('边界')
    next.edges[0].targetAnchor = { mode: 'fixed', x: NaN, y: 1 }
    expect(() => validateDiagram(next)).toThrow()
  })
  it('projects arbitrary positions onto ellipse and actor boundary including center fallback', () => {
    const doc = decodeDocument(bank),
      node = doc.nodes.find((n) => n.id === 'login')!
    for (const point of [
      { x: 1, y: 1 },
      { x: 100, y: 20 },
      { x: 71, y: 31 },
      { x: -100, y: 200 },
    ]) {
      const anchor = projectAttachment(node, point)
      expect(isBoundaryAttachment(node, anchor)).toBe(true)
      if (anchor.mode === 'fixed') {
        expect(Number.isFinite(anchor.x)).toBe(true)
        expect(anchor.x).toBeGreaterThanOrEqual(0)
        expect(anchor.y).toBeLessThanOrEqual(1)
      }
    }
    const actor = doc.nodes.find((n) => n.kind === 'actor')!
    expect(isBoundaryAttachment(actor, projectAttachment(actor, { x: 10, y: 20 }))).toBe(true)
  })
  it('preserves fixed normalized geometry through resize and handles coincident centers', () => {
    const doc = decodeDocument(bank),
      e = doc.edges.find((edge) => edge.id === 'login-password')!
    const a = doc.nodes.find((n) => n.id === e.source)!,
      b = doc.nodes.find((n) => n.id === e.target)!
    e.sourceAnchor = presetAnchor('bottom')
    a.width = 200
    a.height = 80
    const p = pathPoints(doc, e.source, e.target, e.sourceAnchor, e.targetAnchor, [])[0]
    expect(p).toEqual({ x: 380, y: 235 })
    b.x = a.x
    b.y = a.y
    b.width = a.width
    b.height = a.height
    expect(
      pathPoints(doc, e.source, e.target, { mode: 'auto' }, { mode: 'auto' }, []).every(
        (p) => Number.isFinite(p.x) && Number.isFinite(p.y),
      ),
    ).toBe(true)
  })
})
