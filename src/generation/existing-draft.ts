import { z } from 'zod'
import { clone, newId, validateDiagram, type Diagram } from '../core/model'
import { validateSpec } from './spec'

const id = z.string().min(1).max(100)
const nodeRow = z.object({ rowId: id, existingId: id.optional(), name: z.string().max(300) }).strict()
const relationRow = z
  .object({
    rowId: id,
    existingId: id.optional(),
    kind: z.enum(['association', 'include', 'extend', 'generalization']),
    source: id,
    target: id,
  })
  .strict()
export const existingUseCaseDraftSchema = z
  .object({
    draftVersion: z.literal(1),
    actors: z.array(nodeRow).min(1).max(6),
    usecases: z.array(nodeRow).min(1).max(18),
    relations: z.array(relationRow).max(40),
  })
  .strict()
export type ExistingUseCaseDraft = z.infer<typeof existingUseCaseDraftSchema>
export type ExistingRelation = ExistingUseCaseDraft['relations'][number]
export type ExistingEdit = {
  createdId?: string
  base: Diagram
  boundaryId?: string
  token: string
  draft: ExistingUseCaseDraft
  draftRevision: number
}
export function readExisting(input: Diagram): ExistingEdit {
  const base = clone(validateDiagram(input)),
    boundaries = base.nodes.filter((n) => n.kind === 'boundary'),
    boundary = boundaries[0]
  if (
    base.diagramType !== 'usecase' ||
    boundaries.length > 1 ||
    boundary?.parentId ||
    base.nodes.some((n) =>
      n.kind === 'actor'
        ? !!n.parentId
        : n.kind === 'usecase'
          ? n.parentId !== boundary?.id
          : n.kind !== 'boundary',
    )
  )
    throw Error('修改结构支持无外框用例图或所有用例归属单个系统边界的用例图；请先在画布调整')
  if (base.edges.some((edge) => edge.pendingRelation)) throw Error('请先在画布接好待连接的关系，再修改结构。')
  const node = (n: Diagram['nodes'][number]) => ({ rowId: n.id, existingId: n.id, name: n.label })
  const edit: ExistingEdit = {
    base,
    boundaryId: boundary?.id,
    token: newId(),
    draftRevision: 0,
    draft: {
      draftVersion: 1,
      actors: base.nodes.filter((n) => n.kind === 'actor').map(node),
      usecases: base.nodes.filter((n) => n.kind === 'usecase').map(node),
      relations: base.edges.map((e) => ({
        rowId: e.id,
        existingId: e.id,
        kind: e.kind as ExistingRelation['kind'],
        source: e.source,
        target: e.target,
      })),
    },
  }
  validateExisting(edit)
  return edit
}
export function validateExisting(edit: ExistingEdit): ExistingUseCaseDraft {
  const result = existingUseCaseDraftSchema.safeParse(edit.draft)
  if (!result.success)
    throw Error('结构应包含 1～6 个参与者、1～18 个用例、最多 40 条关系；请检查空项或非法字段')
  const d = result.data,
    rows = [...d.actors, ...d.usecases, ...d.relations],
    sourceIds = new Set([...edit.base.nodes, ...edit.base.edges].map((n) => n.id))
  if (new Set(rows.map((r) => r.rowId)).size !== rows.length) throw Error('结构行编号重复')
  for (const [kind, list] of [
    ['actor', d.actors],
    ['usecase', d.usecases],
  ] as const) {
    for (const row of list) {
      const original = edit.base.nodes.find((n) => n.id === row.existingId)
      if (
        row.existingId
          ? !original || original.kind !== kind || row.rowId !== row.existingId
          : sourceIds.has(row.rowId)
      )
        throw Error('原图对象身份不匹配，请重新读取当前图')
    }
  }
  const kinds = new Map([
    ...d.actors.map((n) => [n.rowId, 'actor'] as const),
    ...d.usecases.map((n) => [n.rowId, 'usecase'] as const),
  ])
  const key = (r: ExistingRelation) =>
    JSON.stringify([
      r.kind,
      ...(r.kind === 'association' ? [r.source, r.target].sort() : [r.source, r.target]),
    ])
  for (const r of d.relations) {
    const original = edit.base.edges.find((e) => e.id === r.existingId)
    if (
      r.existingId
        ? !original ||
          r.rowId !== r.existingId ||
          original.kind !== r.kind ||
          original.source !== r.source ||
          original.target !== r.target
        : sourceIds.has(r.rowId)
    )
      throw Error('原关系不可原地改变类型或端点，请删除旧关系后添加')
    if (!r.existingId && d.relations.some((other) => other.rowId !== r.rowId && key(other) === key(r)))
      throw Error(`第 ${d.relations.indexOf(r) + 1} 条关系重复，请核对已有关系行`)
  }
  validateSpec({
    specVersion: 1,
    title: edit.base.title,
    actors: d.actors.map((n) => ({ id: n.rowId, name: n.name })),
    usecases: d.usecases.map((n) => ({ id: n.rowId, name: n.name })),
    relations: d.relations.map((r) => ({
      kind: r.kind,
      source: r.kind === 'association' && kinds.get(r.source) === 'usecase' ? r.target : r.source,
      target: r.kind === 'association' && kinds.get(r.source) === 'usecase' ? r.source : r.target,
    })),
    assumptions: [],
  })
  return d
}
export function removeDraftNode(draft: ExistingUseCaseDraft, rowId: string): ExistingUseCaseDraft {
  return {
    ...draft,
    actors: draft.actors.filter((n) => n.rowId !== rowId),
    usecases: draft.usecases.filter((n) => n.rowId !== rowId),
    relations: draft.relations.filter((r) => r.source !== rowId && r.target !== rowId),
  }
}
