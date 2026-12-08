import { z } from 'zod'
import type { AiChatRequest, CrossDiagramAnswer } from './ai-chat'
import { buildLocalEdit, localOperationsSchema } from './ai-local-edit'
import { crossesNode, inspectDrawing } from '../core/checks'
import type { Diagram } from '../core/model'
import { inspectUml } from '../core/uml-checks'
import { measureAiRoutes } from './ai-route-checks'

export type CrossDiagramRequest = NonNullable<AiChatRequest['crossDiagram']>

export function inspectAiPreview(document: Diagram, base?: Diagram) {
  const warnings = (doc: Diagram) => inspectDrawing(doc).filter(({ severity }) => severity === 'warning')
  const key = ({ code, id, message }: ReturnType<typeof warnings>[number]) => JSON.stringify([code, id, message])
  const previous = new Set(base ? warnings(base).map(key) : [])
  return warnings(document).filter((issue) => !previous.has(key(issue)))
}

export function inspectDelivery(document: Diagram) {
  const problems = inspectDrawing(document).map((issue) => ({
    title: issue.message,
    cells: (issue.ids ?? [issue.id]).filter(Boolean),
  }))
  const edges = document.edges.filter((edge) => !edge.pendingRelation)
  const segments = edges.reduce((total, edge) => total + edge.vertices.length + 1, 0)
  if (document.diagramType !== 'sequence' && segments <= 500) {
    const affected = { overlap: new Set<string>(), crossing: new Set<string>(), spacing: new Set<string>() }
    const routes = measureAiRoutes({ ...document, edges }, (kind, first, second) => {
      affected[kind].add(first).add(second)
    })
    if (routes.overlap >= 8)
      problems.push({ title: '部分连线共用同一段路径', cells: [...affected.overlap].slice(0, 8) })
    if (routes.crossings)
      problems.push({ title: `有 ${routes.crossings} 处线间交叉`, cells: [...affected.crossing].slice(0, 8) })
    if (affected.spacing.size)
      problems.push({ title: '部分平行线间距较窄', cells: [...affected.spacing].slice(0, 8) })
  }
  return problems
}

export function collectionRuleChange(prompt: string) {
  const text = prompt.trim()
  if (
    /当前图|这张图|选中|这根线|这条线|这个节点|这条边|位置|颜色|排版|图形|指向|连到|样式|字体|字号|粗细|名称|标签/u.test(
      text,
    )
  )
    return false
  if (
    !/规则|审批|审核|超时|时限|时长|期限|过期|逾期|退回|库存|支付|计费|收费|名额|取消|权限|角色|条件|必须|自动|业务|允许|禁止|触发|阈值/u.test(
      text,
    )
  )
    return false
  return /^(?:请(?:你|帮我)?\s*|帮我\s*)?(?:把|将)[^\n]{2,90}(?:改为|改成|更新为|调整为).{2,}/u.test(text)
}

const branchField = z.string().trim().min(1).max(100)
const activityBranch = z.object({
  type: z.literal('insertActivityBranch'),
  edge: branchField, decision: branchField, action: branchField,
  guard: branchField, otherwise: branchField, target: branchField, lane: branchField.optional(),
}).strict()

// The model supplies business labels and existing endpoints. The editor owns the wiring.
function expandActivityBranches(base: Diagram, raw: unknown[]) {
  const used = new Set([...base.nodes, ...base.edges].map(cell => cell.id))
  for (const op of raw)
    if (op && typeof op === 'object' && 'id' in op && typeof op.id === 'string') used.add(op.id)
  let serial = 0
  const nextId = () => {
    let id: string
    do { id = 'branch_' + ++serial } while (used.has(id))
    used.add(id)
    return id
  }
  return raw.flatMap((op): unknown[] => {
    if (!op || typeof op !== 'object' || !('type' in op) || op.type !== 'insertActivityBranch') return [op]
    const branch = activityBranch.parse(op)
    const edge = base.edges.find(item => item.id === branch.edge && item.kind === 'controlFlow')
    const target = base.nodes.find(node => node.id === branch.target)
    if (!edge || !target || target.id === edge.target || branch.guard === branch.otherwise)
      throw Error('插入分支需指定已有控制线、不同于原去向的已有目标，以及两个不同的条件。')
    const source = base.nodes.find(node => node.id === edge.source)
    if (!source) throw Error('插入分支的控制线缺少起点。')
    const group = base.nodes.find(node => node.id === source.parentId && node.lanes)
    if (group ? !group.lanes?.some(lane => lane.id === branch.lane) : branch.lane !== undefined)
      throw Error('请为新分支选择来源泳道组中的真实泳道 ID；普通活动图省略 lane。')
    const decision = nextId(), action = nextId()
    return [
      { type: 'addNode', id: decision, kind: 'decision', name: branch.decision, near: source.id },
      ...(group && branch.lane !== source.laneId ? [{ type: 'moveToLane', id: decision, group: group.id, lane: branch.lane }] : []),
      { type: 'addNode', id: action, kind: 'action', name: branch.action, near: decision },
      { type: 'reconnect', id: edge.id, target: decision },
      { type: 'addRelation', id: nextId(), kind: 'controlFlow', source: decision, target: edge.target, fields: { guard: branch.otherwise } },
      { type: 'addRelation', id: nextId(), kind: 'controlFlow', source: decision, target: action, fields: { guard: branch.guard } },
      { type: 'addRelation', id: nextId(), kind: 'controlFlow', source: action, target: target.id },
    ]
  })
}

