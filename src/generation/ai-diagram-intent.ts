import { dfdDiagramPattern } from '../core/dfd'
import { erDiagramPattern } from '../core/er'
import { flowchartNames } from '../core/flowchart'
import type { AiDiagramKind } from './ai-draft'
import { architectureNames } from './architecture'
import { functionTreeNames } from './function-tree'
import { schematicNames } from './schematic'

const namedDiagramKinds = {
  用例图: 'usecase',
  活动图: 'activity',
  活动流程图: 'activity',
  泳道流程图: 'activity',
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
  ...Object.fromEntries(functionTreeNames.map((name) => [name, 'functionTree' as const])),
  ...Object.fromEntries(architectureNames.map((name) => [name, 'architecture' as const])),
  ...Object.fromEntries(schematicNames.map((name) => [name, 'schematic' as const])),
  ...Object.fromEntries(flowchartNames.map((name) => [name, 'flowchart' as const])),
} as const

const names = new Map<string, AiDiagramKind>(
  Object.entries(namedDiagramKinds).map(([name, kind]) => [name.toLowerCase(), kind]),
)
const diagramPattern = new RegExp(
  [
    erDiagramPattern.source,
    dfdDiagramPattern.source,
    ...[...names.keys()].toSorted((a, b) => b.length - a.length),
  ].join('|'),
  'giu',
)

export function diagramMentions(text: string) {
  return Array.from(text.matchAll(diagramPattern), (match) => ({
    text: match[0],
    index: match.index,
    kind: erDiagramPattern.test(match[0])
      ? ('er' as const)
      : dfdDiagramPattern.test(match[0])
        ? ('dfd' as const)
        : names.get(match[0].toLowerCase())!,
  }))
}

const creation =
  /^(?:请(?:你|帮我)?\s*|帮我\s*|我想(?:请你|让你)?\s*)?(?:再|接着|另外|继续|先)?\s*(?:(?:按|根据)(?:同一份|同一|这份|刚才的|之前的)?(?:附件|图片|截图|文件|材料|题目|需求)\s*(?:(?:再|接着|继续)\s*)?)?(?:直接|只要|只需|只|仅)?\s*(?:(整套|全套|成套)\s*)?(?:生成|绘制|重绘|重画|创建|新建|画(?!布|法))\s*/u
const reference = /(?:参考|参照|借鉴|对照|依据|根据|不要(?:再)?画|先不画)/u
const setRequest =
  /(?:整套|全套|成套|一套)(?:的|课设|各类|标准|UML|\s)*(?:图|$)|(?:所有|全部|多张)(?:的|课设|UML|\s)*图/iu
const quantity =
  /^\s*(?:第[一二三四五六七八九十\d]+[、.．)]\s*)?([1-9]\d*|一|二|两|三|四|五|六|七|八|九|十)\s*[张幅个]/u
const numerals = '零一二三四五六七八九十'
const following =
  /^(?:并且?|同时|另外|另|再|而且|以及|还要|也要)\s*(?:请\s*)?(?:再\s*)?(?:(?:生成|绘制|创建|新建|画|给|做|补|加)(?:上|出)?|(?=[一两二三四五六七八九十\d]+\s*张))\s*/u
const report =
  /^(?:怎么|如何|能不能解释|介绍|什么是|检查|核对|修改|对照|同步|跨图)|只检查|只修改|不要(?:再)?(?:画|生成)|先别画/u

function parsePart(text: string) {
  const scope = text.split(reference, 1)[0].trim()
  const count = quantity.exec(scope)?.[1]
  return {
    kinds: [...new Set(diagramMentions(scope).map(({ kind }) => kind))],
    count: count ? Number(count) || (count === '两' ? 2 : numerals.indexOf(count)) : undefined,
    set: setRequest.test(scope),
    alternative: /还是|或者|或(?:者)?选|二选一|(?<=图)或(?=[\p{Script=Han}\w])/u.test(scope),
  }
}

export function readDrawingRequest(prompt: string) {
  const clean = prompt.trim()
  const text = /^(?:参考|参照|借鉴|对照|依据|根据)/u.test(clean)
    ? clean.replace(/^[^，。,\n]{1,100}[，,。\n]\s*/u, '')
    : clean
  const lead = creation.exec(text)
  if (!lead) return
  const clauses = text
    .slice(lead[0].length)
    .replace(/^[\s：:]+/u, '')
    .split(/[，。！？；,!?;\r\n]/u)
  const first = parsePart(clauses[0])
  if (report.test(clauses[0].trim()) || first.alternative) return { parts: [], collection: false }
  first.set ||= !!lead[1]
  const parts = [first]
  for (const raw of clauses.slice(1)) {
    const clause = raw.trim()
    if (clause && /^(?:不要|不必|请勿|先不)/u.test(clause)) continue
    const add = following.exec(clause)
    const direct = creation.exec(clause)
    if (add || direct) {
      const rest = clause.slice((add ?? direct)![0].length)
      const part = parsePart(rest)
      part.set ||= !!direct?.[1]
      const object = rest.replace(/[\s」”》]+$/u, '')
      const last = diagramMentions(object).at(-1)
      const endsWithDiagram = !!last && last.index + last.text.length === object.length
      if (!part.alternative && (part.count || part.set || (part.kinds.length && (add || endsWithDiagram))))
        parts.push(part)
      continue
    }
    const mentions = diagramMentions(clause)
    if (mentions.length === 1 && mentions[0].text === clause) parts.push(parsePart(clause))
  }
  const kinds = new Set(parts.flatMap(({ kinds }) => kinds))
  return {
    parts,
    collection:
      parts.some(({ set, count }) => set || (count ?? 0) > 1) ||
      kinds.size > 1 ||
      parts.filter(({ kinds }) => kinds.length).length > 1,
  }
}

export function startsDrawingRequest(prompt: string) {
  return (
    readDrawingRequest(prompt)?.parts.some(({ kinds, count, set }) => kinds.length || count || set) ?? false
  )
}
