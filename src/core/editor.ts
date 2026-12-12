import { changeLane, assignLane, resolveLaneDrop, groupMinimumHeight } from './swimlanes'
import { freeLinePoints, freeLinePresets, type FreeLinePreset } from './free-lines'
import { messageBottom, messageRange, insertSequenceGap, SEQUENCE } from './constraints'
import { parseClassMembers } from './class-member-input'
import { diagramDefinitions, isSequenceRelation, isTextAnnotation, nodeDiagramType, resolveDrawnRelation, specialRoute } from './uml'
import { contentSize } from './notation'
import { isCommonAnnotation } from './common-shapes'
import {
  clone,
  emptyDiagram,
  makeEdge,
  makeNode,
  newId,
  translateInternalPaths,
  validateDiagram,
  worldPosition,
  type Diagram,
  type DiagramNode,
  type DiagramEdge,
  type DiagramType,
  type NodeKind,
  type NodePreset,
  type Point,
  type RelationTool,
  type UmlRelationKind,
} from './model'
import { defaultStyle, minimumResizeSize } from './geometry'
import { alignNodes, type AlignmentMode } from './alignment'
import {
  assignContainer,
  assertStereotypeGrowthFits,
  canContain,
  dropNestedNode,
  isNestedKind,
} from './containment'
import { rerouteMovedNestedLinks } from './nested-routing'
import { addCommunicationMessage, nextCommunicationNumber } from './communication'
import { syncCompositePorts } from './composite'
import { dfdNotationIn, nextDfdNumber, renameDfdEntity } from './dfd'

type HistoryEntry = { label: string; before: Diagram; after: Diagram }
export type EditorSnapshot = {
  document: Diagram
  selection: string[]
  canUndo: boolean
  canRedo: boolean
  lastAction: string
}
export class EditorEngine {
  private doc: Diagram
  private selection: string[] = []
  private past: HistoryEntry[] = []
  private future: HistoryEntry[] = []
  private listeners = new Set<() => void>()
  private snapshot: EditorSnapshot
  private clipboard: Diagram | null = null
  private sequence = 0
  pendingEdit: { commit: () => void; cancel: () => void } | null = null
  get hasDraft() {
    return !!this.pendingEdit
  }
  flushEdit() {
    const edit = this.pendingEdit
    if (!edit) return
    this.pendingEdit = null
    try {
      edit.commit()
    } catch (e) {
      this.pendingEdit = edit
      throw e
    }
  }
  cancelEdit() {
    const edit = this.pendingEdit
    this.pendingEdit = null
    edit?.cancel()
  }

