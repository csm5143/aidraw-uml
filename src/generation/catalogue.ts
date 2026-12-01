import { campusSpec, librarySpec } from './samples'
import type { UseCaseSpec, SpecRelation } from './spec'

const make = (
  title: string,
  actors: string[],
  usecases: string[],
  relations: [SpecRelation['kind'], string, string][],
  assumptions: string[] = [],
): UseCaseSpec => ({
  specVersion: 1,
  title,
  actors: actors.map((name, i) => ({ id: `a${i}`, name })),
  usecases: usecases.map((name, i) => ({ id: `u${i}`, name })),
  relations: relations.map(([kind, source, target]) => ({ kind, source, target })),
  assumptions,
})
export const generationCases = [
  { requirement: '学生发布、浏览二手商品，管理员审核与处理举报，不假定线上支付', spec: campusSpec() },
  { requirement: '读者检索、借阅、还书，借阅必须检查资格，管理员维护图书', spec: librarySpec() },
  {
    requirement: '银行客户查询账单及付款，付款有储蓄卡和信用卡两种具体形式',
    spec: make(
      '银行客户服务',
      ['客户'],
      ['查询账单', '付款', '储蓄卡付款', '信用卡付款'],
      [
        ['association', 'a0', 'u0'],
        ['association', 'a0', 'u1'],
        ['generalization', 'u2', 'u1'],
        ['generalization', 'u3', 'u1'],
      ],
    ),
  },
  {
    requirement: '住宿生提交报修和查看进度，维修员处理报修，管理员分派任务',
    spec: make(
      '宿舍报修',
      ['住宿生', '维修员', '管理员'],
      ['提交报修', '查看处理进度', '处理报修', '分派任务'],
      [
        ['association', 'a0', 'u0'],
        ['association', 'a0', 'u1'],
        ['association', 'a1', 'u2'],
        ['association', 'a2', 'u3'],
      ],
    ),
  },
  {
    requirement: '学生选课，选课必须检查课程容量；教务员维护课程',
    spec: make(
      '选课系统',
      ['学生', '教务员'],
      ['选课', '检查课程容量', '维护课程'],
      [
        ['association', 'a0', 'u0'],
        ['include', 'u0', 'u1'],
        ['association', 'a1', 'u2'],
      ],
    ),
  },
  {
    requirement: '学生报名社团活动，在需要时上传补充材料；负责人审核报名',
    spec: make(
      '社团活动报名',
      ['学生', '社团负责人'],
      ['报名活动', '上传补充材料', '审核报名'],
      [
        ['association', 'a0', 'u0'],
        ['extend', 'u1', 'u0'],
        ['association', 'a1', 'u2'],
      ],
      ['上传补充材料是报名活动的条件扩展，条件由实际活动规则决定'],
    ),
  },
  {
    requirement: '服务中心工作人员提交跨部门申请材料，查询事项受理状态与办理进度',
    spec: make(
      '校园大型综合服务事项申请与办理进度查询管理平台',
      ['负责统一受理跨部门服务事项并反馈结果的服务中心工作人员'],
      ['查看跨部门服务事项\n的受理状态与办理进度', '提交跨部门服务事项所需要的证明材料与申请信息'],
      [
        ['association', 'a0', 'u0'],
        ['association', 'a0', 'u1'],
      ],
    ),
  },
  {
    requirement: '学生与教师均可查询通知，各有独立操作',
    spec: make(
      '校园通知',
      ['学生', '教师'],
      ['查询通知', '提交学生反馈', '发布课程通知'],
      [
        ['association', 'a0', 'u0'],
        ['association', 'a1', 'u0'],
        ['association', 'a0', 'u1'],
        ['association', 'a1', 'u2'],
      ],
    ),
  },
  {
    requirement: '研究生是学生的一种，学生可以查询学籍，研究生另可申请科研项目',
    spec: make(
      '学籍服务',
      ['学生', '研究生'],
      ['查询学籍', '申请科研项目'],
      [
        ['generalization', 'a1', 'a0'],
        ['association', 'a0', 'u0'],
        ['association', 'a1', 'u1'],
      ],
    ),
  },
  {
    requirement: '学生可以预约场地，审批规则不明确，明确列为假设',
    spec: make(
      '场地预约',
      ['学生'],
      ['预约场地'],
      [['association', 'a0', 'u0']],
      ['需求没有说明审批角色，因此未添加管理员和审批用例'],
    ),
  },
]
