import { validateActivity } from './activity-spec'
import { diagnosticValue, DraftValidationError, own } from './ai-diagnostic'
import { validateClassSpec } from './class-spec'
import type { Candidate } from './compile'
import { compileSequence } from './sequence-compile'
import { validateSequenceSpec } from './sequence-spec'
import { validateSpec } from './spec'
import {
  compileAiActivity,
  compileAiClass,
  compileAiComponent,
  compileAiDeployment,
  compileAiPackage,
  compileAiObject,
  compileAiCommunication,
  compileAiComposite,
  compileAiProfile,
  compileAiState,
  compileAiUseCases,
} from './ai-draft-layout'
import { stateSpecSchema, validateStateSpec } from './state-spec'
import { compileFlowchart, validateFlowchart } from './flowchart'
import { compileSchematic, validateSchematic } from './schematic'
import { measureAiRoutes } from './ai-route-checks'
import { validateComponentDraft } from './component-draft'
import { validateDeploymentDraft } from './deployment-draft'
import { validatePackageDraft } from './package-draft'
import { validateObjectDraft } from './object-draft'
import { validateCommunicationDraft } from './communication-draft'
import { validateProfileDraft } from './profile-draft'
import { validateCompositeDraft } from './composite-draft'
import { compileEr, validateErDraft } from './er-draft'
import { assertDfdDraft, compileDfd } from './dfd-draft'
import { compileFunctionTree, validateFunctionTree } from './function-tree'
import { compileArchitecture, validateArchitecture } from './architecture'
import { repairObstructedPreviewRoutes } from './route-optimization'
import { isThesisFigureWarning, reviewThesisFigure } from '../export/paper-export'

export const AI_DIAGRAM_KINDS = [
  'usecase',
  'activity',
  'class',
  'state',
  'sequence',
  'component',
  'deployment',
  'package',
  'object',
  'communication',
  'composite',
  'profile',
  'er',
  'dfd',
  'functionTree',
  'architecture',
  'schematic',
  'flowchart',
] as const
export type AiDiagramKind = (typeof AI_DIAGRAM_KINDS)[number]

const compilers = {
  usecase: compileAiUseCases,
  activity: compileAiActivity,
  class: compileAiClass,
  state: compileAiState,
  sequence: compileSequence,
  component: compileAiComponent,
  deployment: compileAiDeployment,
  package: compileAiPackage,
  object: compileAiObject,
  communication: compileAiCommunication,
  composite: compileAiComposite,
  profile: compileAiProfile,
  er: compileEr,
  dfd: compileDfd,
  functionTree: compileFunctionTree,
  architecture: compileArchitecture,
  schematic: compileSchematic,
  flowchart: compileFlowchart,
}

export function compileAiDraft(kind: AiDiagramKind, spec: unknown, options?: { repairLayout?: boolean; deferPaperReview?: boolean }): Candidate {
  const candidate = compilers[kind](kind === 'state' ? validateAiDraft('state', spec) : spec)
  const document = options?.repairLayout ? repairObstructedPreviewRoutes(candidate.document) : candidate.document
  const routes = measureAiRoutes(document)
  const warnings = [...candidate.warnings]
  if (routes.overlap > 0) warnings.push('部分连线共用一段路径，可在画布上调整折点。')
  if (routes.closeParallel >= 24) warnings.push('部分平行线间距较小，请核对对应分支。')
  if (routes.crossings > 0) {
    const detail = kind === 'er' ? '请核对联系两端。' : '请核对分支去向。'
    warnings.push(`有 ${routes.crossings} 处线间交叉，${detail}`)
  }
  if (kind === 'class') {
    const associations = candidate.document.edges.filter((edge) => edge.kind === 'association')
    const pairs = associations.map(({ source, target }) => JSON.stringify([source, target].sort()))
    if (new Set(pairs).size !== pairs.length)
      warnings.push('有同一对类之间的多条关联，请核对是否表达不同业务。')
  }
  const prepared = { ...candidate, document, warnings }
  return options?.deferPaperReview ? prepared : reviewAiDraftPaper(prepared, options?.repairLayout !== false)
}

export function reviewAiDraftPaper(candidate: Candidate, adjust = true): Candidate {
  const { document, warning } = reviewThesisFigure(candidate.document, adjust)
  const warnings = candidate.warnings.filter((item) => !isThesisFigureWarning(item))
  if (warning) warnings.push(warning)
  return { document, warnings }
}

