import { ACTIVITY_LIMITS, type ActivitySpec } from '../src/generation/activity-spec'
import { DraftValidationError, own } from '../src/generation/ai-diagnostic'
import { attributeSource, reconcileAttributeDraft } from '../src/generation/chen-attribute-source'
import { readCourseworkRequirements } from '../src/generation/coursework-coverage'
import type { SequenceSpec } from '../src/generation/sequence-spec'
import type { validateErDraft } from '../src/generation/er-draft'
import { validateSpec } from '../src/generation/spec'

type UseCase = ReturnType<typeof validateSpec>
type Er = ReturnType<typeof validateErDraft>

const roleVerb = /^(查询|搜索|检索|查看|添加|新增|创建|编辑|修改|更新|删除|移除)/u
const mandatory = /必经|必填|必选|必须|每次|始终|一定|always|required|every time/iu
const normalized = (value: string) => value.normalize('NFKC').replace(/\s+/gu, '').toLowerCase()
const escapePattern = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export function sourceUseCase(spec: UseCase, sources: string[]): UseCase {
  const clauses = sources.flatMap((source) => source.split(/[。；;\r\n]/u).map(normalized))
  const names = new Map(spec.usecases.map(({ id, name }) => [id, normalized(name)]))
  const direct = new Map<string, string[]>()
  const independent = new Map<string, Set<string>>()
  for (const { kind, source, target } of spec.relations) {
    if (kind === 'association') direct.set(target, [...(direct.get(target) ?? []), source])
    if (kind === 'include' && /^(?:管理|维护)/u.test(names.get(source) ?? '')) {
      const [verb] = roleVerb.exec(names.get(target) ?? '') ?? []
      if (verb) {
        const verbs = independent.get(source) ?? new Set<string>()
        verbs.add(
          verb
            .replace(/^(?:查询|搜索|检索|查看)$/u, '查')
            .replace(/^(?:编辑|修改|更新)$/u, '改')
            .replace(/^(?:添加|新增|创建)$/u, '增')
            .replace(/^(?:删除|移除)$/u, '删'),
        )
        independent.set(source, verbs)
      }
    }
  }
  const relations: UseCase['relations'] = []
  for (const edge of spec.relations) {
    const { kind, source, target } = edge
    if (kind !== 'include') {
      relations.push(edge)
      continue
    }
    const base = names.get(source)!
    const child = names.get(target)!
    const relevant = clauses.filter((clause) => clause.includes(base) && clause.includes(child))
    const optional = new RegExp(
      `(?:可选(?:择)?|可以?|按需|自愿|选择性地)[「“]?${escapePattern(child)}|[「“]?${escapePattern(child)}[」”]?(?:为可选|可选)`,
      'u',
    )
    if (
      relevant.some((clause) => optional.test(clause)) &&
      !relevant.some((clause) => mandatory.test(clause))
    ) {
      relations.push({ kind: 'extend', source: target, target: source })
    } else if (
      (independent.get(source)?.size ?? 0) >= 2 &&
      roleVerb.test(child) &&
      direct.has(source) &&
      !relevant.some((clause) => mandatory.test(clause))
    ) {
      for (const actor of direct.get(source)!) relations.push({ kind: 'association', source: actor, target })
    } else {
      relations.push(edge)
    }
  }
  const unique = new Map(
    relations.map((edge) => [JSON.stringify([edge.kind, edge.source, edge.target]), edge]),
  )
  try {
    return validateSpec({ ...spec, relations: [...unique.values()] })
  } catch {
    return spec
  }
}

export function splitActivityDecisions(input: Record<string, unknown>) {
  if (!Array.isArray(input.steps)) return input
  const ids = new Set(input.steps.map((step: unknown) => own(step, 'id')))
  const steps = input.steps.flatMap((step: unknown) => {
    const branches = own(step, 'branches')
    const originalId = own(step, 'id')
    if (
      own(step, 'kind') !== 'decision' ||
      typeof originalId !== 'string' ||
      !Array.isArray(branches) ||
      branches.length <= 2 ||
      branches.length > ACTIVITY_LIMITS.steps ||
      !branches.every(
        (branch: unknown) =>
          typeof own(branch, 'guard') === 'string' && typeof own(branch, 'target') === 'string',
      )
    )
      return [step]
    const chainIds = [originalId]
    for (let i = 1; i < branches.length - 1; i++) {
      let id = `${originalId.slice(0, 48)}_case_${i + 1}`
      while (ids.has(id)) id += '_'
      if (id.length > 64) return [step]
      chainIds.push(id)
      ids.add(id)
    }
    return chainIds.map((id, index) => ({
      ...(step as Record<string, unknown>),
      id,
      label: index ? '其他条件？' : own(step, 'label'),
      branches: [
        branches[index],
        chainIds[index + 1] ? { guard: '其他情况', target: chainIds[index + 1] } : branches[index + 1],
      ],
    }))
  })
  return steps.length > ACTIVITY_LIMITS.steps ? input : { ...input, steps }
}

