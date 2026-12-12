import { renderSvg } from '../export/export'
import { inspectPaper, thesisFigureFit } from '../export/paper-export'
import { crossesNode } from '../core/checks'
import { compileActivity } from './activity-compile'
import { type ActivitySpec, END, validateActivity } from './activity-spec'
import { compareToOtherPaths, measureAiRoutes, routePoints } from './ai-route-checks'
import { clone, worldPosition } from '../core/model'
import { routeOrthogonal } from '../core/orthogonal-layout'
import { compileSpec, type Candidate } from './compile'
import { validateSpec } from './spec'
import { compileState } from './state-compile'
import { STATE_LIMITS, validateStateSpec } from './state-spec'
import { compileClass } from './class-compile'
import { validateClassSpec } from './class-spec'
import { deduplicateClassDraft } from './class-source'
import { compileComponent, validateComponentDraft } from './component-draft'
import { compileDeployment, validateDeploymentDraft } from './deployment-draft'
import { compilePackage, validatePackageDraft } from './package-draft'
import { compileObject, validateObjectDraft } from './object-draft'
import { compileCommunication, validateCommunicationDraft } from './communication-draft'
import { compileProfile, validateProfileDraft } from './profile-draft'
import { compileComposite, validateCompositeDraft } from './composite-draft'
import { fitUseCasePaper } from './usecase-paper-layout'

function quality(candidate: Candidate) {
  const { document, warnings } = candidate
  const { crossings, overlap, closeParallel } = measureAiRoutes(document)
  return [
    document.edges.filter((e) => crossesNode(document, e)).length,
    crossings,
    overlap,
    warnings.filter((w) => /标注.*(?:空间|调整)|名称没有足够/.test(w)).length,
    closeParallel >= 24 ? closeParallel : 0,
  ]
}

function improves(next: number[], previous: number[]) {
  const difference = next.findIndex((value, i) => Math.abs(value - previous[i]) > 0.001)
  return difference >= 0 && next[difference] < previous[difference]
}

function bestLayout(base: Candidate, variants: Iterable<() => Candidate>) {
  let best = base
  let score = quality(best)
  for (const build of variants) {
    if (score.every((value) => value === 0)) break
    let alternative: Candidate
    try {
      alternative = build()
    } catch {
      // The already validated original is usable if an alternate layout cannot fit.
      continue
    }
    const next = quality(alternative)
    if (improves(next, score)) {
      best = alternative
      score = next
    }
  }
  return best
}

function refineStructuralRoutes(candidate: Candidate) {
  let best = candidate
  let score = quality(best)
  if (score.every((value) => value === 0)) return best
  const { document } = candidate
  const paths = document.edges.map((edge) => routePoints(document, edge))
  const conflicts = document.edges
    .map((edge, i) => {
      const route = compareToOtherPaths(paths.filter((_, j) => i !== j))(paths[i])
      const cost =
        10000 * Number(crossesNode(document, edge)) +
        1000 * route.crossings +
        10 * route.overlap +
        route.closeParallel
      return { id: edge.id, cost }
    })
    .filter(({ cost }) => cost > 0)
    .sort((a, b) => b.cost - a.cost)
  const boxes = document.nodes.map((node) => ({ ...node, ...worldPosition(node, document.nodes) }))
  const columns = [...new Set(boxes.flatMap(({ x, width }) => [x - 40, x + width + 40]))]
  const rows = [...new Set(boxes.flatMap(({ y, height }) => [y - 40, y + height + 40]))]
  for (const { id } of conflicts.slice(0, 6)) {
    const draft = clone(best.document)
    const result = routeOrthogonal(draft, columns, rows, new Set([id]))
    if (result.fallbacks || result.crowdedLabels) continue
    const alternative = { ...best, document: draft }
    const next = quality(alternative)
    if (!improves(next, score)) continue
    best = alternative
    score = next
    if (score.every((value) => value === 0)) break
  }
  return best
}

export function compileAiProfile(input: unknown) {
  const spec = validateProfileDraft(input)
  return refineStructuralRoutes(bestLayout(compileProfile(spec), [() => compileProfile(spec, true)]))
}

export function compileAiObject(input: unknown) {
  const spec = validateObjectDraft(input)
  function* alternatives() {
    for (const columns of [2, 4, 1]) {
      if (columns <= spec.instances.length) yield () => compileObject(spec, columns)
    }
    if (spec.instances.length > 3) yield () => compileObject(spec, 3, true)
  }
  return refineStructuralRoutes(bestLayout(compileObject(spec, 3), alternatives()))
}

export function compileAiCommunication(input: unknown) {
  const spec = validateCommunicationDraft(input)
  function* alternatives() {
    for (const columns of [2, 4, 1])
      if (columns <= spec.participants.length) yield () => compileCommunication(spec, columns)
    if (spec.participants.length > 3) yield () => compileCommunication(spec, 3, true)
  }
  return refineStructuralRoutes(bestLayout(compileCommunication(spec, 3), alternatives()))
}