function unique<T>(items: T[], signature: (item: T) => string) {
  const seen = new Set<string>()
  return items.filter((item) => {
    const key = signature(item)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function validateAiDraft(kind: AiDiagramKind, input: unknown) {
  switch (kind) {
    case 'flowchart':
      return validateFlowchart(input)
    case 'schematic':
      return validateSchematic(input)
    case 'functionTree':
      return validateFunctionTree(input)
    case 'architecture':
      return validateArchitecture(input)
    case 'dfd':
      return assertDfdDraft(input)
    case 'er':
      return validateErDraft(input)
    case 'profile':
      return validateProfileDraft(input)
    case 'composite':
      return validateCompositeDraft(input)
    case 'communication':
      return validateCommunicationDraft(input)
    case 'object':
      return validateObjectDraft(input)
    case 'package':
      return validatePackageDraft(input)
    case 'deployment':
      return validateDeploymentDraft(input)
    case 'component':
      return validateComponentDraft(input)
    case 'usecase': {
      const spec = validateSpec(input)
      return {
        ...spec,
        relations: unique(spec.relations, ({ kind, source, target }) =>
          JSON.stringify([kind, source, target]),
        ),
      }
    }
    case 'class': {
      const spec = validateClassSpec(input)
      const relations = unique(spec.relations, (edge) => {
        const {
          kind,
          source,
          target,
          sourceRole,
          targetRole,
          sourceMultiplicity,
          targetMultiplicity,
          wholeEnd,
          label,
        } = edge
        const left = [source, sourceRole, sourceMultiplicity]
        const right = [target, targetRole, targetMultiplicity]
        const ends = kind === 'association' && source > target ? [right, left] : [left, right]
        return JSON.stringify([kind, ends, wholeEnd, label || ''])
      })
      return { ...spec, relations }
    }
    case 'state': {
      const parsed = stateSpecSchema.safeParse(input)
      if (!parsed.success) return validateStateSpec(input)
      const transitions = unique(parsed.data.transitions, ({ source, target, trigger, guard, effect }) =>
        JSON.stringify([source, target, trigger, guard, effect]),
      )
      const attached = new Set(transitions.flatMap(({ source, target }) => [source, target]))
      const states = parsed.data.states.filter((node) => node.kind !== 'stateFinal' || attached.has(node.id))
      let spec
      try {
        spec = validateStateSpec({ ...parsed.data, states, transitions })
      } catch (error) {
        if (!(error instanceof DraftValidationError)) throw error
        throw new DraftValidationError(error.issues.map((issue) => {
          const [key, index, ...rest] = issue.path
          if (typeof index !== 'number') return issue
          const original = key === 'transitions' ? parsed.data.transitions.indexOf(transitions[index]) :
            key === 'states' ? parsed.data.states.indexOf(states[index]) : -1
          return original < 0 ? issue : { ...issue, path: [key, original, ...rest] }
        }))
      }
      const reached = new Set([spec.states.find((node) => node.kind === 'stateInitial')!.id])
      for (const id of reached)
        for (const transition of spec.transitions) {
          if (transition.source === id) reached.add(transition.target)
        }
      const missing = spec.states.filter((node) => !reached.has(node.id))
      if (missing.length) throw new DraftValidationError([{
        code: 'state.unreachable', path: ['states'], expected: '所有状态都可从初始状态到达',
        actual: missing.length, relatedIds: missing.slice(0, 8).map(({ id }) => id),
        message: `这些状态必须从初始节点可达：${missing.map((node) => ('name' in node && node.name) || node.id).join('、')}。`,
      }])
      return spec
    }
    case 'sequence':
      return validateSequenceSpec(input)
    case 'activity': {
      const result = validateActivity(input)
      if (!result.spec) {
        throw new DraftValidationError(result.problems.map(({ field, message }) => {
          const path = field.split('.').filter(Boolean).map((part) => /^\d+$/u.test(part) ? Number(part) : part)
          const value = path.reduce<unknown>(own, input)
          const role = path.at(-1) === 'roleId'
          const longLabel = path.at(-1) === 'label' && message.startsWith('最多 ')
          const target = path.at(-1) === 'next' || path.at(-1) === 'target'
          return {
            code: role ? 'activity.invalid-role' : target ? 'activity.invalid-target' : longLabel ? 'activity.label-length' : 'activity.validation',
            path, message: `${field} ${message}`.slice(0, 240), actual: diagnosticValue(value),
            ...(role && { expected: '该步骤负责人的 roles[].id', repair: 'set' as const }),
            ...(longLabel && { expected: message, repair: 'set' as const }),
            ...(target && { expected: '存在的 steps[].id 或 $end' }),
          }
        }))
      }
      return result.spec
    }
  }
}
