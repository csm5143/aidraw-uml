import { z } from 'zod'
import { crossesNode } from '../core/checks'
import { canConnectDfd, defaultDfdNotation, dfdContextSchema, dfdLevelSchema, dfdNotationSchema, dfdNumberPattern, inspectDfd, isParallelDfdStore, requestedDfdNotation, type DfdContext } from '../core/dfd'
import { clone, emptyDiagram, makeEdge, makeNode, newId, validateDiagram, type Diagram, type DiagramNode } from '../core/model'
import { dfdCaptionConflicts, routeOrthogonal } from '../core/orthogonal-layout'
import { wrapLabel } from '../core/text'
import type { Candidate } from './compile'
import { measureAiRoutes } from './ai-route-checks'
import { DraftValidationError, schemaDiagnostics, type AiDiagnostic } from './ai-diagnostic'

export const DFD_LIMITS = { nodes: 30, flows: 60 }
const name = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[^\r\n]+$/u)
const id = z.string().trim().min(1).max(100)
export const dfdDraftNodeSchema = z.object({
  id,
  kind: z.enum(['external', 'process', 'store']),
  name,
  number: z.string().trim().max(16).regex(dfdNumberPattern).optional(),
}).strict()
export const dfdDraftFlowSchema = z.object({ source: id, target: id, name }).strict()
const schema = z
  .object({
    specVersion: z.literal(1).default(1),
    diagramType: z.literal('dfd').default('dfd'),
    title: name,
    level: dfdLevelSchema,
    notation: dfdNotationSchema.optional(),
    context: dfdContextSchema.optional(),
    nodes: z.array(dfdDraftNodeSchema).min(2).max(DFD_LIMITS.nodes),
    flows: z
      .array(dfdDraftFlowSchema)
      .min(1)
      .max(DFD_LIMITS.flows),
    assumptions: z.array(z.string().trim().min(1).max(300)).max(12).default([]),
  })
  .strict()
const kinds = { external: 'dfdExternal', process: 'dfdProcess', store: 'dfdStore' } as const

export function validateDfdDraft(input: unknown) {
  const result = schema.safeParse(input)
  if (!result.success) throw new DraftValidationError(schemaDiagnostics(input, result.error.issues, '数据流图'))
  const spec = result.data
  const nodes = new Map(spec.nodes.map((node) => [node.id, node]))
  if (nodes.size !== spec.nodes.length) {
    const index = spec.nodes.findIndex((node, i) => spec.nodes.findIndex(({ id }) => node.id === id) !== i)
    throw new DraftValidationError([{ code: 'dfd.duplicate-id', path: ['nodes', index, 'id'],
      message: '数据流图图元 ID 重复。', expected: '唯一图元 ID', actual: spec.nodes[index].id }])
  }
  const issues: AiDiagnostic[] = []
  const names = new Set<string>(),
    numbers = new Set<string>(),
    flows = new Set<string>()
  for (const [index, node] of spec.nodes.entries()) {
    const key = JSON.stringify([node.kind, node.name.normalize('NFKC').toLowerCase()])
    if (names.has(key)) issues.push({ code: 'dfd.duplicate-name', path: ['nodes', index, 'name'],
      message: `有同类图元重复命名「${node.name}」。`, expected: '唯一名称', actual: node.name, relatedIds: [node.id] })
    names.add(key)
    if (!node.number) continue
    if (node.kind === 'external') issues.push({ code: 'dfd.external-number', path: ['nodes', index, 'number'],
      message: '外部实体不使用处理或存储编号。', expected: '省略编号', actual: node.number, relatedIds: [node.id], repair: 'remove' })
    const number = JSON.stringify([node.kind, node.number.toUpperCase()])
    if (numbers.has(number)) issues.push({ code: 'dfd.duplicate-number', path: ['nodes', index, 'number'],
      message: `「${node.number}」的编号重复。`, expected: '唯一编号', actual: node.number, relatedIds: [node.id] })
    numbers.add(number)
  }
  for (const [index, flow] of spec.flows.entries()) {
    const source = nodes.get(flow.source),
      target = nodes.get(flow.target)
    if (!source || !target) {
      for (const field of ['source', 'target'] as const)
        if (!nodes.has(flow[field])) issues.push({ code: 'dfd.unknown-endpoint', path: ['flows', index, field],
          message: `数据流「${flow.name}」引用了不存在的端点。`, expected: '已定义的图元 ID', actual: flow[field],
          relatedIds: [flow.source, flow.target], repair: 'set' })
      continue
    }
    if (!canConnectDfd(kinds[source.kind], kinds[target.kind], source === target))
      issues.push({ code: 'dfd.invalid-direction', path: ['flows', index], relatedIds: [flow.source, flow.target],
        message: `「${flow.name}」需要经过处理，且不能连接同一个处理自身。`, expected: '经过处理的两个不同端点',
        actual: `${source.kind} → ${target.kind}` })
    const key = JSON.stringify([flow.source, flow.target, flow.name.normalize('NFKC').toLowerCase()])
    if (flows.has(key)) issues.push({ code: 'dfd.duplicate-flow', path: ['flows', index], relatedIds: [flow.source, flow.target],
      message: `同一方向的数据流「${flow.name}」重复。`, expected: '同一方向的同名数据流只出现一次' })
    flows.add(key)
  }
  if (issues.length) throw new DraftValidationError(issues)
  return spec
}

