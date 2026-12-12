import type { z } from 'zod'
import { edgeCaption } from '../core/uml'
import {
  type localCanvasSchema,
  type localOperationsSchema,
  resolveNamedRename,
  resolveSelectedRename,
  semanticCanvas,
} from './ai-local-edit'
import type { AiMemoryBatch } from './ai-memory'

type LocalCanvas = z.infer<typeof localCanvasSchema>
type Operation = z.infer<typeof localOperationsSchema>[number]
type TextOperation = Extract<Operation, { type: 'rename' | 'editRelation' }>

export type LocalRenameFocus = {
  canvas: LocalCanvas
  operation: TextOperation
  sourceTurnId?: number
}

const supportedNodeKinds = new Set([
  'actor', 'usecase', 'class', 'interface', 'action', 'activityObject', 'decision',
  'state', 'choice', 'lifeline', 'functionRoot', 'functionModule', 'text', 'textbox',
])

const trimCommand = (value: string) => value.trim().replace(/[。！!]$/u, '').trim()
const pastRuleEdit =
  /^(?:请\s*)?(?:按|照|沿用|遵循)(?:之前|前面|先前|此前|上次|原来)(?:已经?|已)?(?:确认|约定|定下)?(?:的)?(?:规则|要求|约定)\s*(?:改|修改|调整)(?:这张|当前(?:的)?)(?:图纸|画布|图)$/u
const confirmation = /^(?:(?:已确认|确认|已纠正)规则|(?:请)?记住(?:这条|以下)?(?:规则|要求))\s*[:：]\s*/u
const onPhrase =
  /^(?:以后|今后|下次)(?:当)?我说\s*[「“]([^」”\n]+)[」”]\s*(?:的时候|时)[，,：:]\s*/u
const reminders =
  /(?:[。！!]\s*)?(?:(?:这条|该)规则(?:只|仅)适用于(?:当前图纸?|这张图)[。！!]\s*)?(?:请)?先记住[，,]\s*(?:暂时|现在)(?:不要|不用)(?:修改|改动)(?:图纸|这张图|当前图)[。！!]?$/u
const singleDrawing =
  /[。！!]\s*(?:这条|该)规则(?:只|仅)适用于(?:当前图纸?|这张图)[。！!]?$/u

function recalledRename(prompt: string, canvas: LocalCanvas, recalled: AiMemoryBatch) {
  if (!pastRuleEdit.test(trimCommand(prompt))) return
  const target = [...canvas.document.nodes, ...canvas.document.edges].find(({ id }) => id === canvas.selected[0])
  const oldLabel = target?.label?.trim()
  if (!oldLabel || [...canvas.document.nodes, ...canvas.document.edges]
    .filter(({ label }) => label?.trim() === oldLabel).length !== 1) return

  let match: { operation: TextOperation; sourceTurnId: number } | undefined
  let conflicting = false
  for (const turn of recalled) {
    if (turn.role !== 'user' || (turn.scopeId && turn.scopeId !== canvas.document.id)) continue
    const prefix = confirmation.exec(turn.text.trim())
    if (!prefix) {
      // An earlier unstructured correction can change the authorization. Leave that case to full context.
      if (turn.text.includes(oldLabel) && /改|换|恢复|撤销|撤回|保留|沿用|不动/u.test(turn.text)) return
      continue
    }
    const statement = turn.text.trim().slice(prefix[0].length)
    const invocation = onPhrase.exec(statement)
    if (invocation && trimCommand(invocation[1]) !== trimCommand(prompt)) continue
    const command = statement.slice(invocation?.[0].length ?? 0).replace(reminders, '').replace(singleDrawing, '')
    const resolved = resolveNamedRename(command.trim(), canvas)
    const operation = resolved?.action === 'edit' && resolved.operations[0]
    if (!turn.scopeId || !operation || !isTextOperation(operation) || operation.id !== target?.id) return
    if (/^已纠正规则\s*[:：]/u.test(turn.text.trim())) conflicting = false
    else if (match && !matchesLocalTextEdit(match, [operation])) conflicting = true
    match = { operation, sourceTurnId: turn.id }
  }
  return conflicting ? undefined : match
}

