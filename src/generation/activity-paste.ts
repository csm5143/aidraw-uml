import { ACTIVITY_LIMITS, END, NEXT, type ActivityDraft, type ActivityStep } from './activity-spec'

export const FLOW_TEXT_LIMIT = 6000
export const FLOW_EXAMPLE = [
  '1. 学生：提交报修',
  '2. 系统：检查信息。完整 → 第 4 步；不完整 → 第 3 步',
  '3. 学生：补充信息 → 第 2 步',
  '4. 维修员：处理报修 → 结束',
].join('\n')

type Note = { line: number; message: string }
type Result =
  | { errors: Note[]; imported?: never }
  | { errors?: never; imported: { draft: ActivityDraft; lines: Record<string, number>; notes: Note[] } }

const digits = (value: string) =>
  value.replace(/[０-９]/g, (c) => String(c.charCodeAt(0) - 0xff10)).replace(/^0+(?=\d)/, '')
const arrow = /→|->|－＞|−>/
const rowPattern = /^([0-9０-９]{1,6})(?:[.．、)）]|[ \t]+)[ \t]*(.*)$/
const choicePattern = /^(.+?[？?。])\s*(.*)$/
const branchRow = /^(?:[-•]\s*)?(?:\[([^\]]*)\]|【([^】]*)】)\s*(?:→|->|－＞|−>)\s*(.*)$/
const conditionalProse = /(?:^|[。；;，,：:]\s*)(?:如果|若|否则|假如|一旦|未通过时|通过后|通过时|未通过则)/
const proseChoice = /^(?:如果|若|否则|当|通过后|未通过|不通过|通过|不完整|完整|成功|失败|有库存|无库存)/
type Row = {
  id: string
  content: string
  line: number
  branches: { guard: string; target: string; line: number }[]
}

