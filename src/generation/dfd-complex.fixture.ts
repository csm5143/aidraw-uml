const entities = [
  ['customer', '顾客'],
  ['staff', '管理员'],
  ['payment', '支付平台'],
  ['delivery', '配送平台'],
] as const
const processes = [
  ['accounts', 'P1', '核验账号'],
  ['catalog', 'P2', '查询商品'],
  ['cart', 'P3', '维护购物车'],
  ['order', 'P4', '创建订单'],
  ['checkout', 'P5', '处理付款'],
  ['fulfillment', 'P6', '安排配送'],
  ['refund', 'P7', '审核退款'],
  ['stock', 'P8', '维护目录'],
] as const
const stores = [
  ['users', 'D1', '用户档案'],
  ['goods', 'D2', '商品与库存表'],
  ['carts', 'D3', '购物车记录'],
  ['orders', 'D4', '订单记录'],
  ['funds', 'D5', '收退款记录'],
] as const

export const ecommerceDfd = {
  title: '电商订单系统0层数据流图',
  level: 'level1',
  nodes: [
    ...entities.map(([id, name]) => ({ id, name, kind: 'external' as const })),
    ...processes.map(([id, number, name]) => ({ id, number, name, kind: 'process' as const })),
    ...stores.map(([id, number, name]) => ({ id, number, name, kind: 'store' as const })),
  ],
  flows: [
    ['customer', 'accounts', '账号与身份凭据'],
    ['accounts', 'customer', '登录结果'],
    ['users', 'accounts', '账号状态与校验资料'],
    ['customer', 'catalog', '商品筛选条件'],
    ['catalog', 'customer', '商品列表与可售数量'],
    ['goods', 'catalog', '商品信息与库存数量'],
    ['customer', 'cart', '购物车变更明细'],
    ['cart', 'customer', '更新后的购物车'],
    ['carts', 'cart', '原有购物车记录'],
    ['cart', 'carts', '更新后的购物车记录'],
    ['customer', 'order', '收货地址、联系人及配送要求'],
    ['carts', 'order', '待结算商品与购买数量'],
    ['order', 'orders', '待支付订单记录'],
    ['order', 'checkout', '订单编号与应付金额'],
    ['checkout', 'payment', '支付请求'],
    ['payment', 'checkout', '支付回执'],
    ['checkout', 'funds', '支付入账记录'],
    ['checkout', 'customer', '支付结果通知'],
    ['checkout', 'fulfillment', '已支付订单及收货资料'],
    ['fulfillment', 'delivery', '出库商品清单和收货地址'],
    ['delivery', 'fulfillment', '物流单号与签收状态'],
    ['fulfillment', 'orders', '订单配送状态'],
    ['customer', 'refund', '退款申请及原因说明'],
    ['orders', 'refund', '订单凭证与签收状态'],
    ['staff', 'refund', '退款审核意见'],
    ['refund', 'payment', '退款指令与退款金额'],
    ['payment', 'refund', '退款回执'],
    ['refund', 'funds', '已完成退款记录'],
    ['refund', 'customer', '退款结果通知'],
    ['staff', 'stock', '商品资料与库存调整明细'],
    ['stock', 'goods', '商品目录与调整后的库存'],
    ['stock', 'staff', '商品资料更新结果'],
  ].map(([source, target, name]) => ({ source, target, name })),
}

const names = new Map<string, string>(ecommerceDfd.nodes.map(({ id, name }) => [id, name]))
export const ecommerceDfdPrompt = [
  '画一张电商订单系统的 0 层数据流图，题名「电商订单系统0层数据流图」。仅画下列数据流，逐条保留名称和方向。',
  `外部实体：${entities.map(([, name]) => name).join('、')}。`,
  `加工：${processes.map(([, code, name]) => `${code}「${name}」`).join('、')}。`,
  `数据存储：${stores.map(([, code, name]) => `${code}「${name}」`).join('、')}。`,
  ...ecommerceDfd.flows.map(({ source, target, name }) => `${names.get(source)} → ${names.get(target)}：${name}`),
].join('\n')
