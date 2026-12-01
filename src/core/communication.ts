import { z } from 'zod'
import type { CommunicationMessage, Diagram, DiagramEdge, Point } from './model'
import { absolutePosition } from './positions'

export const communicationNumber = z.string().regex(/^[1-9]\d{0,5}(?:\.[1-9]\d{0,5}){0,5}$/)
export const communicationMessageKind = z.enum(['sync', 'async', 'reply'])
export const communicationMessageSchema = z
  .object({
    id: z.string().min(1).max(100),
    number: communicationNumber,
    label: z
      .string()
      .trim()
      .min(1)
      .max(180)
      .regex(/^[^\r\n]+$/),
    direction: z.enum(['forward', 'reverse']),
    kind: communicationMessageKind,
  })
  .strict()

export function compareMessageNumbers(a: string, b: string) {
  const left = a.split('.').map(Number),
    right = b.split('.').map(Number)
  for (let i = 0; i < Math.min(left.length, right.length); i++)
    if (left[i] !== right[i]) return left[i] - right[i]
  return left.length - right.length
}

export function communicationPair(source: string, target: string) {
  return JSON.stringify([source, target].sort())
}

export function nextCommunicationNumber(edges: DiagramEdge[]) {
  return String(
    Math.max(
      0,
      ...edges.flatMap((edge) =>
        (edge.messages ?? []).map((message) => Number(message.number.split('.')[0])),
      ),
    ) + 1,
  )
}

// Shift siblings and their descendants, including messages carried by other connections.
export function insertCommunicationNumber(edges: DiagramEdge[], after: string) {
  const prefix = after.split('.')
  const prior = Number(prefix.pop())
  for (const edge of edges)
    for (const message of edge.messages ?? []) {
      const path = message.number.split('.')
      if (
        path.length > prefix.length &&
        prefix.every((step, index) => step === path[index]) &&
        Number(path[prefix.length]) > prior
      ) {
        path[prefix.length] = String(Number(path[prefix.length]) + 1)
        message.number = path.join('.')
      }
    }
  return [...prefix, prior + 1].join('.')
}

export function addCommunicationMessage(
  doc: Diagram,
  edge: DiagramEdge,
  message: Omit<CommunicationMessage, 'number'>,
  after?: string,
) {
  if (!edge.messages) throw Error('请选择通信连接。')
  if (edge.messages.length >= 24) throw Error('这条连接的消息数量已达上限。')
  if (after && !doc.edges.some((link) => link.messages?.some((entry) => entry.number === after)))
    throw Error(`找不到第 ${after} 条消息。`)
  const number = after ? insertCommunicationNumber(doc.edges, after) : nextCommunicationNumber(doc.edges)
  edge.messages.push({ ...message, number })
}

export function validateCommunicationEdges(doc: Diagram) {
  const connections = new Set<string>(),
    numbers = new Set<string>()
  for (const edge of doc.edges) {
    if (edge.kind !== 'communicationLink') {
      if (edge.messages) throw Error('只有通信连接可以保存编号消息。')
      continue
    }
    if (!edge.messages) throw Error('通信连接缺少消息数据。')
    const pair = communicationPair(edge.source, edge.target)
    if (connections.has(pair)) throw Error('同一对交互对象应共用一条通信连接。')
    connections.add(pair)
    if (new Set(edge.messages.map(({ id }) => id)).size !== edge.messages.length)
      throw Error('连接上的消息编号 ID 重复。')
    for (const message of edge.messages) {
      if (numbers.has(message.number)) throw Error(`消息序号 ${message.number} 已使用。`)
      numbers.add(message.number)
    }
  }
}

export function communicationCaption(edge: DiagramEdge, vector?: Point) {
  if (!edge.messages?.length) return ''
  const { x, y } = vector ?? { x: 1, y: 0 }
  const angle = Math.round((Math.atan2(y, x) * 4) / Math.PI)
  const directions = ['→', '↘', '↓', '↙', '←', '↖', '↑', '↗']
  return edge.messages
    .toSorted((a, b) => compareMessageNumbers(a.number, b.number))
    .map((message) => {
      const arrow = directions[(angle + (message.direction === 'reverse' ? 4 : 0) + 8) % 8]
      return `${arrow} ${message.number}: ${message.label}`
    })
    .join('\n')
}

export function communicationDirection(doc: Diagram, edge: DiagramEdge, points?: Point[]) {
  if (edge.kind !== 'communicationLink') return
  if (points && points.length > 1) {
    const segments = points.slice(1).flatMap(({ x, y }, index) => {
      const vector = { x: x - points[index].x, y: y - points[index].y }
      const length = Math.hypot(vector.x, vector.y)
      return length > 0 ? [{ vector, length }] : []
    })
    let position = segments.reduce((sum, segment) => sum + segment.length, 0) * edge.labelPosition.distance
    for (const segment of segments) {
      if (position <= segment.length) return segment.vector
      position -= segment.length
    }
  }
  const source = doc.nodes.find((node) => node.id === edge.source)
  const target = doc.nodes.find((node) => node.id === edge.target)
  if (!source || !target) return
  const a = absolutePosition(source, doc.nodes),
    b = absolutePosition(target, doc.nodes)
  return {
    x: b.x + target.width / 2 - a.x - source.width / 2,
    y: b.y + target.height / 2 - a.y - source.height / 2,
  }
}
