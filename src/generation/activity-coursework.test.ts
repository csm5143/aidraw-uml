/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest'
import atm from '../../tests/fixtures/structured/v012-atm.txt?raw'
import secondClassroom from '../../tests/fixtures/structured/v017-second-classroom-activity.txt?raw'
import labApproval from '../../tests/fixtures/structured/v012-lab-approval.txt?raw'
import pizza from '../../tests/fixtures/structured/v012-pizza.txt?raw'
import ticket from '../../tests/fixtures/structured/v012-ticket.txt?raw'
import vending from '../../tests/fixtures/structured/v012-vending.txt?raw'
import { crossesNode } from '../core/checks'
import { pathPoints } from '../core/geometry'
import type { Diagram } from '../core/model'
import { inspectUml } from '../core/uml-checks'
import { compileActivity } from './activity-compile'
import { parseActivityPaste } from './activity-paste'
import { validateActivityDraft } from './activity-spec'

// Count true interior intersections, separately from collinear overlap and shared terminals.
function interference(doc: Diagram) {
  const laneBorders: number[] = []
  const group = doc.nodes.find((node) => node.kind === 'swimlaneGroup')
  if (group?.lanes) {
    let x = group.x
    laneBorders.push(x)
    for (const lane of group.lanes) {
      x += lane.width
      laneBorders.push(x)
    }
  }
  const routes = doc.edges.map((e) => {
    const points = pathPoints(doc, e.source, e.target, e.sourceAnchor, e.targetAnchor, e.vertices)
    return points.slice(1).map((b, i) => [points[i], b] as const)
  })
  let crossings = 0,
    overlap = 0,
    nearParallel = 0
  const crossingCounts = new Array<number>(routes.length).fill(0)
  for (let i = 0; i < routes.length; i++)
    for (const [a, b] of routes[i])
      for (const [j, route] of routes.slice(0, i).entries())
        for (const [c, d] of route) {
          const horizontal = a.y === b.y,
            otherHorizontal = c.y === d.y
          const between = (x: number, a: number, b: number) => x > Math.min(a, b) && x < Math.max(a, b)
          if (horizontal !== otherHorizontal) {
            const [p, q, r, s] = horizontal ? [a, b, c, d] : [c, d, a, b]
            if (between(r.x, p.x, q.x) && between(p.y, r.y, s.y)) {
              crossings++
              crossingCounts[i]++
              crossingCounts[j]++
            }
          } else {
            const key = horizontal ? 'x' : 'y'
            const axis = horizontal ? 'y' : 'x'
            const gap = Math.abs(a[axis] - c[axis])
            const length = Math.max(
              0,
              Math.min(Math.max(a[key], b[key]), Math.max(c[key], d[key])) -
                Math.max(Math.min(a[key], b[key]), Math.min(c[key], d[key])),
            )
            if (gap === 0) overlap += length
            else if (gap < 12) nearParallel += length
          }
        }
  const nearBorders = routes
    .flat()
    .filter(
      ([a, b]) => a.x === b.x && a.y !== b.y && laneBorders.some((border) => Math.abs(a.x - border) < 12),
    )
  return { crossings, overlap, nearParallel, crossingCounts, nearBorders }
}

