import { z } from 'zod'
import { crossesNode } from '../core/checks'
import { chenCardinalities, erColumnSchema, erMissingCardinalityWarning, erScopeSchema, inspectEr } from '../core/er'
import { emptyDiagram, makeEdge, makeNode, newId, validateDiagram, type DiagramNode } from '../core/model'
import { contentSize, erColumnText } from '../core/notation'
import { routeOrthogonal } from '../core/orthogonal-layout'
import { wrapLabel } from '../core/text'
import type { Candidate } from './compile'
import { layoutChen } from './chen-layout'

const id = z.string().trim().min(1).max(100)
const name = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[^\r\n]+$/u)
const keyMarker = (value: unknown) => {
  const text = typeof value === 'string' ? value.normalize('NFKC').trim().toLowerCase() : ''
  if (/^(?:pk|primary key|主键)$/u.test(text)) return 'pk'
  if (/^(?:fk|foreign key|外键)$/u.test(text)) return 'fk'
  if (/^(?:pk[/-]fk|fk[/-]pk)$/u.test(text)) return 'pk-fk'
}
const field = z.preprocess((value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value
  const { dataType, key, ...rest } = value as Record<string, unknown>
  const misplaced = keyMarker(dataType)
  return {
    ...rest,
    ...(!misplaced && dataType !== undefined && { dataType }),
    ...((key !== undefined || misplaced) && { key: keyMarker(key) ?? key ?? misplaced }),
  }
}, erColumnSchema.omit({ id: true }))
const fields = z.array(field).max(40).default([])
const participant = z
  .object({
    entity: id,
    cardinality: z
      .preprocess(
        (value) => (value === 'm' || value === 'n' ? value.toUpperCase() : value),
        z.enum(chenCardinalities),
      )
      .optional(),
    role: name.optional(),
    cardinalityEvidence: z.string().trim().min(1).max(240).optional(),
  })
  .strict()
export const ER_LIMITS = { entities: 28, relationships: 48, chenFields: 100 }
const schema = z
  .object({
    specVersion: z.literal(1).default(1),
    diagramType: z.literal('er').default('er'),
    title: name,
    scope: erScopeSchema.default('module'),
    notation: z.enum(['chen', 'crow']).default('chen'),
    entities: z
      .array(
        z
          .object({
            id,
            name,
            module: name.optional(),
            attributes: fields,
          })
          .strict(),
      )
      .min(1)
      .max(ER_LIMITS.entities),
    relationships: z
      .array(
        z
          .object({
            name,
            participants: z.array(participant).min(2).max(8),
            attributes: fields,
          })
          .strict(),
      )
      .max(ER_LIMITS.relationships)
      .default([]),
    assumptions: z.array(z.string().trim().min(1).max(300)).max(12).default([]),
  })
  .strict()