export function sourceActivity(spec: ActivitySpec, prompt: string, sources: string[]): ActivitySpec {
  const [title] = prompt.split(/[。；\r\n]/u, 1)
  const text = sources.join('\n')
  let scoped = spec
  if (
    scoped.mode === 'lanes' &&
    scoped.roles.length === 1 &&
    /流程图/u.test(title) &&
    !/泳道|lanes|swimlane/iu.test(prompt)
  ) {
    scoped = {
      ...scoped,
      mode: 'plain',
      roles: [],
      steps: scoped.steps.map(({ roleId: _, ...step }) => step),
    }
  }
  if (
    /已有(?:的)?账[号户].{0,6}(?:可(?:以)?|直接).{0,3}登[录陆]|已有账号可登录/u.test(text) &&
    scoped.steps.length < ACTIVITY_LIMITS.steps
  ) {
    const [first] = scoped.steps
    const logins = scoped.steps.filter(
      (step) => step.kind === 'action' && /进入登录(?:界面|页面)|打开登录(?:界面|页面)/u.test(step.label),
    )
    if (first.kind === 'action' && /进入注册|打开注册/u.test(first.label) && logins.length === 1) {
      let id = 'existing_account'
      while (scoped.steps.some((step) => step.id === id)) id += '_'
      scoped = {
        ...scoped,
        steps: [
          {
            id,
            kind: 'decision',
            label: '已有账号？',
            roleId: first.roleId,
            branches: [
              { guard: '已有账号', target: logins[0].id },
              { guard: '没有账号', target: first.id },
            ],
          },
          ...scoped.steps,
        ],
      }
    }
  }
  const declaredLanes =
    /(?:^|[。；;\n])\s*(?:画|设置?|使用)?\s*((?:[\p{L}\p{N}_]{1,14}、){1,4}[\p{L}\p{N}_]{1,14}?)(?:共)?[二两三四五2-5]条泳道/u.exec(
      prompt,
    )?.[1]
  const lanes = new Set(scoped.roles.map(({ name }) => normalized(name)))
  const missing = declaredLanes?.split('、').filter((name) => !lanes.has(normalized(name))) ?? []
  if (missing.length)
    throw new DraftValidationError([
      {
        code: 'activity.required-lane',
        path: ['roles'],
        message: `请保留题面要求的泳道「${missing.join('、')}」，并将已确认属于该角色的动作接入流程。`,
      },
    ])
  const used = new Set(scoped.steps.map((step) => step.roleId))
  const empty = scoped.mode === 'lanes' ? scoped.roles.filter(({ id }) => !used.has(id)) : []
  if (empty.length)
    throw new DraftValidationError([
      {
        code: 'activity.empty-lane',
        path: ['roles'],
        message: `泳道「${empty.map(({ name }) => name).join('、')}」没有业务动作。按材料归位已有动作，或补上明确属于该角色且连入主流程的步骤。材料未给出动作时请说明缺少什么，避免编造。`,
      },
    ])
  return scoped
}

export function sourceEntityAttributes(spec: Er, prompt: string, sources: string[]): Er {
  if (
    spec.notation !== 'chen' ||
    spec.scope === 'system' ||
    !/属性图/u.test(prompt) ||
    spec.entities.length !== 1 ||
    spec.relationships.length
  )
    return spec
  // When the request identifies one center and enumerates its fields, the list wins over a conflicting caption.
  const explicit =
    /(?:中心矩形|主体)(?:仅|只)?(?:写|为|是)(?:实体)?[「“]([^」”]+)[」”][^。\n]{0,35}?字段[：:]\s*([^。；\n]+)/u.exec(
      prompt,
    )
  const task = explicit
    ? `${explicit[1]}的字段包括${explicit[2]}。${[...prompt.matchAll(/字段\s*([\p{L}\p{N}_]+)\s*(?:是|为)主键/gu)].map(([, key]) => `${explicit[1]}主键为${key}`).join('。')}`
    : prompt
  const { groups } = attributeSource(task, sources, task + '\n' + prompt)
  if (groups.length !== 1 || !groups[0].fields.length) return spec
  const [group] = groups
  const [entity] = spec.entities
  if (!explicit && normalized(entity.name) !== normalized(group.owner)) return spec
  const scoped = {
    ...spec,
    entities: [
      {
        ...entity,
        name: group.owner,
        attributes: explicit
          ? entity.attributes.filter((attribute) =>
              group.fields.some((field) =>
                [field.name, ...field.aliases].some(
                  (name) => normalized(name) === normalized(attribute.name),
                ),
              ),
            )
          : entity.attributes,
      },
    ],
  }
  return reconcileAttributeDraft(scoped, groups)
}

