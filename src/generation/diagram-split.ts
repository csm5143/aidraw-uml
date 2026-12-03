import { dfdDiagramPattern, readDfdContext, readDfdProcessContext, type DfdContext } from '../core/dfd'
import { erDiagramPattern } from '../core/er'
import { clone, newId, validateDiagram, type Diagram, type DiagramType } from '../core/model'
import { contentSize } from '../core/notation'
import { layoutChen } from './chen-layout'
import { DFD_LIMITS } from './dfd-draft'
import type { Candidate } from './compile'

export type DiagramSplitPlan = {
  id: string
  title: string
  revision: number
  type: 'dfd' | 'er'
  items: {
    id: string
    title: string
    count?: number
    boundary?: DfdContext
    unavailable?: string
  }[]
}

const splitAction = /拆开|拆图|拆分(?:方案)?|分图|(?:拆|分)成.{0,10}(?:张|部分)/u

export function asksToSplitDrawing(prompt: string, kind?: DiagramType) {
  const commands = prompt.split(/[，,。；;！？!?\n]/u)
  const clauses = commands.filter((clause) => splitAction.test(clause))
  const negated = /(?:不要|不用|无需|不必|暂不|不想|别).{0,20}(?:拆|分图|分成)|不\s*(?:拆|分图|分成)/u
  if (!clauses.length || clauses.some((clause) => negated.test(clause)) || /怎么|如何|能不能解释/u.test(prompt)) return false
  const dfd = dfdDiagramPattern.test(prompt)
  const er = erDiagramPattern.test(prompt)
  if ((dfd && er) || (kind && (dfd && kind !== 'dfd' || er && kind !== 'er'))) return false
  return dfd || er || /太(?:挤|密|大|多)|大图|当前|整张|这张|按(?:加工|实体|属性|模块)/u.test(prompt)
}

function overviewId(doc: Diagram) {
  const ids = new Set(doc.nodes.map(({ id }) => id))
  let id = 'overview'
  while (ids.has(id)) id += '-overview'
  return id
}

export function describeSplit(doc: Diagram): DiagramSplitPlan | undefined {
  const common = { id: doc.id, title: doc.title, revision: doc.revision }
  if (doc.diagramType === 'dfd') {
    if (doc.dfdLevel === 'context') {
      const boundary = readDfdContext(doc)
      return {
        ...common,
        type: 'dfd',
        items: [
          {
            id: 'all',
            title: '首次分解',
            boundary,
            ...(boundary ? boundaryLimit(boundary) : { unavailable: '请先补全顶层图的系统输入与输出。' }),
          },
        ],
      }
    }
    const items = doc.nodes
      .filter(({ kind }) => kind === 'dfdProcess')
      .map((node) => {
        const title = [node.dfdNumber, node.label].filter(Boolean).join(' · ')
        try {
          const boundary = readDfdProcessContext(doc, node.dfdNumber ?? node.label, node.id)
          return { id: node.id, title, boundary, ...boundaryLimit(boundary) }
        } catch (error) {
          return {
            id: node.id,
            title,
            unavailable: error instanceof Error ? error.message : '父加工还需核对。',
          }
        }
      })
    if (items.length) return { ...common, type: 'dfd', items }
  }
  if (doc.diagramType === 'er') {
    const fields = new Map<string, number>()
    for (const edge of doc.edges.filter(({ kind }) => kind === 'erAttributeLink'))
      fields.set(edge.source, (fields.get(edge.source) ?? 0) + 1)
    const items = doc.nodes.flatMap((node) => {
      const count = node.erColumns?.length ?? fields.get(node.id)
      return count ? [{ id: node.id, title: node.label, count }] : []
    })
    if (items.length)
      return { ...common, type: 'er', items: [{ id: overviewId(doc), title: '系统联系总图' }, ...items] }
  }
}

function boundaryLimit(boundary: DfdContext) {
  if (boundary.flows.length > DFD_LIMITS.flows)
    return { unavailable: '边界流超过单图上限，请先在父图合并同类接口或改用多张独立子场景。' }
}

export function splitErDrawing(source: Diagram, itemId: string): Candidate {
  const plan = describeSplit(source)
  const item = plan?.type === 'er' && plan.items.find(({ id }) => id === itemId)
  if (!item) throw Error('图纸中没有这个拆分项，请重新查看拆分方案。')
  const document = clone(source)
  document.id = newId()
  document.revision = 0
  document.title = `${source.title.slice(0, 66)} · ${item.title.slice(0, 30)}`
  const overview = itemId === overviewId(source)
  if (overview) {
    document.nodes = document.nodes.filter(({ kind }) =>
      ['erEntity', 'erRelationship', 'erTable'].includes(kind),
    )
    document.edges = document.edges.filter(
      ({ kind }) => kind === 'erParticipation' || kind === 'erForeignKey',
    )
    for (const node of document.nodes) {
      if (!node.erColumns) continue
      node.erColumns = node.erColumns.filter(({ key }) => key && key !== 'none')
      // Crow's-foot attachments are relative to the original table bounds.
    }
  } else {
    document.erScope = 'module'
    document.edges = document.edges.filter(
      ({ kind, source: from }) => kind === 'erAttributeLink' && from === itemId,
    )
    const included = new Set([itemId, ...document.edges.map(({ target }) => target)])
    document.nodes = document.nodes.filter(({ id }) => included.has(id))
    const owner = document.nodes.find(({ id }) => itemId === id)
    if (owner?.kind === 'erTable') {
      owner.x = owner.y = 80
      owner.height = contentSize(owner).height
    }
  }
  const warnings = [
    overview
      ? '保留了全部实体联系和基数。属性详见分图。'
      : '此分图显示所选对象的属性。跨实体联系和基数请见总图。',
  ]
  // An isolated relationship with attributes keeps the original geometry and uses the source diamond.
  if (document.nodes.some(({ kind }) => kind === 'erEntity')) warnings.push(...layoutChen(document))
  return { document: validateDiagram(document), warnings }
}
