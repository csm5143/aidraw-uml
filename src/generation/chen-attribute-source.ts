import { z } from 'zod'
import type { Diagram } from '../core/model'
import type { validateErDraft } from './er-draft'

const label = z.string().trim().min(1).max(100)
export const attributeGroupSchema = z.object({
  kind: z.literal('attributes'),
  owner: label,
  evidence: z.string().min(1).max(500),
  fields: z.array(z.object({ name: label, aliases: z.array(label).max(12) })).max(40),
  primary: z.array(label).max(80),
  expanded: z.array(label).max(40),
  dictionary: z.boolean().optional(),
})
type Group = z.infer<typeof attributeGroupSchema>
type Spec = ReturnType<typeof validateErDraft>
type Owner = { name: string; terms: string[]; evidence: string }
type Row = { codes: string[]; meaning: string; primary: boolean }
type FieldTable = { ref: string; title: string; rows: Row[]; documentCollection: boolean }
const normal = (s: string) => s.normalize('NFKC').trim().toLowerCase()
const unquote = (s: string) => s.trim().replace(/^[「“`]|[」”`]$/gu, '')
const reference = /表\s*(\d+(?:[.．-]\d+)*)/gu
const refs = (s: string) => [...s.matchAll(reference)].map((m) => normal(m[1]))

export function attributeOwners(text: string): Owner[] {
  return text.split(/[。；;\n]/u).flatMap((sentence) => {
    const m =
      /^\s*[「“]?([\p{L}\w]{1,36}?)[」”]?(?:的属性包括|的字段包括|实体属性包括|属性包括|字段包括|参考)\s*[：:]?\s*([^，,。；;]+)/u.exec(
        sentence,
      )
    if (!m) return []
    const terms = m[2]
      .split(/、|以及|及|和|与|或/u)
      .map(unquote)
      .filter(Boolean)
    if (
      !terms.length ||
      terms.length > 40 ||
      terms.some((t) => t.length > 50) ||
      sentence.trim().length > 500
    )
      return []
    return [{ name: m[1], terms, evidence: sentence.trim() }]
  })
}

function numberedFigures(prompt: string) {
  return prompt
    .split(/^\s*\d+[.．、)]\s*/mu)
    .slice(1)
    .map((item) => {
      const title = /^[「《“]([^」》”\n]+属性图)[」》”]/u.exec(item)
      if (!title || title[1].length > 80) return
      const requirements = item
        .slice(title[0].length)
        .trim()
        .split(/\n\s*\n/u)[0]
        .trim()
      return { kind: 'er' as const, title: title[1], requirements }
    })
}

export function attributeFigureRequirements(prompt: string, title: string) {
  const matches = numberedFigures(prompt).filter((t) => t?.title === title)
  return matches.length === 1 ? matches[0]?.requirements : undefined
}

export function attributeBriefScope(prompt: string, item: string) {
  const sections = prompt.split(/^\s*\d+[.．、)]\s*/mu)
  return [sections[0], item, ...(sections.at(-1) ?? '').split(/\n\s*\n/u).slice(1)].join('\n')
}

// Keep the user's figure inventory intact. A mixed or incomplete list goes through the ordinary planner.
export function explicitAttributePlan(prompt: string) {
  if (!/Chen|陈氏/iu.test(prompt) || !/实体属性图/u.test(prompt)) return
  const items = numberedFigures(prompt)
  if (!items.length || items.length > 8) return
  const count = /共\s*([一二两三四五六七八\d]+)\s*张/u.exec(prompt)?.[1]
  if (count && (Number(count) || '一二三四五六七八'.indexOf(count.replace('两', '二')) + 1) !== items.length)
    return
  const tasks = []
  for (const item of items) {
    if (!item || item.requirements.length > 1800) return
    const owners = attributeOwners(item.requirements)
    if (!owners.length || new Set(owners.map((o) => o.name)).size !== owners.length) return
    const declared = /分为(.+?)(?:两|二|三|四|五|六|七|八|\d+)组/u.exec(item.requirements)?.[1]
    if (declared && declared.split(/和|与|、|及/u).some((name) => !owners.some((o) => o.name === name)))
      return
    tasks.push(item)
  }
  if (new Set(tasks.map((t) => t.title)).size !== tasks.length) return
  return { action: 'planCollection' as const, title: '实体属性图', facts: '', tasks }
}