export function assertSequenceEndpoints(spec: SequenceSpec, sources: string[]) {
  // Explicit message directions are checkable without guessing internal architecture from a label.
  const messages = spec.steps.flatMap((step) =>
    step.type === 'message' ? [step] : step.operands.flatMap(({ messages }) => messages),
  )
  const names = new Map(spec.lifelines.map(({ id, name }) => [id, normalized(name)]))
  for (const text of sources) {
    for (const line of text.split(/[。；;\r\n]/u)) {
      const row =
        /^\s*[「“]([^」”]+)[」”]\s*(?:→|->|向)\s*[「“]([^」”]+)[」”]\s*[：:]\s*[「“]([^」”]+)[」”]\s*$/u.exec(
          line,
        )
      if (!row) continue
      const [, from, to, label] = row
      if (
        !messages.some(
          (msg) =>
            names.get(msg.source) === normalized(from) &&
            names.get(msg.target) === normalized(to) &&
            normalized(msg.label) === normalized(label),
        )
      )
        throw new DraftValidationError([
          {
            code: 'sequence.source-message',
            path: ['steps'],
            message: `请保留题面明确的消息「${from} → ${to}：${label}」。核对发送者、接收者和消息名。`.slice(
              0,
              240,
            ),
          },
        ])
    }
  }
}

const numberWording =
  /一对一|一对多|多对一|多对多|唯一|(?:每[个名笔份条次]|只[有能]|至多|至少|可以有|可有|多个|多条|任意多)|(?:exactly|each|at most|at least|one-to-|many-to-|multiple|zero or|one or|single)|\b[01]\.\.[1*]/iu

export function sourceErCardinalities(spec: Er, sources: string[]): Er {
  const truth = sources.map(normalized)
  const explicit = readCourseworkRequirements('er', sources).filter((rule) => rule.kind === 'cardinality')
  let removed = false
  const entities = new Map(spec.entities.map(({ id, name }) => [id, normalized(name)]))
  const relationships = spec.relationships.map((link) => {
    const names = link.participants.map(({ entity }) => entities.get(entity)!)
    return {
      ...link,
      participants: link.participants.map(({ cardinality, cardinalityEvidence, ...remaining }) => {
        const citation = normalized(cardinalityEvidence ?? '')
        const stated = explicit.some(
          (rule) =>
            normalized(rule.relationship) === normalized(link.name) &&
            normalized(rule.entity) === entities.get(remaining.entity) &&
            rule.value === cardinality,
        )
        const supported =
          stated ||
          (citation &&
            truth.some((text) => text.includes(citation)) &&
            names.every((name) => citation.includes(name)) &&
            numberWording.test(cardinalityEvidence!))
        if (!supported && cardinality) removed = true
        return supported ? { ...remaining, cardinality } : remaining
      }),
    }
  })
  const assumptions = removed
    ? spec.assumptions.filter(
        (note) =>
          !(
            /基数|多重性|cardinalit/iu.test(note) &&
            /未明确|不明确|未说明|未提供|待定|暂按|按多对多|unknown|unclear|not specified/iu.test(note)
          ),
      )
    : spec.assumptions
  return { ...spec, relationships, assumptions }
}