export function compileAiComposite(input: unknown) {
  const spec = validateCompositeDraft(input)
  function* alternatives() {
    for (const columns of [2, 4, 1])
      if (columns <= spec.parts.length) yield () => compileComposite(spec, columns)
    if (spec.parts.length > 2) yield () => compileComposite(spec, 3, true)
  }
  return bestLayout(compileComposite(spec, 3), alternatives())
}

export function compileAiUseCases(input: unknown) {
  const spec = validateSpec(input)
  function* alternatives() {
    if (spec.systemBoundary || !spec.relations.some(({ kind }) => kind === 'include' || kind === 'extend')) {
      for (const columns of [1, 3, 2]) yield () => compileSpec(spec, columns, false)
    }
    for (let index = 1; index <= Math.min(4, spec.actors.length - 1); index++) {
      const actors = [...spec.actors.slice(index), ...spec.actors.slice(0, index)]
      yield () => compileSpec({ ...spec, actors }, undefined, false)
    }
  }
  const candidate = bestLayout(compileSpec(spec, undefined, false), alternatives())
  const paper = fitUseCasePaper(candidate.document)
  return paper ? { document: paper.document, warnings: [...new Set([...candidate.warnings, ...paper.warnings])] } : candidate
}

function orderedSteps(spec: ActivitySpec, reverse: boolean) {
  const successors = (step: ActivitySpec['steps'][number]) =>
    step.kind === 'action' ? [step.next] : step.branches.map((b) => b.target)
  const pending = new Map(spec.steps.map((s) => [s.id, 0]))
  for (const step of spec.steps) {
    for (const target of successors(step)) if (target !== END) pending.set(target, pending.get(target)! + 1)
  }
  const result = [spec.steps[0]]
  pending.delete(spec.steps[0].id)
  while (pending.size) {
    const last = result.at(-1)!
    for (const target of successors(last)) {
      const count = pending.get(target)
      if (count !== undefined) pending.set(target, count - 1)
    }
    const ready = spec.steps.filter((s) => pending.get(s.id) === 0)
    if (!ready.length) return spec.steps // Cyclic flows keep their original order.
    const next = reverse ? ready.at(-1)! : ready[0]
    result.push(next)
    pending.delete(next.id)
  }
  return result
}

export function compileAiActivity(input: unknown) {
  const base = compileActivity(input)
  const { spec } = validateActivity(input)
  if (!spec) return base
  function* alternatives(spec: ActivitySpec) {
    const first = orderedSteps(spec, false),
      last = orderedSteps(spec, true)
    const seen = new Set<string>()
    for (const [steps, separate] of [
      [first, false],
      [first, true],
      [last, true],
      [spec.steps, true],
      [last, false],
    ] as const) {
      const key = JSON.stringify([separate, steps.map((s) => s.id)])
      if (seen.has(key) || (!separate && steps.every((s, i) => s.id === spec.steps[i].id))) continue
      seen.add(key)
      yield () => compileActivity({ ...spec, steps }, separate)
    }
  }
  return bestLayout(base, alternatives(spec))
}

export function compileAiState(input: unknown) {
  const spec = validateStateSpec(input)
  function* alternatives() {
    yield () => compileState(spec, true)
    yield () => compileState({ ...spec, states: spec.states.toReversed() })
    const states = [...spec.states],
      transitions = [...spec.transitions]
    for (const state of spec.states) {
      if (state.kind !== 'stateFinal') continue
      const incoming = transitions.flatMap((t, i) => (t.target === state.id ? [i] : []))
      if (incoming.length < 2 || states.length + incoming.length - 1 > STATE_LIMITS.states) continue
      for (const index of incoming.slice(1)) {
        let id = `ending-${index}`
        while (states.some((node) => node.id === id)) id += '-'
        states.push({ id, kind: 'stateFinal' })
        transitions[index] = { ...transitions[index], target: id }
      }
    }
    if (states.length !== spec.states.length) {
      yield () => compileState({ ...spec, states, transitions }, true)
      yield () => compileState({ ...spec, states, transitions })
      yield () => compileState({ ...spec, states: states.toReversed(), transitions })
    }
    yield () => compileState({ ...spec, states: states.toReversed(), transitions: transitions.toReversed() })
  }
  return refineStructuralRoutes(bestLayout(compileState(spec), alternatives()))
}