function prepareDfd(spec: ReturnType<typeof validateDfdDraft>, context?: DfdContext) {
  const doc = emptyDiagram('dfd')
  doc.title = spec.title
  doc.dfdLevel = spec.level
  if (spec.level === 'subprocess' && !context?.parentNumber) throw new DraftValidationError([{
    code: 'dfd.parent-required', path: ['level'], message: '请指定要分解的父加工。',
    expected: '有明确父加工的子图', actual: spec.level,
  }])
  if (context) {
    const level = context.parentNumber ? 'subprocess' : 'level1'
    if (spec.level !== level) throw new DraftValidationError([{ code: 'dfd.level-mismatch', path: ['level'],
      message: `请使用 level=${level} 生成分解图。`, expected: level, actual: spec.level }])
    doc.dfdContext = context
  }
  const notation = spec.notation ?? context?.notation ?? defaultDfdNotation
  const sharedStores = new Map(context?.flows.flatMap(({ entity, peerKind, peerNumber }) =>
    peerKind === 'store' && peerNumber ? [[entity, peerNumber] as const] : []) ?? [])
  const nodes = spec.nodes.map((node) => {
    const inherited = node.kind === 'store' ? sharedStores.get(node.name) : undefined
    return inherited ? { ...node, number: inherited } : node
  })
  const used = new Set(
    nodes.flatMap(({ kind, number }) => (number ? [`${kind}/${number.toUpperCase()}`] : [])),
  )
  const next = { process: 1, store: 1 }
  const byId = new Map(
    nodes.map(({ id, kind, name, number }) => {
      const node = makeNode(kinds[kind], { x: 0, y: 0 }, notation)
      node.label = name
      if (kind === 'external' && context?.flows.some(({ entity, peerKind }) => peerKind === 'process' && entity.normalize('NFKC').trim() === name.normalize('NFKC').trim()))
        node.dfdBoundaryProcess = true
      if (kind !== 'external') {
        const prefix = kind === 'store' ? 'D' : context?.parentNumber ? context.parentNumber + '.' : ''
        if (!number && spec.level === 'context') number = '0'
        while (!number) {
          const candidate = prefix + next[kind]++
          if (!used.has(kind + '/' + candidate)) number = candidate
        }
        node.dfdNumber = number
      }
      const font = node.style.fontSize
      if (kind === 'process' && notation === 'yourdon') {
        const size = Math.max(node.width, Math.ceil(Math.sqrt(name.length) * font * 1.72))
        node.width = node.height = size
      } else {
        const lines = wrapLabel(
          isParallelDfdStore(node) ? `${number}　${name}` : name,
          node.width - (kind === 'store' && !isParallelDfdStore(node) ? 66 : 24),
          font,
        ).length
        node.height = Math.max(node.height, lines * font * 1.4 + (kind === 'process' ? 52 : 24))
      }
      return [id, node] as const
    }),
  )
  doc.nodes = [...byId.values()]
  doc.edges = spec.flows.map(({ source, target, name }) => ({
    ...makeEdge(byId.get(source)!.id, byId.get(target)!.id, 'dfdFlow'),
    label: name,
  }))
  const issues = inspectDfd(doc)
  if (issues.length) throw new DraftValidationError(issues.map(({ code, id, message }) => {
    const node = doc.nodes.findIndex((node) => node.id === id)
    const flow = doc.edges.findIndex((edge) => edge.id === id)
    return {
      code: code ?? 'dfd.structure', message,
      path: flow >= 0 ? ['flows', flow, ...(code === 'dfd.control-flow' ? ['name'] : [])] :
        node >= 0 ? ['nodes', node, ...(code === 'dfd.invalid-number' ? ['number'] : [])] : ['level'],
      relatedIds: node >= 0 ? [spec.nodes[node].id] : flow >= 0 ? [spec.flows[flow].source, spec.flows[flow].target] : undefined,
      ...(code === 'dfd.control-flow' && { expected: '实际传递的数据名称', actual: spec.flows[flow].name, repair: 'set' as const }),
      ...(code === 'dfd.invalid-number' && { expected: '符合当前层级的编号', actual: doc.nodes[node].dfdNumber, repair: 'set' as const }),
    }
  }))
  return doc
}

