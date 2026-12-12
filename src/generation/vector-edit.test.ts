import { expect, it } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import { EditorEngine } from '../core/editor'
import { emptyDiagram, makeNode } from '../core/model'
import { vectorPathSchema } from '../core/vector-path'
import { applyLocalEdit } from './ai-local-edit'
import {
  consistentRegions,
  readVectorFill,
  rgb,
  sourcePalette,
  vectorCandidate,
  wantsVectorFill,
  type VectorView,
} from './vector-edit'

const prompt = '把蓝色头发改成粉色，其他地方保持不变。'
const png = 'iVBORw0KGgoAAA=='
const view: VectorView = {
  image: png,
  sheet: png,
  areas: [
    { color: '#556ea9', box: [10, 5, 90, 70] },
    { color: '#49558a', box: [5, 48, 20, 64] },
    { color: '#485589', box: [80, 50, 95, 65] },
  ],
}
const operation = { type: 'vectorFill', subject: '头发', regions: [1], color: '#ffb6c1' }

it('honors a single explicit destination even when the model repeats the source color', () => {
  const reply = [{ ...operation, color: '#5269a5' }]
  expect(readVectorFill(reply, 1, prompt)).toEqual(operation)
  expect(readVectorFill(reply, 1, '将蓝色换为 #D44A88，其他不变').color).toBe('#d44a88')
  expect(readVectorFill(reply, 1, '把粉色改为绿色').color).toBe('#43ae65')
  expect(readVectorFill(reply, 1, '把粉色头发改成带灰的蓝色')).toEqual(reply[0])
  expect(readVectorFill(reply, 1, '把头发改成粉色，眼睛改为蓝色')).toEqual(reply[0])
})

it('identifies recoloring and keeps neutral highlights and dark ink out of the requested palette', () => {
  expect(wantsVectorFill(prompt)).toBe(true)
  expect(wantsVectorFill('把头发改成粉色，其他不要改')).toBe(true)
  expect(wantsVectorFill('修改角色名称')).toBe(false)
  expect(wantsVectorFill('只分析，不要改成粉色')).toBe(false)
  expect(wantsVectorFill('把标题改成借阅系统')).toBe(false)
  const matches = sourcePalette(prompt)!
  expect(matches(rgb('#556ea9'))).toBe(true)
  expect(matches(rgb('#fdfcff'))).toBe(false)
  expect(matches(rgb('#1b2854'))).toBe(false)
  expect(matches(rgb('#fae7e4'))).toBe(false)
})

it('narrows a conflicting symmetric assignment unless the request specifies one side', () => {
  expect(consistentRegions(view, [1, 2], prompt)).toEqual([1])
  expect(consistentRegions(view, [2], '把左耳换成粉色')).toEqual([2])
  expect(consistentRegions(view, [2, 3], prompt)).toEqual([2, 3])
})

it('changes only mapped fills, preserves shading and undoes the whole preview in one step', () => {
  const nodes = ['#556ea9', '#85a2d5', '#556ea9'].map((fill, i) => {
    const node = makeNode('vectorPath', { x: i * 40, y: 0 })
    return {
      ...node,
      style: { ...node.style, fill },
      vectorPath: vectorPathSchema.parse({
        d: 'M0 0Q2 8 20 10Z',
        width: 20,
        height: 10,
        transform: [1, 0, 0, 1, 0, 0],
        strokeWidth: 2,
        fillOpacity: 0.8,
      }),
    }
  })
  const engine = new EditorEngine({ ...emptyDiagram('free'), nodes })
  const doc = engine.getSnapshot().document
  const map = { view, regions: [{ ids: [nodes[0].id, nodes[1].id], color: nodes[0].style.fill }] }
  const result = vectorCandidate(doc, map, [operation])
  expect(result.changes).toHaveLength(2)
  expect(result.document.nodes[0]).toEqual({ ...nodes[0], style: { ...nodes[0].style, fill: '#ffb6c1' } })
  expect(rgb(result.document.nodes[1].style.fill)[1]).toBeGreaterThan(182)
  expect(result.document.nodes[2]).toEqual(nodes[2])
  expect(() => vectorCandidate(doc, map, [{ ...operation, regions: [2] }])).toThrow()
  expect(() => vectorCandidate(doc, map, [{ ...operation, regions: [1, 1] }])).toThrow()
  expect(() => vectorCandidate(doc, map, [{ ...operation, color: 'url(x)' }])).toThrow()
  applyLocalEdit(engine, doc, result)
  expect(() => applyLocalEdit(engine, doc, result)).toThrow('已更新')
  engine.undo()
  expect(engine.getSnapshot().document.nodes).toEqual(nodes)
})

it('uses only two rendered views and bounded region numbers for a vision edit', async () => {
  let calls = 0
  const output = await generateWithAi(
    { mode: 'chat', prompt, history: [], attachments: [], vectorView: view },
    { baseUrl: 'https://model.example', apiKey: 'test', model: 'test' },
    new AbortController().signal,
    async (_url, options) => {
      calls++
      const { messages } = JSON.parse(String(options?.body))
      expect(messages[1].content.map((item: { type: string }) => item.type)).toEqual([
        'text',
        'image_url',
        'image_url',
      ])
      expect(JSON.stringify(messages)).not.toContain('vectorPath')
      return Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                subject: '头发',
                color: '#5269a5',
                parts: [
                  [1, '刘海', true],
                  [2, '耳朵', true],
                  [3, '耳朵', false],
                ],
              }),
            },
          },
        ],
      })
    },
  )
  expect(calls).toBe(1)
  expect(output).toEqual({ action: 'edit', operations: [operation] })
})