export function compileAiClass(input: unknown) {
  const spec = deduplicateClassDraft(validateClassSpec(input))
  const adjacency = new Map(spec.classifiers.map(({ id }) => [id, new Map<string, number>()]))
  for (const { kind, source, target } of spec.relations) {
    if (source === target) continue
    const weight = kind === 'dependency' ? 1 : kind === 'generalization' || kind === 'realization' ? 4 : 3
    for (const [from, to] of [[source, target], [target, source]])
      adjacency.get(from)!.set(to, (adjacency.get(from)!.get(to) ?? 0) + weight)
  }
  const strength = (id: string) => [...adjacency.get(id)!.values()].reduce((sum, weight) => sum + weight, 0)
  const ordered = new Set<string>()
  for (const { id } of spec.classifiers.toSorted((a, b) => strength(b.id) - strength(a.id))) {
    if (ordered.has(id)) continue
    const queue = [id]
    ordered.add(id)
    for (const current of queue)
      for (const [neighbor] of [...adjacency.get(current)!].sort((a, b) => b[1] - a[1])) {
        if (ordered.has(neighbor)) continue
        ordered.add(neighbor)
        queue.push(neighbor)
      }
  }
  const clustered = [...ordered]
  const score = ({ document }: Candidate) => {
    const { width, height, layout } = renderSvg(document, {}, { collectLayout: true, paperWidthMm: thesisFigureFit.widthMm })
    const widthMm = Math.min(thesisFigureFit.widthMm, thesisFigureFit.heightMm * width / height)
    const paper = inspectPaper(document, layout!, width, { ...thesisFigureFit, widthMm })
    const route = measureAiRoutes(document)
    return [
      document.edges.filter((edge) => crossesNode(document, edge)).length,
      route.overlap,
      paper.crowding.filter(({ kind }) => kind === '文字遮挡').length,
      route.crossings,
      -Number(paper.smallest ?? 0),
    ]
  }
  let best = compileClass(spec)
  let quality = score(best)
  const columns = Math.min(4, Math.ceil(Math.sqrt(spec.classifiers.length)))
  const variants = [
    () => compileClass(spec, columns, true, clustered),
    () => compileClass(spec, columns, true),
    () => compileClass({ ...spec, relations: spec.relations.toReversed() }, columns, true, clustered),
    () => compileClass({ ...spec, relations: spec.relations.toReversed() }),
    () => compileClass(spec, undefined, false, spec.classifiers.map(({ id }) => id).reverse()),
    ...(columns > 2 ? [() => compileClass(spec, columns - 1, true, clustered), () => compileClass(spec, columns - 1, true)] : []),
    ...(spec.classifiers.length >= 7 && columns < 4 ? [() => compileClass(spec, columns + 1, true, clustered)] : []),
  ]
  for (const build of variants) {
    const alternative = build()
    const next = score(alternative)
    if (improves(next, quality)) {
      best = alternative
      quality = next
    }
  }
  const refined = refineStructuralRoutes(best)
  return refined === best || !improves(score(refined), quality) ? best : refined
}

export function compileAiComponent(input: unknown) {
  const spec = validateComponentDraft(input)
  const columns = Math.min(4, Math.ceil(Math.sqrt(spec.nodes.length)))
  const neighbours = (id: string) =>
    spec.relations.flatMap((edge) =>
      edge.source === id ? [edge.target] : edge.target === id ? [edge.source] : [],
    )
  const grouped = new Set<string>()
  for (const { id } of spec.nodes) {
    if (grouped.has(id)) continue
    const queue = [id]
    grouped.add(id)
    for (const current of queue)
      for (const neighbour of neighbours(current))
        if (!grouped.has(neighbour)) {
          grouped.add(neighbour)
          queue.push(neighbour)
        }
  }
  const byId = new Map(spec.nodes.map((n) => [n.id, n]))
  const clustered = [...grouped].map((id) => byId.get(id)!)
  function* variants() {
    if (spec.groups?.length) {
      const roots = nestedRelationshipRows([...spec.groups, ...spec.nodes], spec.relations)
      if (roots) {
        yield () => compileComponent(spec, columns, spec.nodes, undefined, false, roots)
        yield () => compileComponent(spec, columns, spec.nodes, undefined, true, roots)
      }
    }
    const layers = spec.groups?.length
      ? undefined
      : relationshipLayers(
          spec.nodes.map(({ id }) => id),
          spec.relations,
          true,
        )
    if (layers) {
      for (const horizontal of [true, false]) {
        for (const reverse of [false, true]) {
          const slots = new Map<string, { column: number; row: number }>()
          layers.forEach((layer, level) => {
            const ordered = reverse ? layer.toReversed() : layer
            ordered.forEach((id, i) =>
              slots.set(id, horizontal ? { column: level, row: i } : { column: i, row: level }),
            )
          })
          const width = horizontal ? layers.length : Math.max(...layers.map((layer) => layer.length))
          yield () => compileComponent(spec, width, spec.nodes, slots)
          yield () => compileComponent(spec, width, spec.nodes, slots, true)
        }
      }
    }
    yield () => compileComponent(spec, columns, clustered)
    for (const width of [2, 3, 4])
      if (width !== columns && width <= spec.nodes.length)
        yield () => compileComponent(spec, width, clustered)
    yield () => compileComponent(spec, columns, clustered.toReversed())
    yield () => compileComponent(spec, columns, spec.nodes, undefined, true)
    yield () => compileComponent(spec, columns, clustered, undefined, true)
  }
  return refineStructuralRoutes(bestLayout(compileComponent(spec, columns), variants()))
}

