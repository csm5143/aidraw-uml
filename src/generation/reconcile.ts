import {
  clone,
  makeNode,
  makeEdge,
  validateDiagram,
  worldPosition,
  relationNames,
  type Diagram,
} from '../core/model'
import { inspectDrawing } from '../core/checks'
import { projectAttachment } from '../core/geometry'
import type { EditorEngine } from '../core/editor'
import type { Candidate } from './compile'
import { type ExistingEdit, validateExisting } from './existing-draft'
import { placeNewNodes } from './incremental-layout'
import { routeUseCaseRelations } from './routing'
export type StructureChange = {
  id: string
  action: '新增' | '删除' | '改名' | '增高'
  kind: '图形' | '关系' | '边界'
  label: string
  cascade?: boolean
}
export type IncrementalCandidate = Candidate & {
  changes: StructureChange[]
  preserved: number
  token: string
  draftRevision: number
  sourceId: string
  sourceRevision: number
}
export function reconcile(edit: ExistingEdit): IncrementalCandidate {
  const draft = validateExisting(edit),
    base = edit.base,
    doc = clone(base),
    nodes = [...draft.actors, ...draft.usecases],
    retained = new Map(nodes.filter((n) => n.existingId).map((n) => [n.existingId!, n])),
    edges = new Set(draft.relations.filter((r) => r.existingId).map((r) => r.existingId)),
    added = new Set<string>()
  doc.nodes = doc.nodes
    .filter((n) => n.id === edit.boundaryId || retained.has(n.id))
    .map((n) => ({
      ...n,
      ...(retained.has(n.id) && retained.get(n.id)!.name !== n.label
        ? { label: retained.get(n.id)!.name.trim() }
        : {}),
    }))
  doc.edges = doc.edges.filter((e) => edges.has(e.id))
  for (const [kind, list] of [
    ['actor', draft.actors],
    ['usecase', draft.usecases],
  ] as const)
    for (const row of list.filter((n) => !n.existingId)) {
      doc.nodes.push({ ...makeNode(kind, { x: 0, y: 0 }), id: row.rowId, label: row.name.trim() })
      added.add(row.rowId)
    }
  placeNewNodes(base, doc, edit.boundaryId, added)
  const newEdges = new Set<string>()
  for (const row of draft.relations.filter((r) => !r.existingId)) {
    const e = { ...makeEdge(row.source, row.target, row.kind), id: row.rowId },
      a = doc.nodes.find((n) => n.id === row.source)!,
      b = doc.nodes.find((n) => n.id === row.target)!,
      ap = worldPosition(a, doc.nodes),
      bp = worldPosition(b, doc.nodes)
    e.sourceAnchor = projectAttachment(a, { x: bp.x + b.width / 2 - ap.x, y: bp.y + b.height / 2 - ap.y })
    e.targetAnchor = projectAttachment(b, { x: ap.x + a.width / 2 - bp.x, y: ap.y + a.height / 2 - bp.y })
    doc.edges.push(e)
    newEdges.add(e.id)
  }
  const routeWarnings = routeUseCaseRelations(doc, newEdges)
  const document = validateDiagram(doc),
    changes = diffStructure(base, document)
  const warnings = [...inspectDrawing(document).map((i) => i.message), ...routeWarnings]
  if (added.size && document.edges.some((e) => !newEdges.has(e.id) && e.routing === 'orthogonal'))
    warnings.push('旧自动正交线可能重新绕行；手工路径字段保持不变')
  return {
    document,
    changes,
    preserved: document.nodes.filter((n) => base.nodes.some((o) => o.id === n.id)).length,
    warnings: [...new Set(warnings)],
    token: edit.token,
    draftRevision: edit.draftRevision,
    sourceId: base.id,
    sourceRevision: base.revision,
  }
}
export function diffStructure(base: Diagram, doc: Diagram): StructureChange[] {
  const changes: StructureChange[] = [],
    label = (d: Diagram, id: string) => d.nodes.find((n) => n.id === id)?.label || '未命名',
    edgeLabel = (d: Diagram, e: Diagram['edges'][number]) =>
      `${relationNames[e.kind]} · ${label(d, e.source)} → ${label(d, e.target)}`
  for (const n of base.nodes) {
    const next = doc.nodes.find((a) => a.id === n.id)
    if (!next) changes.push({ id: n.id, action: '删除', kind: '图形', label: n.label })
    else if (next.label !== n.label)
      changes.push({ id: n.id, action: '改名', kind: '图形', label: `${n.label} → ${next.label}` })
    if (next && next.height !== n.height)
      changes.push({
        id: n.id,
        action: '增高',
        kind: '边界',
        label: `${n.label}：${n.height} → ${next.height}`,
      })
  }
  for (const n of doc.nodes)
    if (!base.nodes.some((a) => a.id === n.id))
      changes.push({ id: n.id, action: '新增', kind: '图形', label: n.label })
  for (const e of base.edges)
    if (!doc.edges.some((a) => a.id === e.id))
      changes.push({
        id: e.id,
        action: '删除',
        kind: '关系',
        label: edgeLabel(base, e),
        cascade: !doc.nodes.some((n) => n.id === e.source) || !doc.nodes.some((n) => n.id === e.target),
      })
  for (const e of doc.edges)
    if (!base.edges.some((a) => a.id === e.id))
      changes.push({ id: e.id, action: '新增', kind: '关系', label: edgeLabel(doc, e) })
  return changes
}
export function assertExistingCurrent(
  engine: EditorEngine,
  edit: ExistingEdit,
  candidate?: IncrementalCandidate,
) {
  engine.flushEdit()
  const doc = engine.getSnapshot().document
  if (
    doc.id !== edit.base.id ||
    doc.revision !== edit.base.revision ||
    (candidate &&
      (candidate.token !== edit.token ||
        candidate.draftRevision !== edit.draftRevision ||
        candidate.sourceId !== doc.id ||
        candidate.sourceRevision !== doc.revision))
  )
    throw Error('当前图或结构草稿已更新，请重新读取当前图并预览；旧候选不能直接采用')
}
export function applyExisting(engine: EditorEngine, edit: ExistingEdit, candidate: IncrementalCandidate) {
  assertExistingCurrent(engine, edit, candidate)
  validateIncrementalCandidate(edit, candidate)
  return engine.commit('修改结构并保留布局', (d) =>
    Object.assign(d, clone(candidate.document), { id: d.id, revision: d.revision }),
  )
}

export function validateIncrementalCandidate(edit: ExistingEdit, candidate: IncrementalCandidate) {
  const checked = reconcile(edit)
  if (
    candidate.token !== edit.token ||
    candidate.draftRevision !== edit.draftRevision ||
    JSON.stringify(checked.document) !== JSON.stringify(candidate.document)
  )
    throw Error('候选与草稿不一致，请重新预览')
}
