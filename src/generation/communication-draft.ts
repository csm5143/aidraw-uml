import { z } from 'zod'
import {
  communicationMessageKind,
  communicationNumber,
  communicationPair,
  compareMessageNumbers,
} from '../core/communication'
import { crossesNode } from '../core/checks'
import { emptyDiagram, makeEdge, makeNode, newId, validateDiagram, type Diagram } from '../core/model'
import { routeOrthogonal } from '../core/orthogonal-layout'
import { isSequenceRelation } from '../core/uml'
import { wrapLabel } from '../core/text'
import type { Candidate } from './compile'
import { layoutNested } from './nested-layout'

export const COMMUNICATION_LIMITS = { participants: 12, messages: 36 }
const id = z.string().regex(/^[A-Za-z0-9_-]{1,32}$/)
const label = z
  .string()
  .trim()
  .min(1)
  .max(180)
  .regex(/^[^\r\n]+$/)
const participant = z.object({ id, name: label }).strict()
const message = z
  .object({
    source: id,
    target: id,
    number: communicationNumber,
    kind: communicationMessageKind.default('sync'),
    label,
  })
  .strict()
const schema = z
  .object({
    specVersion: z.literal(1).optional(),
    diagramType: z.literal('communication').optional(),
    title: label.max(100),
    participants: z.array(participant).min(2).max(COMMUNICATION_LIMITS.participants),
    messages: z.array(message).min(1).max(COMMUNICATION_LIMITS.messages),
  })
  .strict()

const sequenceStep = message.omit({ number: true })
export const communicationSequenceReferenceSchema = z
  .object({
    title: label.max(100),
    participants: z.array(participant).max(COMMUNICATION_LIMITS.participants),
    steps: z
      .array(
        sequenceStep
          .extend({
            fragment: id.optional(),
            guard: z.string().max(300).optional(),
          })
          .strict(),
      )
      .max(40),
    fragments: z
      .array(
        z
          .object({
            id,
            operator: z.enum(['alt', 'opt', 'loop', 'par']),
            guards: z.array(z.string().max(300)).max(2),
          })
          .strict(),
      )
      .max(8),
    partial: z.boolean().optional(),
  })
  .strict()

export function readCommunicationSequenceReference(doc: Diagram) {
  const all = doc.nodes.filter((node) => node.kind === 'lifeline' && node.label.trim())
  const lifelines = all.slice(0, COMMUNICATION_LIMITS.participants)
  const ids = new Map(lifelines.map((node, i) => [node.id, `p${i + 1}`]))
  const frames = doc.nodes.filter((node) => node.fragment)
  const fragments = frames.slice(0, 8).map((node, i) => {
    const { operator, guard, elseGuard } = node.fragment!
    return {
      id: `f${i + 1}`,
      operator,
      guards: ['alt', 'par'].includes(operator) ? [guard, elseGuard] : [guard],
    }
  })
  const messages = doc.edges
    .filter((edge) => isSequenceRelation(edge.kind) && edge.label?.trim())
    .toSorted((a, b) => a.messageY! - b.messageY!)
  return communicationSequenceReferenceSchema.parse({
    title: doc.title.replace(/\s+/g, ' '),
    participants: lifelines.map((node) => ({
      id: ids.get(node.id)!,
      name: node.label.replace(/\s+/g, ' ').slice(0, 180),
    })),
    steps: messages.slice(0, 40).flatMap((edge) => {
      const source = ids.get(edge.source),
        target = ids.get(edge.target)
      if (!source || !target) return []
      const frame = frames
        .slice(0, 8)
        .findIndex((node) => edge.messageY! >= node.y && edge.messageY! <= node.y + node.height)
      const details =
        frame < 0
          ? {}
          : {
              fragment: fragments[frame].id,
              guard:
                (edge.messageY! >= frames[frame].y + frames[frame].fragment!.divider
                  ? fragments[frame].guards[1]
                  : undefined) ?? fragments[frame].guards[0],
            }
      return [
        {
          source,
          target,
          label: edge.label!.replace(/\s+/g, ' ').slice(0, 180),
          kind: edge.kind,
          ...details,
        },
      ]
    }),
    fragments,
    ...(all.length > lifelines.length || messages.length > 40 || frames.length > 8 ? { partial: true } : {}),
  })
}