export function assertDfdDraft(input: unknown, context?: DfdContext, prompt = '') {
  const modelDraft = input && typeof input === 'object' && !Array.isArray(input) ? { ...input } as Record<string, unknown> : undefined
  if (modelDraft)
    for (const key of ['context', 'dfdContextReference', 'parentNumber', 'parentDiagramId', 'parentProcessId'])
      delete modelDraft[key]
  const spec = validateDfdDraft(modelDraft ?? input)
  const notation = requestedDfdNotation(prompt)
  if (notation) spec.notation = notation
  const numbered = /\b([PD]\d+(?:\.\d+)*)\s*[「“]([^」”\n]+)[」”]/giu
  for (const [, number, label] of prompt.matchAll(numbered)) {
    if (number.length > 16) continue
    const kind = /^D/iu.test(number) ? 'store' : 'process'
    const node = spec.nodes.find((node) => node.kind === kind && node.name === label.trim())
    if (node) node.number = number.toUpperCase()
  }
  checkListedDfdFlows(spec, prompt)
  prepareDfd(spec, context)
  return { ...spec, context }
}

export function listedDfdFlowLines(prompt: string) {
  return [...prompt.matchAll(/^[ \t]*(?:[-*][ \t]+|\d+[.、)][ \t]*)?([^\r\n→:：]{1,100}?)\s*(?:→|->)[ \t]*([^\r\n→:：]{1,100})[:：]([^\r\n]{1,100})$/gmu)]
}

function checkListedDfdFlows(spec: ReturnType<typeof validateDfdDraft>, prompt: string) {
  const clean = (s: string) => s.trim().replace(/^[「“]|[」”]$/gu, '').normalize('NFKC').trim()
  const listed = listedDfdFlowLines(prompt)
  if (!listed.length) return
  const names = new Map(spec.nodes.map(({ id, name }) => [id, name]))
  const numbered = new Map(spec.nodes.filter(({ number }) => number).map(({ number, name }) => [number!, name]))
  const expected = new Set(listed.map(([, from, to, label]) => {
    const ends = [clean(from), clean(to)].map((endpoint) => clean(numbered.get(endpoint) ?? endpoint))
    return JSON.stringify([...ends, clean(label)])
  }))
  const actual = new Set(spec.flows.map(({ source, target, name }) =>
    JSON.stringify([clean(names.get(source)!), clean(names.get(target)!), clean(name)]),
  ))
  const missing = [...expected].filter((flow) => !actual.has(flow))
  const exact = /(?:仅|只)(?:绘制|保留|画)\s*(?:以下|下列)数据流/u.test(prompt)
  const extra = exact ? [...actual].filter((flow) => !expected.has(flow)) : []
  if (!missing.length && !extra.length) return
  const describe = (flows: string[]) => flows.slice(0, 4).map((value) => {
    const [source, target, name] = JSON.parse(value) as string[]
    return `${source} → ${target}（${name}）`
  }).join('、')
  throw new DraftValidationError([{
    code: 'dfd.ledger-mismatch', path: ['flows'],
    message: `数据流与用户逐条列出的清单不一致。${missing.length ? `缺少 ${describe(missing)}。` : ''}${extra.length ? `多出 ${describe(extra)}。` : ''}`,
    expected: '按需求清单保留端点、方向和名称', actual: `缺少 ${missing.length} 条，多出 ${extra.length} 条`,
  }])
}