function compileSuggestedEdit(
  base: Diagram,
  raw: unknown,
  {
    allowLayout,
    wordingOnly,
    removeObsoleteFlowNodes,
    delivery,
  }: {
    allowLayout: boolean
    wordingOnly: boolean
    removeObsoleteFlowNodes: boolean
    delivery: boolean
  },
) {
  if (!Array.isArray(raw) || !raw.length)
    throw Error('change 缺少非空 operations 数组。请把已定位的问题写成可执行的局部操作。')
  const operations = localOperationsSchema.parse(delivery && base.diagramType === 'activity' ? expandActivityBranches(base, raw) : raw)
  for (const operation of operations) {
    if (
      !allowLayout &&
      ['alignNodes', 'nudgeNodes', 'positionLabel', 'insertMessageGap', 'separateLines'].includes(
        operation.type,
      )
    )
      throw Error('用户没有要求排版，删除布局操作，只保留业务修改。')
    if (
      wordingOnly &&
      operation.type !== 'rename' &&
      operation.type !== 'renameLane' &&
      operation.type !== 'editFragment' &&
      !(
        operation.type === 'editRelation' &&
        Object.keys(operation.fields).every((key) => ['label', 'guard', 'trigger', 'effect'].includes(key))
      )
    )
      throw Error('用户只要求更新文字，保留原有节点、关系和位置。')
  }
  const candidate = buildLocalEdit(base, operations, base, { removeObsoleteFlowNodes })
  if (!candidate.changes.length) throw Error(`「${base.title}」的拟议修改没有变化。`)
  return candidate
}

function assertCompleteFlowEdit(before: Diagram, after: Diagram) {
  if (before.diagramType !== 'state' && before.diagramType !== 'activity') return
  const unreachable = (doc: Diagram) =>
    inspectUml(doc).find(({ code }) => code === 'flow.unreachable')?.ids ?? []
  const previous = new Set(unreachable(before))
  const stranded = new Set(unreachable(after).filter((id) => !previous.has(id)))
  if (stranded.size) {
    const names = after.nodes.filter(({ id }) => stranded.has(id)).map(({ label }) => label || '控制节点')
    throw Error(
      `改动留下不可达节点「${names.slice(0, 3).join('、')}」。接回仍有效的流程，删除已废弃的节点及其关系。`,
    )
  }
  if (before.diagramType === 'activity') {
    const old = new Map(before.edges.map((edge) => [edge.id, edge]))
    const mislabeled = after.edges.find(
      (edge) =>
        edge.kind === 'controlFlow' &&
        edge.label !== old.get(edge.id)?.label &&
        /^(?:由)?(?:系统)?自动.{0,16}(?:退回|通知|更新|发出|取消|审批|登记|处理)/u.test(
          edge.label?.trim() ?? '',
        ),
    )
    if (mislabeled)
      throw Error('控制流的文字写成了业务动作。请用活动图动作节点表达系统执行的操作，分支线只保留条件。')
    return
  }
  for (const edge of before.edges) {
    const next = after.edges.find(({ id }) => id === edge.id)
    if (edge.kind !== 'transition' || !next || edge.target === next.target) continue
    const label = before.nodes.find(({ id }) => id === edge.target)?.label.replace(/\s/gu, '')
    const effect = next.effect?.replace(/\s/gu, '')
    if (
      label &&
      effect &&
      ['进入', '转入', '转为', '设为', '置为', '切换到', '标记为'].some((verb) =>
        effect.includes(verb + label),
      )
    )
      throw Error(`转移的终点已变更，但 effect 仍写着「${next.effect}」，请按新规则更新转移动作。`)
  }
}

