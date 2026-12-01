import { makeNode, makeEdge, type Diagram, type DiagramNode, type NodeKind, type RelationKind } from './model'

function node(
  id: string,
  kind: NodeKind,
  label: string,
  x: number,
  y: number,
  parentId?: string,
): DiagramNode {
  return { ...makeNode(kind, { x, y }), id, label, ...(parentId ? { parentId } : {}) }
}
const edge = (source: string, target: string, kind: RelationKind = 'association') => ({
  ...makeEdge(source, target, kind),
  id: `${source}-${target}`,
})

export function campusSample(): Diagram {
  const boundary = { ...node('campus', 'boundary', '校园二手交易平台', 220, 50), width: 650, height: 620 }
  return {
    schemaVersion: 2,
    id: 'campus-project',
    title: '校园二手交易平台',
    diagramType: 'usecase',
    revision: 0,
    nodes: [
      boundary,
      node('student', 'actor', '学生用户', 55, 265),
      node('admin', 'actor', '管理员', 950, 405),
      node('browse', 'usecase', '浏览商品', 80, 100, 'campus'),
      node('search', 'usecase', '搜索商品', 80, 215, 'campus'),
      node('contact', 'usecase', '联系交易方', 80, 330, 'campus'),
      node('favorite', 'usecase', '收藏商品', 80, 445, 'campus'),
      node('publish', 'usecase', '发布商品', 385, 100, 'campus'),
      node('manage', 'usecase', '管理自己的商品', 385, 215, 'campus'),
      node('review', 'usecase', '审核商品', 385, 380, 'campus'),
      node('report', 'usecase', '处理举报', 385, 495, 'campus'),
    ],
    edges: ['browse', 'search', 'contact', 'favorite', 'publish', 'manage']
      .map((target) => edge('student', target))
      .concat([edge('admin', 'review'), edge('admin', 'report')]),
  }
}

export function bankSample(): Diagram {
  return {
    schemaVersion: 2,
    id: 'bank-project',
    title: '银行应用',
    diagramType: 'usecase',
    revision: 0,
    nodes: [
      { ...node('bank-system', 'boundary', '银行应用', 200, 35), width: 650, height: 780 },
      node('user', 'actor', '用户', 45, 340),
      node('bank', 'actor', '银行', 935, 340),
      node('login', 'usecase', '登录', 80, 120, 'bank-system'),
      node('password', 'usecase', '验证密码', 400, 60, 'bank-system'),
      node('error', 'usecase', '提示登录错误', 400, 200, 'bank-system'),
      node('bill', 'usecase', '查看账单', 80, 280, 'bank-system'),
      node('transfer', 'usecase', '转账', 80, 425, 'bank-system'),
      node('balance', 'usecase', '验证资金充足', 400, 435, 'bank-system'),
      node('payment', 'usecase', '付款', 80, 570, 'bank-system'),
      node('debit', 'usecase', '储蓄卡支付', 30, 690, 'bank-system'),
      node('credit', 'usecase', '信用卡支付', 250, 690, 'bank-system'),
    ],
    edges: [
      ...['login', 'bill', 'transfer', 'payment'].map((target) => edge('user', target)),
      ...['bill', 'transfer', 'payment'].map((target) => edge('bank', target)),
      edge('login', 'password', 'include'),
      edge('error', 'login', 'extend'),
      edge('transfer', 'balance', 'include'),
      edge('payment', 'balance', 'include'),
      edge('debit', 'payment', 'generalization'),
      edge('credit', 'payment', 'generalization'),
    ],
  }
}
