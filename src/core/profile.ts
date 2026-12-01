import { z } from 'zod'
import type { Diagram } from './model'
import { umlMetaclasses } from './uml-metaclasses'

export const profileKinds = ['profileFrame', 'profileStereotype', 'profileMetaclass'] as const
export const profileMemberLimit = 16
export const profileAttributeSchema = z
  .object({
    id: z.string().min(1).max(100),
    name: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .regex(/^[^\r\n]+$/),
    type: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .regex(/^[^\r\n]+$/),
    defaultValue: z
      .string()
      .trim()
      .max(120)
      .regex(/^[^\r\n]*$/)
      .default(''),
  })
  .strict()
export const profileConstraintText = z.string().trim().min(1).max(300)
export const profileStereotypeSchema = z
  .object({
    attributes: z.array(profileAttributeSchema).max(profileMemberLimit),
    constraints: z
      .array(
        z
          .object({
            id: z.string().min(1).max(100),
            text: profileConstraintText,
          })
          .strict(),
      )
      .max(profileMemberLimit),
  })
  .strict()

export type ProfileStereotype = z.infer<typeof profileStereotypeSchema>
export const profileAttributeText = ({ name, type, defaultValue }: ProfileStereotype['attributes'][number]) =>
  `${name} : ${type}${defaultValue ? ` = ${defaultValue}` : ''}`
export const profileConstraintLabel = (text: string) => `{${text.replace(/^\{([\s\S]*)\}$/u, '$1').trim()}}`
export const profileMetaclassName = z
  .string()
  .trim()
  .refine(
    (name) => umlMetaclasses.has(name.replace(/^UML::/u, '')),
    '请输入 UML 2.5.1 定义的元类名称，例如 Class 或 UML::Class。',
  )

export function validateProfile(doc: Diagram) {
  for (const node of doc.nodes) {
    if ((node.kind === 'profileStereotype') !== !!node.stereotype) throw Error('构造型数据与图元不匹配。')
    if (node.kind === 'profileMetaclass' && !profileMetaclassName.safeParse(node.label).success)
      throw Error('请输入 UML 2.5.1 定义的元类名称，例如 Class 或 UML::Class。')
    if (!node.stereotype) continue
    const { attributes, constraints } = node.stereotype
    const ids = new Set([...attributes, ...constraints].map(({ id }) => id))
    if (ids.size !== attributes.length + constraints.length) throw Error('构造型属性或约束编号重复。')
    if (new Set(attributes.map(({ name }) => name)).size !== attributes.length)
      throw Error('同一构造型的属性名称不能重复。')
  }
  const seen = new Set<string>()
  for (const edge of doc.edges) {
    if (edge.kind !== 'profileExtension') continue
    const key = JSON.stringify([edge.source, edge.target])
    if (seen.has(key)) throw Error('同一构造型和元类之间只能有一条扩展关系。')
    seen.add(key)
  }
}
