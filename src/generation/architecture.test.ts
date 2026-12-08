import { expect, it, vi } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import { crossesNode } from '../core/checks'
import { fitsContainer } from '../core/containment'
import { renderSvg } from '../export/export'
import { thesisFigureFontWarning } from '../export/paper-export'
import { decodeDocument } from '../core/migrations'
import { compileAiDraft } from './ai-draft'
import { wantsCollection } from './ai-collection'
import { measureAiRoutes, routePoints } from './ai-route-checks'
import { validateArchitecture } from './architecture'

const fixture = {
  specVersion: 1,
  diagramType: 'architecture',
  title: '阅读角系统架构图',
  layers: [
    {
      id: 'ui',
      name: '表示层',
      items: [{ name: '读者端', detail: '检索和查看借阅记录' }, { name: '管理端' }],
    },
    {
      id: 'api',
      name: '业务服务层',
      items: [{ name: '图书目录服务' }, { name: '借阅服务', detail: '登记借阅、归还及校验借阅权限' }],
    },
    { id: 'data', name: '数据存储层', items: [{ name: '借阅数据库' }] },
    { id: 'external', name: '外部服务', items: [{ name: '统一身份服务' }] },
  ],
  links: [
    { source: 'ui', target: 'api', label: '业务请求' },
    { source: 'api', target: 'data', label: '读写借阅数据' },
    { source: 'api', target: 'external', label: '校验身份' },
  ],
} as const

it('compiles grouped layers, editable cards and separate vertical and side paths', () => {
  const { document, warnings } = compileAiDraft('architecture', fixture)
  const layers = document.nodes.filter(({ kind }) => kind === 'architectureLayer')
  expect(layers.map(({ label }) => label)).toEqual(fixture.layers.map(({ name }) => name))
  expect(new Set(layers.map(({ width }) => width)).size).toBe(1)
  expect(layers.slice(1).every((layer, i) => layer.y > layers[i].y + layers[i].height)).toBe(true)
  const cards = document.nodes.filter(({ kind }) => kind === 'architectureBox')
  expect(cards.length).toBe(fixture.layers.reduce((sum, { items }) => sum + items.length, 0))
  for (const card of cards)
    expect(fitsContainer(card, layers.find(({ id }) => id === card.parentId)!)).toBe(true)
  const [normal, , skip] = document.edges.map((edge) => routePoints(document, edge))
  expect(normal).toHaveLength(2)
  expect(normal[0].x).toBe(normal[1].x)
  expect(skip).toHaveLength(4)
  expect(skip[1].x).toBeGreaterThan(layers[0].width)
  expect(skip[2].x).toBe(skip[1].x)
  expect(document.edges.every((edge) => edge.lineStyle?.end === 'open' && !crossesNode(document, edge))).toBe(
    true,
  )
  expect(warnings).toEqual([])
  expect(thesisFigureFontWarning(document)).toBeUndefined()
  expect(measureAiRoutes(document).crossings).toBe(0)
  const { svg, layout } = renderSvg(document, {}, { collectLayout: true })
  expect(layout?.texts.some(({ text }) => text === '校验身份')).toBe(true)
  expect(svg).toContain('marker-end="url(#free-open)"')
  expect(svg).not.toContain('stroke-dasharray')
  expect(decodeDocument(document)).toEqual(document)
})

it('rejects dangling and duplicate layer links', () => {
  expect(() => validateArchitecture({ ...fixture, links: [{ source: 'ui', target: 'other' }] })).toThrow()
  expect(() => validateArchitecture({ ...fixture, links: [fixture.links[0], fixture.links[0]] })).toThrow()
})

it('links a service card directly to its own database card', () => {
  const layers = [
    { id: 'svc', name: '业务服务', items: [{ id: 'order', name: '订单服务' }] },
    { id: 'data', name: '存储', items: [{ id: 'orders', name: '订单数据库' }] },
  ]
  const spec = { ...fixture, layers, links: [], itemLinks: [{ source: 'order', target: 'orders' }] }
  const { document } = compileAiDraft('architecture', spec)
  const [service, database] = document.nodes.filter(({ kind }) => kind === 'architectureBox')
  expect(document.edges).toHaveLength(1)
  expect(document.edges[0]).toMatchObject({ source: service.id, target: database.id })
  expect(() => validateArchitecture({ ...spec, itemLinks: [{ source: 'svc', target: 'orders' }] })).toThrow()
})

it('routes architecture generation, collection planning and UML components separately', async () => {
  const { title, layers, links } = fixture
  const plan = {
    action: 'planCollection',
    title: '阅读角',
    facts: '读者端访问借阅服务。',
    tasks: [
      { kind: 'architecture', title, requirements: '分层展示读者端、借阅服务和存储。' },
      { kind: 'component', title: '借阅组件图', requirements: '借阅服务组件。' },
    ],
  }
  const provider = vi.fn<typeof fetch>(async (_url, init) => {
    const { messages } = JSON.parse(String(init?.body))
    const system = messages[0].content
    if (system.includes('"planCollection"')) {
      expect(system).toContain('分层架构图用 architecture')
      return Response.json({ choices: [{ message: { content: JSON.stringify(plan) } }] })
    }
    const spec = system.includes('跨过中间层')
      ? { title, layers, links }
      : { title: '借阅组件图', nodes: [{ id: 'a', kind: 'component', name: '借阅服务' }], relations: [] }
    return Response.json({ choices: [{ message: { content: JSON.stringify(spec) } }] })
  })
  const request = { mode: 'chat', prompt: '', history: [], attachments: [] }
  const send = (prompt: string, collectionMode?: string) =>
    generateWithAi(
      { ...request, prompt, ...(collectionMode && { collectionMode }) },
      { baseUrl: 'https://example.test/v1', model: 'test', apiKey: 'test' },
      new AbortController().signal,
      provider,
    )
  expect(await send('绘制阅读角系统总体架构图。')).toMatchObject({
    action: 'generate',
    diagramType: 'architecture',
    spec: fixture,
  })
  expect(await send('绘制一整套图，只要系统架构图和组件图。', 'plan')).toMatchObject(plan)
  expect(await send('画「阅读角系统架构图」。', 'architecture')).toMatchObject({
    action: 'generate',
    diagramType: 'architecture',
  })
  expect(await send('绘制借阅组件图。')).toMatchObject({ action: 'generate', diagramType: 'component' })
  expect(wantsCollection('画系统架构图和功能结构图。')).toBe(true)
})
