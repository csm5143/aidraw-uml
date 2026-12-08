import { z } from 'zod'
import { erAttributeRemovalIntent } from './chen-attribute-removal'
import { canConnectDfd, inspectDfd } from '../core/dfd'
import { chenCardinalities, erCardinalities, erCardinalityKey } from '../core/er'
import { makeEdge, newId, type Diagram } from '../core/model'
import { buildLocalEdit, type LocalCandidate, type localOperationsSchema } from './ai-local-edit'
import { listedDfdFlowLines } from './dfd-draft'

const label = z.string().trim().min(1).max(100)
export const courseworkRequirementsSchema = z
  .array(
    z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('transitionGuard'), target: label, event: label, condition: label }).strict(),
      z.object({ kind: z.literal('flow'), from: label, to: label, name: label }).strict(),
      z
        .object({
          kind: z.literal('attribute'),
          owner: label,
          ownerKind: z.enum(['entity', 'relationship']),
          name: label,
        })
        .strict(),
      z
        .object({
          kind: z.literal('cardinality'),
          relationship: label,
          entity: label,
          value: z.enum(chenCardinalities),
        })
        .strict(),
    ]),
  )
  .max(80)
export type CourseworkRequirements = z.infer<typeof courseworkRequirementsSchema>
type Requirement = CourseworkRequirements[number]
type Operation = z.infer<typeof localOperationsSchema>[number]
type Omission = { index: number; message: string; cells: string[]; operations?: Operation[] }

const normalized = (value: string) => value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()
const same = (a: string | undefined, b: string) => !!a && normalized(a) === normalized(b)
export const courseworkRequirementKey = (requirement: Requirement) =>
  JSON.stringify(Object.values(requirement).map(normalized))
const quote = '[「“『]([^」”』\r\n]{1,80})[」”』]'
// Only read an explicit condition, action and quoted destination from the same clause.
const conditionalTransition = new RegExp(
  `^(?:如果|若)?([^则，,：:]{1,40})则([^，,则]{1,24})[，,]\\s*(?:申请|流程|对象)?(?:进入|转入)\\s*${quote}(?:并结束)?$`,
  'u',
)
const attribute = new RegExp(
  `^(?:给|为)?${quote}\\s*(实体|数据表|联系)(?:的)?(?:属性(?:包括|包含|有|为)[：:]?|(?:必须|需要|要)?(?:有|包含|包括|补上|加上|添加))\\s*((?:${quote}\\s*[、和及]?\\s*)+)(?:属性)?$`,
  'u',
)
const cardinality = new RegExp(
  `^${quote}\\s*联系(?:中|里|的)?\\s*${quote}\\s*(?:一)?端(?:的)?\\s*(?:基数|多重性)\\s*(?:为|是|设为|改为|改成|标为|写成|[：:])\\s*(1\\.\\.\\*|0\\.\\.\\*|0\\.\\.1|[1MN*])$`,
  'iu',
)
const titledFlow = new RegExp(
  `^(.{1,55}?)(?:把|将)\\s*${quote}\\s*(?:发送给|提交给|返回给|交给|传给|写入|发送到)\\s*(.{1,55})$`,
  'u',
)
const addressedFlow = new RegExp(
  `^(.{1,55}?)(?:向|给)\\s*(.{1,55}?)(?:提交|发送|提供|返回|传递)\\s*${quote}$`,
  'u',
)
const clean = (value: string) =>
  value
    .trim()
    .replace(/^[「“『]|[」”』]$/gu, '')
    .trim()