function isTextOperation(operation: Operation): operation is TextOperation {
  return operation.type === 'rename' || (operation.type === 'editRelation' &&
    Object.keys(operation.fields).length === 1 && typeof operation.fields.label === 'string')
}

function relationText(prompt: string, canvas: LocalCanvas): TextOperation | undefined {
  const match =
    /^(?:请\s*)?(?:只\s*)?(?:把|将)?\s*(?:选中(?:的)?(?:这条)?|这条)\s*(?:连线|控制流|转移|状态转移)的(分支条件|守卫条件|条件|触发事件|触发器)\s*(?:改成|改为|设为)\s*[「“]([^」”\n]{1,300})[」”][。！!]?$/u.exec(prompt.trim())
  if (!match) return
  const edge = canvas.document.edges.find(({ id }) => id === canvas.selected[0])
  if (!edge) return
  const value = match[2].trim()
  if (!value) return
  const trigger = /触发/u.test(match[1])
  if (trigger && edge.kind === 'transition')
    return { type: 'editRelation', id: edge.id, fields: { trigger: value } }
  if (!trigger && (edge.kind === 'transition' || edge.kind === 'controlFlow'))
    return { type: 'editRelation', id: edge.id, fields: { guard: value } }
}

export function focusLocalRename(
  prompt: string, input: LocalCanvas, recalled: AiMemoryBatch = [],
): LocalRenameFocus | undefined {
  const canvas = semanticCanvas(input)
  const { document, selected } = canvas
  if (input.selected.length !== 1 || selected.length !== 1) return
  const source = recalled.length ? recalledRename(prompt, canvas, recalled) : undefined
  const operation = source?.operation ?? (!recalled.length ? relationText(prompt, canvas) : undefined) ??
    (!recalled.length ? explicitRename(prompt, canvas) : undefined)
  if (!operation || operation.id !== selected[0]) return
  const target = document.nodes.find(({ id }) => id === operation.id)
  const edge = document.edges.find(({ id }) => id === operation.id)
  if (operation.type === 'rename') {
    if (!target || !supportedNodeKinds.has(target.kind) || target.dfdEntityId ||
      /[\r\n]/u.test(target.label) || target.label === operation.name) return
  } else if (!edge || edge.pendingRelation || (operation.fields.label !== undefined &&
    (edgeCaption(edge) !== (edge.label ?? '') || edge.label === operation.fields.label))) return

  const edges = document.edges.filter((item) => edge ? item.id === edge.id :
    item.source === operation.id || item.target === operation.id)
  const ids = new Set([operation.id, ...edges.flatMap(({ source, target }) => [source, target])])
  const parents = new Map(document.nodes.map(({ id, parentId }) => [id, parentId]))
  for (const id of ids) {
    const parent = parents.get(id)
    if (parent) ids.add(parent)
  }
  return {
    canvas: { document: { ...document, nodes: document.nodes.filter(({ id }) => ids.has(id)), edges }, selected },
    operation,
    ...(source && { sourceTurnId: source.sourceTurnId }),
  }
}

function explicitRename(prompt: string, canvas: LocalCanvas) {
  const result = resolveSelectedRename(prompt, canvas) ?? resolveNamedRename(prompt, canvas)
  if (result?.action !== 'edit') return
  const operation = result.operations[0]
  if (operation && isTextOperation(operation)) return operation
}

export function matchesLocalTextEdit({ operation }: { operation: TextOperation }, operations: Operation[]) {
  const actual = operations[0]
  if (operations.length !== 1 || !('id' in actual) || operation.id !== actual.id || operation.type !== actual.type) return false
  if (operation.type === 'rename' && actual.type === 'rename') return operation.name === actual.name
  if (operation.type !== 'editRelation' || actual.type !== 'editRelation') return false
  const field = (['label', 'trigger', 'guard'] as const).find((key) => operation.fields[key] !== undefined)
  return !!field && Object.keys(actual.fields).length === 1 && actual.fields[field] === operation.fields[field]
}
