import { ecommerceDfd, ecommerceDfdPrompt } from './dfd-complex.fixture'
import { stateSample } from './state-sample'

export const refundCoursework = {
  prompt: ecommerceDfdPrompt,
  draft: ecommerceDfd,
  // Do not infer a data flow from its name alone. Direction and endpoints are part of the contract.
  mustKeep: [
    ['顾客', '审核退款', '退款申请及原因说明'],
    ['审核退款', '支付平台', '退款指令与退款金额'],
  ],
  edits: [
    '把支付平台收到的「退款指令与退款金额」改叫「退款执行指令」，其他数据流别动。',
    '把「退款执行指令」改叫「退款申请执行凭证」，端点和其他线都保留。',
  ],
} as const

export const libraryCoursework = {
  prompt:
    '画图书借阅系统 E-R 图，使用 Chen 画法。实体有「读者」「图书」「出版社」。\n「借阅」联系的属性包括「借出日期」「应还日期」。\n「借阅」联系中「读者」端基数为 M。\n「借阅」联系中「图书」端基数为 N。\n「出版」联系中「出版社」端基数为 1。\n「出版」联系中「图书」端基数为 N。',
  draft: {
    title: '图书借阅系统 E-R 图',
    scope: 'system',
    notation: 'chen',
    entities: [
      { id: 'reader', name: '读者', attributes: [{ name: '读者编号', key: 'pk' }] },
      { id: 'book', name: '图书', attributes: [{ name: '图书编号', key: 'pk' }] },
      { id: 'press', name: '出版社', attributes: [{ name: '出版社编号', key: 'pk' }] },
    ],
    relationships: [
      {
        name: '借阅',
        participants: [
          { entity: 'reader', cardinality: 'M' },
          { entity: 'book', cardinality: 'N' },
        ],
        attributes: [{ name: '借出日期' }, { name: '应还日期' }],
      },
      {
        name: '出版',
        participants: [
          { entity: 'press', cardinality: '1' },
          { entity: 'book', cardinality: 'N' },
        ],
      },
    ],
  },
  edits: [
    '给「借阅」联系加上「实际归还日期」属性，别加到图书上。',
    '「借阅」联系的「应还日期」改叫「计划归还日期」，别动出版联系。',
  ],
}

export const repairCoursework = {
  prompt:
    '请画宿舍报修状态图。提交工单后待派工，接单后维修中，提交维修结果后待验收。验收合格就归档并关闭，不合格退回维修中并登记返修。维修中还能更新进度。',
  draft: { ...stateSample, title: '宿舍报修状态图' },
  edits: [
    '把「不合格」那条线的效果改成「通知维修员」，其他别动。',
    '把「不合格」那条线接回「待派工」，效果保留。',
  ],
}

export const equipmentCoursework = {
  prompt:
    '画设备借用时序图。参与者有学生、借用系统和管理员。学生向借用系统提交归还，借用系统请管理员验收。验收完好时，管理员向借用系统登记归还，系统通知学生已归还。验收损坏时，管理员向借用系统登记损坏，系统向学生返回损坏结果。',
  draft: {
    specVersion: 1,
    diagramType: 'sequence',
    title: '设备借用时序图',
    lifelines: [
      { id: 'student', name: '学生' },
      { id: 'system', name: '借用系统' },
      { id: 'admin', name: '管理员' },
    ],
    steps: [
      { type: 'message', kind: 'sync', source: 'student', target: 'system', label: '提交归还' },
      { type: 'message', kind: 'sync', source: 'system', target: 'admin', label: '请求验收' },
      {
        type: 'fragment',
        operator: 'alt',
        operands: [
          {
            guard: '设备完好',
            messages: [
              { type: 'message', kind: 'reply', source: 'admin', target: 'system', label: '登记归还' },
              { type: 'message', kind: 'reply', source: 'system', target: 'student', label: '通知已归还' },
            ],
          },
          {
            guard: '设备损坏',
            messages: [
              { type: 'message', kind: 'reply', source: 'admin', target: 'system', label: '登记损坏' },
              { type: 'message', kind: 'reply', source: 'system', target: 'student', label: '返回损坏结果' },
            ],
          },
        ],
      },
    ],
  },
  edits: [
    '在「请求验收」前让借用系统自己做一次「逾期检查」。',
    '在「设备损坏」分支的「登记损坏」后，让借用系统自己「创建维修单」，原来的通知保留。',
  ],
}