export function readCourseworkRequirements(kind: string, sources: string[]): CourseworkRequirements {
  if (kind !== 'dfd' && kind !== 'er' && kind !== 'state') return []
  const requirements = new Map<string, Requirement>()
  const add = (value: Requirement) => {
    if (requirements.size >= 80 || Object.values(value).some((field) => !field.trim() || field.length > 100))
      return
    requirements.set(courseworkRequirementKey(value), value)
  }
  for (const text of sources) {
    if (kind === 'state') {
      for (const clause of text.split(/[。；;！？!?：:\n]/u)) {
        if (/例如|假设|不要|无需|不必|省略|可选|否则/u.test(clause)) continue
        const match = conditionalTransition.exec(clause.trim())
        if (match) add({ kind: 'transitionGuard', target: match[3], event: match[2], condition: match[1] })
      }
      continue
    }
    if (kind === 'dfd') {
      for (const [, from, to, name] of listedDfdFlowLines(text)) {
        if (!/不要|别画|省略|不包含/u.test(from))
          add({ kind: 'flow', from: clean(from), to: clean(to), name: clean(name) })
      }
    }
    for (const line of text.split(/[。；;！？!?，,\n]/u)) {
      const clause = line.trim().replace(/^(?:请|麻烦)?\s*(?:务必|必须|需要|再|还要)?\s*/u, '')
      if (!clause || /不要|不用|无需|不必|别|省略|取消|是否|可选|例如/u.test(clause)) continue
      if (kind === 'dfd') {
        const flow = titledFlow.exec(clause)
        const addressed = addressedFlow.exec(clause)
        if (flow) add({ kind: 'flow', from: clean(flow[1]), to: clean(flow[3]), name: clean(flow[2]) })
        else if (addressed)
          add({ kind: 'flow', from: clean(addressed[1]), to: clean(addressed[2]), name: clean(addressed[3]) })
      } else {
        const field = attribute.exec(clause)
        if (field) {
          for (const [, name] of field[3].matchAll(new RegExp(quote, 'gu')))
            add({
              kind: 'attribute',
              owner: clean(field[1]),
              ownerKind: field[2] === '联系' ? 'relationship' : 'entity',
              name: clean(name),
            })
        }
        const count = cardinality.exec(clause)
        if (count)
          add({
            kind: 'cardinality',
            relationship: clean(count[1]),
            entity: clean(count[2]),
            value: count[3].toUpperCase() as (typeof chenCardinalities)[number],
          })
      }
    }
  }
  return [...requirements.values()]
}

export function reconcileCourseworkRequirements(
  previous: CourseworkRequirements,
  incoming: CourseworkRequirements,
  prompt: string,
  before: Diagram,
  after: Diagram,
) {
  const revised = new Map(
    [...previous, ...incoming].map((requirement) => [courseworkRequirementKey(requirement), requirement]),
  )
  for (const [, from, to] of prompt.matchAll(
    new RegExp(`${quote}\\s*(?:改叫|改名为|重命名为)\\s*${quote}`, 'gu'),
  )) {
    const matches = [...revised.values()].filter(
      (item) => 'name' in item && same(item.name, from),
    )
    if (matches.length !== 1) continue
    const [old] = matches
    const replacement = { ...old, name: to } as Requirement
    if (
      inspectCourseworkCoverage(before, [old]).length ||
      !inspectCourseworkCoverage(after, [old]).length ||
      inspectCourseworkCoverage(after, [replacement]).length
    )
      continue
    revised.delete(courseworkRequirementKey(old))
    revised.set(courseworkRequirementKey(replacement), replacement)
  }
  const removedAttributes = after.diagramType === 'er' &&
    before.nodes.some(({ kind }) => kind === 'erAttribute') &&
    !after.nodes.some(({ kind }) => kind === 'erAttribute') &&
    erAttributeRemovalIntent(prompt)
  return [...revised.values()].filter((item) => !removedAttributes || item.kind !== 'attribute').slice(0, 80)
}

