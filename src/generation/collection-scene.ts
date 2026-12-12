import { z } from 'zod'
import type { Diagram } from '../core/model'
import { diagramMentions } from './ai-diagram-intent'
import { sequenceBranches, sequenceGuard, sequenceMessages } from './ai-local-sequence'

const label = z.string().trim().min(2).max(60)
const evidence = z.string().trim().min(6).max(180)
const sceneCheck = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('node'), label, evidence }).strict(),
  z.object({ kind: z.literal('required'), action: label, evidence }).strict(),
  z.object({ kind: z.literal('exclude'), action: label, evidence }).strict(),
  z.object({ kind: z.literal('role'), role: label, action: label, evidence }).strict(),
  z.object({ kind: z.literal('boundary'), after: label, excluded: label, evidence }).strict(),
  z.object({ kind: z.literal('optional'), action: label, condition: label.optional(), evidence }).strict(),
  z
    .object({ kind: z.literal('branch'), decision: label.optional(), condition: label.min(1), target: label, evidence })
    .strict(),
  z.object({ kind: z.literal('sequence'), steps: z.array(label).min(2).max(5), evidence }).strict(),
  z
    .object({ kind: z.literal('loop'), entry: label, through: label, boundary: label.optional(), evidence })
    .strict(),
])
export const sceneChecksSchema = z
  .array(z.unknown())
  .max(12)
  .transform((items) =>
    items.flatMap((item) => {
      const parsed = sceneCheck.safeParse(item)
      return parsed.success ? [parsed.data] : []
    }),
  )
export type SceneChecks = z.infer<typeof sceneChecksSchema>

const normalize = (value: string) =>
  value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s「」『』“”'‘’、，,。；;：:！？!?]/gu, '')
const nonRequirement =
  /例如|假设|不要(?:包含|画|保留)|无需(?:包含|画|保留)|不(?:用|必|需要|要求)(?:包含|画|保留)/u
const cleanTitle = (value: string) => value.trim()
const figureNumber = (title: string) => /^图\s*(\d+(?:[.．-]\s*\d+)+)(?=\s*\D|$)/u.exec(title)?.[1]
  .replace(/\s/gu, '').replace(/[.．]/gu, '-')
const roleWording = /^(?:系统管理员|后台管理员|管理员|普通用户|(?:[\p{Script=Han}]{0,8})(?:人员|成员|用户|读者|操作员|发布员|标注员|审核员|审批员|申请人|[员方]))$/u
const optionalWording = /可(?:以|选择)?|允许|自愿|optional|选做/iu
const actionText = (value: string) => normalize(value)
  .replace(/(?:任务|用户|已有|选定|所选|提交的|对应的|该|其)(?=审核|成果|列表|发布|信息|权限)/gu, '')
  .replace(/^在[\p{Script=Han}]{1,14}?(?=打开|新建|创建|填写|提交|查看|确认|选择)/u, '')
  .replace(/的(?=[\p{Script=Han}])/gu, '')
  .replace(/(?:任务|数据|信息|成果)$/u, '')
const sameAction = (actual: string, expected: string) => {
  const a = actionText(actual), b = actionText(expected)
  return [a, ...a.split(/或|以及/u)].some((part) =>
    part === b || (b.length >= 2 && part.startsWith(b) && !/^(?:后|记录|状态)/u.test(part.slice(b.length))),
  ) || (b.length >= 4 && a.length >= 4 && (b.endsWith(a) || a.endsWith(b)))
}
const phaseCondition = (value: string) => normalize(value).replace(/^[\[(【]|[\])】]$/gu, '')
const includesCondition = (value: string, condition: string) => {
  const text = phaseCondition(value), key = phaseCondition(condition)
  if (text === key) return true
  const phase = /^(.*?)(未通过|不通过|通过|失败|成功)$/u
  const a = phase.exec(text.split(/且|并且|并选择|时/u, 1)[0]), b = phase.exec(key)
  if (!a || !b) return key.length > 1 && text.startsWith(key + '且')
  const equivalent = (word: string) => word === '未通过' ? '不通过' : word
  return equivalent(a[2]) === equivalent(b[2]) && (!a[1] || !b[1] || a[1] === b[1])
}
const flowLabel = (value: string) =>
  normalize(value).replace(
    /(?:它的|其|(?:该|此|当前)[\p{Script=Han}]{0,5})(?=第[一二三四五六七八九十\d])/gu,
    '',
  )