// Word attachments from existing conversations store paragraphs (including table cells) one per line.
// Recognize field dictionaries by their headers and stop at the first non-field row.
function fieldTables(text: string): FieldTable[] {
  const lines = text
    .split(/\r?\n/u)
    .map((s) => s.trim())
    .filter(Boolean)
  const result: FieldTable[] = []
  const code = /^[A-Za-z_][\w.-]*(?:\s*[/／]\s*[A-Za-z_][\w.-]*)*$/u
  for (let i = 0; i < lines.length; i++) {
    const caption = /^表\s*(\d+(?:[.．-]\d+)*)\s+(.{1,100})$/u.exec(lines[i])
    if (!caption) continue
    const cells = (s: string) =>
      s
        .replace(/^\||\|$/gu, '')
        .split(/\t|\|/u)
        .map((v) => v.trim())
    const header = /^(?:字段名(?:称)?|字段|数据类型|字段类型|类型|字段含义|字段说明|项目名称|项目名|含义|说明|主键|是否主键|PK|编号|长度|必须)$/iu
    let end = i + 1
    const headers: string[] = []
    while (end < lines.length && cells(lines[end]).every((v) => header.test(v)))
      headers.push(...cells(lines[end++]))
    const name = headers.findIndex((h) => /^字段(?:名(?:称)?)?$/u.test(h))
    const meaning = headers.findIndex((h) => /说明|含义|^项目名/u.test(h))
    const key = headers.findIndex((h) => /主键|^PK$/iu.test(h))
    if (name < 0 || meaning < 0 || headers.length < 2) continue
    const rows: Row[] = []
    let pos = end
    while (pos < lines.length) {
      const values = cells(lines[pos])
      if (values.every((v) => /^:?-{3,}:?$/u.test(v))) {
        pos++
        continue
      }
      const flat = values.length === 1
      const row = flat ? lines.slice(pos, pos + headers.length) : values
      if (row.length !== headers.length || !code.test(row[name]) || row[meaning].length > 100) break
      const codes = row[name].split(/\s*[/／]\s*/u)
      const primary =
        /(?:^|[（(，,：:\s])(?:主键|primary key|PK)(?:字段|[（）()，,：:\s]|$)/iu.test(row[meaning]) ||
        (key >= 0 && /^(?:是|Y|yes|true|1|PK|主键)$/iu.test(row[key]))
      rows.push({ codes, meaning: row[meaning], primary })
      pos += flat ? headers.length : 1
    }
    const documentCollection =
      /集合|collection/iu.test(caption[2]) &&
      !/嵌入|内嵌/u.test(caption[2]) &&
      /CloudBase|MongoDB/iu.test(text)
    if (rows.length) result.push({ ref: normal(caption[1]), title: caption[2], rows, documentCollection })
  }
  return result
}

function tableFor(owner: Owner, tables: FieldTable[], cited: string[]) {
  if (cited.length === 1) {
    const matches = tables.filter((t) => t.ref === cited[0])
    if (matches.length === 1) return matches[0]
  }
  const pool = cited.length ? tables.filter((t) => cited.includes(t.ref)) : tables
  const scored = pool
    .map((table) => {
      const title = table.title
      const parts = Array.from(owner.name.matchAll(/(?=(..))/gu), (m) => m[1])
      const matches = owner.terms.filter(
        (term) => term.length >= 2 && table.rows.some((r) => r.meaning.includes(term)),
      )
      const named = title.includes(owner.name)
      const related = parts.some((p) => title.includes(p)) && matches.length >= 2
      return { table, score: (named ? 30 : related ? 10 : 0) + (named || related ? matches.length : 0) }
    })
    .sort((a, b) => b.score - a.score)
  return scored[0]?.score && scored[0].score !== scored[1]?.score ? scored[0].table : undefined
}

function fieldMatches(term: string, row: Row) {
  const simplified = (s: string) => s.replace(/文档|业务|条目(?=编号)|毫秒(?=时间)/gu, '')
  if (/^(日期范围|起止日期)$/u.test(term))
    return /起止日期|日期范围/u.test(row.meaning) && row.codes.length > 1
  return (
    row.codes.some((c) => normal(c) === normal(term)) ||
    (term.length >= 2 && (row.meaning.includes(term) || simplified(row.meaning).includes(term)))
  )
}

export function attributeSource(item: string, sources: string[], instructions = item) {
  const owners = attributeOwners(item)
  const tables = sources.flatMap(fieldTables)
  const groups: Group[] = []
  const selected = new Set<FieldTable>()
  const respective = refs(/分别(?:对应|参照|参考|见)([^。；\n]+)/u.exec(item)?.[1] ?? '')
  for (const [index, owner] of owners.entries()) {
    const cited = respective.length === owners.length ? [respective[index]] : refs(owner.evidence)
    const table = tableFor(owner, tables, cited)
    if (table) selected.add(table)
    const rows = table?.rows ?? []
    const fields: Group['fields'] = [],
      primary = new Set<string>(),
      expanded: string[] = []
    const add = (name: string, row?: Row, codes = row?.codes ?? []) => {
      if (codes.length > 1) {
        for (const code of codes) add(name + '（' + code + '）', row, [code])
        expanded.push(name)
        return
      }
      const repeatedMeaning = row && rows.some((other) => other !== row && other.meaning === row.meaning)
      if (repeatedMeaning && codes.length === 1 && !name.includes('（')) name += '（' + codes[0] + '）'
      const aliases = row
        ? [
            ...new Set([...(row.codes.length === 1 && !repeatedMeaning ? [row.meaning] : []), ...codes]),
          ].filter((v) => v !== name)
        : []
      if (!fields.some((f) => [f.name, ...f.aliases].includes(name))) fields.push({ name, aliases })
      if ((row?.primary && row.codes.length === 1) || (table?.documentCollection && codes.includes('_id')))
        for (const value of [name, ...aliases]) primary.add(value)
    }
    const dictionary =
      !!table &&
      refs(owner.evidence).length === 1 &&
      /字段(?:对应|见|以)|全部字段|所有字段/u.test(owner.evidence) &&
      !/(?:只|仅)(?:列|画|含).{0,12}字段/u.test(owner.evidence)
    if (dictionary) for (const row of rows) add(row.meaning, row)
    else
      for (const term of owner.terms) {
        const matches = rows.filter((r) => fieldMatches(term, r))
        const suffix = term.slice(-2)
        const related =
          term.length >= 2 && /[\p{Script=Han}]{2}/u.test(suffix)
            ? rows.filter((r) => r.meaning.endsWith(suffix))
            : []
        // Expand an umbrella label only when the dictionary distinguishes several rows.
        // A qualified exact match (e.g. 内容版本) still denotes just its own row.
        if (
          related.length > 1 &&
          !matches.some((r) => r.meaning === term || term.length > 2) &&
          (suffix === term || related.some((r) => r.meaning.includes(term.slice(0, -2))))
        ) {
          related.forEach((r) => add(r.meaning, r))
          expanded.push(term)
        } else if (matches.length === 1) {
          const row = matches[0]
          add(
            term.length <= 2 && row.meaning.startsWith(term) && row.meaning.endsWith('时间')
              ? row.meaning
              : term,
            row,
          )
        } else add(term)
      }
    // Explicit owner-scoped declarations may also occur in text rather than a key column.
    for (const statement of [...sources, instructions].flatMap((s) => s.split(/[。；;\n]/u))) {
      const at = statement.indexOf(owner.name)
      if (at < 0) continue
      const key =
        /^(?:实体|表)?(?:的)?(?:主键|primary key)\s*(?:为|是|[:：=])\s*[「“`]?([^」”`，,。；;\s]+)/iu.exec(
          statement.slice(at + owner.name.length),
        )
      if (key)
        for (const field of fields)
          if ([field.name, ...field.aliases].includes(key[1])) primary.add(field.name)
    }
    if (/(?:不(?:要)?(?:标注?|加|画)|取消|省略)(?:主键(?:的)?下划线|下划线|主键)/u.test(instructions))
      primary.clear()
    const check = attributeGroupSchema.safeParse({
      kind: 'attributes',
      owner: owner.name,
      evidence: owner.evidence,
      fields,
      primary: [...primary],
      expanded,
      dictionary,
    })
    if (check.success) groups.push(check.data)
  }
  return {
    groups,
    tables: [...selected].map(
      (t) =>
        `表${t.ref} ${t.title}\n` +
        t.rows.map((r) => `${r.codes.join(' / ')} | ${r.meaning}${r.primary ? ' | 主键' : ''}`).join('\n'),
    ),
  }
}