export function validateErDraft(input: unknown) {
  const parsed = schema.safeParse(input)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    throw Error(`E-R 图的 ${issue.path.join('.') || '结构'} 无效，请核对名称、字段数量和基数。`)
  }
  const spec = parsed.data
  const normalize = (text: string) => text.normalize('NFKC').toLowerCase()
  const ids = new Set(spec.entities.map(({ id }) => id))
  if (ids.size !== spec.entities.length) throw Error('实体编号重复。')
  const names = new Set(spec.entities.map(({ name, module }) => normalize(`${module ?? ''}/${name}`)))
  if (names.size !== spec.entities.length) throw Error('同一模块内的实体名称重复。')
  for (const owner of [...spec.entities, ...spec.relationships]) {
    if (new Set(owner.attributes.map(({ name }) => normalize(name))).size !== owner.attributes.length)
      throw Error(`「${owner.name}」的属性名称重复。`)
  }
  const relationships = new Set<string>()
  for (const relation of spec.relationships) {
    if (relation.participants.some(({ entity }) => !ids.has(entity)))
      throw Error(`联系「${relation.name}」引用了不存在的实体。`)
    if (spec.notation === 'crow' && (relation.participants.length !== 2 || relation.attributes.length))
      throw Error(`「${relation.name}」需要改成两个数据表间的联系。三元联系或有属性的联系请建关联表。`)
    if (
      spec.notation === 'crow' &&
      relation.participants.some(({ cardinality }) => cardinality === 'M' || cardinality === 'N')
    )
      throw Error(`「${relation.name}」的乌鸦脚基数请用范围或 *，Chen 画法才使用 M、N。`)
    const roles = new Set(
      relation.participants.map(({ entity, role }) => JSON.stringify([entity, normalize(role ?? '')])),
    )
    const unmarkedSelf = relation.participants.some((part, index, all) =>
      !part.role && all.some((other, i) => i !== index && other.entity === part.entity),
    )
    if (roles.size !== relation.participants.length || unmarkedSelf)
      throw Error(`联系「${relation.name}」重复引用实体时，请给每个参与端不同的角色名。`)
    const key = JSON.stringify([relation.name, [...roles].sort()])
    if (relationships.has(key)) throw Error(`联系「${relation.name}」重复。`)
    relationships.add(key)
  }
  if (
    spec.notation === 'chen' &&
    [...spec.entities, ...spec.relationships].reduce((sum, owner) => sum + owner.attributes.length, 0) >
      ER_LIMITS.chenFields
  )
    throw Error('Chen 画法的独立属性过多，请缩小范围，或确认改用乌鸦脚画法。')
  return spec
}

const textWidth = (text: string) =>
  Array.from(text).reduce((sum, char) => sum + (/^[\x00-\xff]$/.test(char) ? 8 : 14), 0)

function relationEndRole(role: string | undefined, table: string, relation: string) {
  if (!role) return
  const clean = (s: string) => s.normalize('NFKC').replace(/[\s，、,]/gu, '')
  const value = clean(role), label = clean(table).replace(/表$/u, '')
  const endpoint = value.replace(/^(?:被)?(?:(?:发布|领取|发送|接收)的)?(?:引用|关联)?/u, '').replace(/表$/u, '')
  const reference = /^(?:被)?引用/u.test(value)
  return value === clean(relation) || endpoint === label ||
    reference && (endpoint.replace(/[者人]$/u, '') === clean(relation) || endpoint.length >= 2 && label.startsWith(endpoint)) ||
    /^(?:被引用|引用端|被引用端|关联记录)$/u.test(value) ? undefined : role
}