function assertNoNewRouteObstruction(before: Diagram, after: Diagram) {
  if (after.diagramType === 'sequence' || after.nodes.length * after.edges.length > 15_000) return
  const previous = new Map(before.edges.map((edge) => [edge.id, edge]))
  const obstructed = after.edges.some((edge) => {
    if (edge.pendingRelation || !crossesNode(after, edge)) return false
    const original = previous.get(edge.id)
    return !original || !crossesNode(before, original)
  })
  if (obstructed) throw Error('修改后的新路径穿过了其他图形。请改接到正确端点并避开图形，保留其余布局。')
}

export function compileCrossDiagramReview(
  { canvases, intent, purpose }: CrossDiagramRequest,
  answer: CrossDiagramAnswer,
  prompt = '',
) {
  if (
    answer.drawings.length !== canvases.length ||
    new Set(answer.drawings.map((row) => row.diagram)).size !== canvases.length
  )
    throw Error('每张输入图纸必须恰好有一条结果。')

  const allowLayout = /排版|重新布局|调整布局|走线|对齐|间距|留白|移动|线条重叠|交叉|调整.{0,12}位置/u.test(
    prompt,
  )
  const wordingOnly = /(?:只|仅)(?:改|调整|更新|修改)[^，。；\n]{0,15}(?:文字|表达|标签|名称|措辞)/u.test(
    prompt,
  )
  return canvases.map(({ document: base }, index) => {
    const row = answer.drawings.find(({ diagram }) => diagram === 'd' + (index + 1))
    if (!row) throw Error('跨图检查包含未知图纸编号。')
    const cellIds = new Set([...base.nodes, ...base.edges].map(({ id }) => id))
    const details = {
      question: row.status === 'review' ? row.question : undefined,
      evidence: row.evidence,
      cells: [...new Set(row.cells?.filter((id) => cellIds.has(id)))],
      problems: purpose ? inspectDelivery(base) : undefined,
      repairHint: undefined as string | undefined,
    }
    if (row.status === 'change' && intent === 'edit') {
      try {
        const candidate = compileSuggestedEdit(base, row.operations, {
          allowLayout,
          wordingOnly,
          removeObsoleteFlowNodes: purpose === 'ruleChange',
          delivery: purpose === 'delivery',
        })
        if (purpose) {
          assertCompleteFlowEdit(base, candidate.document)
          assertNoNewRouteObstruction(base, candidate.document)
        }
        return { base, reason: row.reason, status: row.status, candidate, ...details }
      } catch (error) {
        if (!purpose) throw error
        return {
          base,
          reason: row.reason.slice(0, 320) + '\n此处自动修改未通过校验，请手动核对。',
          status: 'review' as const,
          candidate: undefined,
          ...details,
          repairHint: error instanceof Error ? error.message.slice(0, 160) : '局部修改未通过校验',
        }
      }
    }
    if (row.status === 'change' || row.operations !== undefined)
      throw Error('仅在跨图修改请求中允许返回局部操作。')
    return { base, reason: row.reason, status: row.status, candidate: undefined, ...details }
  })
}

export type CrossDiagramRow = ReturnType<typeof compileCrossDiagramReview>[number]

export function automaticDeliveryFindings(rows: CrossDiagramRow[], sources: string[]) {
  return rows.filter(({ status }) => status !== 'keep').map((row): CrossDiagramRow => {
    const quote = row.evidence?.replace(/^[「“"]|[」”"]$/gu, '').trim()
    const sourced = !!quote && sources.some((source) => source.includes(quote))
    if (row.status === 'change' && !sourced)
      return { ...row, status: 'review', evidence: undefined, candidate: undefined, problems: undefined }
    return { ...row, evidence: sourced ? row.evidence : undefined, problems: undefined }
  })
}

export function crossDiagramSummary(row: CrossDiagramRow) {
  return row.status === 'change' ? '待应用' : row.status === 'keep' ? '无需改动' : '待核对'
}

export function describeCrossDiagramReview(message: string, rows: CrossDiagramRow[]) {
  return [
    message,
    ...rows.map((row) => `${row.base.title}（${crossDiagramSummary(row)}） · ${row.reason}`),
  ].join('\n')
}