export function convertDirectCommunication(reference: z.infer<typeof communicationSequenceReferenceSchema>) {
  if (reference.fragments.length) {
    const guards = [
      ...new Set(
        reference.fragments.flatMap((fragment) =>
          fragment.guards.map((guard) => guard.trim()).filter(Boolean),
        ),
      ),
    ]
    const options = guards
      .slice(0, 3)
      .map((guard) => `「${guard}」`)
      .join('或')
      .slice(0, 150)
    return {
      question: `这张时序图包含组合片段。请指定要转换的一条路径${options ? `，例如${options}` : ''}。`,
    }
  }
  if (reference.steps.some((step) => step.source === step.target))
    return { question: '这张时序图包含自调用。请指定要转换的对象间消息范围。' }
  if (reference.partial || reference.steps.length > COMMUNICATION_LIMITS.messages)
    return { question: '这张时序图较大。请指定要转换的一个场景或消息范围。' }
  if (reference.participants.length < 2 || !reference.steps.length)
    return { question: '参考时序图至少需要两个对象及一条有名称的消息。' }
  const base = reference.title.replace(/(?:时序图|顺序图)$/u, '').trim()
  const count = new Map<string, number>()
  for (const step of reference.steps) {
    const key = communicationPair(step.source, step.target)
    count.set(key, (count.get(key) ?? 0) + 1)
  }
  if ([...count.values()].some((amount) => amount > 24))
    return { question: '这张时序图中有一对对象交换的消息过多。请指定要转换的一段交互。' }
  return {
    spec: validateCommunicationDraft({
      title: `${base.slice(0, 96)}通信图`,
      participants: reference.participants,
      messages: reference.steps.map(({ source, target, kind, label }, index) => ({
        source,
        target,
        kind,
        label,
        number: String(index + 1),
      })),
    }),
  }
}

export function checkCommunicationReference(
  spec: ReturnType<typeof validateCommunicationDraft>,
  reference: z.infer<typeof communicationSequenceReferenceSchema>,
) {
  const names = new Map(reference.participants.map(({ id, name }) => [id, name]))
  if (spec.participants.some(({ id, name }) => names.get(id) !== name))
    throw Error('有交互对象与参考时序图不一致，请保留原对象 ID 和名称。')
  let index = -1
  const guards = new Map<string, string>()
  for (const message of spec.messages) {
    index = reference.steps.findIndex(
      (step, position) =>
        position > index &&
        step.source === message.source &&
        step.target === message.target &&
        step.kind === message.kind &&
        step.label === message.label,
    )
    if (index < 0) throw Error(`第 ${message.number} 条消息与时序图的顺序、方向、类型或名称不一致。`)
    const { fragment, guard } = reference.steps[index]
    if (fragment && guard) {
      const prior = guards.get(fragment)
      if (prior && prior !== guard) throw Error('通信图只能选取组合片段中的一条路径。')
      guards.set(fragment, guard)
    }
  }
}

export function validateCommunicationDraft(input: unknown) {
  const result = schema.safeParse(input)
  if (!result.success) {
    const issue = result.error.issues[0]
    throw Error(`通信图结构不正确：${issue.path.join('.') || '图稿'} · ${issue.message}`)
  }
  const spec = result.data
  const ids = new Set(spec.participants.map(({ id }) => id))
  const numbers = new Set<string>(),
    perLink = new Map<string, number>()
  if (ids.size !== spec.participants.length) throw Error('交互对象编号重复。')
  for (const { source, target, number } of spec.messages) {
    if (!ids.has(source) || !ids.has(target)) throw Error(`消息 ${number} 引用了不存在的交互对象。`)
    if (source === target) throw Error(`消息 ${number} 需要两个不同的交互对象。`)
    if (numbers.has(number)) throw Error(`消息序号 ${number} 重复。`)
    numbers.add(number)
    const key = communicationPair(source, target)
    const count = (perLink.get(key) ?? 0) + 1
    if (count > 24) throw Error('同一对交互对象最多承载 24 条消息。')
    perLink.set(key, count)
  }
  return { ...spec, messages: spec.messages.toSorted((a, b) => compareMessageNumbers(a.number, b.number)) }
}

export function compileCommunication(
  spec: ReturnType<typeof validateCommunicationDraft>,
  columns: number,
  reverse = false,
): Candidate {
  const doc = emptyDiagram('communication')
  doc.title = spec.title
  const nodes = new Map(
    spec.participants.map(({ id, name }) => {
      const node = makeNode('communicationParticipant', { x: 0, y: 0 })
      node.label = name
      node.width = Math.min(260, Math.max(160, name.length * 12 + 28))
      node.height = Math.max(
        node.height,
        Math.ceil(
          wrapLabel(name, node.width - 20, node.style.fontSize).length * node.style.fontSize * 1.4 + 22,
        ),
      )
      return [id, node] as const
    }),
  )
  const gutters = layoutNested(
    spec.participants,
    nodes,
    columns,
    reverse,
    undefined,
    undefined,
    undefined,
    280,
  )
  doc.nodes = [...nodes.values()]
  const links = new Map<string, Diagram['edges'][number]>()
  for (const { source, target, ...message } of spec.messages) {
    const key = communicationPair(source, target)
    const from = nodes.get(source)!.id,
      to = nodes.get(target)!.id
    const edge = links.get(key) ?? makeEdge(from, to, 'communicationLink')
    edge.messages!.push({ ...message, id: newId(), direction: from === edge.source ? 'forward' : 'reverse' })
    links.set(key, edge)
  }
  doc.edges = [...links.values()]
  const { fallbacks, crowdedLabels } = routeOrthogonal(doc, gutters.columns, gutters.rows)
  const warnings: string[] = []
  if (fallbacks || doc.edges.some((edge) => crossesNode(doc, edge)))
    warnings.push('部分通信连接可能经过其他图形，请核对路径。')
  if (crowdedLabels) warnings.push('部分消息标注空间不足，可手动调整。')
  return { document: validateDiagram(doc), warnings }
}
