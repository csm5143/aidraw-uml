import { z } from 'zod'
import type { Diagram, DiagramEdge, Issue, NodeKind, RelationKind } from './model'

export const erKinds = ['erEntity', 'erAttribute', 'erRelationship', 'erTable'] as const
export const erRelations = ['erAttributeLink', 'erParticipation', 'erForeignKey'] as const
export function isErRelation(kind: unknown): kind is (typeof erRelations)[number] {
  return erRelations.some((relation) => relation === kind)
}

export function inferErRelation(source?: NodeKind, target?: NodeKind, self = false) {
  if (source && target) return erRelations.find((kind) => canConnectEr(source, target, kind, self))
}

export function erCardinalityKey(value: string, kind: RelationKind) {
  const key = value.toUpperCase().replace(/\.\.[MN]$/, '..*')
  return kind === 'erForeignKey' && /^[MN]$/.test(key) ? '*' : key
}

export function parseErCardinality(text: string, kind: RelationKind) {
  const value = text.normalize('NFKC').trim()
  if (!value) return undefined
  const allowed: readonly string[] = kind === 'erForeignKey' ? erCardinalities : chenCardinalities
  if (!allowed.includes(erCardinalityKey(value, kind))) throw Error('可填写 1、n、m、0..1、0..* 或 1..* 等基数')
  return value
}
export const erKeys = ['none', 'pk', 'fk', 'pk-fk'] as const
export const erKeySchema = z.enum(erKeys)
export const erKeyNames = { none: '', pk: 'PK', fk: 'FK', 'pk-fk': 'PK/FK' } as const
export const erCardinalities = ['1', '0..1', '0..*', '1..*', '*'] as const
export const chenCardinalities = [...erCardinalities, 'M', 'N'] as const
export const erMissingCardinalityWarning = '有参与端未标基数，请按业务规则补充。'
export const erScopeSchema = z.enum(['module', 'system'])
const fieldName = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[^\r\n]+$/u)
export const erColumnSchema = z
  .object({
    id: z.string().min(1).max(100),
    name: fieldName,
    dataType: z
      .string()
      .trim()
      .max(100)
      .regex(/^[^\r\n]*$/u)
      .optional(),
    key: erKeySchema.optional(),
  })
  .strict()

export const erDiagramPattern =
  /(?:系统\s*)?(?:E\s*[-‐‑–—－]?\s*R\s*(?:图|D\b|diagram\b)|实体\s*[-－—]?\s*(?:关系|(?:及(?:其)?)?属性)图)/iu
export const systemErPattern = /(?:系统|全系统|全局|总体)\s*(?:的\s*)?(?:E\s*[-‐‑–—－]?\s*R|实体)|(?:E\s*[-‐‑–—－]?\s*R|实体关系)\s*(?:总图|总体图)/iu
export const erImageRedraw = (prompt: string) =>
  erDiagramPattern.test(prompt) &&
  /(?:按|照着?|参考|根据|依据).{0,16}(?:参考图|截图|图片|图|附件)|重画|重绘|转成(?:可编辑)?/u.test(prompt) &&
  /画|绘|生成|转成/u.test(prompt) &&
  !/^(?:请问|怎么|如何|什么是)|修改当前/u.test(prompt.trim())

export function canConnectEr(source: NodeKind, target: NodeKind, kind: RelationKind, self: boolean) {
  if (kind === 'erForeignKey') return source === 'erTable' && target === 'erTable'
  if (self) return false
  const ends = [source, target]
  if (kind === 'erParticipation') return ends.includes('erEntity') && ends.includes('erRelationship')
  return (
    kind === 'erAttributeLink' &&
    ends.includes('erAttribute') &&
    (ends.includes('erEntity') || ends.includes('erRelationship'))
  )
}

export function hasErCardinality(edge: DiagramEdge, nodeKind: NodeKind) {
  return edge.kind === 'erForeignKey' || (edge.kind === 'erParticipation' && nodeKind === 'erEntity')
}

const columnsKey = (value: string) => value.normalize('NFKC').toLowerCase()

export function validateErDocument(doc: Diagram) {
  if (doc.erScope && doc.diagramType !== 'er') throw Error('E-R 范围只能用于 E-R 图。')
  const attributes = new Set<string>()
  const nodes = new Map(doc.nodes.map((node) => [node.id, node]))
  for (const node of doc.nodes) {
    if ((node.kind === 'erTable') !== !!node.erColumns) throw Error('数据表需要独立的字段数据。')
    if (node.erKey && node.kind !== 'erAttribute') throw Error('属性键标识只能用于 E-R 属性。')
    if (node.erModule && node.kind !== 'erEntity' && node.kind !== 'erTable')
      throw Error('业务模块只能标在实体或数据表上。')
    if (!node.erColumns) continue
    if (
      new Set(node.erColumns.map(({ id }) => id)).size !== node.erColumns.length ||
      new Set(node.erColumns.map(({ name }) => columnsKey(name))).size !== node.erColumns.length
    )
      throw Error(`「${node.label}」的数据表字段名称或编号重复。`)
  }
  for (const edge of doc.edges) {
    const source = nodes.get(edge.source)
    const target = nodes.get(edge.target)
    if (!source || !target || !(erRelations as readonly string[]).includes(edge.kind)) continue
    if (edge.kind === 'erAttributeLink') {
      const attribute = source.kind === 'erAttribute' ? source : target
      if (attributes.has(attribute.id)) throw Error(`属性「${attribute.label}」只能归属一个实体或联系。`)
      attributes.add(attribute.id)
    }
    for (const end of ['source', 'target'] as const) {
      const value = edge[`${end}Multiplicity`]
      const node = end === 'source' ? source : target
      const allowed: readonly string[] = edge.kind === 'erParticipation' ? chenCardinalities : erCardinalities
      if (value && (!hasErCardinality(edge, node.kind) || !allowed.includes(erCardinalityKey(value, edge.kind))))
        throw Error(`E-R 基数只能填写在实体或数据表端，当前关系可使用 ${allowed.join('、')}。`)
    }
  }
}

