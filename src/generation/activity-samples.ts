import { END, type ActivityDraft, type ActivityStep } from './activity-spec'

const action = (id: string, label: string, next: string, roleId?: string): ActivityStep => ({
  id,
  label,
  next,
  kind: 'action',
  ...(roleId ? { roleId } : {}),
})
const decision = (
  id: string,
  label: string,
  a: [string, string],
  b: [string, string],
  roleId?: string,
): ActivityStep => ({
  id,
  label,
  kind: 'decision',
  branches: [
    { guard: a[0], target: a[1] },
    { guard: b[0], target: b[1] },
  ],
  ...(roleId ? { roleId } : {}),
})

export const activitySamples: ActivityDraft[] = [
  {
    specVersion: 1,
    title: '图书借阅',
    mode: 'plain',
    roles: [],
    steps: [
      action('apply', '提交借阅申请', 'available'),
      decision('available', '图书可借阅？', ['有库存', 'record'], ['无库存', 'unavailable']),
      action('record', '登记借阅记录', END),
      action('unavailable', '提示暂不可借', END),
    ],
  },
  {
    specVersion: 1,
    title: '宿舍报修',
    mode: 'lanes',
    roles: [
      { id: 'student', name: '学生' },
      { id: 'system', name: '系统' },
      { id: 'worker', name: '维修员' },
    ],
    steps: [
      action('submit', '提交报修', 'check', 'student'),
      decision('check', '信息完整？', ['信息完整', 'assign'], ['需要补充', 'fix'], 'system'),
      action('fix', '补充报修信息', 'submit', 'student'),
      action('assign', '分派报修单', 'repair', 'system'),
      action('repair', '完成维修并填写结果', END, 'worker'),
    ],
  },
  {
    specVersion: 1,
    title: '商品发布',
    mode: 'lanes',
    roles: [
      { id: 'seller', name: '卖家' },
      { id: 'admin', name: '管理员' },
      { id: 'system', name: '平台' },
    ],
    steps: [
      action('submit', '提交商品信息', 'review', 'seller'),
      decision('review', '审核通过？', ['通过', 'publish'], ['需修改', 'revise'], 'admin'),
      action('revise', '修改商品信息', 'submit', 'seller'),
      action('publish', '上架并通知卖家', END, 'system'),
    ],
  },
]