function sourcedOverviewFields(spec: Er, sources: string[]): Er {
  if (spec.scope !== 'system') return spec
  const clauses = sources.flatMap((source) => source.split(/[。；;\r\n]/u)).map(normalized)
  const fields = (owner: Er['entities'][number] | Er['relationships'][number]) => owner.attributes.flatMap((field) => {
    const name = normalized(field.name)
    const sourceName = escapePattern(name)
    const label = new RegExp(/^[a-z0-9_]+$/u.test(name)
      ? '(?<![a-z0-9_])' + sourceName + '(?![a-z0-9_])'
      : sourceName, 'u')
    const evidence = clauses.filter((text) => label.test(text) &&
      (spec.notation !== 'chen' || text.includes(normalized(owner.name))))
    if (!evidence.length) return []
    const near = (term: string) => evidence.some((text) =>
      new RegExp('(?:' + term + ')[为是:：=]?[「“\x60]?' + label.source +
        '|' + label.source + '[」”\x60]?(?:为|是|[:：=])?(?:' + term + ')', 'iu').test(text),
    )
    const pk = (field.key === 'pk' || field.key === 'pk-fk') && near('主键|primarykey|pk')
    const fk = (field.key === 'fk' || field.key === 'pk-fk') && near('外键|foreignkey|fk|引用|关联|指向')
    const dataType = field.dataType && evidence.some((text) => text.includes(normalized(field.dataType!)))
      ? field.dataType
      : undefined
    return [{ name: field.name, dataType, key: pk && fk ? 'pk-fk' as const : pk ? 'pk' as const : fk ? 'fk' as const : 'none' as const }]
  })
  return {
    ...spec,
    entities: spec.entities.map((item) => ({ ...item, attributes: fields(item) })),
    relationships: spec.relationships.map((item) => ({ ...item, attributes: fields(item) })),
  }
}

export function erOverviewAttributeMode(prompt: string) {
  const omit = /(?:不(?:要|用|必)?|无需)(?:在总图)?(?:画|绘制|显示|展示|列出|标注)?(?:任何|各实体的?|所有|全部|实体|主体|字段和)*\s*(?:属性|字段)|(?:隐藏|省略|去掉)(?:所有|全部|实体|主体)*\s*(?:属性|字段)|(?:只|仅)(?:画|保留|显示)(?:实体与联系|实体和联系|实体、联系|实体及关系)/u
  const show = /(?:属性|字段)(?:要|需|必须)?(?:全部|全都|都)?(?:显示|展示|画出)|(?:带属性的?|含属性的?)(?:总体|系统|总|E-?R)|(?:画出|显示|展示|列出|标注|保留)(?:全部|所有|各|每个|实体|主体|每类|的)*\s*(?:属性|字段)|(?:每个|所有|各个)(?:实体|主体)(?:都|均)?(?:要|需|应|必须)?(?:画|标|有|带|显示|展示)?(?:其|自己的)?(?:属性|字段)/iu
  for (const clause of prompt.split(/[。；;，,\r\n]/u).reverse()) {
    if (omit.test(clause)) return 'omit'
    if (show.test(clause)) return 'show'
  }
  return 'auto'
}

