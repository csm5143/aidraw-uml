import type { Diagram } from '../core/model'
import type { AiTurn } from '../persistence/ai-history'
import { drawingAction } from './ai-temporary-material'

const lineWord = '连线|关系|状态转移|转移|控制流|数据流|消息|线'
const nodeWord = '节点|状态|图元|图形|对象|用例|组件|步骤|框'
const elementWord = '(?:' + lineWord + '|' + nodeWord + ')'
const previousWord = '刚才|刚刚|刚|上一轮|上轮|前一轮|前面|上面|上一条'
const pastElement = new RegExp('(?:' + previousWord + ')(?:[^，。！？；\\n]{0,12}?(?:那|这))?[根条个]?\\s*' + elementWord +
  '|(?:' + previousWord + ')(?:你|我|我们)?(?:才|刚)?(?:提到|说到|说的|指出|讲的|讲过|改的|改过|的)(?:的)?\\s*(?:那|这)?[根条个]?\\s*' + elementWord, 'u')
const previewElement = new RegExp('(?:这|那|同一)[根条个]\\s*' + elementWord, 'u')
const command = /(?:改成|改为|修改|改动|更新|调整|更换|替换|重命名|标[红蓝绿黄]|高亮|加粗|设为|删除|去掉|移动|重连|改接|换成|改一下|加上|补上|改|删)/u
const onlyRead = /(?:只解释|只说明|只读图|先别改|先不改|不用改|(?:别|不要)(?:修改|改动|改)(?:图纸|画布|当前图|这张图|图)(?:$|[。！!，,]))/u
const continuedField = /^(?:请\s*)?(?:再|也|顺便)\s*(?:把|将)?\s*(?:触发事件|守卫条件|分支条件|标签|文字|名称)\s*(?:也)?(?:改成|改为|设为|换成|调整为)/u
const newQuestion = /^(?:请|帮我)?\s*(?:解释|说明|总结|分析|看看|介绍|为什么|如何|怎么)/u
const quoted = /[「『“][^」』”\r\n]+[」』”]/gu
const ordinal = /^(?:选\s*)?(?:第\s*)?([一二三四1-4])(?:\s*[个条项])?[。！!]?$/u
const line = new RegExp(lineWord, 'u')

export type ElementClarification = { prompt: string; candidates: string[]; numbered?: true }

function existingElements(document: Diagram) {
  return [...document.nodes.filter(({ kind }) => kind !== 'freehand'), ...document.edges]
}

export function filterElementReferences(document: Diagram, ids: readonly string[]) {
  const available = new Set(existingElements(document).map(({ id }) => id))
  return [...new Set(ids)].filter(id => available.has(id))
}

function choices(document: Diagram, prompt: string, ids?: readonly string[]) {
  const wanted = ids && new Set(ids)
  const kind = (pastElement.exec(prompt) ?? previewElement.exec(prompt))?.[0]
  const onlyEdges = kind && line.test(kind)
  const onlyNodes = kind && !onlyEdges && !/图元/u.test(kind)
  const nodes = new Map(document.nodes.map(({ id, label }) => [id, label || '未命名节点']))
  const edges = onlyNodes ? [] : document.edges.map(({ id, source, target, label, guard, trigger }) => {
    const from = nodes.get(source) ?? '未命名节点'
    const to = nodes.get(target) ?? '未命名节点'
    const details = [...new Set([label, trigger, guard].filter((text): text is string => !!text?.trim()))]
    return { id, text: from + ' → ' + to + (details.length ? '（' + details.join('，') + '）' : ''),
      names: details, endpoints: [from, to] }
  })
  const namedNodes = onlyEdges ? [] : document.nodes.filter(({ kind }) => kind !== 'freehand')
    .map(({ id, label }) => ({ id, text: label || '未命名节点', names: label ? [label] : [], endpoints: [] }))
  return [...edges, ...namedNodes].filter(({ id }) => !wanted || wanted.has(id))
}

