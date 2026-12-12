import type { DiagramType } from '../core/model'
import { explicitlyWantsDfdReview } from './dfd-review'
import { erDiagramPattern, erImageRedraw } from '../core/er'
import { dfdDiagramPattern, requestedDfdLevel } from '../core/dfd'
import { functionTreeNames } from './function-tree'
import { flowchartNames } from '../core/flowchart'
import { startsDrawingRequest } from './ai-diagram-intent'
import { schematicNames } from './schematic'
import { architectureNames } from './architecture'

const kinds = {
  用例图: 'usecase',
  活动图: 'activity',
  泳道流程图: 'activity',
  活动流程图: 'activity',
  ...Object.fromEntries(flowchartNames.map((name) => [name, 'flowchart' as const])),
  类图: 'class',
  状态图: 'state',
  时序图: 'sequence',
  顺序图: 'sequence',
  组件图: 'component',
  构件图: 'component',
  组合结构图: 'composite',
  复合结构图: 'composite',
  轮廓图: 'profile',
  'Profile Diagram': 'profile',
  部署图: 'deployment',
  包图: 'package',
  对象图: 'object',
  通信图: 'communication',
  协作图: 'communication',
  自由画布: 'free',
} as const

export type ChatDiagram = { id: string; title: string; kind: DiagramType }

export function targetChoiceIndex(prompt: string) {
  const match = /^(?:我(?:想)?选|那就选|就选|选择|选|就是)?\s*第?\s*(\d{1,2}|[零一二两三四五六七八九十])\s*(?:个|张|幅|份)?\s*(?:图|吧|就行|就好)?[。！!，,\s]*$/u.exec(prompt.normalize('NFKC').trim())
  if (!match) return
  const numbers: Record<string, number> = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 }
  return (numbers[match[1]] ?? Number(match[1])) - 1
}

export function shouldResolveChatScope(prompt: string, known: ChatDiagram[]) {
  if (known.length < 2 || startsDrawingRequest(prompt) || /^(?:请问|什么是|如何画|怎么画)|区别是什么/u.test(prompt.trim())) return false
  const named = known.filter(({ title }) => prompt.includes(title))
  return /(?:对照|比较|比一比|对不对得上|能对上吗|刚才那张|上一张|前面那张|另外那张|那两张|这两份|一起核对|分别看看)/u.test(prompt) ||
    (named.length > 0 && /修|改|调整|评审|看看|检查/u.test(prompt) && !/当前(?:图|画布)|选中/u.test(prompt))
}

export function dfdDecompositionRequest(prompt: string, active?: ChatDiagram) {
  if (/^(?:请\s*)?(?:什么是|怎么|如何|介绍)|区别/u.test(prompt)) return
  const leading = prompt.split(/[，,。！？；\n]/u, 1)[0]
  const level = requestedDfdLevel(prompt)
  const action = /分解|展开|拆分/u
  const numbered = /(?:^|[\s「“的把将]|加工|处理)(P?\d+(?:\.\d+)*)(?:\s*[号」”]|\s*(?:加工|处理|分解|展开|拆分|$))/iu.exec(leading)?.[1]
  const named = /(?:加工|处理)(?:为|是)?\s*[「“]([^」”]+)[」”]|[「“]([^」”]+)[」”](?=\s*(?:加工|处理|分解|展开|拆分))/u.exec(leading)
  const focus = numbered ?? named?.[1] ?? named?.[2]
  if ((active?.kind === 'dfd' || dfdDiagramPattern.test(prompt)) && action.test(leading) && (focus || level === 'subprocess'))
    return { title: undefined, current: true, requiresContext: true, process: focus ?? '' }
  const target = level === 'level1'
  const context = /上下文图|顶层(?:图|数据流图)|总图|[0０零]\s*[层级]/u.test(leading)
  const command = /^(?:请(?:帮我|你)?\s*|帮我\s*)?(?:再|接着|继续|另外)?\s*(?:根据|参考|按|基于|画|生成|绘制|创建|新建|分解|把|将|展开)/u.test(prompt)
  if (!command || level === 'context' || !((target && dfdDiagramPattern.test(prompt) && /画|生成|绘制|创建|新建|分解|展开/u.test(prompt)) ||
      ((context || active?.kind === 'dfd') && /分解|展开/u.test(prompt) && (target || context)))) return
  const title = /(?:根据|参考|依据|基于|按|把|将|分解|展开)\s*[「“《]([^」”》]+)[」”》]/u.exec(leading)?.[1]
  const current = /(?:当前|这张|这份|刚才)(?:的)?\s*(?:上下文图|顶层(?:数据流)?图|数据流图|DFD|总图|(?:第\s*)?[0０零]\s*[层级](?:数据流)?图)/iu.test(leading)
  const source = context && /根据|参考|依据|基于|按|分解|展开/u.test(prompt)
  return { title, current, requiresContext: !!title || current || source }
}

