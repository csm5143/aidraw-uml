import type { z } from 'zod'
import type { stateSpecSchema } from './state-spec'

export const stateSample = {
  specVersion: 1,
  diagramType: 'state',
  title: '维修工单 · 状态图',
  states: [
    { id: 'start', kind: 'stateInitial' },
    { id: 'pending', kind: 'state', name: '待派工' },
    { id: 'working', kind: 'state', name: '维修中', entry: '记录开始时间' },
    { id: 'review', kind: 'state', name: '待验收' },
    { id: 'closed', kind: 'state', name: '已关闭' },
    { id: 'end', kind: 'stateFinal' },
  ],
  transitions: [
    { source: 'start', target: 'pending' },
    { source: 'pending', target: 'working', trigger: '接受派工' },
    { source: 'working', target: 'review', trigger: '提交维修结果' },
    { source: 'review', target: 'closed', trigger: '验收', guard: '合格', effect: '归档工单' },
    { source: 'review', target: 'working', trigger: '验收', guard: '不合格', effect: '登记返修' },
    { source: 'working', target: 'working', trigger: '更新进度' },
    { source: 'closed', target: 'end' },
  ],
} satisfies z.input<typeof stateSpecSchema>