export function sourceErOverviewFields(spec: Er, prompt: string, sources: string[]) {
  const sourced = sourcedOverviewFields(spec, sources)
  if (spec.scope !== 'system' || spec.notation !== 'chen')
    return { spec: sourced, missing: [] as string[], omitted: false }
  const omit = () => ({
    ...sourced,
    entities: sourced.entities.map((item) => ({ ...item, attributes: [] })),
    relationships: sourced.relationships.map((item) => ({ ...item, attributes: [] })),
  })
  const mode = erOverviewAttributeMode(prompt)
  if (mode === 'omit') return { spec: omit(), missing: [], omitted: true }

  // Recover complete owner lists from the material even when a first draft left them out.
  const groups = sources.flatMap((text) => attributeSource(text, sources, prompt).groups)
  const declarations = readCourseworkRequirements('er', sources).filter((item) => item.kind === 'attribute')
  const owners = [...spec.entities, ...spec.relationships].map(({ name }) => normalized(name))
  const clauses = sources.flatMap((source) => source.split(/[。；;\r\n]/u))
  const attributes = (item: Er['entities'][number] | Er['relationships'][number], kind: 'entity' | 'relationship') => {
    const owner = normalized(item.name)
    const matches = groups.filter(({ owner: name }) =>
      normalized(name) === owner ||
      (kind === 'relationship' && !owners.includes(normalized(name)) &&
        [owner + '联系', owner + '关系'].includes(normalized(name))),
    )
    const fields = new Map<string, Er['entities'][number]['attributes'][number]>()
    for (const field of item.attributes)
      if (normalized(field.name) !== owner) fields.set(normalized(field.name), field)
    const ownerPrefix = '^\\s*[「“]?' + escapePattern(item.name) + '[」”]?(?:实体|联系|关系|数据表)?的?'
    const list = new RegExp(ownerPrefix + '(?:属性|字段)\\s*(?:包括|包含|有|为|是|[:：])\\s*[:：]?\\s*(.+)$', 'u')
    const primary = new RegExp(ownerPrefix + '(?:主键|PK)\\s*(?:为|是|[:：])?\\s*[「“\x60]?([\\p{L}\\p{N}_]{1,32})[」”\x60]?(?:$|[，,])', 'iu')
    if (owners.filter((name) => name === owner).length === 1) {
      for (const clause of clauses) {
        const name = primary.exec(clause.trim())?.[1]
        if (name) fields.set(normalized(name), { ...fields.get(normalized(name)), name, key: 'pk' })
        const contents = list.exec(clause)?.[1]
        if (!contents) continue
        for (const raw of contents.split(/[、，,]|以及/u)) {
          const label = raw.trim().replace(/^[「“]|[」”]$/gu, '')
          const field = /^([\p{L}\p{N}_]{1,32}?)(?:(为主键|是主键|[（(]主键[）)]))?$/u.exec(label)
          if (!field || /^(?:请|需要|参考|对应|字段见|表\d)|(?:省略|不要|不展示)/u.test(field[1])) continue
          const name = normalized(field[1])
          const previous = fields.get(name)
          if (!previous || field[2])
            fields.set(name, { ...previous, name: field[1], ...(field[2] ? { key: 'pk' as const } : {}) })
        }
      }
    }
    for (const group of matches) {
      for (const field of group.fields) {
        const aliases = [field.name, ...field.aliases].map(normalized)
        const previous = aliases.map((name) => fields.get(name)).find(Boolean)
        for (const name of aliases) fields.delete(name)
        const primary = group.primary.some((name) => aliases.includes(normalized(name)))
        const key = primary ? (previous?.key === 'fk' || previous?.key === 'pk-fk' ? 'pk-fk' : 'pk') : previous?.key
        fields.set(normalized(field.name), { ...previous, name: field.name, key })
      }
    }
    for (const rule of declarations)
      if (rule.ownerKind === kind && normalized(rule.owner) === owner && !fields.has(normalized(rule.name)))
        fields.set(normalized(rule.name), { name: rule.name })
    return [...fields.values()]
  }
  const entities = sourced.entities.map((item) => ({ ...item, attributes: attributes(item, 'entity') }))
  const relationships = sourced.relationships.map((item) => ({ ...item, attributes: attributes(item, 'relationship') }))
  const missing = entities.filter((item) => !item.attributes.length).map(({ name }) => name)
  const fields = [...entities, ...relationships].reduce((count, item) => count + item.attributes.length, 0)
  if (missing.length || (mode === 'auto' && (entities.length > 6 || fields > 20)))
    return { spec: omit(), missing: mode === 'show' ? missing : [], omitted: true }
  return { spec: { ...sourced, entities, relationships }, missing: [], omitted: false }
}

export function assertErOverview(spec: Er, sources: string[] = []) {
  if (spec.scope !== 'system' || spec.entities.length <= 1) return
  const connected = new Set(
    spec.relationships
      .filter(({ participants }) => new Set(participants.map(({ entity }) => entity)).size > 1)
      .flatMap(({ participants }) => participants.map(({ entity }) => entity)),
  )
  const clauses = sources.flatMap((text) => text.split(/[。；;\n]/u).map(normalized))
  const isolated = spec.entities.filter(({ id, name }) =>
    !connected.has(id) && !(spec.notation === 'crow' && clauses.some((clause) =>
      new RegExp('^[-#]*(?:\\d+[.、])?[「“]?' + escapePattern(normalized(name).replace(/表$/u, '')) +
        '表?[」”]?(?:作为|为|是)?(?:独立(?:数据)?表|[：:][^。]{0,90}(?:保留独立表|不画联系|没有(?:证实|明确|可确认)的关联))', 'u').test(clause),
    )),
  )
  if (isolated.length)
    throw new DraftValidationError([
      {
        code: 'er.isolated-entity',
        path: ['relationships'],
        message: `总图中的「${isolated
          .map(({ name }) => name)
          .join('、')
          .slice(
            0,
            145,
          )}」未连到其他实体。优先用资料中记录实体的外键或关系补齐。无法确定端点时请指出缺少的联系依据，避免编造。`,
      },
    ])
}