function layoutDfd(doc: Diagram, columns: number, sideStores = false, splitEntities = false, spacious = false, laneGap?: number) {
  const processes = doc.nodes.filter(({ kind }) => kind === 'dfdProcess')
  const stores = doc.nodes.filter(({ kind }) => kind === 'dfdStore')
  processes.sort((a, b) => a.dfdNumber!.localeCompare(b.dfdNumber!, undefined, { numeric: true }))
  const external = doc.nodes.filter(({ kind }) => kind === 'dfdExternal')
  if (spacious) {
    for (const node of external) {
      const count = doc.edges.filter(({ source, target }) => source === node.id || target === node.id).length
      if (count >= 5) node.height = Math.max(node.height, Math.min(144, 24 + count * 13))
    }
  }
  const columnStep = Math.max(220, ...doc.nodes.map(({ width }) => width)) + (spacious ? 220 : 148)
  const bodyWidth = (columns - 1) * columnStep
  const longestLabel = Math.max(0, ...doc.edges.map((edge) => edge.label?.length ?? 0))
  const rowStep = Math.max(100, ...doc.nodes.map(({ height }) => height)) + (longestLabel > 12 ? 152 : 110) + (spacious ? 56 : 0)
  const bodyRows = Math.ceil(processes.length / columns)
  const left = 115
  const bodyX = left + columnStep
  const top = Math.max(...doc.nodes.map(({ height }) => height)) / 2 + 80
  processes.forEach((node, i) => {
    node.x = bodyX + (i % columns) * columnStep - node.width / 2
    node.y = top + Math.floor(i / columns) * rowStep - node.height / 2
  })

  const nearby = new Map(processes.map((node) => [node.id, node]))
  if (splitEntities) {
    for (const node of [...external]) {
      if (external.length >= 12) break
      const connections = doc.edges.flatMap((edge) => {
        const peer = nearby.get(edge.source === node.id ? edge.target : edge.target === node.id ? edge.source : '')
        return peer ? [{ edge, row: peer.y + peer.height / 2 }] : []
      }).sort((a, b) => a.row - b.row)
      if (connections.length < 6) continue
      const gaps = connections.slice(1).flatMap(({ row }, i) => {
        const gap = row - connections[i].row
        return i >= 1 && i <= connections.length - 3 && gap >= rowStep * 0.9 ? [{ after: i, gap }] : []
      }).sort((a, b) => b.gap - a.gap || Math.abs(a.after - connections.length / 2) - Math.abs(b.after - connections.length / 2))
      if (!gaps.length) continue
      node.dfdEntityId = node.id
      const copy = { ...node, id: newId() }
      doc.nodes.push(copy)
      external.push(copy)
      for (const { edge } of connections.slice(gaps[0].after + 1)) {
        if (edge.source === node.id) edge.source = copy.id
        if (edge.target === node.id) edge.target = copy.id
      }
    }
  }
  const attachmentCenter = (id: string, axis: 'x' | 'y') => {
    const peers = doc.edges.flatMap(({ source, target }) => {
      const node = nearby.get(source === id ? target : target === id ? source : '')
      return node ? [node[axis] + (axis === 'x' ? node.width : node.height) / 2] : []
    })
    return peers.reduce((a, b) => a + b, 0) / peers.length
  }
  const inputs: DiagramNode[] = [], outputs: DiagramNode[] = []
  for (const node of external) {
    const leftOfCenter = attachmentCenter(node.id, 'x') < bodyX + bodyWidth / 2
    const sends = doc.edges.some((edge) => edge.source === node.id)
    const receives = doc.edges.some((edge) => edge.target === node.id)
    const placeLeft = splitEntities && sends && receives && columns > 1 ? leftOfCenter : sends
    const stack = placeLeft ? inputs : outputs
    stack.push(node)
  }
  const sideRows = Math.max(inputs.length, outputs.length, bodyRows, sideStores ? stores.length : 0)
  const processOffset = ((sideRows - bodyRows) * rowStep) / 2
  for (const node of processes) node.y += processOffset
  const right = bodyX + bodyWidth + columnStep
  const stacks = [[inputs, left], [outputs, right + (sideStores && stores.length ? columnStep : 0)]] as const
  const placeStack = (nodes: typeof external, x: number) => {
    nodes.sort((a, b) => attachmentCenter(a.id, 'y') - attachmentCenter(b.id, 'y'))
    const gap = rowStep * 0.77
    const target = nodes.map((node) => attachmentCenter(node.id, 'y'))
    const y = target.map((center, i) =>
      Math.min(top + (sideRows - 1) * rowStep - (nodes.length - 1 - i) * gap, center),
    )
    nodes.forEach((node, i) => {
      y[i] = Math.max(y[i - 1] === undefined ? top : y[i - 1] + gap, y[i])
      node.x = x - node.width / 2
      node.y = y[i] - node.height / 2
    })
  }
  for (const [nodes, x] of stacks) placeStack(nodes, x)
  const storeColumns = Math.max(2, Math.min(4, columns + 1))
  const storeGap = columnStep * 0.75
  stores.sort((a, b) => attachmentCenter(a.id, 'x') - attachmentCenter(b.id, 'x'))
  if (sideStores) placeStack(stores, right)
  else stores.forEach((node, i) => {
    const index = i % storeColumns
    const rowSize = Math.min(storeColumns, stores.length - i + index)
    node.x = (rowSize === 1 ? attachmentCenter(node.id, 'x') : bodyX + bodyWidth / 2 + (index - (rowSize - 1) / 2) * storeGap) - node.width / 2
    node.y = top + (sideRows + Math.floor(i / storeColumns)) * rowStep - node.height / 2
  })
  const guttersX = doc.nodes.flatMap(({ x, width }) => [x - 48, x + width + 48])
  const guttersY = doc.nodes.flatMap(({ y, height }) => [y - 48, y + height + 48])
  const { fallbacks, crowdedLabels } = routeOrthogonal(doc, guttersX, guttersY, undefined, true, laneGap)
  const through = doc.edges.filter((edge) => crossesNode(doc, edge)).length
  const { crossings, overlap, closeParallel } = measureAiRoutes(doc)
  const bends = doc.edges.reduce((sum, edge) => sum + edge.vertices.length, 0)
  const repeated = external.length - new Set(external.map(({ id, dfdEntityId }) => dfdEntityId ?? id)).size
  const score = 1000000 * (through + fallbacks) + 5000 * crossings + 1500 * crowdedLabels + 70 * overlap + closeParallel + bends + 20 * repeated
  return { doc, fallbacks, through, crossings, overlap, closeParallel, crowdedLabels, score }
}