const predicate = (value: string) =>
  flowLabel(value)
    .replace(/^(?:比较|比对|核对|判断|检查)/u, '')
    .replace(/(?:是否)?(?:符合|匹配)(?:(?:搜索|筛选)?条件)?$/u, '')
    .replace(/的属性$/u, '属性')
    .replace(/^\s*(?:图\s*\d+(?:[.．-]\d+)+\s*|\d+[、.．]\s*)/u, '')
    .replace(/[「」《》“”]/gu, '')
    .trim()

// Use an explicit figure heading as the scope boundary. Unstructured documents still
// supply evidence, but cannot assign a paragraph to a drawing solely by adjacency.
function figureSections(text: string) {
  const sections: { key: string; number?: string; lines: string[] }[] = []
  let open: (typeof sections)[number] | undefined
  for (const line of text.split(/\r?\n/u)) {
    const stripped = line.trim().replace(/^#{1,6}\s+/u, '')
    const [head, ...rest] = stripped.split(/[：:]/u)
    const title = cleanTitle(head)
    const mentions = diagramMentions(title)
    const type = mentions.at(-1)
    if (
      title.length <= 60 &&
      ((type && type.index > 0 && type.index + type.text.length === title.length) ||
        (figureNumber(title) && /图$/u.test(title))) &&
      !/[，,。；;！？!?、]|生成|绘制|参考|分别/u.test(title)
    ) {
      open = { key: normalize(title), number: figureNumber(title), lines: rest.length ? [stripped.slice(head.length + 1).trim()] : [] }
      sections.push(open)
    } else if (open) {
      if (/^#{1,6}\s|^第.{1,8}章|^\d+(?:\.\d+)*\s+\S/u.test(line.trim())) open = undefined
      else open.lines.push(line)
    }
  }
  return sections
}

type SceneTask = { kind: string; title: string; requirements: string; sceneChecks?: SceneChecks }

function terms(check: SceneChecks[number]) {
  switch (check.kind) {
    case 'required':
    case 'exclude':
      return [check.action]
    case 'node':
      return [check.label]
    case 'role':
      return [check.role, check.action]
    case 'boundary':
      return [check.after, check.excluded]
    case 'optional':
      return [check.action, ...(check.condition ? [check.condition] : [])]
    case 'branch':
      return [...(check.decision ? [check.decision] : []), check.condition, check.target]
    case 'sequence':
      return check.steps
    case 'loop':
      return [check.entry, check.through, ...(check.boundary ? [check.boundary] : [])]
  }
}

function proseFlowChecks(text: string): SceneChecks {
  const checks: SceneChecks = []
  for (const evidence of text.split(/[。；;\n]/u).map((line) => line.trim())) {
    if (evidence.length < 6 || evidence.length > 180 || nonRequirement.test(evidence)) continue
    // A directory or batch can contain several records. Finding or rejecting a record
    // continues the inner search until its records are exhausted.
    const nested =
      /逐(?:个|一|项)\s*((?:读(?:取)?|遍历|检索|扫描)[^，,]{2,45})[，,]\s*((?:比较|比对|判断|核对)[^，,]{2,36})[，,]\s*((?:汇集|收集|加入|记录|保存)[^，,]{2,36}(?:结果|列表))/u.exec(
        evidence,
      )
    if (nested && /各|每|目录|批次|集合/u.test(nested[1]) && /属性|字段|条件/u.test(nested[2])) {
      checks.push({ kind: 'loop', entry: nested[2], through: nested[3], boundary: nested[1], evidence })
      continue
    }
    const items = evidence.split(/[，,]|→/u).map((item) =>
      item
        .trim()
        .replace(/^(?:接着|随后|然后|最后|之后|再|并|先)\s*/u, '')
        .replace(/^(?:程序|系统|服务端|客户端|用户先|用户)\s*/u, '')
        .replace(/和(?=显示|打开).+$/u, '')
        .replace(/(?:之后|以后|后)$/u, '')
        .trim(),
    )
    const actions =
      /^(?:打开|启动|输入|选定|读取|列出|加载|检索|提交|发起|删除|确认|校验|核对|保存|写入|显示|定位|生成|登记|默认选中|默认选择)/u
    const ordered = /→|(?:^|[，,])\s*(?:用户|系统|程序)?先|后[，,]|[，,]\s*(?:接着|随后|然后|最后|再)/u
    if (
      ordered.test(evidence) &&
      items.length >= 2 &&
      items.length <= 5 &&
      items.every(
        (item) =>
          item.length >= 2 && item.length <= 40 && actions.test(item) && !/如果|或是|否则|分支/u.test(item),
      )
    )
      checks.push({ kind: 'sequence', steps: items, evidence })
    const branching = /^([^，,:：]{2,28})(?:[：:]|时[，,])\s*(.+)$/u.exec(evidence)
    if (!branching || !/是否|判断|检查|校验|核对|审核|比较|匹配/u.test(branching[1])) continue
    for (const item of branching[2].split(/[，,]/u)) {
      const route =
        /^(?:若|如果)?\s*([^，,]{1,18}?)\s*(?:(?:则|时)\s*(?:返回|回到|进入|转到)?|返回|回到|进入|转到)\s*([^，,]{2,30})$/u.exec(
          item.trim(),
        )
      if (route)
        checks.push({
          kind: 'branch',
          decision: branching[1],
          condition: route[1],
          target: route[2],
          evidence,
        })
    }
  }
  return checks
}

function proseSceneChecks(task: SceneTask, text: string): SceneChecks {
  const checks: SceneChecks = []
  const control = ['activity', 'flowchart'].includes(task.kind)
  for (const evidence of text.split(/[。；;\n]/u).map((line) => line.trim())) {
    if (evidence.length < 6 || evidence.length > 180 || /例如|假设/u.test(evidence)) continue
    const boundary = /((?:提交|上传|保存|发送)[^，,]{0,12})后(?:即|只|仅|就)?(?:等待|待)[^，,]{0,12}?(审核|审批|确认|复核)(?:[。.]|$)/u.exec(evidence)
    const statedBoundary = /[「“]([^」”]+)[」”](?:后结束|为终点|即止)[^。]*?(?:不要画|不包含|无需画|属于其他场景)[「“]([^」”]+)[」”]/u.exec(evidence)
    if ((control || task.kind === 'sequence') && (statedBoundary || boundary)) {
      const [, after, excluded] = (statedBoundary ?? boundary)!
      checks.push({ kind: 'boundary', after, excluded, evidence })
    }
    const excluded = /(?:不包含|无需执行|不要画|非本图场景)[「“]([^」”]+)[」”]/u.exec(evidence)
    if (excluded && !statedBoundary) checks.push({ kind: 'exclude', action: excluded[1], evidence })
    if (control || task.kind === 'sequence') {
      const route = /^(?:(?:若|如果)\s*)?((?:审核|考试|考核|验证)?(?:未通过|不通过|通过|失败|成功))(?:则|后|时)\s*([^，,。]{2,25})/u.exec(evidence)
      if (route && !/^(?:可|须|必须|应)/u.test(route[2]))
        checks.push({ kind: 'branch', condition: route[1], target: route[2], evidence })
      for (const [, condition, action] of evidence.matchAll(/(?:^|[，,])(?:若|如果)?\s*([^，,。]{0,18}?(?:未通过|不通过|通过|失败|成功))(?:则|时|后)?\s*可(?:以)?\s*(?:选择)?([^，,。和并、]{2,30})/gu))
        checks.push({ kind: 'optional', action, condition, evidence })
    }
    const required = /(?:^|[，,])(?:(?:各项|每项|所有)操作(?:完成|结束)?|完成(?:操作)?|操作结束)后((?:返回|回到)[^，,。]{2,25})/u.exec(evidence)
    if (control && required) checks.push({ kind: 'required', action: required[1], evidence })
    const owner = /^([^，,。]{2,20}?)负责([^，,。]{2,30})/u.exec(evidence)
    if (owner && roleWording.test(owner[1]) && ['usecase','architecture','functionTree','activity','sequence'].includes(task.kind))
      checks.push({ kind: 'role', role: owner[1], action: owner[2], evidence })
    if (task.kind === 'usecase') {
      const constrained = /^([^，,。]{2,12}?)只(?:能|可)((?:修改|删除)(?:或删除|和删除)?)(未[^，,。]{2,28})$/u.exec(evidence)
      if (constrained && roleWording.test(constrained[1]))
        checks.push({ kind: 'role', role: constrained[1], action: constrained[2] + constrained[3], evidence })
      const shared = /([^，,。]{2,12})和([^，,。]{2,12})(?:都|均)(?:可|能|可以|能够)([^，,。]{2,30})/u.exec(evidence)
      if (shared && roleWording.test(shared[1]) && roleWording.test(shared[2]))
        for (const role of shared.slice(1, 3)) checks.push({ kind: 'role', role, action: shared[3], evidence })
    }
    const actor = /^([\p{Script=Han}]{2,12}?)(?=在|从|进入|通过|选择|点击|查看|查询|发起|发布|审核|处理|填写|选定|提交|根据|按|新建|创建)/u.exec(evidence)?.[1]
    if (actor && roleWording.test(actor) && !/^(?:合法|无效|未|不|已通过|首次)/u.test(actor)) {
      // An explicitly named subject only owns the opening action. Later clauses can
      // describe the display/result or a different participant.
      const first = evidence.slice(actor.length).split(/[，,]|并(?=选择|查看|填写|处理)/u, 1)[0]
      const starts = control ? '进入|选择|查看|查询|提交|发起|点击|选定|填写|新建|创建' :
        '选择|查看|查询|提交|发起|点击|选定|填写'
      const message = new RegExp('(?:' + starts + ')[^，,。]{2,23}$', 'u').exec(first)?.[0]
      if ((control || task.kind === 'sequence') && message) {
        checks.push({ kind: 'role', role: actor, action: message, evidence })
      }
    }
  }
  if (control) return [...checks, ...proseFlowChecks(text)]
  return checks
}

export function scopedSceneChecks(tasks: SceneTask[], originals: string[]) {
  const sections = originals.flatMap(figureSections)
  const documents = originals.map(normalize)
  return tasks.map((task): SceneChecks => {
    const key = normalize(cleanTitle(task.title))
    const exact = sections.filter((section) => section.key === key)
    const number = figureNumber(task.title)
    const sameNumber = number ? sections.filter((section) => section.number === number) : []
    const suffixed = sections.filter((section) => key.endsWith(section.key))
    const selected = exact.length ? exact : sameNumber.length === 1 ? sameNumber :
      new Set(suffixed.map((section) => section.key)).size === 1 ? suffixed : []
    const scoped = selected
      .flatMap(({ lines }) => lines)
      .join('\n')
    const ownSource = normalize(scoped)
    const summary = normalize(task.requirements)
    const prose = proseSceneChecks(task, scoped)
    const checks: SceneChecks = [...prose, ...(task.sceneChecks ?? [])]
    const fromProse = new Set(prose)
    // Recover explicit required labels even if the plan left them out.
    for (const clause of scoped.split(/[。；;\n]/u)) {
      if (nonRequirement.test(clause)) continue
      const match =
        /(?:至少包含|必须包含|必须保留|务必包含|必经步骤)\s*[：:]?\s*((?:[「“『][^」”』]{2,60}[」”』]\s*[、，,与和及]?\s*)+)/u.exec(
          clause,
        )
      if (match && match[0].length <= 180)
        for (const [, label] of match[1].matchAll(/[「“『]([^」”』]+)[」”』]/gu))
          checks.push({ kind: 'node', label, evidence: match[0] })
      const route =
        /[「“『]([^」”』]{2,60})[」”』](?:的|中)?\s*[「“『]([^」”』]{1,60})[」”』]\s*(?:分支|时)\s*(?:应)?(?:通往|指向|进入|转入|转到|到)\s*[「“『]([^」”』]{2,60})[」”』]/u.exec(
          clause,
        )
      if (route && route[0].length <= 180)
        checks.push({
          kind: 'branch',
          decision: route[1],
          condition: route[2],
          target: route[3],
          evidence: route[0],
        })
    }
    const unique = new Map<string, SceneChecks[number]>()
    for (const item of checks) {
      // “选择相册后显示相片” expresses two successive steps, not a decision.
      const check: SceneChecks[number] =
        task.kind === 'flowchart' &&
        item.kind === 'branch' &&
        item.decision && normalize(item.condition) === normalize(item.decision) + '后'
          ? { kind: 'sequence', steps: [item.decision, item.target], evidence: item.evidence }
          : item
      if (check.kind === 'branch' && !['activity', 'flowchart', 'sequence'].includes(task.kind)) continue
      if (check.kind === 'loop' && !['activity', 'flowchart'].includes(task.kind)) continue
      if (check.kind === 'sequence' && !['activity', 'flowchart', 'sequence'].includes(task.kind)) continue
      if (['required', 'optional', 'boundary'].includes(check.kind) && !['activity', 'flowchart', 'sequence'].includes(task.kind)) continue
      if (check.kind === 'required' && !/必经|必做|必须|都|每|完成|结束|始终|一律|required|always/iu.test(check.evidence)) continue
      if (check.kind === 'exclude' && !/不包含|无需执行|不要画|非本图场景/u.test(check.evidence)) continue
      if (check.kind === 'optional' && !optionalWording.test(check.evidence)) continue
      if (check.kind === 'boundary' && !/等待|待审核|为止|为终点|结束|不要|不包含|无需|属于/u.test(check.evidence)) continue
      if (check.kind === 'role' && !/角色|演员|参与者|发起|发放|点击|确认|管理|用户|员|人员|member|actor|operator/iu.test(check.evidence)) continue
      if (check.kind !== 'boundary' && check.kind !== 'exclude' && nonRequirement.test(check.evidence)) continue
      const quote = normalize(check.evidence)
      if (!terms(check).every((term) => normalize(term).length)) continue
      if (!quote || !documents.some((doc) => doc.includes(quote))) continue
      if (!terms(check).every((item) => quote.includes(normalize(item)))) continue
      if (check.kind === 'role' && !fromProse.has(check) && !new RegExp(
        normalize(check.role).replace(/[.*+?^${}()|[\]\\]/gu, '\\$&') + '[^。；;]{0,36}' +
          normalize(check.action).replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'), 'u',
      ).test(quote)) continue
      if (
        ownSource
          ? !ownSource.includes(quote)
          : !terms(check).every((item) => summary.includes(normalize(item)))
      )
        continue
      // Without a matching heading, do not attach a sibling's explicitly scoped rule.
      if (!ownSource && sections.some(({ lines }) => normalize(lines.join('\n')).includes(quote))) continue
      const key = JSON.stringify([check.kind, ...terms(check).map(normalize)])
      if (check.kind === 'optional' && [...unique.values()].some((other) =>
        other.kind === 'optional' && normalize(other.action) === normalize(check.action) &&
        (!!other.condition === !!check.condition) && (!other.condition ||
          includesCondition(other.condition, check.condition!) && includesCondition(check.condition!, other.condition))))
        continue
      if (!unique.has(key)) unique.set(key, check)
    }
    const kept = [...unique.values()]
    return kept
      .filter(
        (check) =>
          check.kind !== 'sequence' ||
          !kept.some(
            (other) =>
              other.kind === 'sequence' &&
              other.steps.length > check.steps.length &&
              check.steps.every((step, i) => normalize(step) === normalize(other.steps[i])),
          ),
      )
      .filter((check) => check.kind !== 'required' || !kept.some((other) => other.kind === 'required' &&
        normalize(check.action).replace(/^回到/u, '返回') === '返回列表' &&
        /^返回[^，。]{1,24}列表$/u.test(other.action)))
      .slice(0, 8)
  })
}

export function describeSceneChecks(checks: SceneChecks = []) {
  return checks.map((check) => {
    switch (check.kind) {
      case 'node':
        return `图元「${check.label}」`
      case 'exclude':
        return `本图不包含「${check.action}」`
      case 'required':
        return `「${check.action}」是必经步骤，各行进路径应经过它`
      case 'role':
        return `「${check.role}」执行「${check.action}」`
      case 'boundary': {
        const wait = /后(?:即|只|仅|就)?(?:等待|待)/u.test(check.evidence)
        const end = wait ? '进入「待' + check.excluded + '」状态后结束' : '止于本场景'
        return `本图「${check.after}」后${end}，勿继续执行「${check.excluded}」`
      }
      case 'optional':
        return `「${check.action}」是可选操作${check.condition ? '，仅在「' + check.condition + '」分支可触发' : ''}，保留跳过的去向`
      case 'branch':
        return `${check.decision ? '「' + check.decision + '」的' : ''}「${check.condition}」分支通往「${check.target}」`
      case 'sequence':
        return '依次经过' + check.steps.map((step) => `「${step}」`).join(' → ')
      case 'loop':
        return (
          `「${check.entry}」匹配时进入「${check.through}」` +
          (check.boundary
            ? `。汇集后和不匹配都接到同一个「当前批次还有下一项？」判断。还有则回到「${check.entry}」，本批次查完才回到「${check.boundary}」，所有批次查完才退出遍历`
            : `，随后回到「${check.entry}」`)
        )
    }
  })
}

export function inspectCollectionScene(document: Diagram, checks: SceneChecks = []) {
  const drawable = document.nodes.filter(
    ({ kind }) =>
      ![
        'text',
        'textbox',
        'umlNote',
        'stickyNote',
        'callout',
        'groupFrame',
        'titledFrame',
        'swimlaneGroup',
      ].includes(kind),
  )
  const control = ['activity', 'flowchart'].includes(document.diagramType)
  const normalizeLabel = control ? flowLabel : normalize
  const labels = new Map(drawable.map(({ id, label }) => [id, normalizeLabel(label)]))
  const nodes = new Map(drawable.map((node) => [node.id, node]))
  const flows = document.edges.filter(
    ({ kind, pendingRelation }) => !pendingRelation && (kind === 'controlFlow' || kind === 'flowArrow'),
  )
  const matches = (id: string, label: string) => {
    const value = labels.get(id)
    return (
      value === label || (control && label.length >= 4 && value?.includes(label))
    )
  }
  const idsOf = (label: string) => {
    const key = normalizeLabel(label)
    const exact = drawable.filter(({ id }) => labels.get(id) === key)
    return (exact.length ? exact : drawable.filter(({ id }) => matches(id, key))).map(({ id }) => id)
  }
  const reachable = (from: string, to: string, blocked: ReadonlySet<string>) => {
    const seen = new Set([from])
    for (const id of seen) {
      if (id === to) return true
      if (blocked.has(id)) continue
      for (const edge of flows) if (edge.source === id) seen.add(edge.target)
    }
    return false
  }
  function matchesDestination(id: string, target: string) {
    const seen = new Set<string>()
    let step = nodes.get(id)
    while (step && !seen.has(step.id)) {
      if (matches(step.id, target)) return true
      if (target === '结束' && ['activityFinal', 'flowFinal', 'flowEnd'].includes(step.kind)) return true
      if (step.kind !== 'merge' || step.label.trim()) return false
      seen.add(step.id)
      const next = flows.filter(({ source }) => source === step!.id)
      step = next.length === 1 ? nodes.get(next[0].target) : undefined
    }
    return false
  }
  const orderedMessages = document.diagramType === 'sequence' ? sequenceMessages(document) : []
  const messageGuards = (edge: Diagram['edges'][number]) => sequenceBranches(document, edge)
    .map((branch) => ({
      operator: nodes.get(branch.fragment)?.fragment?.operator,
      guard: sequenceGuard(document, branch) ?? '',
    }))
  const actionNodes = (action: string) => drawable.filter((node) =>
    !['actor', 'lifeline', 'fragment', 'decision', 'flowDiamond'].includes(node.kind) &&
    (sameAction(node.label.split('\n')[0], action) || node.label.split('\n').some((line) => sameAction(line, action))),
  )
  const actorsFor = (action: string, role: string) => {
    const actor = normalize(role)
    const namesRole = (name?: string) => !!name && normalize(name).split(/[与及和/]/u).includes(actor)
    if (document.diagramType === 'sequence') {
      const matches = orderedMessages.filter((edge) => sameAction(edge.label ?? '', action))
      return matches.some((edge) => namesRole(nodes.get(edge.source)?.label))
    }
    const matching = actionNodes(action)
    if (document.diagramType === 'activity' && !matching.length) {
      // The actor check is about who selects the object. Qualifiers like "目标"
      // and "已领取" can be conveyed in adjacent steps without changing the actor.
      const selection = /^选择(?:目标|指定|已领取|已有|已选)?(.{2,12})$/u.exec(action)?.[1]
      if (selection) matching.push(...drawable.filter(({ kind, label }) =>
        kind === 'action' && /选择|选定/u.test(label) && normalize(label).includes(normalize(selection)),
      ))
    }
    if (document.diagramType === 'usecase')
      return matching.some(({ id }) => document.edges.some((edge) => edge.kind === 'association' &&
        (edge.source === id && namesRole(nodes.get(edge.target)?.label) ||
         edge.target === id && namesRole(nodes.get(edge.source)?.label))))
    if (document.diagramType === 'activity') {
      const lanes = new Map(document.nodes.flatMap((item) => item.lanes ?? []).map(({ id, name }) => [id, name]))
      return matching.some((node) => {
        if (!node.laneId) return true // An unpartitioned activity does not assert an owner.
        const owner = lanes.get(node.laneId)
        if (namesRole(owner)) return true
        // A query initiated in the user's lane can read the data in the system lane.
        const subject = /^(?:查询|检索|搜索)(.{2,}?)(?:列表|记录|数据)?$/u.exec(action)?.[1]
        return !!subject && /^(?:系统|平台|服务端|数据库)$/u.test(owner ?? '') &&
          flows.some(({ source, target }) => target === node.id && namesRole(lanes.get(nodes.get(source)?.laneId ?? '')) &&
            /^(?:进入|打开|发起|点击|提交)/u.test(nodes.get(source)?.label ?? '') &&
            normalize(nodes.get(source)?.label ?? '').includes(normalize(subject)))
      })
    }
    return matching.some((node) => node.label.split('\n').some((line) => {
      const text = normalize(line)
      return text.includes(actor) && sameAction(text.slice(text.indexOf(actor) + actor.length).replace(/^(?:负责|可以|执行)/u, ''), action)
    }))
  }
  const ends = new Set(drawable.filter(({ kind }) => ['activityFinal', 'flowFinal', 'flowEnd'].includes(kind))
    .map(({ id }) => id))
  const isExecution = (value: string, action: string) =>
    !/^(?:待|等待|转入|进入待|显示|返回|获取|查询|查看|通知|提交|保存)/u.test(value) &&
    sameAction(value, action)
  return checks.filter((check) => {
    if (check.kind === 'role') return !actorsFor(check.action, check.role)
    if (check.kind === 'exclude')
      return actionNodes(check.action).length > 0 ||
        orderedMessages.some(({ label }) => sameAction(label ?? '', check.action))
    if (check.kind === 'required') {
      if (document.diagramType === 'sequence') return !orderedMessages.some((edge) =>
        sameAction(edge.label ?? '', check.action) && !messageGuards(edge).some(({ operator }) => ['alt', 'opt', 'loop'].includes(operator ?? '')))
      const canonical = (value: string) => normalize(value).replace(/回到|回至/u, '返回')
      const expected = canonical(check.action)
      const steps = drawable.filter((node) => {
        const actual = canonical(node.label)
        return sameAction(actual, expected) || expected === '返回列表' && /^返回.{1,12}列表$/u.test(actual)
      })
      const starts = drawable.filter((node) => ['initial', 'flowStart'].includes(node.kind))
      return !steps.length || starts.some(({ id }) => [...ends].some((end) =>
        reachable(id, end, new Set(steps.map((step) => step.id)))))
    }
    if (check.kind === 'boundary') {
      if (document.diagramType === 'sequence') {
        const sent = orderedMessages.findIndex(({ label }) => sameAction(label ?? '', check.after))
        return sent < 0 || orderedMessages.slice(sent + 1).some(({ label }) => isExecution(label ?? '', check.excluded))
      }
      const sent = actionNodes(check.after)
      return !sent.length || sent.some(({ id }) => drawable.some((node) =>
        node.id !== id && isExecution(node.label, check.excluded) && reachable(id, node.id, new Set()),
      ))
    }
    if (check.kind === 'optional') {
      if (document.diagramType === 'sequence') {
        const matching = orderedMessages.filter(({ label }) => sameAction(label ?? '', check.action))
        if (!matching.length) return true
        return matching.some((edge) => !messageGuards(edge).some(({ operator, guard }) =>
          (operator === 'opt' || operator === 'alt' && /选择|自愿|主动|请求|optional/iu.test(guard)) &&
          (!check.condition || includesCondition(guard, check.condition)),
        ))
      }
      const actions = actionNodes(check.action)
      if (!actions.length) return true
      const blocked = new Set(actions.map(({ id }) => id))
      const decisions = drawable.filter(({ kind }) => ['decision', 'flowDiamond'].includes(kind))
      const controlled = new Set<string>()
      for (const { id } of decisions) {
        const outgoing = flows.filter(({ source }) => source === id)
        const branches = check.condition
          ? outgoing.filter(({ label, guard }) => includesCondition(guard ?? label ?? '', check.condition!))
          : outgoing
        const applicable = new Set<string>()
        for (const branch of branches) {
          if (branch.guard && optionalWording.test(branch.guard)) {
            if (outgoing.some((alternative) => alternative !== branch &&
              [...ends].some((end) => reachable(alternative.target, end, blocked))))
              for (const action of actions) if (reachable(branch.target, action.id, new Set([id]))) applicable.add(action.id)
          }
          for (const choice of decisions) {
            if (choice.id === id || !reachable(branch.target, choice.id, blocked)) continue
            const options = flows.filter(({ source }) => source === choice.id)
            if (options.some(({ target }) => [...ends].some((end) => reachable(target, end, blocked))))
              for (const action of actions) if (options.some(({ target }) => reachable(target, action.id, new Set([id, choice.id]))))
                applicable.add(action.id)
          }
        }
        if (!check.condition && outgoing.some(({ target }) => [...ends].some((end) => reachable(target, end, blocked))))
          for (const action of actions) if (outgoing.some(({ target }) => reachable(target, action.id, new Set([id]))))
            applicable.add(action.id)
        for (const id of applicable) controlled.add(id)
      }
      return actions.some(({ id }) => !controlled.has(id))
    }
    if (check.kind === 'sequence' && document.diagramType === 'sequence') {
      let previous = -1
      for (const step of check.steps) {
        const next = orderedMessages.findIndex((edge, index) => index > previous && sameAction(edge.label ?? '', step))
        if (next < 0) return true
        previous = next
      }
      return false
    }
    if (check.kind === 'branch' && document.diagramType === 'sequence')
      return !orderedMessages.some((edge) => sameAction(edge.label ?? '', check.target) &&
        messageGuards(edge).some(({ guard }) => includesCondition(guard, check.condition)))
    if (check.kind === 'node') return !idsOf(check.label).length
    if (check.kind === 'sequence') {
      const steps = check.steps.map(idsOf)
      let previous = steps[0]
      for (let i = 1; i < steps.length; i++) {
        const otherSteps = new Set(steps.flatMap((ids, j) => (j === i - 1 || j === i ? [] : ids)))
        previous = steps[i].filter((id) => previous.some((prior) => reachable(prior, id, otherSteps)))
      }
      return (
        !previous.length ||
        steps
          .slice(1, -1)
          .some((middle) =>
            steps[0].some((first) =>
              previous.some(
                (last) =>
                  first !== last &&
                  !middle.includes(first) &&
                  !middle.includes(last) &&
                  reachable(first, last, new Set(middle)),
              ),
            ),
          )
      )
    }
    if (check.kind === 'loop') {
      const namedEntries = idsOf(check.entry)
      const entries =
        check.boundary && !namedEntries.length
          ? drawable
              .filter(
                ({ kind, label }) => ['flowDiamond', 'decision'].includes(kind) && predicate(label) === predicate(check.entry),
              )
              .map(({ id }) => id)
          : namedEntries
      const bodies = idsOf(check.through)
      const boundary = check.boundary ? idsOf(check.boundary) : []
      if (
        entries.length !== 1 ||
        bodies.length !== 1 ||
        entries[0] === bodies[0] ||
        (check.boundary && boundary.length !== 1)
      )
        return true
      const [entry] = entries,
        [body] = bodies
      const blocked = new Set(boundary)
      if (!reachable(entry, body, blocked) || !reachable(body, entry, blocked)) return true
      if (!check.boundary) return false
      const outgoing = (id: string) => flows.filter(({ source }) => source === id)
      const next = outgoing(entry)
      const decision =
        ['flowDiamond', 'decision'].includes(nodes.get(entry)?.kind ?? '')
          ? entry
          : next.length === 1 && ['flowDiamond', 'decision'].includes(nodes.get(next[0].target)?.kind ?? '')
            ? next[0].target
            : undefined
      if (!decision) return true
      const branches = outgoing(decision)
      const rejected = branches.filter(({ label, guard }) =>
        /^(?:否(?:$|[\s，,、：:]|继续)|不(?:匹配|符合)|未匹配)/u.test((guard ?? label ?? '').trim()),
      )
      const inner = new Set([entry, decision, ...boundary])
      if (
        rejected.length !== 1 ||
        !branches.some((edge) => edge !== rejected[0] && reachable(edge.target, body, inner))
      )
        return true
      return !drawable.some(
        ({ id, kind }) =>
          id !== decision &&
          ['flowDiamond', 'decision'].includes(kind) &&
          reachable(body, id, inner) &&
          reachable(rejected[0].target, id, inner) &&
          flows.some(({ source, target }) => source === id && reachable(target, entry, blocked)) &&
          flows.some(
            ({ source, target }) =>
              source === id && reachable(target, boundary[0], new Set([entry, decision, id])),
          ),
      )
    }
    const decisions = drawable.filter(
      ({ id, kind }) =>
        ['decision', 'flowDiamond'].includes(kind) && (!check.decision || matches(id, normalizeLabel(check.decision))),
    )
    if (check.decision && decisions.length !== 1) return true
    const ids = new Set(decisions.map(({ id }) => id))
    const outgoing = flows.filter(
      ({ source, guard, label }) =>
        ids.has(source) && includesCondition(guard ?? label ?? '', check.condition),
    )
    return check.decision ? outgoing.length !== 1 || !matchesDestination(outgoing[0].target, normalizeLabel(check.target)) :
      !outgoing.some(({ target }) => matchesDestination(target, normalizeLabel(check.target)))
  })
}