  constructor(doc: Diagram) {
    this.doc = clone(validateDiagram(doc))
    this.sequence = this.doc.revision
    this.snapshot = this.createSnapshot('打开项目')
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  getSnapshot = () => this.snapshot
  private createSnapshot(lastAction: string): EditorSnapshot {
    return {
      document: this.doc,
      selection: [...this.selection],
      canUndo: !!this.past.length,
      canRedo: !!this.future.length,
      lastAction,
    }
  }
  private emit(label: string) {
    const ids = new Set([...this.doc.nodes, ...this.doc.edges].map((n) => n.id))
    this.selection = this.selection.filter((id) => ids.has(id))
    this.snapshot = this.createSnapshot(label)
    this.listeners.forEach((listener) => listener())
  }
  setSelection(ids: string[]) {
    if (JSON.stringify(ids) === JSON.stringify(this.selection)) return
    this.flushEdit()
    this.selection = [...new Set(ids)]
    this.emit(this.snapshot.lastAction)
  }
  commit(label: string, mutate: (draft: Diagram) => void): boolean {
    const before = this.doc,
      draft = clone(before)
    mutate(draft)
    if (JSON.stringify(draft) === JSON.stringify(before)) return false
    const after = validateDiagram(draft)
    after.revision = ++this.sequence
    this.past.push({ label, before, after })
    if (this.past.length > 80) this.past.shift()
    this.future = []
    this.doc = after
    this.emit(label)
    return true
  }
  prepareReplacement(doc: Diagram): Diagram {
    const prepared = { ...clone(validateDiagram(doc)), revision: this.doc.revision }
    if (JSON.stringify(prepared) !== JSON.stringify(this.doc)) prepared.revision = this.sequence + 1
    return prepared
  }
  replace(doc: Diagram, label = '载入示例') {
    this.flushEdit()
    const checked = validateDiagram(doc)
    this.commit(label, (draft) => Object.assign(draft, clone(checked), { revision: draft.revision }))
    this.setSelection([])
  }
  undo() {
    this.flushEdit()
    const entry = this.past.pop()
    if (!entry) return
    this.future.push(entry)
    this.doc = { ...clone(entry.before), revision: ++this.sequence }
    this.emit(`撤销：${entry.label}`)
  }
  redo() {
    this.flushEdit()
    const entry = this.future.pop()
    if (!entry) return
    this.past.push(entry)
    this.doc = { ...clone(entry.after), revision: ++this.sequence }
    this.emit(`重做：${entry.label}`)
  }
  addNode(kind: NodeKind, position: Point, paletteType?: DiagramType, preferSelection = true, preset?: NodePreset) {
    this.flushEdit()
    const annotation = isTextAnnotation(kind)
    const { diagramType, nodes, edges } = this.doc
    const blank = (diagramType !== 'free' || paletteType === 'flowchart') && !nodes.length && !edges.length
    const type =
      blank && paletteType && (!annotation || paletteType !== 'free')
        ? paletteType
        : paletteType && !annotation && !diagramDefinitions[diagramType].nodes.includes(kind)
          ? 'free'
          : diagramType
    if (!annotation && !diagramDefinitions[type].nodes.includes(kind)) throw Error('当前图纸不支持此图元')
    const node = makeNode(kind, position, dfdNotationIn(this.doc), preset)
    const dfdNumber = nextDfdNumber(kind, this.doc)
    if (dfdNumber) node.dfdNumber = dfdNumber
    if (kind === 'usecase') {
      const boundaries = this.doc.nodes.filter((n) => n.kind === 'boundary')
      const parent = boundaries.find((b) => {
        const p = worldPosition(b, this.doc.nodes)
        return (
          position.x >= p.x + 16 &&
          position.y >= p.y + 48 &&
          position.x + node.width <= p.x + b.width - 16 &&
          position.y + node.height <= p.y + b.height - 16
        )
      })
      if (parent) {
        const p = worldPosition(parent, this.doc.nodes)
        node.parentId = parent.id
        node.x -= p.x
        node.y -= p.y
      }
    }
    this.commit('添加图形', (draft) => {
      if (draft.diagramType !== type) {
        const blank = emptyDiagram(type)
        if (!draft.nodes.length && draft.title === `未命名${diagramDefinitions[draft.diagramType].name}`)
          draft.title = blank.title
        draft.diagramType = type
        draft.schemaVersion = blank.schemaVersion
      }
      draft.nodes.push(node)
      if (isNestedKind(kind, draft.diagramType)) {
        const preferred =
          preferSelection && this.selection.length === 1
            ? draft.nodes.find((item) => item.id === this.selection[0])
            : undefined
        dropNestedNode(draft, node, preferred && canContain(kind, preferred.kind, draft.diagramType) ? preferred.id : undefined)
      } else if (kind === 'swimlaneGroup' && draft.diagramType === 'activity') draft.schemaVersion = 4
      else if (kind !== 'swimlaneGroup' && nodeDiagramType(kind) === 'activity') {
        const before = clone(draft)
        try {
          resolveLaneDrop(before, draft, [node.id])
        } catch {
          Object.assign(node, position)
          delete node.parentId
          delete node.laneId
        }
      }
    })
    this.setSelection([node.id])
  }
  addActivation(id: string) {
    this.flushEdit()
    const node = this.doc.nodes.find((item) => item.id === id)
    if (!node?.activations || node.locked) throw Error('请选择未锁定的生命线')
    const start = Math.max(80, ...node.activations.map((activation) => activation.end + 20))
    if (start + 80 > node.height - 12) throw Error('请先增加生命线高度')
    this.updateNode(id, { activations: [...node.activations, { id: newId(), start, end: start + 80 }] })
  }
  updateNode(id: string, update: Partial<DiagramNode>, label = '修改图形') {
    const before = this.doc
    this.commit(label, (doc) => {
      const node = doc.nodes.find((n) => n.id === id)
      if (
        node?.locked &&
        update.locked !== false &&
        ['x', 'y', 'width', 'height', 'parentId', 'activations', 'port'].some((key) => key in update)
      ) {
        throw new Error('请先解除位置锁定，再调整图形')
      }
      if (node?.lanes && ('width' in update || 'lanes' in update)) throw Error('请通过泳道列设置调整宽度')
      if (node?.lanes && update.height !== undefined && update.height < groupMinimumHeight(doc, node))
        throw Error('高度不足以容纳内部图形')
      if (node) Object.assign(node, update, { id: node.id, kind: node.kind })
      if (node?.dfdEntityId && update.label !== undefined) renameDfdEntity(doc, node, update.label)
      if (
        node &&
        (node.classifier ||
          node.instance ||
          node.behavior ||
          node.kind === 'component' ||
          node.kind === 'compositeFrame' ||
          node.kind === 'profileFrame' ||
          node.kind === 'profileMetaclass' ||
          node.kind === 'erTable' ||
          isCommonAnnotation(node.kind) ||
          isNestedKind(node.kind))
      ) {
        const size = contentSize(node)
        if (node.kind === 'gridTable' && node.width < size.width) {
          if (update.width !== undefined || node.locked) throw Error(`表格的最小宽度为 ${size.width}`)
          node.width = size.width
        }
        if (node.height < size.height) {
          if (node.locked) throw Error('内容需要更多高度，请解锁并扩大图形')
          assertStereotypeGrowthFits(doc, node, size.height)
          node.height = size.height
        }
      }

      if (node && ('width' in update || 'height' in update)) {
        const min = minimumResizeSize(node, doc.nodes)
        if (node.width < min.width || node.height < min.height)
          throw new Error(`为容纳图形及内部内容，最小尺寸为 ${min.width} × ${min.height}`)
      }
      syncCompositePorts(doc)
      translateInternalPaths(before, doc)
      rerouteMovedNestedLinks(before, doc)
    })
  }
  appendClassMembers(id: string, source: string) {
    this.flushEdit()
    const current = this.doc.nodes.find((n) => n.id === id)?.classifier
    if (!current) throw Error('请选择类或接口。')
    const entries = parseClassMembers(source)
    if (
      current.attributes.length + entries.attributes.length > 60 ||
      current.operations.length + entries.operations.length > 60
    )
      throw Error('每个类最多保留 60 条属性和 60 条操作。')
    this.updateNode(
      id,
      {
        classifier: {
          ...current,
          attributes: [...current.attributes, ...entries.attributes.map((row) => ({ ...row, id: newId() }))],
          operations: [...current.operations, ...entries.operations.map((row) => ({ ...row, id: newId() }))],
        },
      },
      '批量添加成员',
    )
  }
  connect(
    source: string,
    target: string,
    tool: RelationTool,
    details: Partial<DiagramEdge> = {},
    afterMessageId?: string,
  ) {
    this.flushEdit()
    const nodeKind = (id: string) => this.doc.nodes.find((node) => node.id === id)?.kind
    const kind = resolveDrawnRelation(this.doc.diagramType, tool, nodeKind(source), nodeKind(target), source === target)
    if (!kind) throw Error('这两个图形之间没有适用的 E-R 关系')
    const edge = { ...makeEdge(source, target, kind), ...details, source, target, kind }
    if (kind === 'freeLine') edge.lineStyle ??= freeLinePresets[0].style
    const sequence = isSequenceRelation(kind)
    const after =
      afterMessageId === undefined ? undefined : this.doc.edges.find((e) => e.id === afterMessageId)
    if (
      afterMessageId !== undefined &&
      (!sequence || after?.messageY === undefined || details.messageY !== undefined)
    )
      throw Error('请选择有效的插入位置。')
    if (sequence)
      edge.messageY =
        details.messageY ??
        Math.max(
          messageRange(this.doc, edge).min,
          140,
          ...(after
            ? [messageBottom(after) + SEQUENCE.gap]
            : this.doc.edges
                .filter((e) => e.messageY !== undefined)
                .map((e) => messageBottom(e) + SEQUENCE.gap)),
        )
    const loop = specialRoute(this.doc, edge)
    if (source === target && !sequence && loop) {
      edge.sourceAnchor = { mode: 'fixed', x: 1, y: 0.3 }
      edge.targetAnchor = { mode: 'fixed', x: 1, y: 0.75 }
      edge.vertices = loop.slice(1, -1)
      edge.routing = 'manual'
    }
    this.commit(after ? '插入时序消息' : '添加关系', (doc) => {
      if (after) {
        const end = messageBottom(after)
        const next = Math.min(...doc.edges.filter((e) => e.messageY! > end).map((e) => e.messageY!))
        const requiredAfter = Math.max(0, messageBottom(edge) + SEQUENCE.gap - next)
        // Open the same interval in messages, activations and fragment operands.
        insertSequenceGap(doc, after.id, Math.max(messageBottom(edge) - end, requiredAfter))
      }
      if (sequence)
        for (const n of doc.nodes.filter((n) => n.id === source || n.id === target))
          if (n.y + n.height < edge.messageY! + 60) {
            if (n.locked) throw Error('请先增加生命线高度')
            n.height = edge.messageY! + 60 - n.y
          }
      doc.edges.push(edge)
    })
    this.setSelection([edge.id])
  }
  addFreeLine(start: Point, end: Point, preset: FreeLinePreset) {
    const edge = {
      ...makeEdge('', '', 'freeLine'),
      sourcePoint: start,
      targetPoint: end,
      lineStyle: preset.style,
      routing: preset.routing,
    }
    this.commit('添加自由线', (doc) => {
      if (!diagramDefinitions[doc.diagramType].relations.includes('freeLine')) {
        doc.diagramType = 'free'
        doc.schemaVersion = 5
      }
      doc.edges.push(edge)
    })
    this.setSelection([edge.id])
  }
  addPendingRelation(start: Point, end: Point, kind: UmlRelationKind | 'erAuto') {
    const edge = {
      ...makeEdge('', '', 'freeLine'),
      pendingRelation: kind,
      sourcePoint: start,
      targetPoint: end,
    }
    this.commit('添加待连接关系', (doc) => {
      if (kind === 'erAuto' && !doc.nodes.length && !doc.edges.length && !doc.dfdLevel && !doc.dfdContext &&
          doc.diagramType !== 'er' && doc.diagramType !== 'free') {
        const blank = emptyDiagram('er')
        if (doc.title === `未命名${diagramDefinitions[doc.diagramType].name}`) doc.title = blank.title
        doc.diagramType = 'er'
        doc.schemaVersion = blank.schemaVersion
      }
      doc.edges.push(edge)
    })
    this.setSelection([edge.id])
  }
  shiftMessage(id: string, direction: number) {
    this.flushEdit()
    const sorted = this.doc.edges
        .filter((edge) => edge.messageY !== undefined)
        .toSorted((a, b) => a.messageY! - b.messageY! || a.id.localeCompare(b.id)),
      i = sorted.findIndex((e) => e.id === id),
      other = sorted[i + direction]
    if (!other) return
    this.commit('调整消息顺序', (doc) => {
      const a = doc.edges.find((e) => e.id === id)!,
        b = doc.edges.find((e) => e.id === other.id)!
      ;[a.messageY, b.messageY] = [b.messageY, a.messageY]
    })
  }
  insertMessageGap(id: string) {
    this.flushEdit()
    this.commit('留出一行时间空隙', (doc) => insertSequenceGap(doc, id))
  }
  removeSelection() {
    this.flushEdit()
    const selected = new Set(this.selection)
    this.commit('删除选中对象', (doc) => {
      for (const node of doc.nodes)
        if ((node.port || node.kind === 'compositePart') && this.hasSelectedAncestor(node, selected, doc))
          selected.add(node.id)
      const removing = doc.nodes.filter((n) => selected.has(n.id))
      const positions = new Map(doc.nodes.map((n) => [n.id, worldPosition(n, doc.nodes)]))
      for (const node of doc.nodes) {
        if (node.parentId && removing.some((p) => p.id === node.parentId)) {
          const p = positions.get(node.id)!
          node.x = p.x
          node.y = p.y
          delete node.parentId
          delete node.laneId
        }
      }
      doc.edges = doc.edges.filter((edge) => {
        if (selected.has(edge.id)) return false
        if (edge.kind !== 'freeLine') return !selected.has(edge.source) && !selected.has(edge.target)
        if (selected.has(edge.source) || selected.has(edge.target)) {
          const points = freeLinePoints(doc, edge)
          if (selected.has(edge.source))
            Object.assign(edge, { source: '', sourcePoint: points[0], sourceAnchor: { mode: 'auto' } })
          if (selected.has(edge.target))
            Object.assign(edge, { target: '', targetPoint: points.at(-1), targetAnchor: { mode: 'auto' } })
        }
        return true
      })
      doc.nodes = doc.nodes.filter((n) => !selected.has(n.id))
    })
    this.setSelection([])
  }
  moveSelection(dx: number, dy: number) {
    this.flushEdit()
    if (
      this.doc.nodes.some(
        (n) =>
          this.selection.includes(n.id) &&
          n.locked &&
          !(n.laneId && this.hasSelectedAncestor(n, new Set(this.selection), this.doc)),
      )
    )
      throw new Error('选区包含已锁定图形，请先解除锁定')
    const selected = new Set(this.selection)
    const before = this.doc
    this.commit('移动选中图形', (doc) => {
      for (const node of doc.nodes) {
        if (selected.has(node.id) && !node.locked && !this.hasSelectedAncestor(node, selected, doc)) {
          node.x += dx
          node.y += dy
          if (node.port) dropNestedNode(doc, node)
        }
      }
      for (const edge of doc.edges) {
        if (edge.kind !== 'freeLine' || !selected.has(edge.id)) continue
        for (const point of [edge.sourcePoint, edge.targetPoint, ...edge.vertices]) {
          if (point) {
            point.x += dx
            point.y += dy
          }
        }
      }
      translateInternalPaths(before, doc)
      rerouteMovedNestedLinks(before, doc)
    })
  }
  private hasSelectedAncestor(node: DiagramNode, selected: Set<string>, doc: Diagram): boolean {
    if (!node.parentId) return false
    if (selected.has(node.parentId)) return true
    const parent = doc.nodes.find((n) => n.id === node.parentId)
    return parent ? this.hasSelectedAncestor(parent, selected, doc) : false
  }
  copySelection(): boolean {
    const selected = new Set(this.selection)
    const nodes = this.doc.nodes.filter(
      (n) => selected.has(n.id) || this.hasSelectedAncestor(n, selected, this.doc),
    )
    const nodeIds = new Set(nodes.map((n) => n.id))
    if (nodes.some((node) => node.port && !nodeIds.has(node.parentId ?? '')))
      throw Error('请同时选中端口所属的边框再复制。')
    const edges = this.doc.edges.flatMap((edge) => {
      if (nodeIds.has(edge.source) && nodeIds.has(edge.target)) return [clone(edge)]
      if (edge.kind !== 'freeLine' || !selected.has(edge.id)) return []
      const copy = clone(edge),
        points = freeLinePoints(this.doc, edge)
      if (!nodeIds.has(copy.source))
        Object.assign(copy, { source: '', sourcePoint: points[0], sourceAnchor: { mode: 'auto' } })
      if (!nodeIds.has(copy.target))
        Object.assign(copy, { target: '', targetPoint: points.at(-1), targetAnchor: { mode: 'auto' } })
      return [copy]
    })
    if (!nodes.length && !edges.length) return false
    const copied = nodes.map((node) => {
      const next = clone(node)
      if (node.parentId && !nodeIds.has(node.parentId)) {
        Object.assign(next, worldPosition(node, this.doc.nodes))
        delete next.parentId
        delete next.laneId
      }
      return next
    })
    this.clipboard = {
      ...clone(this.doc),
      nodes: copied,
      edges,
    }
    return true
  }
  get canPaste() {
    return !!this.clipboard
  }
  paste(at?: Point) {
    this.flushEdit()
    if (!this.clipboard) return false
    if (this.doc.diagramType !== 'free' && this.clipboard.diagramType !== this.doc.diagramType)
      throw Error('不能跨图种粘贴')
    const source = clone(this.clipboard),
      ids = new Map([...source.nodes, ...source.edges].map((cell) => [cell.id, newId()]))
    const roots = source.nodes.filter((n) => !n.parentId)
    const origins = [
      ...roots,
      ...source.edges.flatMap((e) => [e.sourcePoint, e.targetPoint].filter((p) => p !== undefined)),
    ]
    const dx = at
        ? at.x - Math.min(...origins.map((n) => n.x))
        : source.nodes.some((n) => n.lanes)
          ? Math.max(...roots.map((n) => n.x + n.width)) - Math.min(...roots.map((n) => n.x)) + 32
          : 32,
      dy = at ? at.y - Math.min(...origins.map((n) => n.y)) : 32
    this.commit('粘贴图形', (doc) => {
      const communicationOffset = Number(nextCommunicationNumber(doc.edges)) - 1
      if (source.schemaVersion === 4 && doc.diagramType === 'activity') doc.schemaVersion = 4
      const laneIds = new Map(source.nodes.flatMap((n) => (n.lanes ?? []).map((l) => [l.id, newId()])))
      const entityIds = new Map(source.nodes.filter(({ dfdEntityId }) => dfdEntityId).map(({ dfdEntityId }) => [dfdEntityId, newId()]))
      for (const node of source.nodes) {
        const parentId = node.parentId ? ids.get(node.parentId) : undefined
        doc.nodes.push({
          ...node,
          id: ids.get(node.id)!,
          parentId,
          ...(node.dfdEntityId ? { dfdEntityId: entityIds.get(node.dfdEntityId) } : {}),
          ...(node.lanes ? { lanes: node.lanes.map((l) => ({ ...l, id: laneIds.get(l.id)! })) } : {}),
          ...(node.laneId ? { laneId: laneIds.get(node.laneId)! } : {}),
          x: node.x + (parentId ? 0 : dx),
          y: node.y + (parentId ? 0 : dy),
        })
      }
      for (const edge of source.edges)
        doc.edges.push({
          ...edge,
          id: ids.get(edge.id)!,
          source: edge.source ? ids.get(edge.source)! : '',
          target: edge.target ? ids.get(edge.target)! : '',
          ...(edge.sourcePoint
            ? { sourcePoint: { x: edge.sourcePoint.x + dx, y: edge.sourcePoint.y + dy } }
            : {}),
          ...(edge.targetPoint
            ? { targetPoint: { x: edge.targetPoint.x + dx, y: edge.targetPoint.y + dy } }
            : {}),
          ...(edge.messageY !== undefined ? { messageY: edge.messageY + dy } : {}),
          ...(edge.messages?.length && communicationOffset > 0
            ? {
                messages: edge.messages.map((message) => ({
                  ...message,
                  number: message.number.replace(/^\d+/, (root) =>
                    String(Number(root) + communicationOffset),
                  ),
                })),
              }
            : {}),
          vertices: edge.vertices.map((p) => ({ x: p.x + dx, y: p.y + dy })),
        })
    })
    this.setSelection(
      [...roots, ...source.edges.filter((edge) => edge.kind === 'freeLine')].map((item) => ids.get(item.id)!),
    )
    return true
  }
  get alignmentCount() {
    return this.doc.nodes.filter(
      (n) =>
        this.selection.includes(n.id) &&
        !n.locked &&
        !this.hasSelectedAncestor(n, new Set(this.selection), this.doc),
    ).length
  }
  updateSelectedStyle(patch: Partial<DiagramNode['style']>) {
    this.flushEdit()
    this.commit('批量修改图形样式', (d) => {
      for (const n of d.nodes) if (this.selection.includes(n.id)) Object.assign(n.style, patch)
    })
  }
  lockSelection(locked: boolean) {
    this.flushEdit()
    this.commit(locked ? '锁定图形' : '解锁图形', (d) => {
      for (const n of d.nodes) if (this.selection.includes(n.id)) n.locked = locked
    })
  }
  align(mode: AlignmentMode) {
    this.flushEdit()
    const nodes = this.doc.nodes.filter(
      (n) =>
        this.selection.includes(n.id) &&
        !n.locked &&
        !this.hasSelectedAncestor(n, new Set(this.selection), this.doc),
    )
    if (nodes.length < (mode.startsWith('distribute') ? 3 : 2)) return false
    const ids = new Set(nodes.map(({ id }) => id))
    const before = this.doc
    this.commit('对齐图形', (doc) => {
      alignNodes(
        doc,
        doc.nodes.filter((node) => ids.has(node.id)),
        mode,
      )
      translateInternalPaths(before, doc)
      rerouteMovedNestedLinks(before, doc)
    })
    return true
  }
  updateEdge(id: string, patch: Partial<DiagramEdge>, label = '修改关系') {
    this.commit(label, (doc) => {
      const edge = doc.edges.find((e) => e.id === id)
      if (!edge) return
      Object.assign(edge, clone(patch), { id: edge.id })
      if (edge.kind !== 'association') delete edge.navigability
    })
  }
  addCommunicationMessage(id: string, after?: string) {
    this.flushEdit()
    this.commit('添加通信消息', (doc) => {
      const edge = doc.edges.find((item) => item.id === id)
      if (!edge) throw Error('找不到通信连接。')
      addCommunicationMessage(
        doc,
        edge,
        { id: newId(), label: '新消息', direction: 'forward', kind: 'sync' },
        after,
      )
    })
  }
  reverseEdge(id: string) {
    this.flushEdit()
    const edge = this.doc.edges.find((e) => e.id === id)
    if (!edge) return
    this.updateEdge(
      id,
      {
        source: edge.target,
        target: edge.source,
        sourceAnchor: edge.targetAnchor,
        targetAnchor: edge.sourceAnchor,
        ...(edge.kind === 'freeLine'
          ? {
              sourcePoint: edge.targetPoint,
              targetPoint: edge.sourcePoint,
              ...(edge.lineStyle
                ? { lineStyle: { ...edge.lineStyle, start: edge.lineStyle.end, end: edge.lineStyle.start } }
                : {}),
            }
          : {}),
        sourceRole: edge.targetRole,
        targetRole: edge.sourceRole,
        sourceMultiplicity: edge.targetMultiplicity,
        targetMultiplicity: edge.sourceMultiplicity,
        ...(edge.navigability && {
          navigability: edge.navigability === 'both' ? 'both' : edge.navigability === 'source' ? 'target' : 'source',
        }),
        ...(edge.messages && {
          messages: edge.messages.map((message) => ({
            ...message,
            direction: message.direction === 'forward' ? 'reverse' : 'forward',
          })),
        }),
        ...(edge.wholeEnd ? { wholeEnd: edge.wholeEnd === 'source' ? 'target' : 'source' } : {}),
        vertices: [...edge.vertices].reverse(),
        labelPosition: { distance: 1 - edge.labelPosition.distance, offset: -edge.labelPosition.offset },
      },
      '交换连线方向',
    )
  }
  resetEdgePath(id: string) {
    this.flushEdit()
    this.updateEdge(
      id,
      {
        routing: 'straight',
        vertices: [],
        sourceAnchor: { mode: 'auto' },
        targetAnchor: { mode: 'auto' },
        labelPosition: { distance: 0.5, offset: -12 },
      },
      '重置连线路径',
    )
  }
  editLane(group: string, change: Parameters<typeof changeLane>[2]) {
    this.flushEdit()
    this.commit(change.remove ? '删除泳道列并保留内容' : '调整泳道列', (doc) =>
      changeLane(doc, group, change),
    )
  }
  setLane(node: string, group?: string, lane?: string) {
    this.flushEdit()
    this.commit('修改所属泳道', (doc) => assignLane(doc, node, group, lane))
  }
  reparentNode(id: string, parentId?: string) {
    this.flushEdit()
    const node = this.doc.nodes.find((n) => n.id === id)
    if (!node) return
    if (isNestedKind(node.kind, this.doc.diagramType)) {
      this.commit(
        node.kind === 'package'
          ? '调整所属包'
          : (this.doc.diagramType === 'schematic' || ['component', 'interface'].includes(node.kind))
            ? '调整组件分组'
            : '调整部署归属',
        (doc) => {
          assignContainer(doc, id, parentId)
          translateInternalPaths(this.doc, doc)
          rerouteMovedNestedLinks(this.doc, doc)
        },
      )
      return
    }
    const position = worldPosition(node, this.doc.nodes)
    const parent = this.doc.nodes.find((n) => n.id === parentId)
    if (parentId && !parent) throw new Error('找不到图形所属的系统边界')
    const origin = parent ? worldPosition(parent, this.doc.nodes) : { x: 0, y: 0 }
    this.updateNode(id, { parentId, x: position.x - origin.x, y: position.y - origin.y }, '修改所属系统')
  }
  resetStyle(id: string) {
    this.updateNode(id, { style: defaultStyle() }, '恢复默认样式')
  }
}