export function inspectCourseworkCoverage(doc: Diagram, requirements: CourseworkRequirements): Omission[] {
  const nodes = new Map(doc.nodes.map((node) => [node.id, node]))
  const linked = (id: string, kind: 'erAttributeLink' | 'erParticipation') =>
    doc.edges
      .filter((edge) => edge.kind === kind && (edge.source === id || edge.target === id))
      .map((edge) => ({
        edge,
        end: edge.source === id ? ('target' as const) : ('source' as const),
        other: nodes.get(edge.source === id ? edge.target : edge.source),
      }))

  return requirements.flatMap((requirement, index): Omission[] => {
    if (doc.diagramType === 'state' && requirement.kind === 'transitionGuard') {
      const { target, event, condition } = requirement
      const targets = doc.nodes.filter((node) => node.kind === 'state' && same(node.label, target))
      const incoming = doc.edges.filter((edge) => edge.kind === 'transition' && targets.some((node) => node.id === edge.target))
      const matching = incoming.filter((edge) => same(edge.trigger, event) || same(edge.effect, event))
      const candidates = matching.length ? matching : incoming
      if (candidates.some((edge) => [edge.guard, edge.trigger, edge.effect].some((value) => value?.includes(condition)))) return []
      const [edge] = matching
      const conflicting = requirements.some((other) => other.kind === 'transitionGuard' &&
        same(other.target, target) && same(other.event, event) && !same(other.condition, condition))
      return [{
        index, cells: candidates.map(({ id }) => id),
        message: `请核对进入「${target}」的转移。题面要求「${condition}则${event}」。`,
        ...(targets.length === 1 && matching.length === 1 && !edge.guard && !conflicting && {
          operations: [{ type: 'editRelation', id: edge.id, fields: { guard: condition } }],
        }),
      }]
    }
    if (doc.diagramType === 'dfd' && requirement.kind === 'flow') {
      const { from, to, name } = requirement
      const endpoints = (value: string) =>
        doc.nodes.filter(
          (node) =>
            ['dfdExternal', 'dfdProcess', 'dfdStore'].includes(node.kind) &&
            (same(node.label, value) || same(node.dfdNumber, value)),
        )
      const sources = endpoints(from)
      const targets = endpoints(to)
      const outgoing = new Set(sources.map(({ id }) => id))
      const incoming = new Set(targets.map(({ id }) => id))
      const flows = doc.edges.filter(({ kind, label }) => kind === 'dfdFlow' && same(label, name))
      if (flows.some(({ source, target }) => outgoing.has(source) && incoming.has(target))) return []
      const title = `${from} → ${to}（${name}）`
      const reverse = flows.find(({ source, target }) => incoming.has(source) && outgoing.has(target))
      if (reverse) return [{ index, cells: [reverse.id], message: `「${title}」的方向与题面相反，请核对。` }]
      const cells = [...outgoing, ...incoming]
      if (sources.length !== 1 || targets.length !== 1)
        return [
          {
            index,
            cells,
            message: `请确认「${title}」的${!sources.length || sources.length > 1 ? `起点「${from}」` : `终点「${to}」`}对应哪个图元。`,
          },
        ]
      const [source] = sources
      const [target] = targets
      const message = `缺少题面数据流「${title}」。`
      const otherEnds = flows.filter((edge) => edge.source === source.id || edge.target === target.id)
      if (otherEnds.length)
        return [
          {
            index,
            cells: otherEnds.map(({ id }) => id),
            message: `图中有同名数据流「${name}」，但端点与「${title}」不一致。请确认要改接还是另加一条。`,
          },
        ]
      if (!canConnectDfd(source.kind, target.kind, source.id === target.id))
        return [{ index, cells, message }]
      const edge = { ...makeEdge(source.id, target.id, 'dfdFlow'), label: name }
      if (
        doc.dfdContext &&
        inspectDfd({ ...doc, edges: [...doc.edges, edge] }).some(({ code }) => code === 'dfd.unbalanced')
      )
        return [{ index, cells, message: `请先核对父图和子图的边界，再补齐「${title}」。` }]
      return [
        {
          index,
          cells,
          message,
          operations: [
            {
              type: 'addRelation',
              kind: 'dfdFlow',
              id: edge.id,
              source: source.id,
              target: target.id,
              fields: { label: name },
            },
          ],
        },
      ]
    }
    if (doc.diagramType !== 'er') return []
    if (requirement.kind === 'attribute') {
      const { owner, ownerKind, name } = requirement
      const owners = doc.nodes.filter(
        (node) =>
          same(node.label, owner) &&
          (ownerKind === 'relationship'
            ? node.kind === 'erRelationship'
            : node.kind === 'erEntity' || node.kind === 'erTable'),
      )
      const subject = `「${owner}」${ownerKind === 'relationship' ? '联系' : '实体'}`
      if (owners.length !== 1)
        return [
          {
            index,
            cells: owners.map(({ id }) => id),
            message: `请确认${subject}对应哪个图元，再核对属性「${name}」。`,
          },
        ]
      const [node] = owners
      if (
        node.erColumns?.some((column) => same(column.name, name)) ||
        linked(node.id, 'erAttributeLink').some(({ other }) => same(other?.label, name))
      )
        return []
      if (node.kind === 'erTable')
        return [
          {
            index,
            cells: [node.id],
            message: `${subject}缺少字段「${name}」。`,
            ...(node.erColumns!.length < 40 && {
              operations: [{ type: 'setErColumn', id: node.id, fields: { name } }],
            }),
          },
        ]
      const elsewhere = doc.nodes.filter(({ kind, label }) => kind === 'erAttribute' && same(label, name))
      if (elsewhere.length)
        return [
          {
            index,
            cells: [node.id, ...elsewhere.map(({ id }) => id)],
            message: `「${name}」已在图中出现，但未归属${subject}。请确认应移动属性还是分别保留。`,
          },
        ]
      const id = newId()
      return [
        {
          index,
          cells: [node.id],
          message: `${subject}缺少属性「${name}」。`,
          operations: [
            { type: 'addNode', id, kind: 'erAttribute', name, near: node.id },
            { type: 'addRelation', id: newId(), kind: 'erAttributeLink', source: node.id, target: id },
          ],
        },
      ]
    }
    if (requirement.kind === 'cardinality') {
      const { relationship, entity, value } = requirement
      const relations = doc.nodes.filter(
        ({ kind, label }) => kind === 'erRelationship' && same(label, relationship),
      )
      const chen = relations.flatMap(({ id }) =>
        linked(id, 'erParticipation').filter(({ other }) => same(other?.label, entity)),
      )
      const crow = doc.edges.flatMap((edge) =>
        edge.kind === 'erForeignKey' && same(edge.label, relationship)
          ? (['source', 'target'] as const)
              .filter((end) => same(nodes.get(edge[end])?.label, entity))
              .map((end) => ({ edge, end }))
          : [],
      )
      const matches = [...chen, ...crow]
      const subject = `「${relationship}」联系的「${entity}」端`
      if (matches.length !== 1)
        return [
          {
            index,
            cells: matches.map(({ edge }) => edge.id),
            message: `请确认${subject}，题面基数为 ${value}。`,
          },
        ]
      const [{ edge, end }] = matches
      const field = `${end}Multiplicity` as const
      const current = edge[field]
      if (current && erCardinalityKey(current, edge.kind) === erCardinalityKey(value, edge.kind)) return []
      if (current)
        return [
          { index, cells: [edge.id], message: `${subject}标为 ${current}，题面写的是 ${value}，请核对。` },
        ]
      const conflict = requirements.some(
        (other) =>
          other.kind === 'cardinality' &&
          same(other.relationship, relationship) &&
          same(other.entity, entity) &&
          other.value !== value,
      )
      const permitted: readonly string[] = edge.kind === 'erForeignKey' ? erCardinalities : chenCardinalities
      return [
        {
          index,
          cells: [edge.id],
          message: `${subject}缺少题面基数 ${value}。`,
          ...(!conflict &&
            permitted.includes(value) && {
              operations: [{ type: 'editRelation', id: edge.id, fields: { [field]: value } }],
            }),
        },
      ]
    }
    return []
  })
}

export function previewCourseworkFill(
  doc: Diagram,
  requirements: CourseworkRequirements,
  index: number,
): LocalCandidate {
  const omission = inspectCourseworkCoverage(doc, requirements).find((item) => item.index === index)
  if (!omission?.operations) throw Error('这条要求需要先明确目标或业务规则。')
  const candidate = buildLocalEdit(doc, omission.operations)
  if (inspectCourseworkCoverage(candidate.document, requirements).some((item) => item.index === index))
    throw Error('本次修改未能补齐题面要求。请核对目标后再试。')
  return candidate
}