export function parseActivityPaste(source: string, title: string): Result {
  if (source.length > FLOW_TEXT_LIMIT)
    return { errors: [{ line: 0, message: '清单太长，请保留要画的部分（最多 6000 个字符）。' }] }
  const rows: Row[] = []
  const ids = new Set<string>()
  const errors: Note[] = []
  const notes: Note[] = []
  const add = (list: Note[], line: number, message: string) => list.push({ line, message })
  for (const [i, raw] of source.split(/\r\n?|\n/).entries()) {
    const content = raw.trim()
    if (!content) continue
    const line = i + 1
    const m = rowPattern.exec(content)
    const child = !m && branchRow.exec(content)
    if (child) {
      const parent = rows.at(-1)
      if (!parent) add(errors, line, '分支前需要一行编号的判断步骤。')
      else parent.branches.push({ guard: (child[1] ?? child[2]).trim(), target: child[3].trim(), line })
      continue
    }
    if (!m || digits(m[1]) === '0' || /^[0-9０-９]+[.．][0-9０-９]/.test(content)) {
      add(errors, line, '每个步骤请以正整数编号开头，例如「1. 提交申请」。')
      continue
    }
    const id = 'paste-' + digits(m[1])
    if (ids.has(id)) {
      add(errors, line, '步骤编号重复，请换成唯一的编号。')
      continue
    }
    ids.add(id)
    rows.push({ id, content: m[2].trim(), line, branches: [] })
  }
  if (rows.length > ACTIVITY_LIMITS.steps)
    add(errors, rows[ACTIVITY_LIMITS.steps].line, `活动图最多 ${ACTIVITY_LIMITS.steps} 步，请拆成两张图。`)
  if (errors.length) return { errors }
  if (rows.length === 0) return { errors: [{ line: 0, message: '请粘贴至少一行编号步骤。' }] }

  const roles: ActivityDraft['roles'] = []
  const roleRows = new Map<string, number>()
  const target = (value: string, row: Row, label: string) => {
    const clean = value
      .trim()
      .replace(/[。.，,；;]$/, '')
      .trim()
    if (clean === '结束' || clean === '流程结束') return END
    const m = /^(?:第\s*)?([0-9０-９]{1,6})(?:\s*步)?$/.exec(clean)
    const id = m ? 'paste-' + digits(m[1]) : ''
    if (id && ids.has(id) && id !== row.id) return id
    add(
      notes,
      row.line,
      id === row.id
        ? label + '：不能连回本步骤，请重新选择。'
        : id
          ? label + '：引用了清单中不存在的编号，请重新选择。'
          : label + '：没有明确的编号或「结束」，请补选。',
    )
    return ''
  }
  const steps: ActivityStep[] = rows.map((row) => {
    const { id, line } = row
    // A colon introduces a role only before the first arrow or condition separator.
    const lead = /^([^:：。？?；;→<>＞]+?)\s*[:：](.*)$/.exec(row.content)
    let body = row.content
    let roleId: string | undefined
    if (lead) {
      const name = lead[1].trim()
      body = lead[2].trim()
      let role = roles.find((r) => r.name === name)
      if (!role) {
        role = { id: 'role-' + (roles.length + 1), name }
        if (roles.length === ACTIVITY_LIMITS.roles) add(errors, line, '泳道最多支持 5 个责任方。')
        roles.push(role)
        roleRows.set(role.id, line)
      }
      roleId = role.id
    }
    const common = { id, ...(roleId ? { roleId } : {}) }
    const parts = choicePattern.exec(body)
    const tail = parts?.[2].trim() ?? ''
    if (row.branches.length) {
      if (!/[？?]$/.test(body) || arrow.test(body) || /[；;]/.test(body)) {
        add(errors, row.branches[0].line, '独立分支前请写一行以「？」结束的判断，不要混用行内和分行分支。')
      }
      if (row.branches.length > 2) add(errors, row.branches[2].line, '一条判断支持两个分支；请拆分多路判断。')
      const read = (index: number) => {
        const branch = row.branches[index]
        if (!branch) {
          add(notes, line, '请补填另一条分支的条件和去向。')
          return { guard: '', target: '' }
        }
        const label = '分支 ' + (index + 1)
        if (!branch.guard) add(notes, branch.line, label + '：缺少条件，请补填。')
        if (branch.guard.length > ACTIVITY_LIMITS.guard)
          add(notes, branch.line, label + '：条件太长，请缩短。')
        return { guard: branch.guard, target: target(branch.target, { ...row, line: branch.line }, label) }
      }
      if (body.length > ACTIVITY_LIMITS.decision) add(notes, line, '判断名称太长，请缩短。')
      return { ...common, kind: 'decision', label: body, branches: [read(0), read(1)] }
    }
    const isChoice =
      parts &&
      (/[？?]$/.test(parts[1]) ||
        (tail && (arrow.test(tail) || /[；;]/.test(tail) || proseChoice.test(tail))))
    if (isChoice && parts) {
      const clauses = tail ? tail.split(/[；;]/).map((s) => s.trim()) : []
      if (clauses.at(-1) === '') clauses.pop()
      if (clauses.length > 2) add(errors, line, '一条判断支持两个分支；请拆分多路判断。')
      const readBranch = (index: number) => {
        const branch = clauses[index]?.split(arrow)
        const label = '分支 ' + (index + 1)
        if (branch?.length !== 2) {
          add(notes, line, label + '：请填写条件和明确去向。')
          return { guard: '', target: '' }
        }
        const guard = branch[0]
          .trim()
          .replace(/^[\[【](.*)[\]】]$/, '$1')
          .trim()
        if (!guard) add(notes, line, label + '：缺少条件，请补填。')
        if (guard.length > ACTIVITY_LIMITS.guard) add(notes, line, label + '：条件太长，请缩短。')
        return { guard, target: target(branch[1], row, label) }
      }
      const label = parts[1].replace(/。$/, '').trim()
      if (label.length > ACTIVITY_LIMITS.decision) add(notes, line, '判断名称太长，请缩短。')
      return { ...common, kind: 'decision', label, branches: [readBranch(0), readBranch(1)] }
    }
    const partsOfAction = body.split(arrow)
    if (partsOfAction.length === 1 && conditionalProse.test(body)) {
      add(errors, line, '这行有条件描述。请写明判断和两个分支去向，避免按顺序误连。')
    }
    if (partsOfAction.length > 2 || (/[；;]/.test(body) && arrow.test(body))) {
      add(errors, line, '识别不到判断名称。请写成「检查结果？通过 → 3；不通过 → 4」。')
    }
    const label = partsOfAction[0].trim()
    if (!label) add(notes, line, '请补填步骤名称。')
    if (label.length > ACTIVITY_LIMITS.action) add(notes, line, '步骤名称太长，请缩短。')
    return {
      ...common,
      kind: 'action',
      label,
      next: partsOfAction.length >= 2 ? target(partsOfAction[1], row, '下一步') : NEXT,
    }
  })
  if (errors.length) return { errors }
  for (const role of roles)
    if (role.name.length > ACTIVITY_LIMITS.role)
      add(notes, roleRows.get(role.id)!, '责任方名称太长，请缩短。')
  if (roles.length)
    steps.forEach((step, i) => {
      if (!step.roleId) add(notes, rows[i].line, '请为这一步选择责任方。')
    })
  return {
    imported: {
      draft: { specVersion: 1, title, mode: roles.length ? 'lanes' : 'plain', roles, steps },
      lines: Object.fromEntries(
        rows.flatMap(({ id, line, branches }) => [
          [id, line],
          ...branches.flatMap((branch, index) => [
            [id + '.branches.' + index + '.guard', branch.line],
            [id + '.branches.' + index + '.target', branch.line],
          ]),
        ]),
      ),
      notes: notes.sort((a, b) => a.line - b.line),
    },
  }
}