function diagramReferenceRequest(
  prompt: string,
  destination: RegExp,
  source: '类图' | '时序图' | '顺序图' | '组件图' | '构件图',
) {
  if (
    !destination.test(prompt) ||
    !/(?:画(?!布|法)|生成|绘制|创建|新建)/u.test(prompt) ||
    /^(?:请问|什么是|怎么|如何|为什么)|区别|有何不同/u.test(prompt.trim())
  )
    return
  const named = new RegExp(
    `(?:根据|参考|依据|基于|按)\\s*[「“《]([^」”》]+)[」”》](?:\\s*(?:这张)?${source})?`,
    'u',
  ).exec(prompt)
  if (named && prompt.includes(source)) return { title: named[1] }
  const direct = new RegExp(`(?:根据|参考|依据|基于|按)\\s*([^，。；！？\\n,]{0,24}?${source})`, 'u').exec(
    prompt,
  )
  if (direct) return { current: /当前|这张|正在/.test(direct[1]) }
}

export function objectClassReferenceRequest(prompt: string) {
  return diagramReferenceRequest(prompt, /对象图/u, '类图')
}

export function communicationSequenceReferenceRequest(prompt: string) {
  return (
    diagramReferenceRequest(prompt, /通信图|协作图/u, '时序图') ??
    diagramReferenceRequest(prompt, /通信图|协作图/u, '顺序图')
  )
}

export function compositeComponentReferenceRequest(
  prompt: string,
): { title?: string; current?: boolean; focus?: string } | undefined {
  const expansion =
    /^(?:请(?:帮我|你)?\s*|帮我\s*)?展开\s*(?:当前)?(?:组件图|构件图)(?:里(?:面)?|中)(?:的)?\s*([^，。！？；,\n]+?)(?:\s*(?:的)?内部结构)?(?=[，。！？；,\n]|$)/u.exec(
      prompt.trim(),
    )
  if (expansion) return { focus: expansion[1].trim().replace(/^[「“"]|[」”"]$/g, '') }
  return (
    diagramReferenceRequest(prompt, /组合结构图|复合结构图/u, '组件图') ??
    diagramReferenceRequest(prompt, /组合结构图|复合结构图/u, '构件图')
  )
}

export function chatTarget(prompt: string, diagrams: ChatDiagram[], active?: ChatDiagram) {
  const text = prompt.trim()
  if (
    startsDrawingRequest(text) ||
    explicitlyWantsDfdReview(text) ||
    erImageRedraw(text) ||
    dfdDecompositionRequest(text, active) ||
    objectClassReferenceRequest(text) ||
    communicationSequenceReferenceRequest(text) ||
    compositeComponentReferenceRequest(text)
  )
    return { action: 'new' as const }
  if (
    /^(?:请(?:帮我|你)?\s*|帮我\s*)?(?:(?:先|再|另外|接着|还想|同时|也)\s*)?(?:(?:按|根据)(?:刚才|同一份|这份)?(?:的)?(?:附件|文件|材料|题目|需求)\s*(?:(?:再|接着|继续)\s*)?)?(?:直接\s*)?(?:画(?!布)|生成|绘制|创建|新建)/u.test(
      text,
    )
  )
    return { action: 'new' as const }
  if (!/^(?:请(?:帮我|你)?\s*)?(?:把|将|给|改|修|调整|更新|修改|补|在|回到|打开|对)/u.test(text)) return
  if (/^(?:请(?:帮我|你)?\s*)?(?:把|将|给|改|修|调整|更新|修改|补|在|对)?(?:当前|这张|选中)/u.test(text))
    return
  const candidates = active && !diagrams.some((d) => d.id === active.id) ? [...diagrams, active] : diagrams
  const head = text.split(/[,，。；;\n]/u, 1)[0]
  const scope = head.split(/(?:里(?:面)?|中)(?:的|把|将|加|删|改|补|添加|删除|修改)/u, 1)[0]
  const quoted = [...scope.matchAll(/[「“《]([^」”》]+)[」”》]/gu)].map((match) => match[1])
  let matches = candidates.filter(
    (d) => quoted.includes(d.title) || (scope !== head && scope.endsWith(d.title)),
  )
  if (!matches.length && scope !== head && quoted.some((title) => !Object.hasOwn(kinds, title) && !erDiagramPattern.test(title) && !dfdDiagramPattern.test(title) && ![...functionTreeNames, ...architectureNames, ...schematicNames].some((name) => name === title)))
    return { action: 'missing' as const }
  if (!matches.length) {
    const names = new Set<DiagramType>(
      Object.keys(kinds)
        .filter((name, _, options) => scope.includes(name) &&
          !options.some((other) => other !== name && other.includes(name) && scope.includes(other)))
        .map((name) => kinds[name as keyof typeof kinds]),
    )
    if (erDiagramPattern.test(scope)) names.add('er')
    if (dfdDiagramPattern.test(scope)) names.add('dfd')
    if (functionTreeNames.some((name) => scope.includes(name))) names.add('functionTree')
    const schematic = schematicNames.find((name) => scope.includes(name))
    if (architectureNames.some((name) => scope.includes(name) && !schematic?.includes(name))) names.add('architecture')
    if (schematic) names.add('schematic')
    if (names.size > 1)
      return { action: 'choose' as const, diagrams: candidates.filter((d) => names.has(d.kind)) }
    matches = candidates.filter((d) => names.has(d.kind))
    if (names.size && !matches.length) return { action: 'missing' as const }
  }
  if (matches.length === 1) return { action: 'target' as const, diagram: matches[0] }
  if (matches.length > 1) return { action: 'choose' as const, diagrams: matches }
}