describe('independent coursework acceptance', () => {
  it('keeps long second-classroom branches apart in the swimlane gutter', () => {
    const parsed = parseActivityPaste(secondClassroom, '第二课堂活动报名与签到').imported!
    const { document, warnings } = compileActivity(validateActivityDraft(parsed.draft).spec)
    const quality = interference(document)
    expect(quality.nearParallel).toBe(0)
    expect(quality.nearBorders).toEqual([])
    expect(quality.overlap).toBe(0)
    expect(quality.crossings).toBeLessThanOrEqual(1)
    expect(document.edges.some((edge) => crossesNode(document, edge))).toBe(false)
    expect(warnings).toEqual([])
  })

  it.each([
    {
      title: 'ATM 取款',
      text: atm,
      maxCrossings: 7,
      expected: [
        ['正确', '选择账户和取款金额'],
        ['错误', '已错三次？'],
        ['未到三次', '重新输入密码'],
        ['已错三次', '扣留银行卡'],
        ['有效', '账户余额充足？'],
        ['无效', '提示交易失败'],
        ['充足', '超过单日取款上限？'],
        ['余额不足', '提示交易失败'],
        ['未超限', '机器现金充足？'],
        ['超限', '提示交易失败'],
        ['充足', '出钞并打印凭条'],
        ['现金不足', '提示缺钞、退卡并停机'],
      ],
    },
    {
      title: '披萨配送',
      text: pizza,
      maxCrossings: 5,
      expected: [
        ['有货', '制作并交给配送员'],
        ['缺货', '接受替代配料？'],
        ['接受替换', '制作并交给配送员'],
        ['取消订单', '取消订单'],
        ['正确', '收到的餐品正确？'],
        ['地址有误', '向顾客确认正确地址'],
        ['正确', '付款并收餐'],
        ['错送', '重新安排补送'],
      ],
    },
    {
      title: '自动售货机',
      text: vending,
      maxCrossings: 3,
      expected: [
        ['合法', '是投币而非选货？'],
        ['非法字符', '标记失败并退款'],
        ['投币', '投币后超过一美元？'],
        ['选货', '金额足够购买？'],
        ['超额', '退回本次超额硬币'],
        ['未超额', '记入已投金额'],
        ['足够', '发放选中商品'],
        ['不足', '标记失败并退款'],
      ],
    },
    {
      title: '电子购票',
      text: ticket,
      maxCrossings: 1,
      expected: [
        ['有票', '选票并填写支付信息'],
        ['无票', '退出系统'],
        ['成功', '返回支付确认'],
        ['失败', '提示支付失败'],
        ['重试', '选票并填写支付信息'],
        ['放弃', '退出系统'],
      ],
    },
    {
      title: '实验项目审批',
      text: labApproval,
      maxCrossings: 0,
      expected: [
        ['中心通过', '学院审核通过？'],
        ['中心退回', '提交新增实验项目申请'],
        ['学院通过', '教务处审核通过？'],
        ['学院退回', '提交新增实验项目申请'],
        ['终审通过', '确认新增实验项目'],
        ['终审退回', '提交新增实验项目申请'],
      ],
    },
  ])(
    '$title: preserves exceptions and avoids shared segments within the measured crossing budget',
    ({ title, text, expected, maxCrossings }) => {
      const parsed = parseActivityPaste(text, title).imported!
      expect(parsed.notes).toEqual([])
      const { document: doc, warnings } = compileActivity(validateActivityDraft(parsed.draft).spec)
      const target = (id: string): string => {
        const n = doc.nodes.find((n) => n.id === id)!
        return n.kind === 'merge' ? target(doc.edges.find((e) => e.source === id)!.target) : n.label || n.kind
      }
      expect(doc.edges.filter((e) => e.guard).map((e) => [e.guard, target(e.target)])).toEqual(expected)
      expect(inspectUml(doc)).toEqual([])
      const through = doc.edges
        .filter((e) => crossesNode(doc, e))
        .map((e) => [target(e.source), target(e.target)])
      expect(through).toEqual([])
      const quality = interference(doc)
      expect(warnings).toEqual([])
      expect(quality.crossings).toBeLessThanOrEqual(maxCrossings)
      expect(quality.overlap).toBe(0)
      expect(quality.nearBorders).toEqual([])
      if (text === atm) {
        const crossingsFrom = (label: string) => {
          const index = doc.edges.findIndex((e) => doc.nodes.find((n) => n.id === e.source)?.label === label)
          return quality.crossingCounts[index]
        }
        expect(crossingsFrom('重新输入密码')).toBeLessThanOrEqual(1)
        expect(crossingsFrom('扣留银行卡')).toBeLessThanOrEqual(1)
        expect(crossingsFrom('提示交易失败')).toBeLessThanOrEqual(2)
      }
      if (text === labApproval) {
        const returns = doc.edges.filter((e) => e.guard?.endsWith('退回'))
        const anchors = doc.edges
          .filter((e) => e.target === returns[0].target)
          .map((e) => JSON.stringify(e.targetAnchor))
        expect(anchors).toHaveLength(4)
        expect(new Set(anchors).size).toBe(4)
      }
      for (const decision of doc.nodes.filter((n) => n.kind === 'decision')) {
        const anchors = doc.edges.flatMap((e) =>
          e.source === decision.id ? [e.sourceAnchor] : e.target === decision.id ? [e.targetAnchor] : [],
        )
        expect(new Set(anchors.map((a) => JSON.stringify(a))).size).toBe(3)
      }
    },
  )
})
