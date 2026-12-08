import { erCardinalityKey, parseErCardinality } from '../core/er'
import type { Diagram, DiagramEdge } from '../core/model'

type Participant = { edge: DiagramEdge; end: 'source' | 'target'; entity: string }
type CardinalityEdit = {
  type: 'editRelation'
  id: string
  fields: Partial<Pick<DiagramEdge, 'sourceMultiplicity' | 'targetMultiplicity'>>
}

const pair = /^([\d*MN.]+)\s*:\s*([\d*MN.]+)$/iu
const value = '([\\d*MN.]+(?:\\s*:\\s*[\\d*MN.]+)?)'
const assignment = '(?:的)?\\s*(?:基数\\s*(?:改[成为]|设为|补为|补上)?|(?:补上|标上|补为|设为|改成|改为)(?:文档明确写出的)?)\\s*'
const selectedCommand = new RegExp(
  '^(?:给|把|将)?\\s*(?:这(?:条|根)|选中(?:的)?(?:这(?:条|根))?)\\s*(?:联系|关系|连线|线)' +
  assignment + value + '(?:\\s*(?:的)?基数)?$', 'iu',
)
const namedCommand = new RegExp(
  '^(?:给|把|将)\\s*「([^」]+)」\\s*(?:和|与)\\s*「([^」]+)」\\s*(?:之间|间)?(?:的)?(?:联系|关系)' +
  assignment + value + '(?:\\s*(?:的)?基数)?$', 'iu',
)

function chenParticipants(document: Diagram) {
  const nodes = new Map(document.nodes.map((node) => [node.id, node]))
  const relationships = new Map<string, Participant[]>()
  for (const edge of document.edges) {
    if (edge.kind !== 'erParticipation' || edge.pendingRelation) continue
    const source = nodes.get(edge.source)
    const target = nodes.get(edge.target)
    const end = source?.kind === 'erEntity' ? 'source' : 'target'
    const entity = end === 'source' ? source : target
    const relationship = end === 'source' ? target : source
    if (entity?.kind !== 'erEntity' || relationship?.kind !== 'erRelationship') continue
    const participants = relationships.get(relationship.id) ?? []
    participants.push({ edge, end, entity: entity.label.normalize('NFKC').trim() })
    relationships.set(relationship.id, participants)
  }
  return relationships
}

function cardEdits(participants: Participant[], values: string[]) {
  const operations: CardinalityEdit[] = participants.flatMap(({ edge, end }, index) => {
    const field = end === 'source' ? 'sourceMultiplicity' : 'targetMultiplicity'
    const value = values[index]
    if (edge[field] === value) return []
    return [{ type: 'editRelation', id: edge.id, fields: { [field]: value } }]
  })
  return operations.length
    ? { action: 'edit' as const, operations }
    : { action: 'reply' as const, message: '该联系已标有所指定的基数。' }
}

export function resolveChenCardinalityEdit(prompt: string, { document, selected }: { document: Diagram; selected: string[] }) {
  if (document.diagramType !== 'er') return
  const command = prompt.trim().normalize('NFKC')
    .replace(/^请(?:你|帮我)?\s*/u, '')
    .replace(/[。！!]$/u, '')
    .trim()
  const named = namedCommand.exec(command)
  const relative = selectedCommand.exec(command)
  if (!named && !relative) return
  const relationships = chenParticipants(document)
  if (!relationships.size) return
  const question = (message: string) => ({ action: 'question' as const, message })
  const raw = named?.[3] ?? relative![1]
  const ratio = pair.exec(raw)
  let values: string[]
  try {
    values = (ratio ? [ratio[1], ratio[2]] : [raw]).map(
      (value) => erCardinalityKey(parseErCardinality(value, 'erParticipation')!, 'erParticipation'),
    )
  } catch (error) {
    return question(error instanceof Error ? error.message : '请明确要填写的基数。')
  }
  if (named) {
    if (values.length !== 2) return question('请分别给出两个实体端的基数，例如按名称顺序填写 1:N。')
    const [, first, second] = named
    if (first.trim() === second.trim()) return question('请先选中要修改的参与连线，并给出这一端的基数。')
    const matches = [...relationships].flatMap(([id, participants]) => {
      const left = participants.filter(({ entity }) => entity === first.trim())
      const right = participants.filter(({ entity }) => entity === second.trim())
      return participants.length === 2 && left.length === 1 && right.length === 1
        ? [{ id, participants: [left[0], right[0]] }] : []
    })
    const selectedMatch = matches.filter(({ id, participants }) =>
      selected.length === 1 && (id === selected[0] || participants.some(({ edge }) => edge.id === selected[0])),
    )
    const match = matches.length === 1 ? matches[0] : selectedMatch.length === 1 ? selectedMatch[0] : undefined
    if (!match) return question('请核对实体名，并选中这两个实体之间要修改的联系菱形或一端连线。')
    return cardEdits(match.participants, values)
  }

  const active = selected.length === 1 ? selected[0] : undefined
  const participants = relationships.get(active ?? '') ??
    [...relationships.values()].find((items) => items.some(({ edge }) => edge.id === active))
  if (!participants) return question('请选中要修改的联系菱形或一条实体连线。')
  if (values.length === 1) {
    const participant = participants.find(({ edge }) => edge.id === active)
    if (!participant) return question('请选中要填写基数的实体连线，再发这条指令。')
    return cardEdits([participant], values)
  }
  if (participants.length !== 2) return question('请分别选中要填写基数的实体连线，并给出这一端的基数。')
  if (values[0] === values[1]) return cardEdits(participants, values)
  // A single selected half does not identify which entity belongs on the 1 side.
  const compatible = [values, values.toReversed()].filter((order) =>
    participants.every(({ edge, end }, index) => {
      const current = edge[end === 'source' ? 'sourceMultiplicity' : 'targetMultiplicity']
      return !current || erCardinalityKey(current, edge.kind) === erCardinalityKey(order[index], edge.kind)
    }),
  )
  if (compatible.length !== 1)
    return question('请说明「' + participants[0].entity + '」和「' + participants[1].entity + '」两端分别标哪个基数。')
  return cardEdits(participants, compatible[0])
}
