import { isContainer } from './swimlanes'
import { inspectUml } from './uml-checks'
import { pathPoints } from './geometry'
import { freeLinePoints } from './free-lines'
import {
  worldPosition,
  inspectDiagram,
  type Diagram,
  type DiagramEdge,
  type Issue,
  type Point,
} from './model'
import { hasAncestor, isNestedContainer } from './containment'
import { edgeDiagramType } from './uml'
import { inspectDfd, inspectDfdParent, isDfdBubble } from './dfd'
import { inspectEr } from './er'
import { inspectFlowchart } from './flowchart'
import { dfdCaptionConflicts } from './orthogonal-layout'

function hitsEllipse(
  a: { x: number; y: number },
  b: { x: number; y: number },
  center: { x: number; y: number },
  rx: number,
  ry: number,
) {
  const x = (a.x - center.x) / rx,
    y = (a.y - center.y) / ry,
    dx = (b.x - a.x) / rx,
    dy = (b.y - a.y) / ry
  const length = dx * dx + dy * dy
  const t = length ? Math.min(1, Math.max(0, -(x * dx + y * dy) / length)) : 0
  return (x + t * dx) ** 2 + (y + t * dy) ** 2 <= 1
}

export function crossesNode(doc: Diagram, edge: DiagramEdge, actualRoute?: Point[]): boolean {
  const points =
    actualRoute ??
    (edge.kind === 'freeLine'
      ? freeLinePoints(doc, edge)
      : pathPoints(doc, edge.source, edge.target, edge.sourceAnchor, edge.targetAnchor, edge.vertices))
  const type = edgeDiagramType(doc, edge)
  const nestedEdge =
    doc.diagramType === 'schematic' ||
    type === 'component' ||
    type === 'deployment' ||
    type === 'package' ||
    type === 'composite' ||
    type === 'profile'
  const endpoints = nestedEdge ? doc.nodes.filter((n) => n.id === edge.source || n.id === edge.target) : []
  for (const n of doc.nodes.filter(
    (n) =>
      n.kind !== 'freehand' &&
      n.kind !== 'vectorPath' &&
      n.id !== edge.source &&
      n.id !== edge.target &&
      (!isContainer(n) ||
        (nestedEdge &&
          isNestedContainer(n.kind) &&
          !endpoints.some((endpoint) => hasAncestor(doc, n.id, endpoint)))),
  )) {
    const p = worldPosition(n, doc.nodes)
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1],
        b = points[i]
      if (n.kind === 'usecase' || n.kind === 'ellipse' || n.kind === 'circle' || n.kind === 'erAttribute' || isDfdBubble(n)) {
        const rx = n.width / 2,
          ry = n.height / 2
        if (hitsEllipse(a, b, { x: p.x + rx, y: p.y + ry }, rx + 4, ry + 4)) return true
        continue
      }
      let lo = 0,
        hi = 1
      for (const [start, delta, min, max] of [
        [a.x, b.x - a.x, p.x - 4, p.x + n.width + 4],
        [a.y, b.y - a.y, p.y - 4, p.y + n.height + 4],
      ]) {
        if (Math.abs(delta) < 1e-8) {
          if (start < min || start > max) hi = -1
        } else {
          const x = (min - start) / delta,
            y = (max - start) / delta
          lo = Math.max(lo, Math.min(x, y))
          hi = Math.min(hi, Math.max(x, y))
        }
      }
      if (lo <= hi) return true
    }
  }
  return false
}

export function inspectDrawing(doc: Diagram, parent?: Diagram | null): Issue[] {
  const parentIssue = parent !== undefined ? inspectDfdParent(doc, parent) : undefined
  const dfdIssues = inspectDfd(doc)
  const issues = [
    ...inspectDiagram(doc).map((issue) => ({ ...issue, code: 'drawing.basic', ids: [issue.id] })),
    ...inspectUml(doc),
    ...inspectEr(doc),
    ...(doc.diagramType === 'flowchart' ? inspectFlowchart(doc) : []),
    ...(parent && doc.dfdContext?.parentDiagramId === parent.id
      ? dfdIssues.filter(({ code }) => code !== 'dfd.unbalanced')
      : dfdIssues),
    ...(parentIssue ? [parentIssue] : []),
  ]
  if (doc.diagramType === 'sequence') return issues
  const cost = doc.nodes.length * doc.edges.reduce((sum, edge) => sum + edge.vertices.length + 1, 0)
  if (cost > 150000) {
    issues.push({
      id: doc.nodes[0]?.id ?? '',
      severity: 'info',
      message: '图纸较复杂，本次跳过穿图扫描；请人工查看连线路径',
    })
    return issues
  }
  for (const edge of doc.edges)
    if (!edge.pendingRelation && edge.messageY === undefined && crossesNode(doc, edge))
      issues.push({
        id: edge.id,
        code: 'drawing.edge-through-shape',
        severity: 'info',
        message: '连线可能经过其他图形，请定位后核对路径',
      })
  for (const { id, caption } of dfdCaptionConflicts(doc))
    issues.push({ id, code: 'dfd.crowded-caption', severity: 'info', message: `数据流名称「${caption}」与图形、标签或走线太近。` })
  return issues
}
