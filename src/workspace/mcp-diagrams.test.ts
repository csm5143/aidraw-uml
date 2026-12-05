import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import specExamples from '../../packages/mcp-server/spec-examples.json'
import { AI_DIAGRAM_KINDS } from '../generation/ai-draft'
import { LibraryRepository, MemoryLibraryStore } from '../persistence/library'
import { createMcpDiagramExecutor } from './mcp-diagrams'
import { WorkspaceSession } from './session'

const createMenu = {
  diagramType: 'er',
  spec: {
    title: '饭咕咕菜单协作 E-R 图',
    notation: 'crow',
    entities: [
      { id: 'menu', name: '菜单' },
      { id: 'member', name: '菜单成员' },
      { id: 'meal', name: '餐次安排' },
    ],
    relationships: [
      {
        name: '包含餐次',
        participants: [
          { entity: 'menu', cardinality: '1' },
          { entity: 'meal', cardinality: '0..*' },
        ],
      },
    ],
  },
}

describe('local MCP diagram commands', () => {
  let workspace: WorkspaceSession
  let execute: ReturnType<typeof createMcpDiagramExecutor>
  beforeEach(async () => {
    workspace = new WorkspaceSession(new LibraryRepository(new MemoryLibraryStore()), true)
    await workspace.start(true)
    execute = createMcpDiagramExecutor(workspace)
    await execute('start_session', {})
  })
  afterEach(async () => {
    await workspace.dispose()
  })

  it('provides a structured example for each supported diagram type', () => {
    expect(Object.keys(specExamples).sort()).toEqual([...AI_DIAGRAM_KINDS].sort())
  })

  it.each(Object.entries(specExamples))('creates the published %s example', async (diagramType, spec) => {
    const result = await execute('create_diagram', { diagramType, spec })
    expect(result).toMatchObject({ diagramType, title: spec.title })
    expect(workspace.getSnapshot().active!.engine.getSnapshot().document.nodes.length).toBeGreaterThan(0)
  })

  it('adds one menu membership edge to the manually positioned diagram, with one canvas undo', async () => {
    await execute('create_diagram', createMenu)
    const engine = workspace.getSnapshot().active!.engine
    const initial = engine.getSnapshot().document
    const menu = initial.nodes.find((node) => node.label === '菜单')!
    const member = initial.nodes.find((node) => node.label === '菜单成员')!
    engine.setSelection([member.id])
    engine.moveSelection(96, 80)
    const moved = engine.getSnapshot().document
    const observed = await execute('read_diagram', {})
    expect(observed).toMatchObject({
      diagramId: moved.id,
      revision: moved.revision,
      selected: [member.id],
      nodes: moved.nodes,
      edges: moved.edges,
    })
    expect(moved.nodes.find((node) => node.id === member.id)).toMatchObject({
      x: member.x + 96,
      y: member.y + 80,
    })
    const fields = { label: '属于', sourceMultiplicity: '1..*', targetMultiplicity: '1' }
    const op = {
      type: 'addRelation',
      id: 'member_menu',
      kind: 'erForeignKey',
      source: member.id,
      target: menu.id,
      fields,
    }
    const edit = { diagramId: moved.id, baseRevision: moved.revision, operations: [op] }
    await expect(execute('edit_diagram', { ...edit, baseRevision: initial.revision })).rejects.toThrow(
      '图纸已更新',
    )
    await expect(
      execute('edit_diagram', { ...edit, operations: [op, { ...op, id: 'invalid', target: 'missing' }] }),
    ).rejects.toThrow()
    expect(engine.getSnapshot().document).toEqual(moved)
    const applied = await execute('edit_diagram', edit)
    const after = engine.getSnapshot().document
    expect(applied).toMatchObject({
      revision: moved.revision + 1,
      changes: [{ id: 'member_menu', action: '新增' }],
    })
    expect(after.nodes).toEqual(moved.nodes)
    expect(after.edges.slice(0, -1)).toEqual(moved.edges)
    expect(after.edges.at(-1)).toMatchObject({
      id: op.id,
      kind: op.kind,
      source: member.id,
      target: menu.id,
      ...fields,
    })
    expect(engine.getSnapshot().selection).toEqual([member.id])
    engine.undo()
    expect(engine.getSnapshot().document).toEqual({ ...moved, revision: after.revision + 1 })
    expect(engine.getSnapshot().canUndo).toBe(true)
  })

  it('pins the session and rejects edits during gestures, protected or read-only mode', async () => {
    const original = workspace.getSnapshot().active!
    const other = await workspace.createDraft()
    // A second start on the same connection must not silently rebind it.
    expect(await execute('start_session', {})).toEqual({ diagramId: original.id })
    await expect(execute('read_diagram', {})).rejects.toThrow('切回')
    const edit = {
      diagramId: original.id,
      baseRevision: original.engine.getSnapshot().document.revision,
      operations: [{ type: 'addNode', id: 'note', kind: 'note', name: '备注' }],
    }
    await expect(execute('edit_diagram', edit)).rejects.toThrow('切回')
    expect(other.engine.getSnapshot().document.nodes).toHaveLength(0)
    await workspace.open(original.id)
    await expect(execute('edit_diagram', { ...edit, diagramId: other.id })).rejects.toThrow('ID')
    original.guard = () => {
      throw Error('请先结束画布操作')
    }
    await expect(execute('edit_diagram', edit)).rejects.toThrow('结束画布操作')
    original.guard = undefined
    workspace.writable = false
    await expect(execute('edit_diagram', edit)).rejects.toThrow('只读')
    await expect(execute('create_diagram', createMenu)).rejects.toThrow('只读')
    expect(await execute('read_diagram', {})).toMatchObject({ diagramId: original.id, nodes: [] })
    original.startup = { ...original.startup, status: 'protected' }
    await expect(execute('read_diagram', {})).rejects.toThrow('受保护')
    expect(original.engine.getSnapshot().document.nodes).toHaveLength(0)
  })
})
