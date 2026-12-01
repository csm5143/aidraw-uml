const title = '第二课堂活动报名与签到'
const assumptions = ['报名开放时，先到先得；成功取消后归还名额。', '签到超时或签退超时统一标记为考勤异常。']
const header = (diagramType, name) => ({
  specVersion: 1,
  diagramType,
  title: title + ' · ' + name,
  assumptions,
})
const ct = (id, name, attributes, operations) => ({
  id,
  kind: 'class',
  name,
  attributes: attributes.map(([name, type]) => ({ name, type })),
  operations: operations.map(([name, parameters, type]) => ({ name, parameters, type })),
})
const rel = (source, target, sourceMultiplicity, targetMultiplicity) => ({
  kind: 'association',
  source,
  target,
  sourceMultiplicity,
  targetMultiplicity,
})
const m = (source, target, label, kind = 'sync') => ({ type: 'message', kind, source, target, label })
const alt = (first, then, second, otherwise) => ({
  type: 'fragment',
  operator: 'alt',
  operands: [
    { guard: first, messages: then },
    { guard: second, messages: otherwise },
  ],
})
const opt = (guard, messages) => ({ type: 'fragment', operator: 'opt', operands: [{ guard, messages }] })
const state = (id, name) => ({ id, name, kind: 'state' })

export const campusCoursework = {
  usecase: {
    specVersion: 1,
    title,
    assumptions,
    actors: [
      { id: 'student', name: '学生' },
      { id: 'host', name: '活动负责人' },
      { id: 'clock', name: '定时服务' },
    ],
    usecases: [
      { id: 'apply', name: '报名活动' },
      { id: 'cancel', name: '取消报名' },
      { id: 'in', name: '活动签到' },
      { id: 'out', name: '活动签退' },
      { id: 'publish', name: '发布及配置活动' },
      { id: 'review', name: '查看报名和考勤' },
      { id: 'timeout', name: '结算超时考勤' },
    ],
    relations: [
      ...['apply', 'cancel', 'in', 'out'].map((target) => ({
        kind: 'association',
        source: 'student',
        target,
      })),
      { kind: 'association', source: 'host', target: 'publish' },
      { kind: 'association', source: 'host', target: 'review' },
      { kind: 'association', source: 'clock', target: 'timeout' },
    ],
  },
  activity: `1. 活动负责人：发布活动并设置名额
2. 学生：提交报名
3. 活动平台：还有名额？
   [有名额] → 5
   [名额已满] → 4
4. 活动平台：拒绝报名 → 结束
5. 活动平台：占用名额并创建待签到记录
6. 学生：及时取消？
   [开始前至少6小时取消] → 7
   [未及时取消] → 8
7. 活动平台：取消报名并归还名额 → 结束
8. 活动平台：签到有效？
   [在开始前后30分钟签到] → 9
   [签到窗口结束且未签到] → 13
9. 活动平台：记录已签到
10. 活动平台：签退有效？
   [在结束前后30分钟签退] → 11
   [签退窗口结束且未签退] → 13
11. 活动平台：记录已完成
12. 活动负责人：查看报名和考勤 → 结束
13. 活动平台：定时服务标记考勤异常 → 12`,
  class: {
    ...header('class', '类图'),
    classifiers: [
      ct(
        'host',
        '活动负责人',
        [['工号', 'String']],
        [
          ['发布活动', '活动', 'void'],
          ['查看考勤', '活动编号', '列表'],
        ],
      ),
      ct('student', '学生', [['学号', 'String']], []),
      ct(
        'event',
        '校园活动',
        [
          ['开始时间', 'DateTime'],
          ['结束时间', 'DateTime'],
          ['名额上限', 'Integer'],
          ['剩余名额', 'Integer'],
        ],
        [
          ['尝试占用名额', '', 'Boolean'],
          ['归还名额', '', 'void'],
        ],
      ),
      ct(
        'registration',
        '报名记录',
        [
          ['生命周期状态', '报名状态'],
          ['签到时间', 'DateTime'],
          ['签退时间', 'DateTime'],
        ],
        [
          ['取消报名', '当前时间', 'Boolean'],
          ['签到', '当前时间', 'Boolean'],
          ['签退', '当前时间', 'Boolean'],
          ['结算考勤', '当前时间', 'void'],
        ],
      ),
    ],
    relations: [
      rel('host', 'event', '1', '0..*'),
      rel('student', 'registration', '1', '0..*'),
      rel('event', 'registration', '1', '0..*'),
    ],
  },
  sequence: {
    ...header('sequence', '时序图'),
    lifelines: [
      { id: 'student', name: '学生' },
      { id: 'platform', name: '活动平台' },
      { id: 'event', name: '校园活动' },
      { id: 'clock', name: '定时服务' },
    ],
    steps: [
      m('student', 'platform', '提交报名'),
      m('platform', 'event', '尝试占用名额'),
      alt(
        '有名额',
        [m('platform', 'platform', '创建待签到记录'), m('platform', 'student', '报名成功', 'reply')],
        '名额已满',
        [m('platform', 'student', '拒绝报名', 'reply')],
      ),
      opt('报名成功且在开始前至少6小时申请取消', [
        m('student', 'platform', '取消报名'),
        m('platform', 'event', '归还名额'),
        m('platform', 'platform', '标记已取消'),
      ]),
      opt('待签到且在签到窗口内打卡', [
        m('student', 'platform', '签到（开始前后30分钟内）'),
        m('platform', 'platform', '记录已签到'),
      ]),
      opt('已签到且在签退窗口内打卡', [
        m('student', 'platform', '签退（结束前后30分钟内）'),
        m('platform', 'platform', '记录已完成'),
      ]),
      opt('应签到或签退的窗口关闭时仍未打卡', [
        m('clock', 'platform', '触发超时结算', 'async'),
        m('platform', 'platform', '标记考勤异常'),
      ]),
    ],
  },
  state: {
    ...header('state', '报名记录状态图'),
    states: [
      { id: 'start', kind: 'stateInitial' },
      state('waiting', '待签到'),
      state('present', '已签到'),
      state('done', '已完成'),
      state('cancelled', '已取消'),
      state('absent', '考勤异常'),
      { id: 'end', kind: 'stateFinal' },
    ],
    transitions: [
      { source: 'start', target: 'waiting', effect: '占用名额并创建报名记录' },
      { source: 'waiting', target: 'present', trigger: '签到', guard: '开始前后30分钟' },
      { source: 'present', target: 'done', trigger: '签退', guard: '结束前后30分钟' },
      {
        source: 'waiting',
        target: 'cancelled',
        trigger: '取消报名',
        guard: '开始前至少6小时',
        effect: '归还名额',
      },
      { source: 'waiting', target: 'absent', trigger: '签到窗口关闭', guard: '仍未签到' },
      { source: 'present', target: 'absent', trigger: '签退窗口关闭', guard: '仍未签退' },
      ...['done', 'cancelled', 'absent'].map((source) => ({ source, target: 'end' })),
    ],
  },
}
