import type { UseCaseSpec } from './spec'

export function campusSpec(): UseCaseSpec {
  return {
    specVersion: 1,
    title: '校园二手交易平台',
    actors: [
      { id: 'student', name: '学生用户' },
      { id: 'admin', name: '管理员' },
    ],
    usecases: [
      '浏览商品',
      '搜索商品',
      '发布商品',
      '管理自己的商品',
      '联系交易方',
      '收藏商品',
      '审核商品',
      '处理举报',
    ].map((name, i) => ({ id: `u${i}`, name })),
    relations: Array.from({ length: 8 }, (_, i) => ({
      kind: 'association',
      source: i < 6 ? 'student' : 'admin',
      target: `u${i}`,
    })),
    assumptions: ['本示例未假定平台提供在线支付和物流服务'],
  }
}

export function librarySpec(): UseCaseSpec {
  return {
    specVersion: 1,
    title: '图书借阅系统',
    actors: [
      { id: 'reader', name: '读者' },
      { id: 'staff', name: '图书管理员' },
    ],
    usecases: ['检索图书', '借阅图书', '归还图书', '检查借阅资格', '维护图书信息'].map((name, i) => ({
      id: `u${i}`,
      name,
    })),
    relations: [
      ...[0, 1, 2].map((i) => ({ kind: 'association' as const, source: 'reader', target: `u${i}` })),
      { kind: 'association', source: 'staff', target: 'u4' },
      { kind: 'include', source: 'u1', target: 'u3' },
    ],
    assumptions: ['借阅图书必须检查借阅资格；其他业务规则需按实际需求补充'],
  }
}
