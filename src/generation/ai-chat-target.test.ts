import { describe, expect, it } from 'vitest'
import { chatTarget, shouldResolveChatScope, type ChatDiagram } from './ai-chat-target'

const activity = { id: 'a', kind: 'activity', title: '审批流程' } satisfies ChatDiagram
const another = { id: 'b', kind: 'activity', title: '复核流程' } satisfies ChatDiagram
const sequence = { id: 's', kind: 'sequence', title: '提交交互' } satisfies ChatDiagram

describe('coursework chat targets', () => {
  it('keeps explicit creation separate from editing a saved drawing', () => {
    expect(chatTarget('再按同一份材料画时序图', [activity], activity)).toEqual({ action: 'new' })
    expect(chatTarget('根据附件画报修活动图', [activity], activity)).toEqual({ action: 'new' })
    const prompt = '对照现有审批流程，生成一张普通流程图'
    expect(chatTarget(prompt, [activity, sequence], activity)).toEqual({ action: 'new' })
    expect(shouldResolveChatScope(prompt, [activity, sequence])).toBe(false)
    expect(chatTarget('把活动图里审核结果改一下', [activity], sequence)).toEqual({
      action: 'target',
      diagram: activity,
    })
    expect(chatTarget('把当前活动图的标题改一下', [activity, another], sequence)).toBeUndefined()
  })

  it('asks for a unique target and never falls back from a named missing diagram', () => {
    expect(chatTarget('把活动图改一下', [activity, another], sequence)?.action).toBe('choose')
    expect(chatTarget('把「活动图」里的审核移到第二步', [activity], sequence)?.action).toBe('target')
    expect(chatTarget('把「审批流程」里的审核移到第二步', [activity, another], sequence)).toEqual({
      action: 'target',
      diagram: activity,
    })
    expect(chatTarget('把审批流程里加一个节点', [activity, another], sequence)).toEqual({
      action: 'target',
      diagram: activity,
    })
    expect(chatTarget('把「已删除的流程」里的「提交交互」改名', [activity], sequence)?.action).toBe('missing')
    expect(chatTarget('把活动图和时序图里都补一条', [activity], sequence)?.action).toBe('choose')
    expect(chatTarget('把状态图里的处理结果改一下', [activity], sequence)?.action).toBe('missing')
  })
})
