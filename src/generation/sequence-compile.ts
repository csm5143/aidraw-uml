import { messageBottom, SEQUENCE } from '../core/constraints'
import { emptyDiagram, makeEdge, makeNode, validateDiagram } from '../core/model'
import { wrapLabel } from '../core/text'
import { inspectUml } from '../core/uml-checks'
import { validateSequenceSpec, type SequenceMessage } from './sequence-spec'
import type { Candidate } from './compile'
import { renderSvg } from '../export/export'
import { inspectPaper, thesisFigureFit } from '../export/paper-export'

const lineY = 64,
  origin = 90,
  minPitch = 376
const captionWidth = 260
const messageRowPadding = 32
const widthOf = (label: string, size: number) =>
  Array.from(label).reduce((sum, char) => sum + (/^[\x00-\xff]$/.test(char) ? size * 0.58 : size), 0)

export function compileSequence(input: unknown): Candidate {
  return placeSequence(validateSequenceSpec(input))
}

export function compileAiSequence(input: unknown): Candidate {
  const spec = validateSequenceSpec(input)
  let best = placeSequence(spec)
  const score = ({ document }: Candidate) => {
    const { width, height, layout } = renderSvg(document, {}, { collectLayout: true, paperWidthMm: thesisFigureFit.widthMm })
    const widthMm = Math.min(thesisFigureFit.widthMm, thesisFigureFit.heightMm * width / height)
    const report = inspectPaper(document, layout!, width, { ...thesisFigureFit, widthMm })
    return { pt: report.smallest ?? 0, issues: report.crowding.filter(({ kind }) => kind === '文字遮挡').length }
  }
  let previous = score(best)
  for (const font of [18, 22, 26]) {
    if (previous.pt >= thesisFigureFit.minPt && previous.issues === 0) break
    try {
      const candidate = placeSequence(spec, font)
      const next = score(candidate)
      if (next.issues <= previous.issues && next.pt > previous.pt) {
        best = candidate
        previous = next
      }
    } catch {
      // The original layout is still available for an unusually large sequence.
    }
  }
  return best
}

function placeSequence(spec: ReturnType<typeof validateSequenceSpec>, font?: number): Candidate {
  const compact = font !== undefined
  const captionFont = font ?? 12
  const rowPadding = compact ? 5 : messageRowPadding
  const doc = emptyDiagram('sequence')
  doc.title = spec.title
  const lifelines = new Map(
    spec.lifelines.map(({ id, name }) => {
      const n = makeNode('lifeline', { x: 0, y: lineY })
      n.label = name
      if (compact) n.style.fontSize = captionFont
      n.width = Math.max(compact ? 105 : 162, Math.ceil(widthOf(name, n.style.fontSize) + (compact ? 22 : 38)))
      return [id, n] as const
    }),
  )
  const pitch = Math.max(compact ? 150 : minPitch, ...Array.from(lifelines.values(), ({ width }) => width + (compact ? 22 : 90)))
  let index = 0
  for (const node of lifelines.values()) {
    node.x = origin + index++ * pitch + (pitch - node.width) / 2
    doc.nodes.push(node)
  }

  let cursor = lineY + (compact ? 54 : 77)
  const addMessage = ({ source, target, kind, label }: SequenceMessage) => {
    const a = lifelines.get(source)!,
      b = lifelines.get(target)!
    const e = makeEdge(a.id, b.id, kind)
    const self = a === b
    const width = compact ? Math.min(captionWidth, Math.max(64, self ? 150 : Math.abs(a.x + a.width / 2 - b.x - b.width / 2) - 24)) : captionWidth
    const lines = wrapLabel(label, width, captionFont)
    const lineHeight = captionFont * 17 / 12
    const labelHeight = compact ? captionFont + (lines.length - 1) * lineHeight : lines.length * 17
    e.label = label
    if (compact) {
      e.labelWrapWidth = width
      e.appearance = { fontSize: captionFont }
    }
    e.messageY = Math.max(lineY + SEQUENCE.header, cursor + labelHeight + (compact ? 8 : 18))
    e.labelPosition = {
      distance: 0.5,
      offset: self
        ? -(Math.max(...lines.map((line) => widthOf(line, captionFont))) / 2 + 13)
        : (a.x > b.x ? 1 : -1) * (labelHeight / 2 + (compact ? 4 : 9)),
    }
    cursor = messageBottom(e) + (self ? Math.max(rowPadding, labelHeight / 2 + 8) : rowPadding)
    doc.edges.push(e)
  }
  for (const step of spec.steps) {
    if (step.type === 'message') {
      addMessage(step)
      continue
    }
    const all = step.operands.flatMap(({ messages }) => messages)
    const involved = all.flatMap(({ source, target }) => [lifelines.get(source)!, lifelines.get(target)!])
    const left = Math.min(...involved.map((n) => n.x)) - (compact ? 15 : 26)
    const ordinaryRight = Math.max(...involved.map((n) => n.x + n.width)) + (compact ? 15 : 26)
    const loopRight = Math.max(
      0,
      ...all
        .filter((m) => m.source === m.target)
        .map(({ source, label }) => {
          const n = lifelines.get(source)!
          const longest = Math.max(...wrapLabel(label, compact ? 150 : captionWidth, captionFont).map((line) => widthOf(line, captionFont)))
          return n.x + n.width / 2 + 52 + 26 + longest
        }),
    )
    const n = makeNode('fragment', { x: left, y: cursor + 6 })
    n.width = Math.max(compact ? 235 : 310, Math.max(ordinaryRight, loopRight) - left)
    if (compact) n.style.fontSize = captionFont
    const [first, second] = step.operands
    const guardLines = (guard: string, gutter: number) =>
      wrapLabel(`[${guard}]`, n.width - gutter, n.style.fontSize).length
    cursor = n.y + Math.max(32, (compact ? 13 : 26) + guardLines(first.guard, 100) * (compact ? captionFont * 1.4 : 20))
    first.messages.forEach(addMessage)
    const divider = Math.max(60, cursor - n.y + (compact ? 6 : 0))
    if (second) {
      cursor = n.y + divider + (compact ? 13 : 22) + guardLines(second.guard, 20) * (compact ? captionFont * 1.4 : 20)
      second.messages.forEach(addMessage)
    }
    n.height = Math.max(cursor - n.y + 12, divider + 32)
    n.fragment = { operator: step.operator, guard: first.guard, elseGuard: second?.guard ?? '', divider }
    doc.nodes.push(n)
    cursor = n.y + n.height + (compact ? 7 : 20)
  }
  const height = Math.ceil(cursor - lineY + (compact ? 20 : 54))
  if (height > SEQUENCE.maximumHeight) throw Error('时序图超出高度上限，请拆分场景或缩短文字。')
  for (const n of lifelines.values()) n.height = Math.max(160, height)
  const document = validateDiagram(doc)
  const used = new Set(document.edges.flatMap(({ source, target }) => [source, target]))
  const unused = [...lifelines.values()].filter((n) => !used.has(n.id)).map((n) => n.label)
  const warnings = [
    ...spec.assumptions.map((value) => `待确认：${value}`),
    ...inspectUml(document).map(({ message }) => message),
  ]
  if (unused.length) warnings.push(`这些生命线尚无消息：${unused.join('、')}。`)
  return { document, warnings: [...new Set(warnings)] }
}
