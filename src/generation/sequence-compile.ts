import { messageBottom, SEQUENCE } from '../core/constraints'
import { emptyDiagram, makeEdge, makeNode, validateDiagram } from '../core/model'
import { wrapLabel } from '../core/text'
import { inspectUml } from '../core/uml-checks'
import { validateSequenceSpec, type SequenceMessage } from './sequence-spec'
import type { Candidate } from './compile'

const lineY = 64,
  origin = 90,
  minPitch = 376
const captionWidth = 260
const messageRowPadding = 32
const widthOf = (label: string, size: number) =>
  Array.from(label).reduce((sum, char) => sum + (/^[\x00-\xff]$/.test(char) ? size * 0.58 : size), 0)

export function compileSequence(input: unknown): Candidate {
  const spec = validateSequenceSpec(input)
  const doc = emptyDiagram('sequence')
  doc.title = spec.title
  const lifelines = new Map(
    spec.lifelines.map(({ id, name }) => {
      const n = makeNode('lifeline', { x: 0, y: lineY })
      n.label = name
      n.width = Math.max(162, Math.ceil(widthOf(name, n.style.fontSize) + 38))
      return [id, n] as const
    }),
  )
  const pitch = Math.max(minPitch, ...Array.from(lifelines.values(), ({ width }) => width + 90))
  let index = 0
  for (const node of lifelines.values()) {
    node.x = origin + index++ * pitch + (pitch - node.width) / 2
    doc.nodes.push(node)
  }

  let cursor = lineY + 77
  const addMessage = ({ source, target, kind, label }: SequenceMessage) => {
    const a = lifelines.get(source)!,
      b = lifelines.get(target)!
    const e = makeEdge(a.id, b.id, kind)
    const lines = wrapLabel(label, captionWidth, 12)
    const labelHeight = lines.length * 17
    e.label = label
    e.messageY = cursor + labelHeight + 18
    const self = a === b
    e.labelPosition = {
      distance: 0.5,
      offset: self
        ? -(Math.max(...lines.map((line) => widthOf(line, 12))) / 2 + 13)
        : (a.x > b.x ? 1 : -1) * (labelHeight / 2 + 9),
    }
    cursor = messageBottom(e) + (self ? Math.max(messageRowPadding, labelHeight / 2 + 8) : messageRowPadding)
    doc.edges.push(e)
  }
  for (const step of spec.steps) {
    if (step.type === 'message') {
      addMessage(step)
      continue
    }
    const all = step.operands.flatMap(({ messages }) => messages)
    const involved = all.flatMap(({ source, target }) => [lifelines.get(source)!, lifelines.get(target)!])
    const left = Math.min(...involved.map((n) => n.x)) - 26
    const ordinaryRight = Math.max(...involved.map((n) => n.x + n.width)) + 26
    const loopRight = Math.max(
      0,
      ...all
        .filter((m) => m.source === m.target)
        .map(({ source, label }) => {
          const n = lifelines.get(source)!
          const longest = Math.max(...wrapLabel(label, captionWidth, 12).map((line) => widthOf(line, 12)))
          return n.x + n.width / 2 + 52 + 26 + longest
        }),
    )
    const n = makeNode('fragment', { x: left, y: cursor + 6 })
    n.width = Math.max(310, Math.max(ordinaryRight, loopRight) - left)
    const [first, second] = step.operands
    const guardLines = (guard: string, gutter: number) =>
      wrapLabel(`[${guard}]`, n.width - gutter, n.style.fontSize).length
    cursor = n.y + Math.max(42, 26 + guardLines(first.guard, 100) * 20)
    first.messages.forEach(addMessage)
    const divider = cursor - n.y
    if (second) {
      cursor += 22 + guardLines(second.guard, 20) * 20
      second.messages.forEach(addMessage)
    }
    n.height = Math.max(cursor - n.y + 12, divider + 32)
    n.fragment = { operator: step.operator, guard: first.guard, elseGuard: second?.guard ?? '', divider }
    doc.nodes.push(n)
    cursor = n.y + n.height + 20
  }
  const height = Math.ceil(cursor - lineY + 54)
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