const names = (field: Group['fields'][number]) => [field.name, ...field.aliases].map(normal)
const isKey = (key?: string) => key === 'pk' || key === 'pk-fk'
function matchField(group: Group, value: string) {
  const label = normal(value)
  const parts = label
    .split(/[()]/u)
    .map((v) => v.trim())
    .filter(Boolean)
  const matches = group.fields.filter((f) => names(f).some((n) => n === label || parts.includes(n)))
  return matches.length === 1 ? matches[0] : undefined
}
export function reconcileAttributeDraft(spec: Spec, groups: Group[]) {
  if (spec.notation !== 'chen' || !groups.length) return spec
  const entities = spec.entities.map((entity) => {
    const group = groups.find((g) => g.owner === entity.name)
    if (!group) return entity
    const seen = new Set<string>()
    const attributes: typeof entity.attributes = []
    for (const a of entity.attributes) {
      const field = matchField(group, a.name)
      if (field && seen.has(field.name)) continue
      if (
        !field &&
        (group.dictionary ||
          group.expanded.includes(a.name) ||
          groups.some((g) => g !== group && matchField(g, a.name)))
      )
        continue
      if (field) seen.add(field.name)
      const pk = !!field && group.primary.includes(field.name)
      const fk = a.key === 'fk' || a.key === 'pk-fk'
      attributes.push({
        ...a,
        name: field?.name ?? a.name,
        key: pk ? (fk ? 'pk-fk' : 'pk') : fk ? 'fk' : 'none',
      })
    }
    for (const field of group.fields) {
      if (!seen.has(field.name))
        attributes.push({ name: field.name, key: group.primary.includes(field.name) ? 'pk' : 'none' })
    }
    return { ...entity, attributes }
  })
  return { ...spec, entities }
}