export function inspectEr(doc: Diagram): Issue[] {
  if (doc.diagramType !== 'er') return []
  const issues: Issue[] = []
  const nodes = new Map(doc.nodes.map((node) => [node.id, node]))
  const connected = new Set<string>()
  const relationshipEntities = new Set<string>()
  const participants = new Map<string, number>()
  const owned = new Map<string, Set<string>>()
  const systemOverview = doc.erScope === 'system' &&
    doc.nodes.filter(({ kind }) => kind === 'erEntity' || kind === 'erTable').length > 1
  for (const edge of doc.edges) {
    const source = nodes.get(edge.source), target = nodes.get(edge.target)
    if (!source || !target) continue
    if (edge.kind === 'erAttributeLink') {
      const [attribute, owner] = source.kind === 'erAttribute' ? [source, target] : [target, source]
      connected.add(attribute.id)
      const names = owned.get(owner.id) ?? new Set<string>()
      const key = columnsKey(attribute.label.trim())
      if (names.has(key)) issues.push({ code: 'er.duplicate-attribute', id: attribute.id, ids: [owner.id, attribute.id],
        severity: 'warning', message: `「${owner.label}」重复使用属性名「${attribute.label}」。` })
      names.add(key)
      owned.set(owner.id, names)
    } else if (edge.kind === 'erParticipation' || edge.kind === 'erForeignKey') {
      for (const [end, node] of [['source', source], ['target', target]] as const) {
        if (node.kind === 'erRelationship') participants.set(node.id, (participants.get(node.id) ?? 0) + 1)
        else relationshipEntities.add(node.id)
        if (hasErCardinality(edge, node.kind) && !edge[`${end}Multiplicity`]) {
          const relation = source.kind === 'erRelationship' ? source.label : target.kind === 'erRelationship' ? target.label : edge.label
          issues.push({ code: 'er.unspecified-cardinality', id: edge.id, ids: [edge.id, node.id], severity: 'info',
            message: `「${relation || '联系'}」的「${node.label}」端未标基数，请按题面确认。` })
        }
      }
    }
  }
  for (const node of doc.nodes) {
    if (node.kind === 'erAttribute' && !connected.has(node.id)) issues.push({ code: 'er.unowned-attribute', id: node.id,
      severity: 'warning', message: `属性「${node.label}」未连接所属实体或联系。` })
    if (systemOverview && (node.kind === 'erEntity' || node.kind === 'erTable') && !relationshipEntities.has(node.id))
      issues.push({ code: 'er.isolated-entity', id: node.id, severity: 'warning',
        message: `实体「${node.label}」未接入总图的联系，请核对关系依据。` })
    const count = participants.get(node.id) ?? 0
    if (node.kind === 'erRelationship' && (count === 1 || (!count && doc.erScope === 'system')))
      issues.push({ code: 'er.incomplete-relationship', id: node.id, severity: 'warning', message: `联系「${node.label}」的参与端不完整。` })
  }
  return issues
}

const fork = 'M0 -6 L9 0 M9 0 L0 6'
const optional = 'M19 0 a4 4 0 1 0 -8 0 a4 4 0 1 0 8 0 Z'
const one = 'M15 -6 V6'
export const erCrowMarkers = {
  'er-one': 'M2 -6 V6 ' + one,
  'er-optional-one': 'M2 -6 V6 ' + optional,
  'er-optional-many': fork + ' ' + optional,
  'er-required-many': fork + ' ' + one,
  'er-many': fork,
} as const
type ErMarker = keyof typeof erCrowMarkers
const cardinalityMarkers: Record<(typeof erCardinalities)[number], ErMarker> = {
  '1': 'er-one',
  '0..1': 'er-optional-one',
  '0..*': 'er-optional-many',
  '1..*': 'er-required-many',
  '*': 'er-many',
}
export function erCrowMarker(value?: string) {
  const key = value && erCardinalityKey(value, 'erForeignKey')
  return key && Object.hasOwn(cardinalityMarkers, key)
    ? cardinalityMarkers[key as keyof typeof cardinalityMarkers]
    : undefined
}
