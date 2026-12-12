
import { CLASS_LIMITS, type ClassSpec } from './class-spec'

type ClassRelation = ClassSpec['relations'][number]
const normal = (text: string) => text.normalize('NFKC').replace(/[\s「」“”]/gu, '').toLowerCase()
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
const genericLabels: Partial<Record<ClassRelation['kind'], RegExp>> = {
  association: /^(?:关联|association)$/iu,
  dependency: /^(?:依赖|dependency)$/iu,
  generalization: /^(?:泛化|继承|generalization)$/iu,
  realization: /^(?:实现|实现接口|realization)$/iu,
  aggregation: /^(?:聚合|aggregation)$/iu,
  composition: /^(?:组合|composition)$/iu,
}

export function deduplicateClassDraft(spec: ClassSpec): ClassSpec {
  const unique = <T>(items: T[], id: (item: T) => string) => {
    const seen = new Set<string>()
    return items.filter((item) => {
      const key = id(item)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }
  const key = (value?: string) => value?.trim() ?? ''
  return {
    ...spec,
    classifiers: spec.classifiers.map((node) => ({
      ...node,
      attributes: unique(node.attributes, (m) => JSON.stringify([key(m.name), key(m.type), m.visibility, !!m.static])),
      operations: unique(node.operations, (m) =>
        JSON.stringify([key(m.name), key(m.parameters), key(m.type), m.visibility, !!m.static, !!m.abstract]),
      ),
    })),
    relations: unique(spec.relations, (r) => {
      const ends = (['source', 'target'] as const).map((end) => JSON.stringify([
        r[end], key(r[`${end}Role`]), r[`${end}Multiplicity`] ?? '',
        r.navigability === end || r.navigability === 'both', r.wholeEnd === end,
      ]))
      if (['association', 'aggregation', 'composition'].includes(r.kind)) ends.sort()
      return JSON.stringify([r.kind, ends, key(r.label)])
    }),
  }
}

export function sourceClassDraft(spec: ClassSpec, prompt: string, sources: string[]): ClassSpec {
  const names = new Map<string, string>()
  for (const { name, id } of spec.classifiers) {
    const term = normal(name)
    // Same short name in two namespaces is ambiguous evidence.
    names.set(term, names.has(term) ? '' : id)
  }
  const classes = [...names.keys()].sort((a, b) => b.length - a.length).map(escape).join('|')
  const relationKind = new RegExp('^(' + classes + ')(实现|继承)(' + classes + ')$', 'u')
  const one = new RegExp('^每(?:个|名|位|份|笔|条|项|张|次|本)?(' + classes +
    ')(只允许|最多|至少|可选|可有|可以|可|只能|仅|只|必须|恰好)?' +
    '(?:包含|拥有|对应|关联到?|持有|属于|归属|创建|发布|产生|选择|引用|有)?' +
    '(零或一|0或1|唯一|一个|一条|一名|一笔|一份|一项|一张|1个|1条|1名|多(?:个|条|名|笔|份|项|张|次)|[0-9]+(?:\\.\\.(?:[0-9]+|\\*))?)(?:个|条|名|笔|份|项|张)?(' + classes + ')$', 'u')
  const assoc = (r: ClassRelation) => ['association', 'aggregation', 'composition'].includes(r.kind)
  const endFacts = new Map<string, Set<string>>()
  const hierarchies = new Map<string, Set<ClassRelation['kind']>>()
  for (const sentence of sources.flatMap((text) => text.split(/[。；;，,\r\n]/u))) {
    const line = normal(sentence)
    const hierarchy = relationKind.exec(line)
    if (hierarchy && names.get(hierarchy[1]) && names.get(hierarchy[3])) {
      const key = JSON.stringify([names.get(hierarchy[1]), names.get(hierarchy[3])])
      const kinds = hierarchies.get(key) ?? new Set()
      kinds.add(hierarchy[2] === '实现' ? 'realization' : 'generalization')
      hierarchies.set(key, kinds)
      continue
    }
    const m = one.exec(line)
    if (!m) continue
    const [, per, mode, count, counted] = m
    const from = names.get(per), to = names.get(counted)
    if (!from || !to || from === to) continue
    const minimum = mode === '至少'
    const maximum = mode === '最多' || mode === '只允许'
    const optional = !!mode && /^(?:可|可选|可有|可以)$/u.test(mode)
    const unit = /^(?:唯一|一[个条名笔份项张]|1[个条名])$/u.test(count)
    const multi = /^多/u.test(count)
    const exact = unit ? '1' : count
    const value = /^(?:零|0)或[一1]$/u.test(count) ? '0..1' :
      multi ? optional ? '0..*' : undefined :
      minimum && /^\d+$/u.test(exact) ? exact + '..*' :
      (maximum || optional) && /^\d+$/u.test(exact) ? '0..' + exact : exact
    if (!value) continue
    const key = JSON.stringify([from, to])
    const prior = endFacts.get(key) ?? new Set()
    prior.add(value)
    endFacts.set(key, prior)
  }
  const explicitDetail = /(?:详细|实现|代码|所有|完整|每个).{0,12}(?:属性|方法|成员|签名)|getter|setter|增删改查/iu.test(prompt)
  const overview = /总体|全局|概览|领域(?:模型|类图)/u.test(prompt) && !explicitDetail
  const relations = spec.relations.map((r) => {
    const forward = endFacts.get(JSON.stringify([r.source, r.target]))
    const backward = endFacts.get(JSON.stringify([r.target, r.source]))
    const unique = assoc(r) && spec.relations.filter((other) => assoc(other) &&
      (other.source === r.source && other.target === r.target ||
        other.source === r.target && other.target === r.source)).length === 1
    const [targetMultiplicity] = forward ?? []
    const [sourceMultiplicity] = backward ?? []
    return {
      ...r,
      sourceMultiplicity: unique && backward?.size === 1 && !(r.kind === 'composition' && r.wholeEnd === 'source' &&
        sourceMultiplicity !== '0..1' && sourceMultiplicity !== '1' && sourceMultiplicity !== '0') ? sourceMultiplicity : r.sourceMultiplicity,
      targetMultiplicity: unique && forward?.size === 1 && !(r.kind === 'composition' && r.wholeEnd === 'target' &&
        targetMultiplicity !== '0..1' && targetMultiplicity !== '1' && targetMultiplicity !== '0') ? targetMultiplicity : r.targetMultiplicity,
      label: r.label && genericLabels[r.kind]?.test(r.label) ? undefined : r.label,
    }
  })
  for (const [pair, kinds] of hierarchies) {
    if (kinds.size !== 1) continue
    const [source, target] = JSON.parse(pair) as [string, string]
    const [kind] = kinds
    const from = spec.classifiers.find(({ id }) => id === source), to = spec.classifiers.find(({ id }) => id === target)
    if (!from || !to || from === to || (kind === 'realization' ? from.kind !== 'class' || to.kind !== 'interface' : from.kind !== to.kind))
      continue
    if (relations.some((r) => r.source === source && r.target === target && r.kind === kind)) continue
    // Only upgrade an unnamed relation; named relations may express a separate fact.
    const fallback = relations.findIndex((r) =>
      r.source === source && r.target === target && !r.label && !r.sourceRole && !r.targetRole &&
      !r.sourceMultiplicity && !r.targetMultiplicity && !r.navigability && (r.kind === 'dependency' || r.kind === 'association'))
    if (fallback >= 0) relations.splice(fallback, 1, { source, target, kind, sourceMultiplicity: undefined,
      targetMultiplicity: undefined, label: undefined })
    else if (relations.length < CLASS_LIMITS.relations) relations.push({ source, target, kind, sourceMultiplicity: undefined,
      targetMultiplicity: undefined, label: undefined })
  }
  const accessor = (node: ClassSpec['classifiers'][number], name: string) =>
    node.attributes.some((field) => ['get', 'set', 'is'].some((prefix) => normal(name) === prefix + normal(field.name)))
  return deduplicateClassDraft({
    ...spec,
    classifiers: spec.classifiers.map((node) => !overview ? node : {
      ...node,
      operations: node.operations.filter(({ name }) => {
        if (!accessor(node, name)) return true
        const quoted = sources.some((text) => new RegExp(
          '(?<![\\p{L}\\p{N}_])' + escape(name) + '(?![\\p{L}\\p{N}_])', 'iu',
        ).test(text))
        return quoted
      }),
    }),
    relations,
  })
}
