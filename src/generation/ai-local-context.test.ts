import { describe, expect, it } from 'vitest'
import { emptyDiagram, makeEdge, makeNode } from '../core/model'
import type { AiMemoryBatch } from './ai-memory'
import { focusLocalRename, matchesLocalTextEdit } from './ai-local-context'

function fixture() {
  const start = { ...makeNode('stateInitial', { x: 0, y: 0 }), id: 'start' }
  const selected = { ...makeNode('state', { x: 0, y: 100 }), id: 'selected', label: '待整理' }
  const neighbor = { ...makeNode('state', { x: 0, y: 250 }), id: 'neighbor', label: '待归档' }
  const end = { ...makeNode('stateFinal', { x: 0, y: 405 }), id: 'end' }
  const edges = [
    { ...makeEdge(start.id, selected.id, 'transition'), id: 'arrival' },
    { ...makeEdge(selected.id, neighbor.id, 'transition'), id: 'approval', trigger: '整理完成' },
    { ...makeEdge(neighbor.id, end.id, 'transition'), id: 'finish', trigger: '归档完毕' },
  ]
  return {
    document: { ...emptyDiagram('state'), id: 'current', nodes: [start, selected, neighbor, end], edges },
    selected: [selected.id],
  }
}

const shorthand = '按之前确认的规则改这张图'
const confirm = (name: string) =>
  '确认规则：以后我说「' + shorthand + '」时，请只把「待整理」改名为「' + name + '」。这条规则仅适用于当前图。请先记住，暂时不要修改图纸。'
const rule = (id: number, text = confirm('待人工整理'), scopeId = 'current'): AiMemoryBatch[number] =>
  ({ id, role: 'user', text, scopeId })

describe('safe focus for a local text edit', () => {
  it('uses the scoped original shorthand and keeps only incident links and their endpoints', () => {
    const canvas = fixture()
    const plan = focusLocalRename(shorthand, canvas, [rule(1), rule(2, confirm('已取消'), 'sibling')])
    expect(plan?.sourceTurnId).toBe(1)
    expect(plan?.operation).toEqual({ type: 'rename', id: 'selected', name: '待人工整理' })
    expect(plan?.canvas.document.nodes.map(({ id }) => id)).toEqual(['start', 'selected', 'neighbor'])
    expect(plan?.canvas.document.edges.map(({ id }) => id)).toEqual(['arrival', 'approval'])
    expect(canvas.document.nodes.map(({ id }) => id)).toEqual(['start', 'selected', 'neighbor', 'end'])
  })

  it('leaves ambiguous rules, assistant proposals, mismatched selection and conflicting scope unresolved', () => {
    const canvas = fixture()
    const sameName = { ...makeNode('state', { x: 300, y: 100 }), id: 'duplicate', label: '待整理' }
    expect(focusLocalRename(shorthand, canvas, [rule(1), rule(2, confirm('不同的新名'))])).toBeUndefined()
    expect(focusLocalRename(shorthand, canvas, [{ ...rule(1), role: 'assistant', question: true }])).toBeUndefined()
    expect(focusLocalRename(shorthand, { ...canvas, selected: ['neighbor'] }, [rule(1)])).toBeUndefined()
    expect(focusLocalRename(shorthand, canvas, [rule(1, confirm('待人工整理'), 'sibling')])).toBeUndefined()
    expect(focusLocalRename(shorthand, canvas, [rule(1), rule(4, '现在撤回待整理的命名规则')])).toBeUndefined()
    expect(focusLocalRename(shorthand, { ...canvas,
      document: { ...canvas.document, nodes: [...canvas.document.nodes, sameName] },
    }, [rule(1)])).toBeUndefined()
    expect(focusLocalRename('按之前确认的规则改这张图，再新增一个状态', canvas, [rule(1)])).toBeUndefined()
  })

  it('does not scope a command naming a different target or a request with editing and layout actions', () => {
    const canvas = fixture()
    expect(focusLocalRename('把「待归档」改名为「确认归档」', canvas)).toBeUndefined()
    expect(focusLocalRename('把选中的节点改名为「待人工整理」，并移动到右侧', canvas)).toBeUndefined()
    expect(focusLocalRename('把选中的状态改名为「待人工整理」', { ...canvas, selected: [] })).toBeUndefined()
  })

  it('limits an explicitly named transition field to one exact edit', () => {
    const canvas = { ...fixture(), selected: ['approval'] }
    const focus = focusLocalRename('请把选中的转移的触发事件改为「复核完成」', canvas)
    expect(focus?.canvas.document.nodes.map(({ id }) => id)).toEqual(['selected', 'neighbor'])
    expect(focus?.canvas.document.edges.map(({ id }) => id)).toEqual(['approval'])
    expect(focus?.operation).toEqual({ type: 'editRelation', id: 'approval', fields: { trigger: '复核完成' } })
    expect(matchesLocalTextEdit(focus!, [focus!.operation])).toBe(true)
    expect(matchesLocalTextEdit(focus!, [{ type: 'editRelation', id: 'approval', fields: { guard: '复核完成' } }])).toBe(false)
    expect(matchesLocalTextEdit(focus!, [{ type: 'editRelation', id: 'approval', fields: { trigger: '复核完成', effect: '归档' } }])).toBe(false)
    expect(matchesLocalTextEdit(focus!, [focus!.operation, { type: 'rename', id: 'neighbor', name: '其他' }])).toBe(false)
    expect(focusLocalRename('把选中的连线标签改为「复核完成」', canvas)).toBeUndefined()
  })
})
