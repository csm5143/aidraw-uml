import { CanvasAdapter } from '/src/canvas/adapter.ts'
import { EditorEngine } from '/src/core/editor.ts'
import { emptyDiagram, makeNode, makeEdge } from '/src/core/model.ts'
import { bankSample } from '/src/core/samples.ts'
const $ = (id) => document.getElementById(id)
function connections() {
  const doc = emptyDiagram()
  doc.id = 'interaction-connections'
  doc.title = '连线验收'
  doc.nodes = [
    ['user', 'actor', 20, 120],
    ['alpha', 'usecase', 190, 100],
    ['beta', 'usecase', 410, 100],
    ['gamma', 'usecase', 410, 230],
  ].map(([id, kind, x, y]) => ({ ...makeNode(kind, { x, y }), id, label: id }))
  doc.edges = [
    { ...makeEdge('user', 'alpha'), id: 'association' },
    {
      ...makeEdge('alpha', 'beta', 'include'),
      id: 'include',
      routing: 'manual',
      vertices: [
        { x: 365, y: 135 },
        { x: 365, y: 95 },
      ],
    },
  ]
  return doc
}
function nested() {
  const doc = emptyDiagram()
  doc.id = 'interaction-nested'
  doc.title = '逆序嵌套验收'
  doc.nodes = [
    { ...makeNode('usecase', { x: 40, y: 60 }), id: 'alpha', label: '内部用例', parentId: 'inner' },
    { ...makeNode('usecase', { x: 400, y: 60 }), id: 'beta', label: '另一用例', parentId: 'inner' },
    {
      ...makeNode('boundary', { x: 40, y: 70 }),
      id: 'inner',
      label: '内部边界',
      width: 700,
      height: 450,
      parentId: 'outer',
    },
    { ...makeNode('boundary', { x: 180, y: 20 }), id: 'outer', label: '外部边界', width: 800, height: 600 },
  ]
  doc.edges = [
    {
      ...makeEdge('alpha', 'beta', 'include'),
      id: 'include',
      routing: 'manual',
      vertices: [{ x: 460, y: 170 }],
    },
  ]
  return doc
}
let engine, canvas, unsubscribe
function run(fn) {
  try {
    fn()
    $('message').textContent = ''
  } catch (e) {
    $('message').textContent = e.message
  }
}
function update() {
  const state = engine.getSnapshot()
  $('snapshot').textContent = JSON.stringify(state, null, 2)
  $('undo').disabled = !state.canUndo
  $('redo').disabled = !state.canRedo
  const edge = state.document.edges.find((e) => state.selection.includes(e.id))
  if (edge) $('routing').value = edge.routing
}
function reset() {
  if (canvas) canvas.destroy()
  if (unsubscribe) unsubscribe()
  engine = new EditorEngine(
    $('suite').value === 'bank' ? bankSample() : $('suite').value === 'nested' ? nested() : connections(),
  )
  canvas = new CanvasAdapter(
    $('canvas'),
    engine,
    (e) => ($('message').textContent = e),
    () => {},
    () => {},
  )
  const trace = []
  for (const name of ['edge:added', 'edge:removed', 'edge:change:target', 'edge:connected'])
    canvas.graph.on(name, ({ edge }) => {
      trace.push({ name, source: edge.getSource(), target: edge.getTarget(), kind: edge.getData() })
      $('trace').textContent = JSON.stringify(trace.slice(-30), null, 2)
    })
  unsubscribe = engine.subscribe(update)
  update()
  canvas.graph.zoomTo(Number($('zoom').value), { center: { x: 0, y: 0 } })
  canvas.graph.translate(30, 15)
  if ($('suite').value !== 'connections') canvas.fit()
  $('message').textContent = ''
}
$('suite').onchange = reset
$('reset').onclick = reset
$('zoom').onchange = () => {
  canvas.graph.zoomTo(Number($('zoom').value), { center: { x: 0, y: 0 } })
  canvas.graph.translate(30, 15)
}
$('relation').onchange = () => canvas.setRelation($('relation').value)
$('routing').onchange = () =>
  run(() => {
    const id = engine.getSnapshot().selection[0]
    if (!engine.getSnapshot().document.edges.some((e) => e.id === id)) throw Error('请先选择连线')
    canvas.setRouting(id, $('routing').value)
  })
$('undo').onclick = () => run(() => engine.undo())
$('redo').onclick = () => run(() => engine.redo())
$('delete').onclick = () => run(() => engine.removeSelection())
$('lock').onclick = () =>
  run(() => {
    const state = engine.getSnapshot()
    for (const node of state.document.nodes.filter((n) => state.selection.includes(n.id)))
      engine.updateNode(node.id, { locked: !node.locked })
  })
window.addEventListener('keydown', (e) => {
  if (e.target.closest('input,textarea,select')) return
  if (e.key === 'Escape') canvas.cancelGesture()
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
    e.preventDefault()
    run(() => (e.shiftKey ? engine.redo() : engine.undo()))
  }
})
window.addEventListener(
  'pagehide',
  () => {
    canvas.destroy()
    unsubscribe()
  },
  { once: true },
)
reset()

document.addEventListener(
  'pointerdown',
  (e) => {
    $('pointer').textContent = JSON.stringify({
      x: e.clientX,
      y: e.clientY,
      target: e.target.tagName,
      port: e.target.getAttribute('port'),
      class: e.target.getAttribute('class'),
    })
  },
  true,
)

$('reverse').onclick = () => run(() => engine.reverseEdge(engine.getSnapshot().selection[0]))
$('reset-path').onclick = () => run(() => engine.resetEdgePath(engine.getSnapshot().selection[0]))
$('pan').onclick = () => canvas.graph.translate(130, 55)
