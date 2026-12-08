import { describe, expect, it, vi } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import { readCollectionPlan } from './ai-collection'
import { applyActivityExits, sourcedActivityExits } from './activity-exits'
import { validateActivity, type ActivitySpec, type ActivityStep } from './activity-spec'

const source = '自每次登记时起满7天仍未取件，服务台退回包裹并结束。'
const rule = { condition: '满7天仍未取件', actor: '服务台', action: '退回包裹' }
const base: ActivitySpec = {
  specVersion: 1, title: '取件', mode: 'lanes', roles: [{ id: 'buyer', name: '收件人' }],
  steps: [
    { id: 'start', kind: 'action', roleId: 'buyer', label: '登记', next: 'check' },
    { id: 'check', kind: 'decision', roleId: 'buyer', label: '取件码有效？',
      branches: [{ guard: '有效', target: 'take' }, { guard: '无效', target: 'retry' }] },
    { id: 'take', kind: 'action', roleId: 'buyer', label: '领取包裹', next: '$end' },
    { id: 'retry', kind: 'action', roleId: 'buyer', label: '补齐后重新登记', next: 'check' },
  ],
}

describe('source-backed activity exits', () => {
  it('carries the original rule through planning and covers initial entry and re-entry in one draft call', async () => {
    const plan = readCollectionPlan({ action: 'planCollection', title: '取件课设', facts: source,
      tasks: [{ kind: 'activity', title: '取件活动图', requirements: source, activityExits: [rule] }],
    }, '按文档起稿', [source])
    const [task] = plan.tasks
    expect(task.activityExits?.[0].condition).toBe('自每次登记时起满7天仍未取件')
    const provider = vi.fn<typeof fetch>(async (_url, init) => {
      const { messages } = JSON.parse(String(init?.body))
      expect(JSON.parse(messages[1].content).activityExits).toEqual(task.activityExits)
      // This is the observed failure: choosing the trigger itself would exit before first registration.
      return Response.json({ choices: [{ message: { content: JSON.stringify({ ...base, exitBefore: ['start'] }) } }] })
    })
    const result = await generateWithAi({ mode: 'chat', collectionMode: 'activity', prompt: '画取件活动图',
      history: [], attachments: [], collectionSources: [{ type: 'text', name: '题面', text: source }],
      activityExits: task.activityExits,
    }, { baseUrl: 'https://model.example', apiKey: 'fixture', model: 'fixture' }, new AbortController().signal, provider)
    expect(provider).toHaveBeenCalledOnce()
    const spec = validateActivity('spec' in result && result.spec).spec!
    const gate = spec.steps.find(s => s.kind === 'decision' && s.id !== 'check')!
    const exit = spec.steps.find(s => s.label === rule.action)!
    expect(spec.steps[0]).toMatchObject({ id: 'start', next: gate.id })
    expect(spec.steps.find(s => s.id === 'retry')).toMatchObject({ next: gate.id })
    expect(gate).toMatchObject({ branches: [{ guard: task.activityExits![0].condition, target: exit.id }, { target: 'check' }] })
    expect(exit).toMatchObject({ roleId: spec.roles.find(r => r.name === '服务台')!.id, next: '$end' })
    expect(result).not.toHaveProperty('coverageWarnings')
  })

  it('requires a supported source clause and preserves the ordinary graph if the attachment is ambiguous', () => {
    expect(sourcedActivityExits([{ ...rule, condition: '满14天' }], [source])).toEqual([])
    expect(sourcedActivityExits([rule], [source.replace('并结束', '后转人工核实')])).toEqual([])
    const textual = { condition: '地址无效', actor: '分拣员', action: '退回邮件' }
    const [verified] = sourcedActivityExits([textual], ['地址无效则由分拣员退回邮件并结束。'])
    expect(verified).toEqual(textual)
    const unresolved = applyActivityExits(base, [verified], ['unknown-step'])
    expect(unresolved.spec).toBe(base)
    expect(unresolved.warnings).toHaveLength(1)
    const updated = applyActivityExits(base, [verified], ['check'])
    expect(validateActivity(updated.spec).problems).toBeUndefined()
    const repeated = applyActivityExits(updated.spec, [verified], ['check'])
    expect(repeated.spec).toEqual(updated.spec)
  })

  it('finishes the explicit state entry before testing the deadline on either registration path', () => {
    const waiting: ActivityStep = { id: 'waiting', kind: 'action', roleId: 'buyer', label: '包裹进入待取件', next: 'check' }
    const steps = base.steps.map(step => step.kind === 'action' && step.next === 'check' ? { ...step, next: 'waiting' } : step)
    const [verified] = sourcedActivityExits([rule], [source])
    const updated = applyActivityExits({ ...base, steps: [...steps, waiting] }, [verified], ['waiting'])
    expect(validateActivity(updated.spec).problems).toBeUndefined()
    expect(updated.spec.steps.find(s => s.id === 'start')).toMatchObject({ next: 'waiting' })
    expect(updated.spec.steps.find(s => s.id === 'retry')).toMatchObject({ next: 'waiting' })
    const gate = updated.spec.steps.find(s => s.kind === 'decision' && s.id !== 'check')!
    expect(updated.spec.steps.find(s => s.id === 'waiting')).toMatchObject({ next: gate.id })
    expect(gate).toMatchObject({ branches: [{ guard: verified.condition }, { target: 'check' }] })
  })

  it('reuses a detached, source-matched terminal action before reachability validation', async () => {
    const [verified] = sourcedActivityExits([rule], [source])
    const orphan = { id: 'orphan', kind: 'action', roleId: 'desk', label: rule.action, next: '$end' }
    const provider = vi.fn<typeof fetch>(async () => Response.json({ choices: [{ message: {
      content: JSON.stringify({ ...base, roles: [...base.roles, { id: 'desk', name: rule.actor }],
        steps: [...base.steps, orphan], exitBefore: ['check'] }),
    } }] }))
    const result = await generateWithAi({ mode: 'chat', collectionMode: 'activity', prompt: '画取件活动图',
      history: [], attachments: [], collectionSources: [{ type: 'text', name: '题面', text: source }], activityExits: [verified],
    }, { baseUrl: 'https://model.example', apiKey: 'fixture', model: 'fixture' }, new AbortController().signal, provider)
    const spec = validateActivity('spec' in result && result.spec).spec!
    expect(provider).toHaveBeenCalledOnce()
    expect(spec.steps.filter(s => s.label === rule.action)).toEqual([orphan])
    expect(spec.steps.some(s => s.kind === 'decision' && s.branches.some(b => b.target === orphan.id && b.guard === verified.condition))).toBe(true)
  })
})
