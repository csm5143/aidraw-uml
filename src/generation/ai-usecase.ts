import { z } from 'zod'
import { clone, newId } from '../core/model'
import { existingUseCaseDraftSchema, type ExistingUseCaseDraft } from './existing-draft'
import { validateSpec } from './spec'
import { AI_DIAGRAM_KINDS } from './ai-draft'

export const AI_DIAGRAM_PATH = '/api/diagrams/generate'
export const AI_PROMPT_LIMIT = 8000
const prompt = z.string().trim().min(1).max(AI_PROMPT_LIMIT)
const id = z.string().trim().min(1).max(100)
const name = z.string().trim().min(1).max(100)
const relation = z.enum(['association', 'include', 'extend', 'generalization'])
export const aiRequestSchema = z.discriminatedUnion('mode', [
  z
    .object({ mode: z.literal('generate'), prompt, diagramType: z.enum(AI_DIAGRAM_KINDS).optional() })
    .strict(),
  z.object({ mode: z.literal('edit'), prompt, title: name, draft: existingUseCaseDraftSchema }).strict(),
])
export type AiRequest = z.infer<typeof aiRequestSchema>

export const aiChangesSchema = z
  .object({
    operations: z
      .array(
        z.discriminatedUnion('type', [
          z.object({ type: z.literal('rename'), id, name }).strict(),
          z.object({ type: z.literal('addActor'), id, name }).strict(),
          z.object({ type: z.literal('addUseCase'), id, name }).strict(),
          z.object({ type: z.literal('addRelation'), kind: relation, source: id, target: id }).strict(),
          z.object({ type: z.literal('removeRelation'), id }).strict(),
        ]),
      )
      .min(1)
      .max(20),
  })
  .strict()
export type AiChanges = z.infer<typeof aiChangesSchema>

export const aiQuestionSchema = z.object({ question: z.string().trim().min(1).max(200) }).strict()

export function applyAiOperations(
  input: ExistingUseCaseDraft,
  changes: AiChanges,
  title: string,
): ExistingUseCaseDraft {
  const draft = clone(input)
  const nodes = new Map([...draft.actors, ...draft.usecases].map((node) => [node.rowId, node]))
  const originalIds = new Set([...nodes.keys(), ...draft.relations.map((edge) => edge.rowId)])
  const findNode = (id: string) => {
    const node = nodes.get(id)
    if (!node) throw Error('修改引用了不存在的图形')
    return node
  }
  for (const change of changes.operations) {
    switch (change.type) {
      case 'rename':
        findNode(change.id).name = change.name
        break
      case 'addActor':
      case 'addUseCase': {
        if (originalIds.has(change.id) || nodes.has(change.id)) throw Error('新增图形编号重复')
        const node = { rowId: newId(), name: change.name }
        nodes.set(change.id, node)
        ;(change.type === 'addActor' ? draft.actors : draft.usecases).push(node)
        break
      }
      case 'addRelation': {
        const source = findNode(change.source)
        const target = findNode(change.target)
        if (
          change.kind === 'association' &&
          (!draft.actors.includes(source) || !draft.usecases.includes(target))
        )
          throw Error('关联应从参与者连接到用例')
        if (
          draft.relations.some(
            (edge) =>
              edge.kind === change.kind &&
              ((edge.source === source.rowId && edge.target === target.rowId) ||
                (change.kind === 'association' &&
                  edge.source === target.rowId &&
                  edge.target === source.rowId)),
          )
        )
          throw Error('已存在这条关系')
        draft.relations.push({
          rowId: newId(),
          kind: change.kind,
          source: source.rowId,
          target: target.rowId,
        })
        break
      }
      case 'removeRelation': {
        const index = draft.relations.findIndex((edge) => edge.rowId === change.id)
        if (index < 0) throw Error('修改引用了不存在的连线')
        draft.relations.splice(index, 1)
        break
      }
    }
  }
  const actorIds = new Set(draft.actors.map((node) => node.rowId))
  validateSpec({
    specVersion: 1,
    title,
    actors: draft.actors.map((node) => ({ id: node.rowId, name: node.name })),
    usecases: draft.usecases.map((node) => ({ id: node.rowId, name: node.name })),
    relations: draft.relations.map(({ kind, source, target }) =>
      kind === 'association' && actorIds.has(target)
        ? { kind, source: target, target: source }
        : { kind, source, target },
    ),
    assumptions: [],
  })
  return draft
}
