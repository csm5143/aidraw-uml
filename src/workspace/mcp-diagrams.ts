import { z } from 'zod'
import { AI_DIAGRAM_KINDS, compileAiDraft } from '../generation/ai-draft'
import { applyLocalEdit, buildLocalEdit } from '../generation/ai-local-edit'
import { CreatedDocumentError, type DiagramSession, type WorkspaceSession } from './session'

export type McpDiagramCommand = 'start_session' | 'create_diagram' | 'read_diagram' | 'edit_diagram'

const noArguments = z.object({}).strict()
const createArguments = z
  .object({
    diagramType: z.enum(AI_DIAGRAM_KINDS),
    spec: z.record(z.unknown()),
  })
  .strict()
const editArguments = z
  .object({
    diagramId: z.string().min(1).max(100),
    baseRevision: z.number().int().nonnegative(),
    operations: z.array(z.unknown()).nonempty(),
  })
  .strict()

function describe(session: DiagramSession) {
  const { document, selection } = session.engine.getSnapshot()
  return {
    diagramId: document.id,
    revision: document.revision,
    title: document.title,
    diagramType: document.diagramType,
    selected: selection,
  }
}

function read(session: DiagramSession) {
  const { document, selection } = session.engine.getSnapshot()
  const { id: diagramId, ...content } = document
  return { diagramId, ...content, selected: selection }
}

/** One executor belongs to one connected MCP session and follows only diagrams it explicitly opens. */
export function createMcpDiagramExecutor(workspace: WorkspaceSession, initialDiagramId?: string) {
  let started = false
  let boundId = initialDiagramId

  return async (name: McpDiagramCommand, args: unknown) => {
    const { active, busy } = workspace.getSnapshot()
    if (busy) throw Error('工作台正在切换或保存图纸，请稍后重试。')
    if (name === 'start_session') {
      noArguments.parse(args)
      if (!started) {
        boundId ??= active?.id
        started = true
      }
      return { diagramId: boundId ?? null }
    }

    if (!started) throw Error('请先调用 start_session 连接工作台。')
    if (boundId && active?.id !== boundId)
      throw Error('工作台已切换图纸。请切回此会话绑定的图纸，或为当前图纸建立新会话。')
    if (active?.startup.status === 'protected') throw Error('请先在工作台处理受保护的图纸。')
    if (name !== 'read_diagram' && !workspace.writable) throw Error('当前工作台只读，无法保存图纸修改。')

    if (name === 'create_diagram') {
      const { diagramType, spec } = createArguments.parse(args)
      const { diagramType: specifiedType, ...fields } = spec
      if (specifiedType !== undefined && specifiedType !== diagramType)
        throw Error('spec 中的图种与 create_diagram 指定的图种不一致。')
      const input = {
        specVersion: 1,
        ...(diagramType === 'usecase' || diagramType === 'activity' ? {} : { diagramType }),
        ...fields,
      }
      const candidate = compileAiDraft(diagramType, input, { repairLayout: true })
      // The normal new-diagram path checks active gestures, flushes pending edits and opens a new undo stack.
      try {
        const session = await workspace.create(candidate.document)
        boundId = session.id
        const { nodes, edges } = session.engine.getSnapshot().document
        return {
          ...describe(session),
          nodeCount: nodes.length,
          edgeCount: edges.length,
          warnings: candidate.warnings,
        }
      } catch (error) {
        if (error instanceof CreatedDocumentError) {
          boundId = error.createdId
          throw Error(`${error.message} 图纸 ID：${boundId}`)
        }
        throw error
      }
    }
    if (!active || !boundId) throw Error('此会话还没有图纸，请先调用 create_diagram。')
    if (name === 'read_diagram') {
      noArguments.parse(args)
      active.guard?.()
      active.engine.flushEdit()
      return read(active)
    }
    if (name !== 'edit_diagram') throw Error('不支持的 MCP 工具。')
    const { diagramId, baseRevision, operations } = editArguments.parse(args)
    if (diagramId !== boundId) throw Error('图纸 ID 与会话绑定的图纸不一致，请调用 read_diagram。')
    active.guard?.()
    active.engine.flushEdit()
    const base = active.engine.getSnapshot().document
    if (base.revision !== baseRevision)
      throw Error(`图纸已更新至版本 ${base.revision}。请重新调用 read_diagram，再基于最新版本修改。`)
    const candidate = buildLocalEdit(base, operations)
    const changed = applyLocalEdit(active.engine, base, candidate)
    return { ...describe(active), changed, changes: candidate.changes, warnings: candidate.warnings }
  }
}
