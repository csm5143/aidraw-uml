import { z } from 'zod'
import { crossesNode } from '../core/checks'
import { emptyDiagram, makeEdge, makeNode, newId, validateDiagram, type Diagram } from '../core/model'
import { contentSize, instanceTitle } from '../core/notation'
import { routeOrthogonal } from '../core/orthogonal-layout'
import type { Candidate } from './compile'
import { layoutNested } from './nested-layout'

export const OBJECT_LIMITS = { instances: 18, links: 32, slots: 12 }
const id = z.string().regex(/^[A-Za-z0-9_-]{1,32}$/)
const label = z
  .string()
  .trim()
  .max(100)
  .regex(/^[^\r\n]*$/)
const schema = z
  .object({
    specVersion: z.literal(1).optional(),
    diagramType: z.literal('object').optional(),
    title: label.min(1),
    instances: z
      .array(
        z
          .object({
            id,
            name: label.default(''),
            className: label.default(''),
            slots: z
              .array(z.object({ name: label.min(1), value: z.string().max(300) }).strict())
              .max(OBJECT_LIMITS.slots)
              .default([]),
          })
          .strict(),
      )
      .min(1)
      .max(OBJECT_LIMITS.instances),
    links: z
      .array(z.object({ source: id, target: id, label: label.optional() }).strict())
      .max(OBJECT_LIMITS.links),
    assumptions: z.array(label.min(1)).max(6).optional(),
  })
  .strict()

export const objectClassReferenceSchema = z
  .object({
    title: z.string().max(100),
    classes: z
      .array(
        z
          .object({
            id: z.string().max(100),
            name: z.string().max(300),
            attributes: z.array(z.string().max(100)).max(24),
          })
          .strict(),
      )
      .min(1)
      .max(30),
    relations: z
      .array(
        z
          .object({
            source: z.string().max(100),
            target: z.string().max(100),
            kind: z.enum(['association', 'aggregation', 'composition', 'generalization', 'realization']),
            label: z.string().max(300).optional(),
            sourceMultiplicity: z.string().max(40).optional(),
            targetMultiplicity: z.string().max(40).optional(),
            sourceRole: z.string().max(100).optional(),
            targetRole: z.string().max(100).optional(),
          })
          .strict(),
      )
      .max(50),
    partial: z.boolean().optional(),
  })
  .strict()

export function readObjectClassReference(doc: Diagram) {
  const available = doc.nodes.filter((node) => node.classifier && node.label.trim())
  const classes = available.slice(0, 30).map((node, index) => ({
    id: 'c' + (index + 1),
    name: node.label,
    attributes: node.classifier!.attributes.slice(0, 24).map(({ name }) => name),
  }))
  const ids = new Map(available.slice(0, 30).map((node, index) => [node.id, classes[index].id]))
  const relevant = doc.edges.flatMap(
    ({ kind, source, target, label, sourceMultiplicity, targetMultiplicity, sourceRole, targetRole }) => {
      if (
        kind !== 'association' &&
        kind !== 'aggregation' &&
        kind !== 'composition' &&
        kind !== 'generalization' &&
        kind !== 'realization'
      )
        return []
      const a = ids.get(source),
        b = ids.get(target)
      return a && b
        ? [
            {
              kind,
              source: a,
              target: b,
              label,
              sourceMultiplicity,
              targetMultiplicity,
              sourceRole,
              targetRole,
            },
          ]
        : []
    },
  )
  return objectClassReferenceSchema.parse({
    title: doc.title,
    classes,
    relations: relevant.slice(0, 50),
    ...(available.length > 30 ||
    relevant.length > 50 ||
    available.some((node) => node.classifier!.attributes.length > 24)
      ? { partial: true }
      : {}),
  })
}

export function validateObjectDraft(input: unknown) {
  const parsed = schema.safeParse(input)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    throw Error(`对象图结构不正确：${issue.path.join('.') || '图稿'} · ${issue.message}`)
  }
  const spec = parsed.data
  const ids = new Set(spec.instances.map((instance) => instance.id))
  if (ids.size !== spec.instances.length) throw Error('实例编号重复。')
  for (const { name, className, slots } of spec.instances) {
    if (!name && !className) throw Error('请提供实例名称或所属类。')
    if (new Set(slots.map((slot) => slot.name)).size !== slots.length) throw Error('同一实例的属性名称重复。')
  }
  const seen = new Set<string>()
  const links = spec.links.filter(({ source, target, label }) => {
    if (!ids.has(source) || !ids.has(target)) throw Error('实例连接引用了不存在的端点。')
    if (source === target) throw Error('请用两个不同的实例作为连接端点。')
    const key = JSON.stringify([[source, target].sort(), label ?? ''])
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  return { ...spec, links }
}

export function compileObject(
  spec: ReturnType<typeof validateObjectDraft>,
  columns: number,
  reverse = false,
): Candidate {
  const doc = emptyDiagram('object')
  doc.title = spec.title
  const nodes = new Map(
    spec.instances.map(({ id, name, className, slots }) => {
      const node = makeNode('objectInstance', { x: 0, y: 0 })
      node.label = name
      node.instance = { className, slots: slots.map((slot) => ({ ...slot, id: newId() })) }
      const longest = Math.max(
        instanceTitle(node).length,
        ...slots.map((slot) => slot.name.length + slot.value.length + 3),
      )
      node.width = Math.min(320, Math.max(190, longest * 11 + 26))
      node.height = Math.max(node.height, contentSize(node).height)
      return [id, node] as const
    }),
  )
  const gutters = layoutNested(spec.instances, nodes, columns, reverse)
  doc.nodes = [...nodes.values()]
  doc.edges = spec.links.map(({ source, target, label }) => ({
    ...makeEdge(nodes.get(source)!.id, nodes.get(target)!.id, 'objectLink'),
    ...(label && { label }),
  }))
  const { fallbacks, crowdedLabels } = routeOrthogonal(doc, gutters.columns, gutters.rows)
  const warnings = (spec.assumptions ?? []).map((value) => `待确认：${value}`)
  if (fallbacks || doc.edges.some((edge) => crossesNode(doc, edge)))
    warnings.push('部分实例连接可能经过其他对象，请核对路径。')
  if (crowdedLabels) warnings.push('部分实例连接标注空间不足，可手动调整。')
  return { document: validateDiagram(doc), warnings }
}
