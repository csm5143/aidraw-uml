import { describe, expect, it } from 'vitest'
import { compileActivity } from './activity-compile'
import { FLOW_EXAMPLE, FLOW_TEXT_LIMIT, parseActivityPaste } from './activity-paste'
import { ACTIVITY_LIMITS, END, NEXT, validateActivityDraft } from './activity-spec'

const parse = (source: string) => parseActivityPaste(source, '课程设计')
const required = (source: string) => {
  const result = parse(source)
  if (!result.imported) throw Error(JSON.stringify(result.errors))
  return result.imported
}
describe('numbered activity paste', () => {
  it('accepts the published repair example, arrows and a real back edge', () => {
    const { draft, lines, notes } = required(FLOW_EXAMPLE)
    expect(draft.roles.map((r) => r.name)).toEqual(['学生', '系统', '维修员'])
    expect(draft.steps).toMatchObject([
      { id: 'paste-1', next: NEXT, roleId: 'role-1' },
      {
        kind: 'decision',
        label: '检查信息',
        branches: [
          { guard: '完整', target: 'paste-4' },
          { guard: '不完整', target: 'paste-3' },
        ],
      },
      { next: 'paste-2', roleId: 'role-1' },
      { next: END, roleId: 'role-3' },
    ])
    expect(lines).toEqual({ 'paste-1': 1, 'paste-2': 2, 'paste-3': 3, 'paste-4': 4 })
    expect(notes).toEqual([])
    const { document } = compileActivity(validateActivityDraft(draft).spec)
    expect(document.schemaVersion).toBe(4)
    const merge = document.nodes.find((n) => n.kind === 'merge')!
    const incoming = document.edges.filter((e) => e.target === merge.id)
    const outgoing = document.edges.find((e) => e.source === merge.id)!
    expect(incoming).toHaveLength(2)
    expect(outgoing.vertices).toEqual([])
    expect(outgoing.sourceAnchor).toEqual({ mode: 'fixed', x: 0.5, y: 1 })
    expect(
      incoming.every((e) => JSON.stringify(e.targetAnchor) !== JSON.stringify(outgoing.sourceAnchor)),
    ).toBe(true)
  })
  it('handles Windows line endings, full-width numbering, nonconsecutive IDs and blank source lines', () => {
    const { draft, lines } = required('０２．填写申请 -> 第８步\r\n\r\n８、办理－＞结束。')
    expect(draft.steps).toMatchObject([
      { id: 'paste-2', next: 'paste-8' },
      { id: 'paste-8', next: END },
    ])
    expect(draft.mode).toBe('plain')
    expect(lines['paste-8']).toBe(3)
    expect(validateActivityDraft(draft).problems).toBeUndefined()
  })
  it('does not sort the physical lines or guess a target from a step name', () => {
    const { draft, notes } = required('20. 登记 → 第 8 步\n8. 完成登记 → 等待处理')
    expect(draft.steps.map((s) => s.id)).toEqual(['paste-20', 'paste-8'])
    expect(draft.steps[1]).toMatchObject({ next: '' })
    expect(notes[0].line).toBe(2)
  })
  it('keeps one valid branch and exposes an ambiguous one without rewiring it', () => {
    const { draft, notes } = required('1. 查验？通过 → 第 2 步；不通过后继续处理\n2. 完成')
    expect(draft.steps[0]).toMatchObject({
      branches: [
        { guard: '通过', target: 'paste-2' },
        { guard: '', target: '' },
      ],
    })
    expect(notes).toEqual([{ line: 1, message: expect.stringContaining('分支 2') }])
    expect(validateActivityDraft(draft).spec).toBeUndefined()
  })
  it('does not infer a straight-line action from an explicitly ambiguous conditional sentence', () => {
    const { draft, notes } = required('1. 检查结果。通过后继续处理\n2. 处理')
    expect(draft.steps[0].kind).toBe('decision')
    expect(notes.map((n) => n.line)).toEqual([1, 1])
  })
  it('leaves missing, self-referencing and mixed role targets editable instead of quietly fixing them', () => {
    const { draft, notes } = required('1. 学生：提交 → 1\n2. 核对？通过 → 99；重试 → 第1步')
    expect(draft.steps[0]).toMatchObject({ next: '' })
    expect(draft.steps[1]).toMatchObject({ branches: [{ target: '' }, { target: 'paste-1' }] })
    expect(notes.map((n) => n.line)).toEqual([1, 2, 2])
  })
  it('rejects partially parsed lines, duplicate numbers and a third branch without creating a draft', () => {
    for (const [source, line] of [
      ['1. 提交\n说明未编号', 2],
      ['１．申请\n01) 完成', 2],
      ['1. 核验？甲 → 2；乙 → 3；丙 → 4\n2. 甲\n3. 乙\n4. 丙', 1],
      ['1. 通过 → 2；失败 → 3\n2. 记录\n3. 退回', 1],
    ] as const)
      expect(parse(source).errors?.[0].line).toBe(line)
  })
  it('blocks over-limit inputs without truncating steps or roles', () => {
    expect(parse('字'.repeat(FLOW_TEXT_LIMIT + 1)).errors?.[0].line).toBe(0)
    const overLimit = ACTIVITY_LIMITS.steps + 1
    expect(
      parse(Array.from({ length: overLimit }, (_, i) => `${i + 1}. 步骤`).join('\n')).errors?.[0].line,
    ).toBe(overLimit)
    expect(
      parse(Array.from({ length: 6 }, (_, i) => `${i + 1}. 责任方${i + 1}：步骤`).join('\n')).errors?.[0]
        .line,
    ).toBe(6)
  })
  it.each([
    {
      source:
        '1. 提交借阅申请\n2. 图书可借阅？有库存 → 第 3 步；无库存 → 第 4 步\n3. 登记借阅记录 → 结束\n4. 提示暂不可借 → 结束',
      type: 3,
      paths: [
        ['有库存', '登记借阅记录'],
        ['无库存', '提示暂不可借'],
      ],
    },
    {
      source:
        '1. 卖家：提交商品信息\n2. 管理员：审核通过？通过 → 4；需修改 → 3\n3. 卖家：修改商品信息 → 1\n4. 平台：上架并通知卖家 → 结束',
      type: 4,
      paths: [
        ['通过', '上架并通知卖家'],
        ['需修改', '修改商品信息'],
      ],
    },
  ])(
    'compiles the borrow and listing checklists to the correct editable branch edges',
    ({ source, type, paths }) => {
      const { draft, notes } = required(source)
      expect(notes).toEqual([])
      const { document, warnings } = compileActivity(validateActivityDraft(draft).spec)
      expect(document.schemaVersion).toBe(type)
      expect(warnings).toEqual([])
      expect(
        document.edges
          .filter((e) => e.guard)
          .map((e) => [e.guard, document.nodes.find((n) => n.id === e.target)?.label]),
      ).toEqual(paths)
    },
  )
})