// A key comes from a field dictionary or from a declaration about the drawn table.
export function sourceErPrimaryKeys(spec: Spec, sources: string[], instructions = ''): Spec {
  if (/(?:不(?:要)?(?:标注?|加|画)|取消|省略)(?:主键(?:的)?下划线|下划线|主键)/u.test(instructions)) return spec
  const tables = sources.flatMap(fieldTables)
  const lines = sources.flatMap((text) => text.split(/[。；;\n]/u)).map((line) => line.trim())
  const token = '[「“`]?([\\p{L}\\p{N}_]{1,32})[」”`]?'
  const keyTerm = '(?:主键|primary key|pk)'
  const isDeclaration = (line: string) => !/例如|假设|未确认|未说明|通常|猜测|疑似|是否是|[？?]/u.test(line)
  const all = new Set(lines.filter(isDeclaration).flatMap((line) => {
    const common = new RegExp('^(?:本图)?(?:每张表|各表|所有表)的?\\s*' + token +
      '\\s*(?:字段)?\\s*(?:均|都)?\\s*(?:为|是)(?:资料明确给出|原文明示|论文明确给出)?的?' + keyTerm + '(?:$|[，,。])', 'iu').exec(line)
    return common ? [common[1]] : []
  }).map(normal))
  return { ...spec, entities: spec.entities.map((entity) => {
    const owner = normal(entity.name).replace(/(?:数据)?表$/u, '')
    if (spec.entities.filter((item) => normal(item.name).replace(/(?:数据)?表$/u, '') === owner).length !== 1)
      return entity
    const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
    const aliases = [entity.name, owner].map(escape).join('|')
    const prefix = '^[「“]?(?:' + aliases + ')[」”]?(?:实体|数据表|表)?的?\\s*'
    const keyFirst = new RegExp(prefix + keyTerm + '\\s*(?:为|是|[:：=])\\s*' + token + '(?:$|[，,。])', 'iu')
    const fieldFirst = new RegExp(prefix + token + '\\s*(?:字段)?\\s*(?:为|是)' + keyTerm + '(?:$|[，,。])', 'iu')
    const declarations = new Map(lines.filter(isDeclaration).flatMap((line) => {
      const field = (keyFirst.exec(line) ?? fieldFirst.exec(line))?.[1]
      return field ? [[normal(field), field] as const] : []
    }))
    const dictionaryRows = tables
      .filter(({ title }) => normal(title).replace(/(?:数据)?表$/u, '') === owner)
      .flatMap(({ rows }) => rows.filter(({ primary, codes }) => primary && codes.length === 1))
    const seen = new Set<string>()
    const keyByName = (name: string) => dictionaryRows.find(({ codes, meaning }) =>
      [meaning, ...codes].some((value) => normal(value) === normal(name)),
    )
    const attributes = entity.attributes.map((field) => {
      const key = normal(field.name)
      const row = keyByName(field.name)
      if (row) seen.add(normal(row.codes[0]))
      if (!row && !declarations.has(key) && !(spec.notation === 'crow' && all.has(key))) return field
      seen.add(key)
      return { ...field, key: field.key === 'fk' || field.key === 'pk-fk' ? 'pk-fk' as const : 'pk' as const }
    })
    // The explicit per-table dictionary can also restore a lost key field. Global wording
    // only marks an existing field and cannot create a field on an unrelated entity.
    for (const row of dictionaryRows) declarations.set(normal(row.codes[0]), row.codes[0])
    for (const [key, name] of declarations)
      if (!seen.has(key) && attributes.length < 40)
        attributes.unshift({ name, key: 'pk' })
    return { ...entity, attributes }
  }) }
}

