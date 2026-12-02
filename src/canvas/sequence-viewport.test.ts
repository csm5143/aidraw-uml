import { describe, expect, it } from 'vitest'
import { emptyDiagram, makeNode } from '../core/model'
import { sequenceFrameReveal } from './sequence-viewport'

const viewport = { x: 0, y: 0, width: 800, height: 600 }

function editFrame(bounds: Parameters<typeof makeNode>[1] & { width: number; height: number }) {
  const before = emptyDiagram('sequence')
  const frame = { ...makeNode('fragment', { x: 100, y: 100 }), width: 600, height: 300 }
  before.nodes = [frame]
  return { before, after: { ...before, nodes: [{ ...frame, ...bounds }] } }
}

describe('revealing sequence frames after an edit', () => {
  it('keeps the view when the edited frame still fits or was already cropped', () => {
    const { before, after } = editFrame({ x: 70, y: 100, width: 730, height: 340 })
    expect(sequenceFrameReveal(before, after, viewport, 1, 0.2)).toBeUndefined()
    const closeUp = { ...viewport, x: 180, width: 500 }
    expect(sequenceFrameReveal(before, after, closeUp, 1.6, 0.2)).toBeUndefined()
  })

  it('pans by the smallest distance needed at the current zoom when the frame can fit', () => {
    const { before, after } = editFrame({ x: -40, y: 100, width: 700, height: 340 })
    expect(sequenceFrameReveal(before, after, viewport, 1, 0.2)).toEqual({ x: 348, y: 300, zoom: 1 })
  })

  it('zooms out just enough to fit the wider frame and ignores changes off screen', () => {
    const { before, after } = editFrame({ x: -180, y: 100, width: 980, height: 340 })
    const other = makeNode('fragment', { x: 0, y: 900 })
    before.nodes.push(other)
    after.nodes.push({ ...other, x: -800, width: 2400 })
    const view = sequenceFrameReveal(before, after, viewport, 1, 0.2)!
    expect(view.zoom).toBeCloseTo(776 / 980)
    expect(view.x).toBeCloseTo(310)
    expect(view.y).toBe(300)
  })
})
