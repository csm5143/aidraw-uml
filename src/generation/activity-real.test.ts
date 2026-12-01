/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest'
import { crossesNode } from '../core/checks'
import { inspectUml } from '../core/uml-checks'
import library from '../../tests/fixtures/structured/v011-library-renewal.txt?raw'
import lab from '../../tests/fixtures/structured/v011-lab-reschedule.txt?raw'
import courses from '../../tests/fixtures/structured/v011-course-add.txt?raw'
import { compileActivity } from './activity-compile'
import { parseActivityPaste } from './activity-paste'
import { validateActivityDraft } from './activity-spec'

describe('public-source activity acceptance', () => {
  it.each([
    [
      '图书续借',
      library,
      [
        ['是当前借阅人', '续借次数达上限？'],
        ['非当前借阅人', '拒绝非本人续借'],
        ['未达上限', '有人预约？'],
        ['已达上限', '拒绝超次数续借'],
        ['无人预约', '办理续借'],
        ['已被预约', '有预约不能续借'],
      ],
    ],
    [
      '实验换时段',
      lab,
      [
        ['尚未确认', '直接取消并可重选'],
        ['已经确认', '提交退选申请'],
        ['通过', '已同时选择新时段？'],
        ['未通过', '保留原时段'],
        ['已选择', '新时段自动生效'],
        ['未选择', 'activityFinal'],
      ],
    ],
    [
      '加课申请',
      courses,
      [
        ['有冲突', '调整后重新申请'],
        ['无冲突', '加课后超过学分上限？'],
        ['超过上限', '调整后重新申请'],
        ['未超过', '同意加课？'],
        ['同意', '审核通过？'],
        ['不同意', '查询审核反馈'],
        ['通过', '课程加入课表'],
        ['未通过', '查询审核反馈'],
      ],
    ],
  ] as const)('%s preserves every agreed exception and target', (title, source, expected) => {
    const parsed = parseActivityPaste(source, title).imported!
    expect(parsed.notes).toEqual([])
    const { spec } = validateActivityDraft(parsed.draft)
    expect(spec).toBeDefined()
    const { document: doc } = compileActivity(spec)
    expect(doc.schemaVersion).toBe(4)
    const target = (id: string): string => {
      const node = doc.nodes.find((n) => n.id === id)!
      return node.kind === 'merge'
        ? target(doc.edges.find((e) => e.source === id)!.target)
        : node.label || node.kind
    }
    expect(doc.edges.filter((e) => e.guard).map((e) => [e.guard, target(e.target)])).toEqual(expected)
    expect(inspectUml(doc)).toEqual([])
    for (const n of doc.nodes.filter((n) => n.kind === 'decision')) {
      const terminals = doc.edges.flatMap((e) =>
        e.source === n.id ? [e.sourceAnchor] : e.target === n.id ? [e.targetAnchor] : [],
      )
      expect(new Set(terminals.map((a) => JSON.stringify(a))).size).toBe(3)
    }
    expect(
      doc.edges.filter((e) => crossesNode(doc, e)).map((e) => [target(e.source), target(e.target)]),
    ).toEqual([])
  })

  it('keeps an unresolved branch on its own source line and retains the valid sibling', () => {
    const parsed = parseActivityPaste(
      '10. 资格符合？\n\n  - [符合] → 第 ２０ 步\n  • 【不符合】 → 待确认\n20. 记录',
      '原文检查',
    ).imported!
    expect(parsed.notes).toMatchObject([{ line: 4 }])
    expect(parsed.lines['paste-10.branches.1.target']).toBe(4)
    expect(parsed.draft.steps[0]).toMatchObject({
      branches: [
        { guard: '符合', target: 'paste-20' },
        { guard: '不符合', target: '' },
      ],
    })
    expect(validateActivityDraft(parsed.draft).problems?.[0].field).toBe('steps.0.branches.1.target')
  })
  it.each([
    ['1. 检查借阅记录，若有人预约则拒绝\n2. 办理续借', 1],
    ['1. 提交申请\n1.1 例外处理', 2],
    ['[通过] → 2\n1. 核对？', 1],
    ['1. 核对。通过 → 2；不通过 → 3\n[其他] → 3', 2],
    ['1. 核对？\n[甲] → 2\n[乙] → 3\n[丙] → 4', 4],
  ])('blocks unsupported material rather than turning it into a linear flow', (source, line) => {
    expect(parseActivityPaste(source, '原文检查').errors?.[0].line).toBe(line)
  })
})