function relationshipLayers(
  ids: string[],
  relations: { source: string; target: string }[],
  compactSources = false,
) {
  if (ids.length < 2) return
  const next = new Map(ids.map((id) => [id, new Set<string>()]))
  const pending = new Map(ids.map((id) => [id, 0]))
  for (const { source, target } of relations) {
    if (next.get(source)!.has(target)) continue
    next.get(source)!.add(target)
    pending.set(target, pending.get(target)! + 1)
  }
  const queue = [...pending].flatMap(([id, count]) => (count === 0 ? [id] : []))
  const ranks = new Map(queue.map((id) => [id, 0]))
  for (const id of queue) {
    for (const target of next.get(id)!) {
      ranks.set(target, Math.max(ranks.get(target) ?? 0, ranks.get(id)! + 1))
      pending.set(target, pending.get(target)! - 1)
      if (pending.get(target) === 0) queue.push(target)
    }
  }
  if (queue.length !== ids.length) return
  if (compactSources)
    for (const id of queue.toReversed()) {
      const targets = [...next.get(id)!]
      if (targets.length) ranks.set(id, Math.min(...targets.map((target) => ranks.get(target)!)) - 1)
    }
  const layers = Array.from({ length: Math.max(...ranks.values()) + 1 }, () => [] as string[])
  for (const id of queue) layers[ranks.get(id)!].push(id)
  return layers.length > 1 && layers.length <= 7 ? layers : undefined
}

function nestedRelationshipRows(
  items: { id: string; parent?: string }[],
  relations: { source: string; target: string }[],
  parent?: string,
) {
  const parents = new Map(items.map((item) => [item.id, item.parent]))
  const childOf = (endpoint: string) => {
    for (let id: string | undefined = endpoint; id && id !== parent; id = parents.get(id))
      if (parents.get(id) === parent) return id
  }
  const edges = relations.flatMap(({ source, target }) => {
    const from = childOf(source)
    const to = childOf(target)
    return from && to && from !== to ? [{ source: from, target: to }] : []
  })
  const rows = relationshipLayers(
    items.filter((item) => item.parent === parent).map(({ id }) => id),
    edges,
  )
  return rows ? { parent, rows } : undefined
}

export function compileAiDeployment(input: unknown) {
  const spec = validateDeploymentDraft(input)
  const roots = spec.nodes.filter((n) => !n.parent)
  const width = Math.min(3, Math.max(2, Math.ceil(Math.sqrt(roots.length))))
  const paths = spec.relations.filter(({ kind }) => kind === 'communicationPath')
  const hub =
    roots.length >= 5 &&
    roots.find(({ id }) => {
      const neighbours = new Set(
        paths.flatMap(({ source, target }) => (source === id ? [target] : target === id ? [source] : [])),
      )
      return (
        paths.length === roots.length - 1 && roots.every((root) => root.id === id || neighbours.has(root.id))
      )
    })
  return bestLayout(compileDeployment(spec, width, false, hub ? hub.id : undefined), [
    () => compileDeployment(spec, width),
    () => compileDeployment(spec, width, true),
    () => compileDeployment(spec, width === 2 ? 3 : 2),
    () => compileDeployment(spec, width === 2 ? 3 : 2, true),
  ])
}

export function compileAiPackage(input: unknown) {
  const spec = validatePackageDraft(input)
  const roots = spec.packages.filter((node) => !node.parent)
  const width = Math.min(3, Math.max(2, Math.ceil(Math.sqrt(roots.length))))
  function* variants() {
    const plan = nestedRelationshipRows(
      spec.packages,
      spec.relations,
      roots.length === 1 ? roots[0].id : undefined,
    )
    if (plan) {
      yield () => compilePackage(spec, width, false, 2, plan)
      yield () => compilePackage(spec, width, true, 3, plan)
    }
    yield () => compilePackage(spec, width, true)
    yield () => compilePackage(spec, width === 2 ? 3 : 2)
    yield () => compilePackage(spec, width === 2 ? 3 : 2, true)
    yield () => compilePackage(spec, width, false, 3)
    yield () => compilePackage(spec, width, true, 3)
    yield () => compilePackage(spec, width, false, 4)
    yield () => compilePackage(spec, width, true, 4)
  }
  return refineStructuralRoutes(bestLayout(compilePackage(spec, width), variants()))
}
