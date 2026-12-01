import { describe, it, expect } from 'vitest'
import { contourPoint, portPoint } from './contours'
import { attachmentPoint, presetAnchor } from './geometry'
import { makeNode, clone, validateDiagram } from './model'
import { campusSample } from './samples'

describe('attachments use visible strokes instead of selection envelopes', () => {
  it('places actor side ports on hands, top on head, bottom near a foot', () => {
    const n = makeNode('actor', { x: 0, y: 0 })
    expect(portPoint(n, 'right')).toEqual({ x: 57, y: 42 })
    expect(portPoint(n, 'left')).toEqual({ x: 13, y: 42 })
    expect(portPoint(n, 'top')).toEqual({ x: 35, y: 4 })
    const bottom = portPoint(n, 'bottom')
    expect(Math.hypot(bottom.x - 15, bottom.y - 72)).toBeLessThan(2)
  })
  it('keeps large, narrow and tall actor anchors on an actual body segment or head', () => {
    for (const [width, height] of [
      [54, 90],
      [70, 100],
      [320, 150],
      [900, 900],
    ])
      for (const a of [
        { x: 0, y: 0.25 },
        { x: 1, y: 0.75 },
        { x: 0.25, y: 0 },
        { x: 0.75, y: 1 },
        { x: 0, y: 0.5 },
        { x: 1, y: 0.5 },
      ]) {
        const n = { ...makeNode('actor', { x: 0, y: 0 }), width, height },
          p = contourPoint(n, a)
        const segmentDistance = (ax: number, ay: number, bx: number, by: number) => {
          const dx = bx - ax,
            dy = by - ay,
            t = Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / (dx * dx + dy * dy)))
          return Math.hypot(p.x - ax - t * dx, p.y - ay - t * dy)
        }
        const distance = Math.min(
          Math.abs(Math.hypot(p.x - width / 2, p.y - 13) - 9),
          segmentDistance(width / 2, 22, width / 2, height * 0.59),
          segmentDistance(width / 2 - 22, height * 0.42, width / 2 + 22, height * 0.42),
          segmentDistance(width / 2, height * 0.59, width / 2 - 20, height - 28),
          segmentDistance(width / 2, height * 0.59, width / 2 + 20, height - 28),
        )
        expect(distance).toBeLessThan(1e-8)
      }
  })
  it('resolves all rounded corners to the drawn arc', () => {
    for (const kind of ['action', 'state', 'fork', 'join'] as const)
      for (const [width, height] of [
        [160, 64],
        [64, 160],
        [500, 24],
      ])
        for (const [x, y] of [
          [0, 0],
          [0, 1],
          [1, 0],
          [1, 1],
        ]) {
          const n = { ...makeNode(kind, { x: 0, y: 0 }), width, height },
            p = contourPoint(n, { x, y }),
            r = Math.min(kind === 'action' ? 16 : kind === 'state' ? 12 : 2, width / 2, height / 2),
            cx = x ? r : width - r,
            cy = y ? r : height - r
          expect(Math.hypot(p.x - (x ? width - r : r), p.y - (y ? height - r : r))).toBeCloseTo(r, 7)
          expect(Number.isFinite(cx + cy + p.x + p.y)).toBe(true)
        }
  })
  it('accounts for the one-unit outer-ring inset of activity and state symbols', () => {
    for (const kind of ['initial', 'activityFinal', 'flowFinal', 'stateInitial', 'stateFinal'] as const) {
      const n = { ...makeNode(kind, { x: 0, y: 0 }), width: 80, height: 40 },
        p = contourPoint(n, { x: 1, y: 0.5 })
      expect(p).toEqual({ x: 79, y: 20 })
      expect(contourPoint(n, { x: 0.5, y: 0 })).toEqual({ x: 40, y: 1 })
    }
  })
  it('keeps sequence creation ports on distinct legal points of the lifeline', () => {
    const n = makeNode('lifeline', { x: 0, y: 0 }),
      ports = ['top', 'right', 'left', 'bottom'].map((s) => portPoint(n, s))
    expect(new Set(ports.map((p) => p.y)).size).toBe(4)
    expect(ports.every((p) => p.x === 70 && p.y >= 60 && p.y <= 580)).toBe(true)
  })
  it('renders old actor anchors correctly without migrating anchors, paths or document data', () => {
    const d = campusSample(),
      old = clone(d),
      actor = d.nodes[1],
      p = attachmentPoint(actor, presetAnchor('right'), { x: 900, y: 300 }, d.nodes)
    expect(p).toEqual({ x: actor.x + actor.width / 2 + 22, y: actor.y + actor.height * 0.42 })
    expect(validateDiagram(d)).toEqual(old)
  })
})
