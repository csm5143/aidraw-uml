import { nodeNames, type Diagram, type DiagramEdge } from '../core/model'

const transitions = (doc: Diagram) => doc.edges.filter(({ kind }) => kind === 'transition')
const stateNodes = (doc: Diagram) =>
  doc.nodes.filter(({ kind }) => ['state', 'stateInitial', 'stateFinal', 'choice'].includes(kind))

function follow(edges: DiagramEdge[], seeds: string[], reverse = false) {
  const links = new Map<string, string[]>()
  for (const edge of edges) {
    const [from, to] = reverse ? [edge.target, edge.source] : [edge.source, edge.target]
    const targets = links.get(from)
    if (targets) targets.push(to)
    else links.set(from, [to])
  }
  const reached = new Set(seeds)
  for (const id of reached) for (const next of links.get(id) ?? []) reached.add(next)
  return reached
}

function duplicateGuards(edges: DiagramEdge[]) {
  const guards = new Map<string, DiagramEdge[]>()
  for (const edge of edges) {
    const guard = edge.guard
      ?.normalize('NFKC')
      .trim()
      .replace(/^\[(.*)\]$/u, '$1')
      .trim()
    if (!guard) continue
    const key = JSON.stringify([edge.source, guard])
    const group = guards.get(key)
    if (group) group.push(edge)
    else guards.set(key, [edge])
  }
  return [...guards].filter(([, edges]) => edges.length > 1)
}

export function assertLocalStateChanges(before: Diagram, after: Diagram) {
  const oldEdges = transitions(before)
  const edges = transitions(after)
  const nodes = stateNodes(after)
  const name = (id: string) => {
    const node = nodes.find((node) => node.id === id)
    return node ? node.label || nodeNames[node.kind] : id
  }
  const existingDuplicates = new Map(duplicateGuards(oldEdges))
  for (const [key, group] of duplicateGuards(edges)) {
    const previous = existingDuplicates.get(key)
    if (previous && group.every(({ id }) => previous.some((edge) => edge.id === id))) continue
    throw Error(`「${name(group[0].source)}」已有相同的出线守卫「${group[0].guard}」，请明确各分支的条件。`)
  }

  const priorNodes = stateNodes(before)
  const topology = (items: DiagramEdge[]) =>
    JSON.stringify(items.map(({ id, source, target }) => [id, source, target]))
  if (priorNodes.length === nodes.length && topology(oldEdges) === topology(edges)) return

  let starts = nodes.filter(({ kind }) => kind === 'stateInitial').map(({ id }) => id)
  if (!starts.length) {
    // Hand-edited diagrams can omit the initial symbol. Keep the roots of their existing flows.
    starts = priorNodes
      .filter(({ id }) => !oldEdges.some((edge) => edge.target === id && edge.source !== id))
      .map(({ id }) => id)
  }
  const wasReached = follow(oldEdges, starts)
  const reached = follow(edges, starts)
  const unreachable = nodes.find(
    ({ id, kind }) =>
      kind !== 'stateInitial' &&
      starts.length &&
      !reached.has(id) &&
      (wasReached.has(id) || !priorNodes.some((node) => node.id === id)),
  )
  if (unreachable) throw Error(`本次修改使「${name(unreachable.id)}」不可达，请补上进入该状态的转移。`)

  const finals = nodes.filter(({ kind }) => kind === 'stateFinal').map(({ id }) => id)
  const noExit = (list: DiagramEdge[], id: string) => !list.some(({ source }) => source === id)
  const completions = finals.length
    ? finals
    : priorNodes.filter(({ id }) => wasReached.has(id) && noExit(oldEdges, id)).map(({ id }) => id)
  const wasFinished = follow(oldEdges, completions, true)
  const finished = follow(edges, completions, true)
  const dead = nodes
    .filter(({ id, kind }) => kind !== 'stateFinal' && (!starts.length || reached.has(id)))
    .filter(({ id }) =>
      completions.length
        ? !finished.has(id) &&
          (wasFinished.has(id) || !wasReached.has(id) || !priorNodes.some((node) => node.id === id))
        : noExit(edges, id) && (!noExit(oldEdges, id) || !priorNodes.some((node) => node.id === id)),
    )
  const deadEnd = dead.find(({ id }) => noExit(edges, id)) ?? dead[0]
  if (deadEnd) throw Error(`「${name(deadEnd.id)}」所在路径成为死路，请补上退回、重试或后续转移。`)
}
