import { crossesNode } from '../core/checks'
import { clone, type Diagram } from '../core/model'
import { thesisFigureFontWarning } from '../export/paper-export'
import { measureAiRoutes } from './ai-route-checks'
import { layoutUseCaseGroups } from './layout'
import { routeUseCaseRelations } from './routing'

export function fitUseCasePaper(document: Diagram) {
  if (document.diagramType !== 'usecase' || !thesisFigureFontWarning(document)) return
  const actors = document.nodes.filter(({ kind }) => kind === 'actor')
  const usecases = document.nodes.filter(({ kind }) => kind === 'usecase')
  const frames = document.nodes.filter(({ kind }) => kind === 'boundary')
  if (
    actors.length !== 1 ||
    frames.length > 1 ||
    actors.length + usecases.length + frames.length !== document.nodes.length ||
    document.edges.some(({ kind }) => !['association', 'include', 'extend'].includes(kind))
  )
    return
  const items = (nodes: typeof actors) => nodes.map(({ id, label }) => ({ id, name: label }))
  const layout = layoutUseCaseGroups(
    {
      specVersion: 1,
      title: document.title,
      actors: items(actors),
      usecases: items(usecases),
      relations: document.edges.map(({ kind, source, target }) => ({ kind, source, target })),
      assumptions: [],
    },
    true,
  )
  if (!layout || !layout.usecases.length) return

  const draft = clone(document)
  const frame = draft.nodes.find(({ kind }) => kind === 'boundary')
  if (frame && usecases.some(({ parentId }) => parentId !== frame.id)) return
  if (frame) {
    frame.x = Math.min(...layout.usecases.map(({ x }) => x)) - 30
    frame.y = Math.min(...layout.usecases.map(({ y }) => y)) - 54
    frame.width = Math.max(...layout.usecases.map(({ x, width }) => x + width)) - frame.x + 30
    frame.height = Math.max(...layout.usecases.map(({ y, height }) => y + height)) - frame.y + 30
  }
  for (const { id, x, y, width, height } of [...layout.actors, ...layout.usecases]) {
    const node = draft.nodes.find((item) => item.id === id)!
    const parent = node.parentId === frame?.id ? frame : undefined
    Object.assign(node, { x: x - (parent?.x ?? 0), y: y - (parent?.y ?? 0), width, height })
  }
  for (const edge of draft.edges) {
    edge.sourceAnchor = { mode: 'auto' }
    edge.targetAnchor = { mode: 'auto' }
    edge.routing = 'straight'
    edge.vertices = []
  }
  const warnings = routeUseCaseRelations(draft)
  const old = measureAiRoutes(document),
    next = measureAiRoutes(draft)
  if (
    thesisFigureFontWarning(draft) ||
    next.crossings > old.crossings ||
    next.overlap > old.overlap ||
    draft.edges.some((edge) => crossesNode(draft, edge))
  )
    return
  return { document: draft, warnings }
}
