import { z } from 'zod'
import { crossesNode } from '../core/checks'
import { containerInsets } from '../core/containment'
import { emptyDiagram, makeEdge, makeNode, validateDiagram } from '../core/model'
import { contentSize } from '../core/notation'
import { routeOrthogonal } from '../core/orthogonal-layout'
import {
  profileAttributeSchema,
  profileConstraintText,
  profileMemberLimit,
  profileMetaclassName,
} from '../core/profile'
import type { Candidate } from './compile'

const id = z.string().trim().min(1).max(80)
const name = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[^\r\n]+$/)
const named = z.object({ id, name }).strict()
export const PROFILE_LIMITS = { stereotypes: 16, metaclasses: 12, extensions: 24 }
const profileDraftSchema = z
  .object({
    specVersion: z.literal(1).optional(),
    diagramType: z.literal('profile').optional(),
    title: name,
    profile: named,
    stereotypes: z
      .array(
        named.extend({
          attributes: z
            .array(profileAttributeSchema.omit({ id: true }))
            .max(profileMemberLimit)
            .default([]),
          constraints: z.array(profileConstraintText).max(profileMemberLimit).default([]),
        }),
      )
      .min(1)
      .max(PROFILE_LIMITS.stereotypes),
    metaclasses: z
      .array(named.extend({ name: profileMetaclassName }))
      .min(1)
      .max(PROFILE_LIMITS.metaclasses),
    extensions: z
      .array(z.object({ source: id, target: id }).strict())
      .min(1)
      .max(PROFILE_LIMITS.extensions),
  })
  .strict()

export function validateProfileDraft(input: unknown) {
  const spec = profileDraftSchema.parse(input)
  const ids = [spec.profile, ...spec.stereotypes, ...spec.metaclasses].map((node) => node.id)
  if (new Set(ids).size !== ids.length) throw Error('轮廓图的图元编号不能重复。')
  if (new Set(spec.stereotypes.map(({ name }) => name)).size !== spec.stereotypes.length)
    throw Error('同一个轮廓中的构造型名称不能重复。')
  for (const { name, attributes } of spec.stereotypes) {
    if (new Set(attributes.map((attribute) => attribute.name)).size !== attributes.length)
      throw Error(`构造型「${name}」的属性名称不能重复。`)
  }
  const metaNames = spec.metaclasses.map(({ name }) => name.replace(/^UML::/u, ''))
  if (new Set(metaNames).size !== metaNames.length) throw Error('同一个 UML 元类只需定义一次。')
  const stereotypes = new Set(spec.stereotypes.map(({ id }) => id))
  const metaclasses = new Set(spec.metaclasses.map(({ id }) => id))
  const keys = new Set<string>(),
    extended = new Set<string>(),
    usedMetaclasses = new Set<string>()
  for (const { source, target } of spec.extensions) {
    if (!stereotypes.has(source) || !metaclasses.has(target))
      throw Error('扩展关系必须从构造型指向 UML 元类。')
    const key = JSON.stringify([source, target])
    if (keys.has(key)) throw Error('不要重复绘制同一条扩展关系。')
    keys.add(key)
    extended.add(source)
    usedMetaclasses.add(target)
  }
  if (extended.size !== stereotypes.size || usedMetaclasses.size !== metaclasses.size)
    throw Error('每个构造型都需要连接所扩展的元类。请去掉未被扩展的元类。')
  return spec
}

export function compileProfile(spec: ReturnType<typeof validateProfileDraft>, compact = false): Candidate {
  const doc = emptyDiagram('profile')
  doc.title = spec.title
  const frame = makeNode('profileFrame', { x: 120, y: 100 })
  frame.label = spec.profile.name
  frame.width = 340
  const pad = containerInsets(frame)
  const nodes = new Map<string, ReturnType<typeof makeNode>>()
  const centers = new Map<string, number>()
  let y = pad.top + 16
  for (const { id, name, attributes, constraints } of spec.stereotypes) {
    const node = makeNode('profileStereotype', { x: compact ? 56 : 52, y })
    node.parentId = frame.id
    node.width = compact ? 260 : 236
    node.label = name
    node.stereotype = {
      attributes: attributes.map((attribute, i) => ({ ...attribute, id: `attribute-${i + 1}` })),
      constraints: constraints.map((text, i) => ({ text, id: `constraint-${i + 1}` })),
    }
    node.height = Math.max(node.height, contentSize(node).height)
    nodes.set(id, node)
    centers.set(id, frame.y + y + node.height / 2)
    y += node.height + 56
  }
  frame.height = y - 12
  frame.width = compact ? 366 : 340
  const targetRows = spec.metaclasses
    .map(({ id, name }) => {
      const incoming = spec.extensions.filter((edge) => edge.target === id)
      const center = incoming.reduce((sum, { source }) => sum + centers.get(source)!, 0) / incoming.length
      return { id, name, center }
    })
    .sort((a, b) => a.center - b.center)
  let previousBottom = frame.y
  for (const { id, name, center } of targetRows) {
    const node = makeNode('profileMetaclass', { x: frame.x + frame.width + (compact ? 200 : 130), y: 0 })
    node.width = 174
    node.label = name
    node.height = contentSize(node).height
    node.y = Math.max(previousBottom + 34, Math.round(center - node.height / 2))
    previousBottom = node.y + node.height
    nodes.set(id, node)
  }
  doc.nodes = [frame, ...nodes.values()]
  doc.edges = spec.extensions.map(({ source, target }) =>
    makeEdge(nodes.get(source)!.id, nodes.get(target)!.id, 'profileExtension'),
  )
  const outer = frame.x + frame.width
  const { fallbacks } = routeOrthogonal(
    doc,
    [outer + 18, outer + 52, outer + 86],
    [frame.y - 30, frame.y + frame.height + 28],
  )
  return {
    document: validateDiagram(doc),
    warnings:
      fallbacks || doc.edges.some((edge) => crossesNode(doc, edge)) ? ['部分扩展关系需要核对走线。'] : [],
  }
}
