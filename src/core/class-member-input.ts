import type { ClassMember } from './model'

type ParsedMember = Omit<ClassMember, 'id'>

export function parseClassMembers(text: string): { attributes: ParsedMember[]; operations: ParsedMember[] } {
  const attributes: ParsedMember[] = []
  const operations: ParsedMember[] = []
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const row = raw.trim()
    if (!row) continue
    const [, visibility, signature] = /^([+\-#~])?\s*(.*)$/.exec(row)!
    const operation = /^([^():：]+)\((.*)\)\s*[:：]\s*(.+)$/.exec(signature)
    const attribute = /^([^():：]+)[:：]\s*(.+)$/.exec(signature)
    if (!operation && !attribute) throw Error(`第 ${index + 1} 行请填写名称、冒号和类型。操作名后加括号。`)
    const name = (operation?.[1] ?? attribute![1]).trim()
    const type = (operation?.[3] ?? attribute![2]).trim()
    const parameters = operation?.[2].trim()
    if (!name || !type || name.length > 100 || type.length > 120 || (parameters?.length ?? 0) > 300)
      throw Error(`第 ${index + 1} 行名称或类型为空，或成员字段超过长度限制。`)
    const access = visibility as ParsedMember['visibility'] | undefined
    if (operation) operations.push({ name, type, parameters, visibility: access ?? '+' })
    else attributes.push({ name, type, visibility: access ?? '-' })
  }
  if (!attributes.length && !operations.length) throw Error('请输入至少一行成员。')
  return { attributes, operations }
}