function referencesInText(document: Diagram, prompt: string, text: string) {
  const quotedNames = new Set(Array.from(text.matchAll(quoted), ([name]) => name.slice(1, -1).trim()))
  const namedNodes = document.nodes.filter(({ label }) => !!label && quotedNames.has(label))
  const rows = choices(document, prompt)
  if (namedNodes.length === 1)
    return rows.filter(({ id }) => id === namedNodes[0].id).map(({ id }) => id)
  if (namedNodes.length !== 2 || !/(?:连线|转移|指向|起点|终点|→|->)/u.test(text)) return []
  const pair = rows.filter(({ endpoints }) => endpoints.length === 2 && new Set(endpoints).size === 2 &&
    endpoints.every(name => quotedNames.has(name)))
  // Similar or opposite edges need a distinctive label, guard, or trigger.
  const distinguished = pair.filter(({ names }) => names.some(name =>
    quotedNames.has(name) && pair.filter(row => row.names.includes(name)).length === 1))
  return (distinguished.length ? distinguished : pair).map(({ id }) => id)
}

function clarify(document: Diagram, prompt: string, ids: readonly string[]) {
  const rows = choices(document, prompt, ids)
  const items = rows.length >= 2 && rows.length <= 4 && new Set(rows.map(({ text }) => text)).size === rows.length
    ? rows.map(({ text }, index) => (index + 1) + '. ' + text.slice(0, 76)).join('；') : ''
  const phrase = (pastElement.exec(prompt) ?? previewElement.exec(prompt))?.[0] ?? ''
  const question = items ? (line.test(phrase) ? '你指的是哪条连线？' : '你指的是哪个图元？') + items
    : line.test(phrase) ? '你指的是哪条连线？告诉我起点和终点，或说出线上标签。'
      : '你指的是哪个图元？告诉我图上的名称即可。'
  return { action: 'question' as const, question, clarification: {
    prompt, candidates: rows.map(({ id }) => id), ...(items && { numbered: true as const }),
  } }
}

export function refersToRecentElement(prompt: string, preview: boolean) {
  const unquoted = prompt.replace(quoted, '□')
  return !onlyRead.test(unquoted) && command.test(unquoted.replace(pastElement, '').replace(previewElement, '')) &&
    (pastElement.test(unquoted) || (preview && !/选中/u.test(unquoted) && (previewElement.test(unquoted) || continuedField.test(unquoted))))
}

export function resolveRecentElement(
  document: Diagram, prompt: string, previous: AiTurn | undefined, preview: boolean, selected: readonly string[],
) {
  const sameTurn = previous?.role === 'assistant' && previous.scopeId === document.id ? previous : undefined
  const followup = sameTurn?.elementClarification
  if (followup && !newQuestion.test(prompt) && !drawingAction.test(prompt.replace(quoted, '□')) && !refersToRecentElement(prompt, preview)) {
    const rows = choices(document, followup.prompt, followup.candidates.length ? followup.candidates : undefined)
    const number = ordinal.exec(prompt.trim())?.[1]
    const clean = prompt.replace(/[「『“」』”\s。！!]/gu, '')
    const matches = rows.filter(({ id, text, names, endpoints }) =>
      clean === id || clean === text.replace(/\s/gu, '') || names.some(name => clean === name.replace(/\s/gu, '')) ||
      (!!endpoints.length && endpoints.every(name => clean.includes(name.replace(/\s/gu, '')))))
    const index = number ? ('一二三四'.includes(number) ? '一二三四'.indexOf(number) : Number(number) - 1) : -1
    const numberedId = followup.numbered ? followup.candidates[index] : undefined
    const chosen = (numberedId && rows.find(({ id }) => id === numberedId)) || (matches.length === 1 && matches[0]) ||
      (selected.length === 1 && /^(?:就|用|是)?(?:我)?选中(?:的)?(?:这[根条个])?[。！!]?$/.test(clean)
        && rows.find(({ id }) => id === selected[0]))
    if (chosen) return { action: 'target' as const, id: chosen.id, prompt: followup.prompt }
    return clarify(document, followup.prompt, followup.candidates)
  }
  if (!refersToRecentElement(prompt, preview || (!selected.length && !!sameTurn?.elementRefs?.length))) return
  const reported = filterElementReferences(document, sameTurn?.elementRefs ?? [])
  const available = !reported.length && sameTurn ? referencesInText(document, prompt, sameTurn.text) : reported
  const rows = choices(document, prompt, available)
  if (rows.length === 1) return { action: 'target' as const, id: rows[0].id, prompt }
  return clarify(document, prompt, available)
}
