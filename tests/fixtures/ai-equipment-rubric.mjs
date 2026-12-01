const roles = ['借用人', '指导教师', '设备管理员', '责任认定小组']
const classPairs = [
  ['借用人', '借用申请', '1', '0..*'],
  ['指导教师', '借用申请', '1', '0..*'],
  ['借用申请', '借还登记', '1', '0..1'],
  ['借还登记', '设备', '0..*', '1'],
  ['借还登记', '归还验收', '1', '0..1'],
  ['借还登记', '异常报告', '1', '0..*'],
]
const sameNames = (rows, names) =>
  rows.length === names.length && names.every((name) => rows.some((row) => row.name === name))
const isLate = (word) => /逾期|超期/.test(word) && !/^(?:未|不|无)/.test(word)
const statement = /(?:书面)?(?:说明|材料)/
const responsibility = /认定责任|责任认定/
const completed = /销账/
const accepted = /验收|检查.*配件/

export function equipmentIssues(kind, spec) {
  const issues = []
  const check = (pass, issue) => {
    if (!pass) issues.push(issue)
  }
  if (kind === 'usecase') {
    check(sameNames(spec.actors, roles), '用例图的角色与题面四个角色不一致')
    const goals = (name) =>
      spec.relations
        .filter((r) => r.kind === 'association' && r.source === spec.actors.find((a) => a.name === name)?.id)
        .map((r) => spec.usecases.find((u) => u.id === r.target)?.name ?? '')
    const requested = [
      [/申请/, /归还/, /报告|说明/],
      [/审批|审核/],
      [/借出/, /验收/, /逾期/],
      [responsibility],
    ]
    for (const [i, role] of roles.entries()) {
      check(
        requested[i].every((rule) => goals(role).some((text) => rule.test(text))),
        `${role}的直接业务目标不完整`,
      )
    }
    check(!goals('借用人').some((x) => responsibility.test(x)), '错误地给借用人分配了责任认定')
    check(
      !spec.relations.some((r) => {
        if (r.kind !== 'include') return false
        const target = spec.usecases.find((u) => u.id === r.target)?.name ?? ''
        return (
          /销账|认定|通知.*拒绝|登记逾期/.test(target) &&
          !/异常|逾期/.test(spec.usecases.find((u) => u.id === r.source)?.name ?? '')
        )
      }),
      '把验收通过、损坏责任或逾期等条件行为画成了无条件 include',
    )
    check(!spec.usecases.some((u) => /收费|采购|赔偿/.test(u.name)), '添加了题面范围之外的业务')
  } else if (kind === 'activity') {
    check(sameNames(spec.roles, roles), '泳道的角色与题面不一致')
    const byId = new Map(spec.steps.map((step) => [step.id, step]))
    const paths = []
    const walk = (id, trace, guards, visited) => {
      if (id === '$end') {
        paths.push({ trace, guards })
        return
      }
      if (visited.has(id) || paths.length > 30) return
      const step = byId.get(id)
      const next = new Set([...visited, id])
      if (step.kind === 'action') walk(step.next, [...trace, step.label], guards, next)
      else for (const branch of step.branches) walk(branch.target, trace, [...guards, branch.guard], next)
    }
    walk(spec.steps[0].id, [], [], new Set())
    const has = (trace, pattern) => trace.findIndex((text) => pattern.test(text))
    const rejected = paths.filter((p) => p.guards.some((g) => /拒绝|驳回|不同意|未通过|不通过/.test(g)))
    const loss = paths.filter(
      (p) => !p.trace.some((t) => accepted.test(t)) && p.trace.some((t) => responsibility.test(t)),
    )
    const returns = paths.filter((p) => p.trace.some((t) => /提交归还|申请归还/.test(t)))
    const abnormal = paths.filter((p) =>
      p.guards.slice(1).some((g) => /异常|损坏|丢失|不合格|不正常/.test(g) && !/^(?:无|未发现)/.test(g)),
    )
    check(
      rejected.length && rejected.every((p) => has(p.trace, /通知|退回/) >= 0 && has(p.trace, /借出/) < 0),
      '拒绝分支未通知后结束，或错误地登记借出',
    )
    check(loss.length, '使用中发现损坏或丢失的分支未进入责任认定')
    check(returns.length && returns.every((p) => has(p.trace, accepted) >= 0), '有归还分支跳过验收')
    const late = returns.filter((p) => p.guards.some(isLate))
    check(
      late.length &&
        late.every(
          (p) =>
            has(p.trace, /登记.*(?:逾期|超期)/) >= 0 &&
            has(p.trace, /登记.*(?:逾期|超期)/) < has(p.trace, accepted),
        ),
      '逾期分支未在验收前登记',
    )
    const success = returns.filter((p) => has(p.trace, completed) >= 0)
    check(
      success.length && success.every((p) => has(p.trace, accepted) < has(p.trace, completed)),
      '成功分支没有先验收再销账',
    )
    check(
      abnormal.length >= 2 &&
        abnormal.every((p) => {
          const paper = has(p.trace, statement),
            decision = has(p.trace, responsibility)
          return paper >= 0 && decision >= paper && has(p.trace, completed) < 0
        }),
      '使用异常或验收异常绕过书面说明、责任认定，或错误进入销账',
    )
  } else if (kind === 'class') {
    check(
      sameNames(spec.classifiers, [...new Set(classPairs.flatMap((row) => row.slice(0, 2)))]),
      '领域类与题面列出的七类不一致',
    )
    const byName = new Map(spec.classifiers.map((n) => [n.name, n.id]))
    for (const [a, b, minA, minB] of classPairs) {
      const edges = spec.relations.filter(
        (r) =>
          r.kind === 'association' &&
          ((r.source === byName.get(a) && r.target === byName.get(b)) ||
            (r.source === byName.get(b) && r.target === byName.get(a))),
      )
      const edge = edges[0]
      check(
        edges.length === 1 &&
          (edge.source === byName.get(a)
            ? edge.sourceMultiplicity === minA && edge.targetMultiplicity === minB
            : edge.targetMultiplicity === minA && edge.sourceMultiplicity === minB),
        `${a}与${b}的关联或端点多重性错误，预期 ${minA} / ${minB}`,
      )
    }
  } else if (kind === 'state') {
    const byId = new Map(spec.states.map((n) => [n.id, n]))
    const from = (pattern) => spec.transitions.filter((e) => pattern.test(byId.get(e.source)?.name ?? ''))
    const to = (e, pattern) => pattern.test(byId.get(e.target)?.name ?? '')
    const caption = (e) => [e.trigger, e.guard, e.effect].join(' ')
    for (const state of ['待审批', '已拒绝', '待借出', '借用中', '待验收', '待责任认定', '已销账', '已认定'])
      check(
        spec.states.some((n) => n.name === state),
        `缺少状态「${state}」`,
      )
    const acceptance = from(/^待验收$/),
      inUse = from(/^借用中$/)
    check(
      acceptance.some((e) => isLate(caption(e)) && /登记|记录/.test(caption(e)) && e.source === e.target) ||
        spec.states.some((n) => n.name === '待验收' && isLate(n.do) && /登记|记录/.test(n.do)),
      '未在待验收期间登记逾期',
    )
    check(
      inUse.some((e) => to(e, /待责任认定/)) && acceptance.some((e) => to(e, /待责任认定/)),
      '两个异常入口未进入待责任认定',
    )
    const writeOff = spec.transitions.filter((e) => to(e, /已销账/))
    check(
      writeOff.length &&
        writeOff.every(
          (e) =>
            acceptance.includes(e) && /通过|正常|合格/.test(caption(e)) && !/异常|不合格/.test(caption(e)),
        ),
      '销账转移不以验收通过为前提',
    )
    check(
      ['已拒绝', '已销账', '已认定'].every((name) =>
        from(new RegExp(`^${name}$`)).some((e) => byId.get(e.target)?.kind === 'stateFinal'),
      ),
      '结束状态没有连到 UML 终止符',
    )
  } else {
    const names = ['借用人', '借还系统', '设备管理员', '责任认定小组']
    check(sameNames(spec.lifelines, names), '时序图生命线超出题面范围或缺失')
    const id = (name) => spec.lifelines.find((n) => n.name === name)?.id
    const [borrower, system, admin, panel] = names.map(id)
    const step = spec.steps.findIndex((s) => s.type === 'fragment' && s.operator === 'alt')
    const pairsInOrder = (messages, pairs) => {
      let cursor = -1
      return pairs.every(
        ([source, target, text]) =>
          (cursor = messages.findIndex(
            (m, i) => i > cursor && m.source === source && m.target === target && text.test(m.label),
          )) >= 0,
      )
    }
    check(
      step >= 0 && spec.steps.filter((s) => s.type === 'fragment').length === 1,
      '未用一个 alt 区分归还验收结果',
    )
    if (step >= 0) {
      check(
        pairsInOrder(spec.steps.slice(0, step), [
          [borrower, system, /归还/],
          [system, admin, /验收/],
          [admin, system, /结果|验收/],
        ]),
        'alt 前的归还或验收交互方向和顺序错误',
      )
      const pass = spec.steps[step].operands.find(
        (o) => /正常|通过|合格/.test(o.guard) && !/不正常|不通过|不合格/.test(o.guard),
      )
      const fail = spec.steps[step].operands.find((o) => o !== pass)
      check(
        pass &&
          pairsInOrder(pass.messages, [
            [admin, system, /入库|销账/],
            [system, borrower, /确认|成功|归还/],
          ]),
        '正常分支未先入库销账、再确认归还',
      )
      check(
        fail &&
          pairsInOrder(fail.messages, [
            [system, borrower, /说明/],
            [borrower, system, /说明/],
            [system, panel, /移交|认定/],
            [panel, system, /结论|结果/],
            [system, borrower, /通知|结果|结论/],
          ]),
        '异常分支缺少说明、移交或结论通知，或顺序错误',
      )
    }
  }
  return issues
}