function refineDfdRoutes(layout: ReturnType<typeof layoutDfd>) {
  const { doc } = layout
  const conflicts = new Map<string, number>()
  let best = measureAiRoutes(doc, (kind, first, second) => {
    const weight = kind === 'spacing' ? 1 : 3
    for (const id of [first, second]) conflicts.set(id, (conflicts.get(id) ?? 0) + weight)
  })
  let crowded = dfdCaptionConflicts(doc).length
  let through = layout.through
  const columns = doc.nodes.flatMap(({ x, width }) => [x - 48, x + width + 48])
  const rows = doc.nodes.flatMap(({ y, height }) => [y - 48, y + height + 48])
  for (const [id] of [...conflicts].sort((a, b) => b[1] - a[1]).slice(0, 10)) {
    const edge = doc.edges.find((item) => item.id === id)!
    const beforeHits = Number(crossesNode(doc, edge))
    const gaps = best.overlap > 0 ? [undefined, 18, 30] : [undefined]
    for (const gap of gaps) {
      const revised = { ...edge }
      const candidate = { ...doc, edges: doc.edges.map((item) => item.id === id ? revised : item) }
      if (routeOrthogonal(candidate, columns, rows, new Set([id]), true, gap).fallbacks) continue
      const next = measureAiRoutes(candidate)
      const nextHits = Number(crossesNode(candidate, revised))
      if (nextHits > beforeHits || next.crossings > best.crossings || next.overlap > best.overlap) continue
      const nextCrowded = dfdCaptionConflicts(candidate).length
      const gain = (best.overlap - next.overlap) * 60 + (best.crossings - next.crossings) * 800 +
        best.closeParallel - next.closeParallel
      if (nextCrowded > crowded || (nextHits === beforeHits && gain < 0.01)) continue
      Object.assign(edge, revised)
      if (revised.labelWrapWidth === undefined) delete edge.labelWrapWidth
      best = next
      crowded = nextCrowded
      through += nextHits - beforeHits
      break
    }
  }
  return { ...layout, ...best, through, crowdedLabels: crowded }
}

