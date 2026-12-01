export async function runV02Smoke() {
  const [{ CanvasAdapter }, { EditorEngine }, { bankSample }, model, geometry, exporting] = await Promise.all(
    [
      import(/* @vite-ignore */ '/src/canvas/adapter.ts?qa=' + Date.now()),
      import('/src/core/editor.ts'),
      import('/src/core/samples.ts'),
      import('/src/core/model.ts'),
      import('/src/core/geometry.ts'),
      import('/src/export/export.ts'),
    ],
  )
  const host = document.createElement('div')
  Object.assign(host.style, {
    width: '1200px',
    height: '1000px',
    position: 'fixed',
    left: '-15000px',
    top: '0',
  })
  document.body.append(host)
  const engine = new EditorEngine(bankSample()),
    errors = [],
    passed = []
  const adapter = new CanvasAdapter(
    host,
    engine,
    (e) => errors.push(e),
    () => {},
    () => {},
  )
  const assert = (condition, name) => {
    if (!condition) throw new Error(name)
    passed.push(name)
  }
  const settle = () => new Promise((r) => setTimeout(r, 35))
  const gesture = async (fn) => {
    host.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    fn()
    window.dispatchEvent(new PointerEvent('pointerup'))
    await settle()
  }
  try {
    const edgeId = 'login-password'
    const n = engine.getSnapshot().document.nodes.find((n) => n.id === 'login')
    const fixed = geometry.projectAttachment(n, { x: 130, y: 10 })
    engine.updateEdge(edgeId, { sourceAnchor: fixed, targetAnchor: geometry.presetAnchor('bottom') })
    let e = adapter.graph.getCellById(edgeId),
      view = adapter.graph.findViewByCell(e)
    const start = view.sourcePoint
    assert(
      Math.abs(start.x - (280 + fixed.x * 142)) < 0.01 && Math.abs(start.y - (155 + fixed.y * 62)) < 0.01,
      'fixed anchors render on the intended ellipse point',
    )
    engine.updateNode('login', { width: 180, height: 90 })
    view = adapter.graph.findViewByCell(e)
    assert(Math.abs(view.sourcePoint.x - (280 + fixed.x * 180)) < 0.01, 'fixed anchors track shape resize')
    engine.undo()
    for (const zoom of [0.5, 1, 2]) {
      adapter.graph.zoomTo(zoom)
      const p = adapter.graph.localToClient({ x: 380, y: 170 }),
        r = adapter.graph.clientToLocal(p)
      assert(Math.abs(r.x - 380) < 0.01 && Math.abs(r.y - 170) < 0.01, `coordinate roundtrip ${zoom * 100}%`)
    }
    engine.setSelection([edgeId])
    adapter.setRouting(edgeId, 'orthogonal')
    await settle()
    view = adapter.graph.findViewByCell(e)
    const visible = view.getConnectionPathData()
    adapter.setRouting(edgeId, 'manual')
    assert(
      adapter.graph.findViewByCell(e).getConnectionPathData() === visible,
      'auto to manual preserves the visible route',
    )
    await gesture(() =>
      e.setVertices(
        [
          { x: 500, y: 175 },
          { x: 500, y: 140 },
        ],
        { ui: true },
      ),
    )
    engine.updateNode('login', { label: '登录并验证身份' })
    assert(
      engine.getSnapshot().document.edges.find((e) => e.id === edgeId).vertices.length === 2,
      'renaming does not erase manual vertices',
    )
    const before = engine.getSnapshot().document
    engine.updateNode('login', { parentId: undefined, x: 280, y: 155 })
    assert(
      adapter.graph.getCellById('login')?.isNode() && adapter.graph.getCellById(edgeId)?.isEdge(),
      'unparenting preserves X6 node and related edge',
    )
    assert(
      adapter.graph.getNodes().length === before.nodes.length &&
        adapter.graph.getEdges().length === before.edges.length,
      'unparenting never cascades deletion',
    )
    engine.undo()
    engine.setSelection(['bank-system'])
    engine.removeSelection()
    assert(
      adapter.graph.getNodes().length === 11 && adapter.graph.getEdges().length === 13,
      'deleting boundary retains content and every relation in canvas',
    )
    engine.undo()
    assert(
      adapter.graph.getCellById('login').getParentId() === 'bank-system',
      'undo restores canvas hierarchy',
    )
    engine.updateNode('password', { locked: true })
    engine.setSelection(['bank-system'])
    engine.moveSelection(30, 20)
    assert(
      adapter.graph.getCellById('password').position().x === 630,
      'locked child follows its moving parent',
    )
    engine.undo()
    engine.updateNode('password', { locked: false })
    const bad = adapter.graph.getCellById('login-password')
    await gesture(() => bad.setTarget({ cell: 'user' }))
    assert(
      engine.getSnapshot().document.edges.find((e) => e.id === edgeId).target === 'password' &&
        bad.getTargetCellId() === 'password',
      'invalid reconnect restores original edge',
    )
    await gesture(() => bad.setTarget({ x: 1000, y: 1000 }))
    assert(
      bad.getTargetCellId() === 'password' &&
        engine.getSnapshot().document.edges.find((e) => e.id === edgeId).target === 'password',
      'blank reconnect cannot delete an existing edge',
    )
    const childBefore = adapter.graph.getCellById('login').position(),
      boundary = adapter.graph.getCellById('bank-system')
    await gesture(() => {
      adapter.graph.trigger('node:resize', { node: boundary })
      boundary.resize(190, 130)
    })
    const childAfter = adapter.graph.getCellById('login').position()
    assert(
      childBefore.x === childAfter.x && childBefore.y === childAfter.y && boundary.size().width > 190,
      'boundary shrink is constrained by content without moving children',
    )
    engine.undo()
    engine.updateEdge(edgeId, { labelPosition: { distance: 1, offset: 35 } })
    const doc = engine.getSnapshot().document,
      paths = adapter.edgePaths()
    exporting.requirePaths(doc, paths)
    const result = exporting.renderSvg(doc, paths)
    assert(
      !/NaN|Infinity/.test(result.svg) &&
        !new DOMParser().parseFromString(result.svg, 'image/svg+xml').querySelector('parsererror'),
      'fixed endpoints and end-position label export without invalid geometry',
    )
    let denied = false
    try {
      exporting.requirePaths(doc, {})
    } catch {
      denied = true
    }
    assert(denied, 'official export rejects missing route snapshots')
    assert(
      JSON.stringify(model.validateDiagram(JSON.parse(JSON.stringify(doc)))) === JSON.stringify(doc),
      'v2 source roundtrip preserves every business field',
    )
    return { passed, validationErrors: errors }
  } finally {
    adapter.destroy()
    host.remove()
  }
}
