import {
  emptyDiagram,
  makeNode,
  makeEdge,
  newId,
  validateDiagram,
  type Diagram,
  type DiagramNode,
  type DiagramType,
  type NodeKind,
  type RelationKind,
} from './model'
const member = (name: string, type: string, operation = false) => ({
  id: newId(),
  name,
  type,
  visibility: (operation ? '+' : '-') as '+' | '-',
  ...(operation ? { parameters: '' } : {}),
})
export function umlSample(type: DiagramType, variant = 0): Diagram {
  const d = emptyDiagram(type)
  const node = (kind: NodeKind, label: string, x: number, y: number) => {
    const n = { ...makeNode(kind, { x, y }), label }
    d.nodes.push(n)
    return n
  }
  const edge = (a: string, b: string, kind: RelationKind, label = '') => {
    const e = { ...makeEdge(a, b, kind), label }
    d.edges.push(e)
    return e
  }
  if (type === 'class') {
    d.title = variant ? '图书借阅 · 类图' : '校园交易 · 类图'
    const user = node('class', variant ? '读者' : '用户', 80, 80),
      item = node('class', variant ? '图书' : '商品', 450, 80),
      order = node('class', variant ? '借阅记录' : '交易记录', 450, 380),
      api = node('interface', variant ? '借阅服务' : '交易服务', 80, 380)
    user.classifier!.attributes = [member('id', 'Long'), member('姓名', 'String')]
    user.classifier!.operations = [member(variant ? '借阅' : '发布', 'void', true)]
    item.classifier!.attributes = [member('名称', 'String'), member('状态', 'String')]
    item.classifier!.operations = [member('更新状态', 'void', true)]
    order.classifier!.attributes = [member('编号', 'String')]
    order.classifier!.operations = [member('确认', 'boolean', true)]
    api.classifier!.operations = [member(variant ? '创建借阅' : '创建交易', '记录', true)]
    const a = edge(user.id, item.id, 'association', variant ? '借阅' : '发布')
    a.sourceMultiplicity = '1'
    a.targetMultiplicity = '0..*'
    edge(order.id, api.id, 'realization')
    const c = edge(order.id, item.id, 'association', '关联')
    c.targetMultiplicity = '1'
  } else if (type === 'activity') {
    d.title = variant ? '报修处理 · 活动图' : '图书借阅 · 活动图'
    const start = node('initial', '', 290, 30),
      action = node('action', variant ? '提交报修' : '提交借阅申请', 225, 105),
      decision = node('decision', '', 270, 235),
      yes = node('action', variant ? '安排维修' : '登记借阅', 80, 365),
      no = node('action', variant ? '补充材料' : '提示无法借阅', 420, 365),
      merge = node('merge', '', 275, 505),
      end = node('activityFinal', '', 285, 620)
    edge(start.id, action.id, 'controlFlow')
    edge(action.id, decision.id, 'controlFlow')
    edge(decision.id, yes.id, 'controlFlow').guard = variant ? '信息完整' : '可借阅'
    edge(decision.id, no.id, 'controlFlow').guard = 'else'
    edge(yes.id, merge.id, 'controlFlow')
    edge(no.id, merge.id, 'controlFlow')
    edge(merge.id, end.id, 'controlFlow')
    if (variant) {
      decision.kind = 'fork'
      decision.x = 215
      decision.width = 180
      decision.height = 24
      yes.label = '处理维修'
      no.label = '通知申请人'
      merge.kind = 'join'
      merge.x = 215
      merge.width = 180
      merge.height = 24
      d.edges.forEach((e) => {
        delete e.guard
      })
    }
  } else if (type === 'state') {
    d.title = variant ? '报修单 · 状态图' : '订单 · 状态图'
    const start = node('stateInitial', '', 60, 115),
      pending = node('state', variant ? '待受理' : '待确认', 170, 80),
      working = node('state', variant ? '维修中' : '处理中', 460, 80),
      done = node('state', variant ? '已解决' : '已完成', 460, 320),
      end = node('stateFinal', '', 740, 355)
    working.behavior = { entry: '记录开始时间', do: '处理业务', exit: '记录结果' }
    working.height = 150
    edge(start.id, pending.id, 'transition')
    edge(pending.id, working.id, 'transition').trigger = variant ? '接单' : '确认'
    edge(working.id, done.id, 'transition').trigger = '完成'
    edge(done.id, end.id, 'transition')
    const loop = edge(working.id, working.id, 'transition')
    loop.trigger = '更新进度'
    loop.sourceAnchor = { mode: 'fixed', x: 1, y: 0.25 }
    loop.targetAnchor = { mode: 'fixed', x: 1, y: 0.75 }
    loop.routing = 'manual'
    loop.vertices = [
      { x: 720, y: 117.5 },
      { x: 720, y: 192.5 },
    ]
  } else if (type === 'sequence') {
    d.title = variant ? '借阅图书 · 时序图' : '发布商品 · 时序图'
    const user = node('lifeline', variant ? '读者' : '学生', 70, 45),
      ui = node('lifeline', '页面', 340, 45),
      service = node('lifeline', variant ? '借阅服务' : '商品服务', 610, 45)
    ui.activations = [{ id: newId(), start: 90, end: 360 }]
    service.activations = [{ id: newId(), start: 150, end: 300 }]
    const message = (a: string, b: string, k: RelationKind, label: string, y: number) => {
      const e = edge(a, b, k, label)
      e.messageY = y
      return e
    }
    message(user.id, ui.id, 'sync', variant ? '申请借阅' : '提交商品', 140)
    message(ui.id, service.id, 'sync', '校验并保存', 200)
    message(service.id, service.id, 'sync', '检查数据', 260)
    message(service.id, ui.id, 'reply', '返回结果', 340)
    message(ui.id, user.id, 'reply', '显示成功', 400)
    const frame = node('fragment', '', 300, 450)
    frame.width = 490
    frame.height = 140
    frame.fragment = { operator: 'opt', guard: '需要通知', elseGuard: '', divider: 80 }
    message(ui.id, service.id, 'async', '发送通知', 540)
  }
  return validateDiagram(d)
}
export function swimlaneSample(variant = 0): Diagram {
  const d = emptyDiagram('activity'),
    g = makeNode('swimlaneGroup', { x: 40, y: 40 })
  d.schemaVersion = 4
  d.title = variant ? '报修协作 · 泳道活动图' : '商品发布 · 泳道活动图'
  g.label = d.title
  g.height = 920
  if (variant)
    g.lanes!.forEach((l, i) => {
      l.name = ['学生', '管理员', '维修员'][i]
    })
  d.nodes.push(g)
  const n = (kind: NodeKind, label: string, column: number, x: number, y: number) => {
    const node = makeNode(kind, { x: column * 260 + x, y })
    node.label = label
    node.parentId = g.id
    node.laneId = g.lanes![column].id
    d.nodes.push(node)
    return node
  }
  const e = (a: DiagramNode, b: DiagramNode, guard = '') => {
    const edge = makeEdge(a.id, b.id, 'controlFlow')
    if (guard) edge.guard = guard
    d.edges.push(edge)
    return edge
  }
  const start = n('initial', '', 0, 114, 110),
    submit = n('action', variant ? '提交报修' : '发布商品', 0, 50, 185),
    check = n('action', variant ? '核对报修' : '校验商品', 1, 50, 285),
    decision = n('decision', '', 1, 98, 400)
  e(start, submit)
  e(submit, check)
  e(check, decision)
  const reject = n('action', variant ? '补充报修信息' : '补充商品信息', 0, 50, 500),
    approve = n('action', variant ? '分派任务' : '审核商品', variant ? 1 : 2, 50, 500)
  e(decision, reject, '需补充')
  const correction = e(reject, submit)
  correction.sourceAnchor = { mode: 'fixed', x: 0, y: 0.5 }
  correction.targetAnchor = { mode: 'fixed', x: 0, y: 0.5 }
  correction.routing = 'manual'
  correction.vertices = [
    { x: g.x + 26, y: g.y + reject.y + reject.height / 2 },
    { x: g.x + 26, y: g.y + submit.y + submit.height / 2 },
  ]
  e(decision, approve, '信息完整')
  if (variant) {
    const fork = n('fork', '', 2, 40, 610),
      work = n('action', '处理维修', 2, 50, 690),
      notify = n('action', '通知学生', 1, 50, 690),
      join = n('join', '', 2, 40, 790),
      end = n('activityFinal', '', 2, 110, 850)
    e(approve, fork)
    e(fork, work)
    e(fork, notify)
    e(work, join)
    e(notify, join)
    e(join, end)
  } else {
    const published = n('action', '上架并通知', 1, 50, 660),
      end = n('activityFinal', '', 1, 110, 800)
    e(approve, published)
    e(published, end)
  }
  return validateDiagram(d)
}
export const umlTemplates = (['class', 'activity', 'state', 'sequence'] as const)
  .flatMap((type) =>
    [0, 1].map((v) => ({ type, title: umlSample(type, v).title, create: () => umlSample(type, v) })),
  )
  .concat(
    [0, 1].map((v) => ({
      type: 'activity' as const,
      title: swimlaneSample(v).title,
      create: () => swimlaneSample(v),
    })),
  )
