import { validateDiagram, type Diagram } from '../core/model'
import { validateSpec, type UseCaseSpec } from './spec'

// The same semantic protocol will accept future model outputs. X6 data is never part of it.
export function extractSpec(input: Diagram): UseCaseSpec {
  const doc = validateDiagram(input),
    boundaries = doc.nodes.filter((n) => n.kind === 'boundary')
  if (
    doc.diagramType !== 'usecase' ||
    boundaries.length > 1 ||
    boundaries[0]?.parentId ||
    doc.nodes.some((n) => n.kind === 'usecase' && n.parentId !== boundaries[0]?.id)
  )
    throw Error('读取结构支持无外框用例图或所有用例归属单个系统边界的用例图')
  const kinds = new Map(doc.nodes.map((n) => [n.id, n.kind]))
  return validateSpec({
    specVersion: 1,
    title: doc.title,
    ...(boundaries.length === 0 ? { systemBoundary: false } : {}),
    actors: doc.nodes.filter((n) => n.kind === 'actor').map((n) => ({ id: n.id, name: n.label })),
    usecases: doc.nodes.filter((n) => n.kind === 'usecase').map((n) => ({ id: n.id, name: n.label })),
    relations: doc.edges
      .filter((e) => !e.pendingRelation)
      .map((e) => ({
        kind: e.kind,
        source: e.kind === 'association' && kinds.get(e.source) === 'usecase' ? e.target : e.source,
        target: e.kind === 'association' && kinds.get(e.source) === 'usecase' ? e.source : e.target,
      })),
    assumptions: ['从当前图提取业务结构；新候选会重新排版，不保留原图的样式、锁定和手动路径'],
  })
}
