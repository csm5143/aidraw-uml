import { z } from 'zod'

export const SEQUENCE_LIMITS = { lifelines: 8, messages: 40, fragments: 8 }
const id = z.string().trim().min(1).max(100)
const lifeline = z
  .object({
    id,
    name: z
      .string()
      .trim()
      .min(1)
      .max(36)
      .refine((name) => !/[\r\n]/.test(name), '生命线名称需要单行'),
  })
  .strict()
const message = z
  .object({
    type: z.literal('message'),
    kind: z.enum(['sync', 'async', 'reply']),
    source: id,
    target: id,
    label: z.string().trim().min(1).max(180),
  })
  .strict()
const operand = z
  .object({
    guard: z.string().trim().min(1).max(120),
    messages: z.array(message).min(1).max(SEQUENCE_LIMITS.messages),
  })
  .strict()
const fragment = z
  .object({
    type: z.literal('fragment'),
    operator: z.enum(['alt', 'opt', 'loop']),
    operands: z.array(operand).min(1).max(2),
  })
  .strict()
export const sequenceSpecSchema = z
  .object({
    specVersion: z.literal(1),
    diagramType: z.literal('sequence'),
    title: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine((name) => !/[\r\n]/.test(name), '图纸名称需要单行'),
    lifelines: z.array(lifeline).min(1).max(SEQUENCE_LIMITS.lifelines),
    steps: z
      .array(z.discriminatedUnion('type', [message, fragment]))
      .min(1)
      .max(SEQUENCE_LIMITS.messages + SEQUENCE_LIMITS.fragments),
    assumptions: z.array(z.string().trim().min(1).max(300)).max(10).default([]),
  })
  .strict()
export type SequenceSpec = z.output<typeof sequenceSpecSchema>
export type SequenceMessage = z.output<typeof message>

export function validateSequenceSpec(input: unknown): SequenceSpec {
  const result = sequenceSpecSchema.safeParse(input)
  if (!result.success) {
    const issue = result.error.issues[0]
    const path = issue.path
      .map((part) => (typeof part === 'number' ? `[${part + 1}]` : part))
      .join(' ')
      .trim()
    const message =
      issue.code === 'unrecognized_keys'
        ? `不支持字段 ${issue.keys.join('、')}`
        : issue.code === 'too_big'
          ? `最多允许 ${issue.maximum} 项或字符`
          : issue.code === 'too_small'
            ? '缺少内容或项目数量不足'
            : issue.code === 'custom'
              ? issue.message
              : '字段类型或取值无效，请检查消息和片段是否放在正确的位置'
    throw Error(`${path || '时序图结构'}：${message}。`)
  }
  const spec = result.data
  const ids = new Set(spec.lifelines.map(({ id }) => id))
  if (ids.size !== spec.lifelines.length) throw Error('生命线 id 重复，请给每条生命线一个不同编号。')
  let fragments = 0,
    messages = 0
  const check = ({ source, target }: SequenceMessage, where: string) => {
    messages++
    if (!ids.has(source) || !ids.has(target)) throw Error(`${where}引用了不存在的生命线。`)
  }
  for (const [i, step] of spec.steps.entries()) {
    const where = `第 ${i + 1} 项`
    if (step.type === 'message') check(step, where)
    else {
      fragments++
      const count = step.operator === 'alt' ? 2 : 1
      if (step.operands.length !== count)
        throw Error(`${where}的 ${step.operator} 片段需要 ${count} 个分支。`)
      if (count === 2 && step.operands[0].guard === step.operands[1].guard)
        throw Error(`${where}的两个分支请使用不同的条件。`)
      step.operands.forEach(({ messages }, j) =>
        messages.forEach((msg, k) => check(msg, `${where}分支 ${j + 1} 的第 ${k + 1} 条消息`)),
      )
    }
  }
  if (fragments > SEQUENCE_LIMITS.fragments || messages > SEQUENCE_LIMITS.messages)
    throw Error(`最多 ${SEQUENCE_LIMITS.fragments} 个片段和 ${SEQUENCE_LIMITS.messages} 条消息，请拆分场景。`)
  return spec
}
