import { crossesNode } from '../../src/core/checks'
import { pathPoints } from '../../src/core/geometry'
import { compileActivity } from '../../src/generation/activity-compile'
import { parseActivityPaste } from '../../src/generation/activity-paste'
import { validateActivityDraft } from '../../src/generation/activity-spec'
import { compileClass } from '../../src/generation/class-compile'
import { compileSpec } from '../../src/generation/compile'
import { compileSequence } from '../../src/generation/sequence-compile'
import { compileState } from '../../src/generation/state-compile'
import { campusCoursework } from './coursework-campus'
import { room } from './coursework-room'

function activity(text, title) {
  const { imported, problems } = parseActivityPaste(text, title)
  if (!imported || imported.notes.length) throw Error(JSON.stringify(problems ?? imported.notes))
  const { spec, problems: validation } = validateActivityDraft(imported.draft)
  if (!spec) throw Error(JSON.stringify(validation))
  return compileActivity(spec)
}

export function courseworkCases() {
  const started = performance.now()
  const { usecase, class: classSpec, sequence, state } = campusCoursework
  const actors = room.actors.map((name, i) => ({ id: 'a' + i, name }))
  const usecases = room.usecases.map(([name], i) => ({ id: 'u' + i, name }))
  const cases = [
    ['v017-campus-usecase', compileSpec(usecase)],
    ['v017-campus-activity', activity(campusCoursework.activity, usecase.title + ' · 活动图')],
    ['v017-campus-class', compileClass(classSpec)],
    ['v017-campus-sequence', compileSequence(sequence)],
    ['v017-campus-state', compileState(state)],
    [
      'v017-room-usecase',
      compileSpec({
        specVersion: 1,
        title: room.title + ' · 用例图',
        actors,
        usecases,
        relations: room.usecases.flatMap(([, roles], index) =>
          roles.map((i) => ({ kind: 'association', source: actors[i].id, target: usecases[index].id })),
        ),
        assumptions: [],
      }),
    ],
    ['v017-room-activity', activity(room.activity, room.title + ' · 活动图')],
  ]
  return {
    compileMs: Math.round(performance.now() - started),
    cases: cases.map(([key, candidate]) => ({ key, ...candidate })),
  }
}

export function courseworkMetrics({ cases, compileMs }) {
  return {
    compileMs,
    diagrams: cases.map(({ key, document, warnings }) => ({
      key,
      nodes: document.nodes.length,
      edges: document.edges.length,
      crossings:
        document.diagramType === 'sequence'
          ? null
          : document.edges
              .filter((edge) => crossesNode(document, edge))
              .map((edge) =>
                [edge.source, edge.target].map((id) => document.nodes.find((n) => n.id === id).label),
              ),
      warnings,
    })),
  }
}

export function associationInterference(document) {
  const segments = document.edges.map((edge) => {
    const points = pathPoints(
      document,
      edge.source,
      edge.target,
      edge.sourceAnchor,
      edge.targetAnchor,
      edge.vertices,
    )
    return points.slice(1).map((point, i) => [points[i], point])
  })
  const delta = (a, b) => [b.x - a.x, b.y - a.y]
  const det = ([x, y], [u, v]) => x * v - y * u
  const project = ([x, y], [u, v]) => x * u + y * v
  const inside = (value) => value > 0.0001 && value < 0.9999
  const same = (a, b) => Math.hypot(...delta(a, b)) < 0.001
  let crossings = 0
  let overlap = 0
  let closeDepartures = 0
  for (const [i, route] of segments.entries())
    for (const other of segments.slice(0, i))
      for (const [a, b] of route)
        for (const [c, d] of other) {
          const u = delta(a, b)
          const v = delta(c, d)
          const ac = delta(a, c)
          const length = Math.hypot(...u)
          const otherLength = Math.hypot(...v)
          if (length < 0.001 || otherLength < 0.001) continue
          const determinant = det(u, v)
          // Count long rays sharing a terminal and diverging by less than roughly ten degrees.
          if (length >= 24 && otherLength >= 24 && Math.abs(determinant) < 0.18 * length * otherLength) {
            const alignment = project(u, v)
            if ((same(a, c) || same(b, d)) && alignment > 0) closeDepartures++
            if ((same(a, d) || same(b, c)) && alignment < 0) closeDepartures++
          }
          if (Math.abs(determinant) >= 0.001) {
            if (inside(det(ac, v) / determinant) && inside(det(ac, u) / determinant)) crossings++
          } else if (Math.abs(det(u, ac)) / length < 0.001) {
            const first = project(u, ac) / length
            const last = project(u, delta(a, d)) / length
            overlap += Math.max(
              0,
              Math.min(length, Math.max(first, last)) - Math.max(0, Math.min(first, last)),
            )
          }
        }
  return { crossings, overlap, closeDepartures }
}
