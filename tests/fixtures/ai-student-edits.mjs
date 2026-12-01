const matches = (doc, type, pattern) => {
  const found = doc[type].find((item) =>
    pattern.test([item.label, item.guard, item.trigger, item.effect].filter(Boolean).join(' ')),
  )
  if (!found) throw Error(`图上缺少核对目标 ${pattern}`)
  return found
}

const only = (before, after, field, id, verify) => {
  if (before.nodes.length !== after.nodes.length || before.edges.length !== after.edges.length) return false
  const other = field === 'nodes' ? 'edges' : 'nodes'
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  return (
    same(before[other], after[other]) &&
    same(
      before[field].filter((e) => e.id !== id),
      after[field].filter((e) => e.id !== id),
    ) &&
    verify(after[field].find((e) => e.id === id))
  )
}

const rename = (pattern, label) => (doc) => {
  const node = matches(
    { nodes: doc.nodes.filter((n) => !['swimlaneGroup', 'boundary', 'groupFrame'].includes(n.kind)) },
    'nodes',
    pattern,
  )
  return {
    request: `把选中的「${node.label}」改名为「${label}」，只改文字。`,
    select: [node.id],
    verify: (before, after) => only(before, after, 'nodes', node.id, (next) => next?.label === label),
  }
}

const guard = (pattern, label) => (doc) => {
  const edge = matches(doc, 'edges', pattern)
  return {
    request: `这条线的分支条件改成「${label}」，保持原来的去向。`,
    select: [edge.id],
    verify: (before, after) =>
      only(
        before,
        after,
        'edges',
        edge.id,
        (next) => next?.guard === label && next.source === edge.source && next.target === edge.target,
      ),
  }
}

const parkingRoute = (doc, route) => {
  const pairs = doc.edges.flatMap((edge, i) =>
    doc.edges.slice(0, i).map((other) => ({ edge, other, ...route({ ...doc, edges: [edge, other] }) })),
  )
  const pair = pairs.toSorted(
    (a, b) => b.crossings - a.crossings || b.overlap - a.overlap || b.closeParallel - a.closeParallel,
  )[0]
  if (!pair || !(pair.crossings || pair.overlap || pair.closeParallel))
    return rename(
      /便道.*(?:离队|离开)|(?:队列|排队).*移除|移除.*不收费/,
      '便道车辆离队，不收费；其余车辆保持原顺序',
    )(doc)
  const select = [pair.edge.id, pair.other.id]
  return {
    request: '把这两根线分开，原来的去向别改。',
    select,
    verify: (before, after) => {
      const original = route(before),
        next = route(after)
      const changed = before.edges.filter(
        (edge, i) => JSON.stringify(edge) !== JSON.stringify(after.edges[i]),
      )
      return (
        changed.length > 0 &&
        changed.every(
          (e) =>
            select.includes(e.id) &&
            after.edges.some(
              (n) =>
                n.id === e.id &&
                n.source === e.source &&
                n.target === e.target &&
                n.kind === e.kind &&
                n.guard === e.guard,
            ),
        ) &&
        next.crossings <= original.crossings &&
        next.overlap <= original.overlap &&
        (next.crossings < original.crossings ||
          next.overlap < original.overlap ||
          next.closeParallel < original.closeParallel)
      )
    },
  }
}

export const editPlans = {
  'hotel-activity': [
    rename(/订房|预订|预约/, '提交订房并登记占用时段'),
    guard(/不能延长|未申请|未续住|超期|超时/, '未续住且已超期'),
    (doc) => {
      const action = matches(doc, 'nodes', /提交订房并登记占用时段/)
      return {
        request:
          '订房后还可能主动取消。请在订房之后、判断是否到店之前补一个主动取消分支。取消后结束，可以先记录一次主动取消，但不要经过「登记未到店」；不取消仍去判断是否到店。',
        verify: (before, after) => {
          const decision = after.nodes.find(
            (n) =>
              n.kind === 'decision' && /取消/.test(n.label) && !before.nodes.some((old) => old.id === n.id),
          )
          if (!decision || !after.edges.some((e) => e.source === action.id && e.target === decision.id))
            return false
          const cancel = after.edges.find(
            (e) =>
              e.source === decision.id && /取消/.test(e.guard ?? '') && !/不取消|未取消/.test(e.guard ?? ''),
          )
          const resume = after.edges.find(
            (e) => e.source === decision.id && /不取消|未取消|继续/.test(e.guard ?? ''),
          )
          const original = before.edges.find((e) => e.source === action.id)
          const isFinal = (id) => after.nodes.some((n) => n.id === id && n.kind === 'activityFinal')
          const cancelAction = after.nodes.find(
            (n) =>
              n.id === cancel?.target &&
              n.kind === 'action' &&
              /取消/.test(n.label) &&
              !/未到店|失约/.test(n.label),
          )
          const follow = after.edges.filter((e) => e.source === cancelAction?.id)
          const finish =
            cancel &&
            (isFinal(cancel.target) || (cancelAction && follow.length === 1 && isFinal(follow[0].target)))
          return !!finish && !!resume && resume.target === original?.target
        },
      }
    },
  ],
  'hotel-state': [
    (doc) => {
      const edge = matches(doc, 'edges', /加收|10%|超期费/)
      return {
        request:
          '这条转移的效果改成「按实际住宿时长和服务消费计费，仅未申请续住的超期时段加收10%」，保留原有触发和去向。',
        select: [edge.id],
        verify: (before, after) =>
          only(
            before,
            after,
            'edges',
            edge.id,
            (next) =>
              /未申请续住.*超期.*10%/.test(next?.effect ?? '') &&
              next.trigger === edge.trigger &&
              next.source === edge.source &&
              next.target === edge.target,
          ),
      }
    },
    rename(/未按时到店|未到店|失约|未入住/, '未到店失约'),
  ],
  'parking-activity': [guard(/^(?:没有空位|无空位|已满位?|满位|场满)$/, '场内无空位'), parkingRoute],
  'parking-sequence': [
    (doc) => {
      const edge = matches(doc, 'edges', /复位|返回场内|恢复原序/)
      const label = '按原停车次序复位'
      return {
        request: `把选中的消息文字改成「${label}」。`,
        select: [edge.id],
        verify: (before, after) =>
          only(
            before,
            after,
            'edges',
            edge.id,
            (next) =>
              next?.label === label &&
              next.source === edge.source &&
              next.target === edge.target &&
              next.messageY === edge.messageY,
          ),
      }
    },
    (doc) => {
      const edge = matches(doc, 'edges', /原停车次序|复位|返回场内/)
      return {
        request: '在选中的这条消息后面留 36 像素空白，后面的消息顺延。',
        select: [edge.id],
        verify: (before, after) =>
          before.edges.length === after.edges.length &&
          before.edges.every(
            (e, i) =>
              after.edges[i]?.id === e.id &&
              after.edges[i]?.label === e.label &&
              after.edges[i].messageY === e.messageY + (e.messageY > edge.messageY ? 36 : 0),
          ),
      }
    },
  ],
}
