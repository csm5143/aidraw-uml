import { z } from 'zod'

const pathPart = z.union([z.string().max(100), z.number().int().nonnegative()])
const scalar = z.union([z.string().max(320), z.number().finite(), z.boolean(), z.null()])

export const aiDiagnosticSchema = z
  .object({
    code: z
      .string()
      .regex(/^[a-z][a-z0-9.-]+$/u)
      .max(64),
    path: z.array(pathPart).max(12),
    message: z.string().max(240),
    expected: scalar.optional(),
    actual: scalar.optional(),
    relatedIds: z.array(z.string().max(100)).max(8).optional(),
    repair: z.enum(['set', 'remove']).optional(),
  })
  .strict()

export type AiDiagnostic = z.infer<typeof aiDiagnosticSchema>
export type DiagnosticPath = AiDiagnostic['path']

export const aiFailureSchema = z
  .object({
    code: z.string().max(64),
    nextStep: z.string().max(240),
    retryable: z.boolean(),
    issues: z
      .array(aiDiagnosticSchema.pick({ code: true, path: true, message: true }))
      .max(6)
      .optional(),
  })
  .strict()
export type AiFailure = z.infer<typeof aiFailureSchema>

export const own = (value: unknown, key: string | number): unknown =>
  value && typeof value === 'object' && Object.hasOwn(value, key)
    ? (value as Record<string, unknown>)[key]
    : undefined

export function diagnosticValue(value: unknown): AiDiagnostic['actual'] {
  if (value === null || typeof value === 'boolean' || typeof value === 'number') return value
  if (typeof value === 'string') return value.slice(0, 180)
  if (Array.isArray(value)) return `数组（${value.length} 项）`
  return value === undefined ? '缺失' : '对象'
}

export class DraftValidationError extends Error {
  readonly issues: AiDiagnostic[]
  repairBasis?: unknown

  constructor(issues: AiDiagnostic[]) {
    super(issues[0]?.message ?? '草稿未通过校验。')
    this.issues = issues.slice(0, 16)
  }
}

export function schemaDiagnostics(input: unknown, issues: z.ZodIssue[], label: string): AiDiagnostic[] {
  return issues
    .flatMap((issue): AiDiagnostic[] => {
      const path = issue.path
      const location = path.map((part) => (typeof part === 'number' ? `[${part + 1}]` : part)).join(' ')
      const message = (text: string) => `${label}的${location || '结构'}${text}`.slice(0, 240)
      const value = path.reduce<unknown>((value, part) => own(value, part), input)
      if (issue.code === 'unrecognized_keys')
        return issue.keys.map((key) => ({
          code: 'shape.unknown-field',
          path: [...path, key],
          message: message('含未支持的字段。'),
          expected: '省略此字段',
          actual: diagnosticValue(own(value, key)),
          repair: 'remove',
        }))
      if (issue.code === 'too_big' || issue.code === 'too_small') {
        const large = issue.code === 'too_big'
        const limit = Number(large ? issue.maximum : issue.minimum)
        return [
          {
            code: issue.type === 'array' ? (large ? 'shape.capacity' : 'shape.too-few') : 'shape.length',
            path,
            message: message(large ? `最多允许 ${limit} 项或字符。` : `至少需要 ${limit} 项或字符。`),
            expected: limit,
            actual: typeof value === 'string' || Array.isArray(value) ? value.length : diagnosticValue(value),
            ...(issue.type === 'string' && { repair: 'set' as const }),
          },
        ]
      }
      const expected =
        issue.code === 'invalid_type' || issue.code === 'invalid_literal'
          ? issue.expected
          : issue.code === 'invalid_enum_value' || issue.code === 'invalid_union_discriminator'
            ? issue.options.join('、')
            : undefined
      const expectScalar =
        issue.code === 'invalid_type'
          ? ['string', 'number', 'boolean', 'null'].includes(issue.expected)
          : ['invalid_enum_value', 'invalid_literal', 'invalid_string', 'custom'].includes(issue.code)
      return [
        {
          code:
            issue.code === 'invalid_type' && value === undefined
              ? 'shape.missing-field'
              : 'shape.invalid-value',
          path,
          message: message(issue.code === 'custom' ? `：${issue.message}` : '缺少必填字段或值的格式不正确。'),
          expected: expected === undefined ? undefined : diagnosticValue(expected),
          actual: diagnosticValue(value),
          ...(expectScalar && { repair: 'set' as const }),
        },
      ]
    })
    .slice(0, 16)
}
