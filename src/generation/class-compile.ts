import { crossesNode } from '../core/checks'
import { emptyDiagram, makeEdge, makeNode, newId, validateDiagram } from '../core/model'
import { contentSize, memberText } from '../core/notation'
import { inspectUml } from '../core/uml-checks'
import { routeOrthogonal } from '../core/orthogonal-layout'
import { classRanks, validateClassSpec } from './class-spec'
import type { Candidate } from './compile'

export function compileClass(input: unknown, preferredColumns?: number, compact = false, layoutOrder?: string[]): Candidate {
  const spec = validateClassSpec(input),
    doc = emptyDiagram('class'),
    ranks = classRanks(spec)
  doc.title = spec.title
  const byKey = new Map(
    spec.classifiers.map(({ id, kind, name, abstract, attributes, operations }) => {
      const node = makeNode(kind, { x: 0, y: 0 })
      node.label = name
      if (compact) node.style.fontSize = 17
      node.classifier = {
        abstract,
        attributes: attributes.map((member) => ({ ...member, id: newId() })),
        operations: operations.map((member) => ({ ...member, id: newId() })),
      }
      const signatures = [
        name,
        ...node.classifier.attributes.map((m) => memberText(m, false)),
        ...node.classifier.operations.map((m) => memberText(m, true)),
      ]
      const textWidth = Math.max(
        ...signatures
          .flatMap((s) => s.split('\n'))
          .map((s) =>
            Array.from(s).reduce((width, char) => width + (/^[\x00-\xff]$/.test(char) ? node.style.fontSize * 0.58 : node.style.fontSize), 0),
          ),
      )
      node.width = Math.min(compact ? 336 : 448, Math.max(compact ? 158 : 218, Math.ceil((textWidth + 35) / 8) * 8))
      node.height = Math.max(compact ? 78 : 124, contentSize(node).height)
      if (node.height > 12000) throw Error(`「${name}」的成员区过长，请缩短成员签名或减少成员。`)
      return [id, node] as const
    }),
  )
  const horizontal = compact ? 105 : 160,
    vertical = compact ? 82 : 118,
    origin = 128
  const columns = preferredColumns ?? Math.min(4, Math.ceil(Math.sqrt(byKey.size)))
  const cell = Math.max(...[...byKey.values()].map((node) => node.width)) + horizontal
  const orderedIds = layoutOrder ?? [...byKey.keys()]
  const levels = [...new Set(ranks.values())].sort((a, b) => a - b)
  const rows = levels.flatMap((level) => {
    const nodes = orderedIds.filter((id) => ranks.get(id) === level).map((id) => byKey.get(id)!)
    return Array.from({ length: Math.ceil(nodes.length / columns) }, (_, i) =>
      nodes.slice(i * columns, (i + 1) * columns),
    )
  })
  const rowWidth = (row: typeof rows[number]) =>
    row.reduce((width, node) => width + node.width + horizontal, -horizontal)
  const width = Math.max(...rows.map(rowWidth))
  const rowGutters = [origin - 62]
  let y = origin
  for (const row of rows) {
    let x = origin + Math.round((width - rowWidth(row)) / 2)
    row.forEach((node, col) => {
      node.x = compact ? x : origin + col * cell + Math.round((cell - horizontal - node.width) / 2)
      node.y = y
      x += node.width + horizontal
    })
    y += Math.max(...row.map((node) => node.height)) + vertical
    rowGutters.push(y - vertical / 2)
  }
  doc.nodes = [...byKey.values()]
  doc.edges = spec.relations.map(({ source, target, kind, ...fields }) => ({
    ...makeEdge(byKey.get(source)!.id, byKey.get(target)!.id, kind),
    ...fields,
    ...(compact && { appearance: { fontSize: 16 } }),
  }))
  const columnGutters = compact
    ? [...new Set(doc.nodes.flatMap(({ x, width }) => [x - horizontal / 2, x + width + horizontal / 2]))]
    : Array.from({ length: columns + 1 }, (_, i) => origin - horizontal / 2 + i * cell)
  const { fallbacks, crowdedLabels } = routeOrthogonal(doc, columnGutters, rowGutters, undefined,
    compact && doc.edges.length <= 16)
  const document = validateDiagram(doc)
  const warnings = [
    ...spec.assumptions.map((assumption) => `待确认：${assumption}`),
    ...inspectUml(document).map(({ message }) => message),
  ]
  if (fallbacks || document.edges.some((edge) => crossesNode(document, edge)))
    warnings.push('部分关系需要手动调整路径，请核对是否穿过其他类框。')
  if (crowdedLabels) warnings.push('部分关系名称没有足够的排版空间，保存后可以拖动标注。')
  return { document, warnings: [...new Set(warnings)] }
}
