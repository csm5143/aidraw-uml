import type { AiTurn } from '../persistence/ai-history'

export const exactAiReceipt = /^(?:请(?:你|帮我)?\s*|帮我\s*)?(?:只|仅)(?:需)?(?:回复|回答)\s*[「“"][^」”"\r\n]{1,200}[」”"][。！!]?$/u
export const noDrawingChange = /(?:我)?(?:现在|本轮|暂时|先)?(?:请)?(?:不(?:要|用|必)?|别)(?:修改|改动|重画|改)(?:(?:当前|这张|这份)(?:的)?)?(?:图纸|图|画布)[。！!，,、：:；;\s]*/gu

export const drawingAction = /修改|改动|改成|改为|改名|重命名|更名|重画|新建|生成|绘制|画一张|画张|画出|加上|删(?:去|除|掉)|移除|新增|添加|调整|替换|拆分|分解|改接|移动|保存|应用|执行|同步|撤销|撤回|记住|记下|确认规则|(?:再|然后|并|顺便|继续)\s*(?:把|将|改|画|做)/u

export function temporaryMaterial(text: string) {
  const boundary = /\r?\n[ \t]*\r?\n/u.exec(text)
  if (!boundary) return
  const header = text.slice(0, boundary.index).trim()
  const marker = /(^|[。！？；;\n]\s*)(?:以下|下列)(?:材料|文字|文本|内容)(?:只|仅)(?:用于|供)(?:本轮|这轮|此次)(?:参考)?[，,。；;：:]\s*/u.exec(header)
  if (!marker) return
  const before = header.slice(0, marker.index + marker[1].trimEnd().length).trim()
  if (/[「『“"\x60]/u.test(before.replace(/「[^」]*」|『[^』]*』|“[^”]*”|"[^"]*"|\x60[^\x60]*\x60/gu, ''))) return
  const directive = header.slice(marker.index + marker[0].length).trim()
  const body = text.slice(boundary.index + boundary[0].length)
  if (!body.trim()) return
  const receipt = exactAiReceipt.test(directive
    .replace(noDrawingChange, '')
    .replace(/^(?:请)?(?:不(?:要|用)?|别)(?:记录|保存)(?:为|成)?(?:绘图)?规则[、，,]\s*/u, ''))
  return { before, header, directive, body, receipt }
}

export function temporaryRoutingText(text: string) {
  const material = temporaryMaterial(text)
  if (material?.receipt && !drawingAction.test(material.before)) return ''
  return material?.header ?? text
}

export function retainedMaterialText(text: string) {
  const material = temporaryMaterial(text)
  return material ? material.receipt || !material.directive ? material.before : material.header : text
}

export function asksForTemporaryMaterial(prompt: string) {
  return /(?:回查|找回|查一下|复述|引用|看看)[^。！？\n]{0,20}(?:上(?:一)?轮|上一次|刚才|之前|先前|前面)[^。！？\n]{0,14}(?:临时材料|临时文本|临时文字|当轮材料)/u.test(prompt)
}

// Work on a model-facing copy. Keep original order and IDs so replies and
// source lookups still refer to the same saved turns.
export function projectTemporaryTurns(turns: AiTurn[], preservePending = false) {
  const projected = [...turns]
  const laterUserScopes = new Set<string | undefined>()
  for (let index = turns.length - 1; index >= 0; index--) {
    const turn = turns[index]
    if (turn.role !== 'user') continue
    const material = temporaryMaterial(turn.text)
    const reply = turns[index + 1]
    const relatedReply = reply?.role === 'assistant' && reply.scopeId === turn.scopeId ? reply : undefined
    const isQuestion = relatedReply && (relatedReply.question || relatedReply.collectionQuestion)
    const pending = preservePending && isQuestion && !laterUserScopes.has(turn.scopeId)
    if (material && !pending)
      projected[index] = { ...turn, text: material.receipt || !material.directive ? material.before : material.header }
    // A lookup reuses the original only for its own turn. Its answer may quote the source again.
    const temporaryLookup = asksForTemporaryMaterial(turn.text) && !drawingAction.test(turn.text)
    if ((material || temporaryLookup) && relatedReply && !isQuestion &&
        !relatedReply.critique && !relatedReply.crossResult && !relatedReply.split && !relatedReply.splitPlanning &&
        !relatedReply.deliveryCollectionId &&
        (temporaryLookup || material?.receipt || !/^已(?:生成|准备|应用|保存|更新)/u.test(relatedReply.text)))
      projected[index + 1] = { ...relatedReply, text: '' }
    laterUserScopes.add(turn.scopeId)
  }
  return projected
}

// Old workspaces could copy the exact transcript into the coursework brief.
export function projectTemporaryBrief(brief: string, turns: AiTurn[]) {
  if (!brief) return brief
  let remaining = brief
  for (const { role, text } of turns) {
    if (role !== 'user') continue
    const material = temporaryMaterial(text)
    if (!material) continue
    const kept = material.receipt || !material.directive ? material.before : material.header
    if (remaining.includes(text)) {
      remaining = remaining.replaceAll(text, kept)
      continue
    }
    const beginning = remaining.lastIndexOf(material.header)
    if (beginning < 0) continue
    const tail = remaining.slice(beginning)
    // The stored brief may end in a clipped copy of this message.
    if (tail.length > material.header.length && text.startsWith(tail))
      remaining = remaining.slice(0, beginning) + kept
  }
  return remaining === brief ? brief : remaining.trim()
}