export function compileDfd(input: unknown): Candidate {
  const spec = validateDfdDraft(input)
  const doc = prepareDfd(spec, spec.context)
  const count = doc.nodes.filter(({ kind }) => kind === 'dfdProcess').length
  const columns = Math.min(3, Math.ceil(Math.sqrt(count)))
  let layout = layoutDfd(clone(doc), columns)
  if (doc.edges.length >= 18 && count >= 4) {
    for (const [width, storesAtSide] of [[columns, false], [Math.max(2, columns - 1), true]] as const) {
      const alternative = layoutDfd(clone(doc), width, storesAtSide, true)
      if (alternative.score < layout.score) layout = alternative
    }
    if (doc.edges.length <= 40 && (layout.overlap || layout.crowdedLabels || layout.closeParallel)) {
      const spacious = layoutDfd(clone(doc), Math.max(2, columns - 1), true, true, true)
      if (spacious.score < layout.score) layout = spacious
      if (layout.crossings || layout.closeParallel) {
        const compact = layoutDfd(clone(doc), Math.max(2, columns - 1), true, true, true, 18)
        if (compact.score < layout.score) layout = compact
      }
    }
  }
  if (doc.edges.length <= 20 && count > 1 && doc.nodes.some(({ kind }) => kind === 'dfdStore')) {
    const sideStores = layoutDfd(clone(doc), count <= 4 ? 1 : columns, true)
    if (sideStores.score <= layout.score) layout = sideStores
  }
  if (count > 1 && doc.edges.length <= 16 && (layout.crossings || layout.overlap || layout.through || layout.crowdedLabels)) {
    const alternate = layoutDfd(clone(doc), columns - 1)
    if (alternate.score < layout.score) layout = alternate
  }
  if (doc.edges.length <= 17 && layout.closeParallel && doc.nodes.some(({ kind }) => kind === 'dfdExternal')) {
    for (const width of new Set([count <= 4 ? 1 : columns, columns])) {
      const roomier = layoutDfd(clone(doc), width, false, doc.edges.length >= 12, true)
      if (roomier.score < layout.score) layout = roomier
    }
  }
  if (doc.edges.length <= 45 && (layout.crossings || layout.closeParallel || layout.overlap))
    layout = refineDfdRoutes(layout)
  const document = validateDiagram(layout.doc)
  const warnings = spec.assumptions.map((assumption) => `待确认：${assumption}`)
  if (spec.level === 'level1' && !spec.context)
    warnings.push('此图未关联上级上下文图，外部输入／输出尚未核对。')
  if (layout.fallbacks || layout.through)
    warnings.push('部分数据流可能经过图形，请在预览中核对。')
  if (layout.crossings) warnings.push(`还有 ${layout.crossings} 处数据流交叉，可以在预览中定位并核对箭头方向。`)
  if (layout.overlap) warnings.push('部分数据流共线，可以在预览中定位并核对。')
  if (layout.crowdedLabels) warnings.push('部分数据流名称空间不足，可调整标签位置。')
  return { document, warnings }
}
