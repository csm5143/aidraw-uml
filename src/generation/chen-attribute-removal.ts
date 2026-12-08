import type { Diagram } from '../core/model'
import { layoutChen } from './chen-layout'
import { measureAiRoutes } from './ai-route-checks'

export function erAttributeRemovalIntent(prompt: string) {
  const parts = prompt.normalize('NFKC').replace(/\s+/gu, '').split(
    /[，,。；;！？!?]+|(?:然后|并且|并|再)(?=(?:把|将)?(?:重新|重排|重新排版|排好|调整|整理|优化|只保留|保留))/u,
  ).filter(Boolean)
  const target = /^(?:(?:这张|这个|当前|本张|上面|刚才|整张)(?:的)?)?(?:E-?R(?:总|总体)?图|总图|图)(?:中的?|里的?|上的?|的)?/iu
  const polite = /^(?:(?:请你|请|帮我|麻烦你|麻烦|我想|我)(?:帮我)?)/u
  const allAttributes = /^(?:(?:全部|所有)(?:的)?)?(?:实体和联系的)?属性(?:椭圆|节点|图形)?(?:全部|全都|都)?$/u
  const remove = /^(?:删掉|删去|删除|去掉|去除|移除|清除|省略|不要(?:有|带|显示|保留)?|不显示|不需要)了?/u
  const tail = /(?:全部|全都|都)?(?:删掉|删去|删除|去掉|去除|移除|省略|不画|不显示)(?:掉)?$/u
  const subset = /^(?:只|仅)(?:保留|展示|画)(?:实体(?:、|及|和|与|以及|、?再加)|实体)(?:联系|关系)(?:(?:、|及|和|与)?基数)?$/u
  const tidy = /^(?:(?:把|将|对)?(?:这张|当前|整张)?(?:总图|图|布局|排版|位置))?(?:重新)?(?:排版|排布局|排好布局|排好|排一下|排|重排布局|重排|布局|整理布局|优化布局|调整布局)(?:一下|好)?$/u
  const keep = /^(?:保留|保持)(?:现有|原有|原来|原先|原)?(?:布局|排版|位置)(?:不变)?$|^(?:原有|原)?(?:布局|排版|位置)(?:保持)?不变$|^不(?:要|用)?(?:动|改|调整|重排)(?:现有|原有|原)?(?:布局|排版|位置)$/u
  let clear = false
  let reflow = true
  for (const part of parts) {
    const command = part.replace(polite, '').replace(/(?:一下|吧|即可)$/u, '')
    const scope = command.replace(/^(?:把|将)/u, '').replace(target, '').replace(polite, '').replace(/^(?:只|仅)(?=删除|删掉|去掉|移除|省略)/u, '')
    const direct = remove.exec(scope)
    if ((direct && allAttributes.test(scope.slice(direct[0].length).replace(target, ''))) ||
      (tail.test(scope) && allAttributes.test(scope.replace(tail, ''))) ||
      subset.test(scope) ||
      /^(?:改成|改为|调整为)(?:无属性|不带属性|不含属性)的?(?:E-?R(?:总|总体)?图|总图)$/iu.test(scope)) {
      clear = true
    } else if (keep.test(command)) reflow = false
    else if (!tidy.test(command) &&
      !/^保留(?:所有|现有|原有)?实体(?:、|和|与|及)?(?:联系|关系)(?:(?:、|和|与|及)?基数)?$/u.test(command)) return
  }
  return clear ? { reflow } : undefined
}

export function isChenDiagram(doc: Diagram) {
  return doc.diagramType === 'er' && doc.nodes.some((node) => node.kind === 'erEntity') &&
    !doc.nodes.some((node) => node.kind === 'erTable')
}

export function removeChenAttributes(doc: Diagram, reflow: boolean) {
  if (!isChenDiagram(doc)) throw Error('这项操作适用于陈氏 E-R 图。')
  const fields = doc.nodes.filter((node) => node.kind === 'erAttribute')
  if (!fields.length) return []
  if (fields.some((node) => node.locked)) throw Error('图中有锁定的属性，请解锁这些属性再删除。')
  const ids = new Set(fields.map(({ id }) => id))
  const touches = (edge: Diagram['edges'][number]) => ids.has(edge.source) || ids.has(edge.target)
  if (doc.edges.some((edge) => touches(edge) && edge.kind !== 'erAttributeLink'))
    throw Error('部分属性还连接了其他图元，请先解除这些额外连线，再移除属性。')
  doc.edges = doc.edges.filter((edge) => !touches(edge))
  doc.nodes = doc.nodes.filter((node) => !ids.has(node.id))
  if (!reflow) return []

  const entityIds = new Set(doc.nodes.filter(({ kind }) => kind === 'erEntity').map(({ id }) => id))
  const edges = doc.edges.filter(({ kind }) => kind === 'erParticipation')
  const extraContent = doc.nodes.some(({ kind, locked, parentId }) =>
    locked || parentId || (kind !== 'erEntity' && kind !== 'erRelationship'),
  ) || doc.edges.length !== edges.length
  if (extraContent) return ['已删除属性。图中的锁定图元、编组或附加内容继续使用现有布局。']

  const reversed = new Set(edges.filter((edge) => !entityIds.has(edge.source)).map(({ id }) => id))
  const left = Math.min(...doc.nodes.map(({ x }) => x))
  const top = Math.min(...doc.nodes.map(({ y }) => y))
  const trial: Diagram = {
    ...doc,
    nodes: doc.nodes.map((node) => ({ ...node })),
    edges: edges.map((edge) => {
      const [source, target] = reversed.has(edge.id) ? [edge.target, edge.source] : [edge.source, edge.target]
      return { ...edge, source, target, routing: 'straight', vertices: [],
        sourceAnchor: { mode: 'auto' }, targetAnchor: { mode: 'auto' } }
    }),
  }
  const warnings = layoutChen(trial)
  const dx = left - Math.min(...trial.nodes.map(({ x }) => x))
  const dy = top - Math.min(...trial.nodes.map(({ y }) => y))
  const positions = new Map(trial.nodes.map((node) => [node.id, node]))
  for (const node of doc.nodes) {
    const position = positions.get(node.id)!
    node.x = position.x + dx
    node.y = position.y + dy
  }
  const paths = new Map(trial.edges.map((edge) => [edge.id, edge]))
  for (const edge of doc.edges) {
    const route = paths.get(edge.id)!
    const reverse = reversed.has(edge.id)
    edge.routing = route.routing
    edge.vertices = (reverse ? route.vertices.toReversed() : route.vertices).map(({ x, y }) => ({ x: x + dx, y: y + dy }))
    edge.sourceAnchor = reverse ? route.targetAnchor : route.sourceAnchor
    edge.targetAnchor = reverse ? route.sourceAnchor : route.targetAnchor
  }
  const { crossings } = measureAiRoutes(doc)
  if (crossings) warnings.push('还有 ' + crossings + ' 处连线交叉，可在预览中核对联系两端。')
  return warnings
}