// A relation label does not by itself declare an attribute with the same name.
export function sourceErRelationshipAttributes(spec: Spec, sources: string[]): Spec {
  if (spec.notation !== 'chen') return spec
  const owners = sources.flatMap(attributeOwners)
  return { ...spec, relationships: spec.relationships.map((relation) => ({
    ...relation,
    attributes: relation.attributes.filter((field) =>
      normal(field.name) !== normal(relation.name) || !!field.dataType ||
      (!!field.key && field.key !== 'none') ||
      owners.some(({ name, terms }) => normal(name) === normal(relation.name) &&
        terms.some((term) => normal(term) === normal(field.name))),
    ),
  })) }
}

export function inspectAttributeGroups(doc: Diagram, groups: Group[]) {
  if (!groups.length) return []
  const warnings: string[] = []
  if (doc.nodes.some((n) => n.kind === 'erRelationship' || n.kind === 'erTable'))
    warnings.push('实体属性图应仅含实体及其属性。')
  for (const g of groups) {
    const owners = doc.nodes.filter((n) => n.kind === 'erEntity' && n.label === g.owner)
    if (owners.length !== 1) {
      warnings.push(`核对实体「${g.owner}」。`)
      continue
    }
    const owner = owners[0]
    const ids = new Set(
      doc.edges
        .filter((e) => e.kind === 'erAttributeLink' && (e.source === owner.id || e.target === owner.id))
        .map((e) => (e.source === owner.id ? e.target : e.source)),
    )
    const attrs = doc.nodes.filter((n) => ids.has(n.id) && n.kind === 'erAttribute')
    const seen = new Set<string>()
    for (const a of attrs) {
      const field = matchField(g, a.label)
      if (isKey(a.erKey) && (!field || !g.primary.includes(field.name)))
        warnings.push(`「${g.owner}」的「${a.label}」缺少主键依据。`)
      if (field && g.primary.includes(field.name) && !isKey(a.erKey))
        warnings.push(`核对「${g.owner}」已确认的主键「${field.name}」。`)
      if (field && seen.has(field.name)) warnings.push(`「${g.owner}」重复绘制了「${field.name}」。`)
      if (field) seen.add(field.name)
      else if (
        g.expanded.includes(a.label) ||
        g.dictionary ||
        groups.some((other) => other !== g && matchField(other, a.label))
      )
        warnings.push(`核对「${g.owner}」的「${a.label}」与原表字段及归属。`)
    }
    for (const f of g.fields)
      if (!seen.has(f.name)) warnings.push(`核对「${g.owner}」的属性「${f.name}」及其归属。`)
  }
  return warnings
}
