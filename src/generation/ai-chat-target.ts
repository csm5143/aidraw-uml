import type { DiagramType } from '../core/model'

const kinds = {
  用例图: 'usecase',
  活动图: 'activity',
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
    objectClassReferenceRequest(text) ||
    communicationSequenceReferenceRequest(text) ||
    compositeComponentReferenceRequest(text)
  )
    return { action: 'new' as const }
  if (
    /^(?:请(?:帮我|你)?\s*|帮我\s*)?(?:(?:先|再|另外|接着|还想|同时|也)\s*)?(?:(?:按|根据)(?:刚才|同一份|这份)?(?:的)?(?:附件|文件|材料|题目|需求)\s*(?:(?:再|接着|继续)\s*)?)?(?:画(?!布)|生成|绘制|创建|新建)/u.test(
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
  if (!matches.length && scope !== head && quoted.some((title) => !Object.hasOwn(kinds, title)))
    return { action: 'missing' as const }
  if (!matches.length) {
    const names = new Set(
      Object.keys(kinds)
        .filter((name) => scope.includes(name))
        .map((name) => kinds[name as keyof typeof kinds]),
    )
    if (names.size > 1)
      return { action: 'choose' as const, diagrams: candidates.filter((d) => names.has(d.kind)) }
    matches = candidates.filter((d) => names.has(d.kind))
    if (names.size && !matches.length) return { action: 'missing' as const }
  }
  if (matches.length === 1) return { action: 'target' as const, diagram: matches[0] }
  if (matches.length > 1) return { action: 'choose' as const, diagrams: matches }
}