export function compileEr(input: unknown): Candidate {
  const spec = validateErDraft(input)
  const doc = emptyDiagram('er')
  doc.title = spec.title
  doc.erScope = spec.scope
  const crow = spec.notation === 'crow'
  const columns = new Set<number>()
  const rows = new Set<number>()
  const nodes = new Map<string, DiagramNode>()
  const addNode = (
    kind: 'erEntity' | 'erTable' | 'erAttribute' | 'erRelationship',
    label: string,
    x: number,
    y: number,
  ) => {
    const node = makeNode(kind, { x, y })
    node.label = label
    const factor = kind === 'erRelationship' ? 0.55 : kind === 'erEntity' ? 0.86 : 0.75
    node.width = Math.min(300, Math.max(node.width, Math.ceil(textWidth(label) / factor) + 16))
    node.height = Math.max(node.height, 20 + 20 * wrapLabel(label, node.width * factor, 14).length)
    doc.nodes.push(node)
    return node
  }
  const attributes = (owner: DiagramNode, fields: z.infer<typeof field>[]) => {
    for (const field of fields) {
      const node = addNode('erAttribute', field.name, 0, 0)
      node.erKey = field.key
      doc.edges.push(makeEdge(owner.id, node.id, 'erAttributeLink'))
    }
  }
  const ordered =
    spec.scope === 'system'
      ? spec.entities.toSorted((a, b) => (a.module ?? '').localeCompare(b.module ?? '', 'zh-CN'))
      : spec.entities
  const widths = (entity: (typeof ordered)[number]) => Math.min(390, Math.max(
    230, ...[entity.name, entity.module ?? '', ...entity.attributes.map(erColumnText)].map(
      (text) => textWidth(text) + 28,
    ),
  ))
  const stride = crow ? Math.max(...ordered.map(widths)) + 140 : 550
  const columnsPerRow = Math.min(4, Math.ceil(Math.sqrt(ordered.length)))
  let y = 120
  for (let offset = 0; offset < ordered.length; offset += columnsPerRow) {
    const first = doc.nodes.length
    ordered.slice(offset, offset + columnsPerRow).forEach((entity, col) => {
      const x = 120 + col * stride
      const node = addNode(crow ? 'erTable' : 'erEntity', entity.name, x, y)
      node.erModule = entity.module
      if (crow) {
        node.erColumns = entity.attributes.map((column) => ({ ...column, id: newId() }))
        node.width = widths(entity)
        node.height = Math.max(node.height, contentSize(node).height)
      } else {
        attributes(node, entity.attributes)
      }
      nodes.set(entity.id, node)
      columns.add(x - 65)
      columns.add(x + stride - 65)
    })
    rows.add(y - 58)
    y = Math.max(...doc.nodes.slice(first).map((node) => node.y + node.height)) + (crow ? 144 : 196)
    rows.add(y - 64)
  }
  for (const relation of spec.relationships) {
    const participants = relation.participants.map((part) => ({ ...part, node: nodes.get(part.entity)! }))
    if (crow) {
      const [a, b] = participants
      doc.edges.push({
        ...makeEdge(a.node.id, b.node.id, 'erForeignKey'),
        label: relation.name,
        sourceMultiplicity: a.cardinality,
        targetMultiplicity: b.cardinality,
        sourceRole: a.node === b.node ? a.role : relationEndRole(a.role, a.node.label, relation.name),
        targetRole: a.node === b.node ? b.role : relationEndRole(b.role, b.node.label, relation.name),
      })
      continue
    }
    const node = addNode('erRelationship', relation.name, 0, 0)
    attributes(node, relation.attributes)
    const many = participants.filter(({ cardinality }) => cardinality === '*')
    for (const part of participants) {
      const self = participants.filter(({ entity }) => entity === part.entity).length > 1
      // Ordinary overview connectors have entity names on their rectangles already.
      const multiplicity = part.cardinality === '*' ? (many.length === 2 && part === many[0] ? 'M' : 'N') : part.cardinality
      doc.edges.push({
        ...makeEdge(part.node.id, node.id, 'erParticipation'),
        sourceMultiplicity: multiplicity,
        sourceRole: spec.scope === 'system' && !self ? undefined : part.role,
      })
    }
  }
  const warnings = [...spec.assumptions.map((item) => `待确认：${item}`), ...inspectEr(doc)
    .filter(({ code }) => code === 'er.isolated-entity').map(({ message }) => message)]
  if (spec.relationships.some((link) => link.participants.some((part) => !part.cardinality)))
    warnings.push(erMissingCardinalityWarning)
  if (!crow) {
    warnings.push(...layoutChen(doc))
  } else if (doc.nodes.length <= 55 && doc.edges.length <= 75) {
    const { fallbacks, crowdedLabels } = routeOrthogonal(doc, [...columns], [...rows], undefined, true)
    if (fallbacks || doc.edges.some((edge) => crossesNode(doc, edge)))
      warnings.push('部分连线可能经过其他图形，请在预览中核对。')
    if (crowdedLabels) warnings.push('部分联系名称空间不足，应用后可调整。')
  } else warnings.push('图纸较大，请在预览中核对线条交叉和联系归属。')
  return { document: validateDiagram(doc), warnings }
}
