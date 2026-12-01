// Regression checks for issues reproduced during RC2. DOM events here are synthetic.
export async function runRc2Smoke() {
  const [{ CanvasAdapter }, { EditorEngine }, samples, model, geometry, connections, exporting, contours] =
    await Promise.all([
      import('/src/canvas/adapter.ts'),
      import('/src/core/editor.ts'),
      import('/src/core/samples.ts'),
      import('/src/core/model.ts'),
      import('/src/core/geometry.ts'),
      import('/src/canvas/connections.ts'),
      import('/src/export/export.ts'),
      import('/src/core/contours.ts'),
    ])
  const passed = [],
    errors = []
  const assert = (value, name) => {
    if (!value) throw Error(name)
    passed.push(name)
  }
  const settle = () => new Promise((r) => setTimeout(r, 35))
  async function sandbox(doc, fn) {
    const host = document.createElement('div')
    Object.assign(host.style, {
      position: 'fixed',
      left: '-14000px',
      top: '0',
      width: '1200px',
      height: '1000px',
    })
    document.body.append(host)
    const engine = new EditorEngine(doc),
      canvas = new CanvasAdapter(
        host,
        engine,
        (e) => errors.push(e),
        () => {},
        () => {},
      )
    try {
      await fn({ host, engine, canvas })
    } finally {
      canvas.destroy()
      host.remove()
    }
  }
  const pointer = (el, type, x = 0, y = 0) =>
    el.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: x, clientY: y }))
  const mouse = (el, type, x, y) =>
    el.dispatchEvent(
      new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: y,
        button: 0,
        buttons: type === 'mouseup' ? 0 : 1,
      }),
    )
  const gesture = async (host, fn) => {
    pointer(host, 'pointerdown')
    fn()
    pointer(window, 'pointerup')
    await settle()
  }
  await sandbox(samples.bankSample(), async ({ host, engine, canvas }) => {
    canvas.addPaletteLine('include', canvas.graph.localToClient({ x: 500, y: 470 }))
    const { id } = engine.getSnapshot().document.edges.at(-1)
    assert(
      !!host.querySelector(`[data-cell-id="${id}"]`).textContent.includes('«include»'),
      'a palette relation shows its UML notation before either end is connected',
    )
    const dragEnd = async (side, id, anchor) => {
      const tool = host.querySelector(`.x6-edge-tool-${side}-arrowhead`)
      const bounds = tool.getBoundingClientRect()
      const x = bounds.x + bounds.width / 2,
        y = bounds.y + bounds.height / 2
      const node = engine.getSnapshot().document.nodes.find((n) => n.id === id)
      const position = model.worldPosition(node, engine.getSnapshot().document.nodes)
      const ink = contours.contourPoint(node, anchor)
      const target = canvas.graph.localToClient({ x: position.x + ink.x, y: position.y + ink.y })
      pointer(tool, 'pointerdown', x, y)
      mouse(tool, 'mousedown', x, y)
      pointer(document, 'pointermove', target.x, target.y)
      mouse(document, 'mousemove', target.x, target.y)
      mouse(document, 'mouseup', target.x, target.y)
      pointer(window, 'pointerup')
      await settle()
    }
    await dragEnd('source', 'user', { x: 1, y: 0.5 })
    assert(
      engine.getSnapshot().document.edges.at(-1).source === '',
      'a use case include cannot snap to an actor',
    )
    await dragEnd('source', 'password', { x: 0, y: 0.5 })
    assert(
      engine.getSnapshot().document.edges.at(-1).source === 'password' &&
        engine.getSnapshot().document.edges.at(-1).pendingRelation === 'include' &&
        engine.getSnapshot().selection.includes(id) &&
        !!host.querySelector('.x6-edge-tool-target-arrowhead'),
      'the first attachment keeps a UML line editable',
    )
    await dragEnd('target', 'login', { x: 1, y: 0.5 })
    const edge = engine.getSnapshot().document.edges.at(-1)
    assert(
      edge.id === id &&
        edge.kind === 'include' &&
        edge.source === 'password' &&
        edge.target === 'login' &&
        !edge.pendingRelation &&
        !edge.targetPoint,
      'the second attachment completes the original UML relationship',
    )
    assert(
      !engine.getSnapshot().selection.includes(id) && !host.querySelector('.x6-edge-tool-source-arrowhead'),
      'completing a palette line releases the node ports for the next connection',
    )
    engine.setSelection([id])
    assert(
      !!host.querySelector('.x6-edge-tool-source-arrowhead'),
      'selecting the completed line restores its endpoint handles',
    )
    engine.undo()
    assert(
      engine.getSnapshot().document.edges.at(-1).pendingRelation === 'include',
      'undo restores the same unfinished relationship',
    )
  })
  await sandbox(samples.bankSample(), async ({ host, engine, canvas }) => {
    const user = canvas.graph.getCellById('user'),
      view = canvas.graph.findViewByCell(user)
    for (const name of contours.connectionPortIds('actor')) {
      const magnet = host.querySelector(`[data-cell-id="user"] [port="${name}"]`),
        edge = canvas.graph.createEdge({})
      const terminal = view.getEdgeTerminal(magnet, 999, 999, edge, 'source')
      assert(
        connections.asAnchor(terminal).x === contours.portAnchor({ ...user.size(), kind: 'actor' }, name).x &&
          connections.asAnchor(terminal).y === contours.portAnchor({ ...user.size(), kind: 'actor' }, name).y,
        `new ${name} port starts exactly on its entry without grid drift`,
      )
    }
    engine.setSelection(['user'])
    const sides = [...host.querySelectorAll('.x6-widget-transform-resize')].filter((el) =>
      ['top', 'right', 'bottom', 'left'].includes(el.getAttribute('data-position')),
    )
    assert(
      sides.length === 4 && sides.every((el) => getComputedStyle(el).display !== 'none'),
      'actor side handles support horizontal and vertical resize when selected',
    )
    engine.updateEdge('login-password', {
      routing: 'manual',
      vertices: [
        { x: 510, y: 170 },
        { x: 510, y: 130 },
      ],
    })
    const old = model.clone(engine.getSnapshot().document.edges.find((e) => e.id === 'login-password'))
    engine.setSelection(['login', 'user'])
    await gesture(host, () => user.translate(20, 0, { ui: true }))
    assert(
      JSON.stringify(engine.getSnapshot().document.edges.find((e) => e.id === old.id).vertices) ===
        JSON.stringify(old.vertices),
      'multi-selection moving one endpoint preserves manual intermediate points',
    )
    engine.undo()
    engine.setSelection(['login', 'password', 'user'])
    await gesture(host, () => user.translate(20, 0, { ui: true }))
    assert(
      JSON.stringify(engine.getSnapshot().document.edges.find((e) => e.id === old.id).vertices) ===
        JSON.stringify([
          { x: 530, y: 170 },
          { x: 530, y: 130 },
        ]),
      'multi-selection moving both endpoints translates intermediate points exactly once',
    )
    engine.undo()
    canvas.setRouting(old.id, 'orthogonal')
    engine.setSelection(['login', 'user', old.id])
    await gesture(host, () => user.translate(20, 0, { ui: true }))
    const auto = engine.getSnapshot().document.edges.find((e) => e.id === old.id)
    assert(
      auto.routing === 'orthogonal' && !auto.vertices.length,
      'automatic path stays automatic when selected alongside moving nodes',
    )
    engine.updateEdge(old.id, { targetAnchor: geometry.presetAnchor('left') })
    const target = canvas.graph.getCellById('password'),
      targetView = canvas.graph.findViewByCell(target),
      p = target.position(),
      size = target.size()
    const center = targetView.getEdgeTerminal(
      targetView.container,
      p.x + size.width / 2 + 0.1,
      p.y + size.height / 2 - 0.2,
      canvas.graph.getCellById(old.id),
      'target',
    )
    assert(
      JSON.stringify(connections.asAnchor(center)) === JSON.stringify(geometry.presetAnchor('left')),
      'near-center reconnect keeps the previous fixed attachment',
    )
    const fresh = canvas.graph.createEdge({ source: { cell: 'user' } })
    const towardSource = connections.asAnchor(
      targetView.getEdgeTerminal(
        targetView.container,
        p.x + size.width / 2,
        p.y + size.height / 2,
        fresh,
        'target',
      ),
    )
    assert(
      towardSource.mode === 'fixed' && towardSource.x < 0.5,
      'new center drop falls back toward the opposite endpoint',
    )
    engine.setSelection(['password', 'user'])
    engine.updateNode('password', { locked: true })
    assert(
      !canvas.graph.findViewByCell(canvas.graph.getCellById('password')).can('nodeMovable') &&
        !canvas.graph.findViewByCell(user).can('nodeMovable'),
      'mixed locked selection disables each selected node movement',
    )
    const state = engine.getSnapshot()
    let blocked = false
    try {
      engine.moveSelection(10, 0)
    } catch {
      blocked = true
    }
    assert(
      blocked && engine.getSnapshot() === state,
      'keyboard movement applies the same mixed-lock rule without history',
    )
    engine.setSelection(['login'])
    pointer(host, 'pointerdown')
    engine.replace(samples.campusSample())
    const current = engine.getSnapshot().document
    canvas.graph.getCellById('browse').translate(20, 10, { ui: true })
    pointer(window, 'pointerup')
    await settle()
    assert(
      engine.getSnapshot().document === current,
      'late gesture events cannot change a replacement document',
    )
  })
  const nested = model.emptyDiagram()
  nested.nodes = [
    { ...model.makeNode('usecase', { x: 40, y: 60 }), id: 'alpha', parentId: 'inner' },
    { ...model.makeNode('usecase', { x: 400, y: 60 }), id: 'beta', parentId: 'inner' },
    {
      ...model.makeNode('boundary', { x: 40, y: 70 }),
      id: 'inner',
      label: '内部',
      parentId: 'outer',
      width: 700,
      height: 450,
    },
    { ...model.makeNode('boundary', { x: 180, y: 20 }), id: 'outer', label: '外部', width: 800, height: 600 },
  ]
  nested.edges = [
    {
      ...model.makeEdge('alpha', 'beta', 'include'),
      id: 'include',
      routing: 'manual',
      vertices: [{ x: 460, y: 170 }],
    },
  ]
  await sandbox(nested, async ({ host, engine, canvas }) => {
    const order = [...host.querySelectorAll('.x6-node,.x6-edge')].map((el) => el.getAttribute('data-cell-id'))
    assert(
      order.indexOf('outer') < order.indexOf('inner') &&
        order.indexOf('inner') < order.indexOf('include') &&
        order.indexOf('include') < order.indexOf('alpha'),
      'nested frames, edges and shapes use a visible paint order independent of stored node order',
    )
    engine.setSelection(['outer', 'alpha'])
    engine.moveSelection(25, 15)
    assert(
      JSON.stringify(canvas.graph.getCellById('alpha').position()) === JSON.stringify({ x: 285, y: 165 }),
      'reversed nested parent and descendant selection moves the child once',
    )
    const svg = exporting.renderSvg(engine.getSnapshot().document, canvas.edgePaths()).svg
    assert(
      svg.indexOf('外部') < svg.indexOf('内部'),
      'nested export paints the opaque parent before the inner frame',
    )
    engine.setSelection(['outer', 'inner'])
    engine.removeSelection()
    assert(
      canvas.graph.getNodes().length === 2 &&
        canvas.graph.getEdges().length === 1 &&
        canvas.graph.getCellById('alpha').position().x === 285,
      'deleting nested boundaries retains descendant world geometry and relations',
    )
    engine.undo()
    assert(
      canvas.graph.getCellById('alpha').getParentId() === 'inner' &&
        canvas.graph.getCellById('inner').getParentId() === 'outer',
      'undo restores all nested parents',
    )
  })
  const straight = model.emptyDiagram()
  straight.nodes = [
    { ...model.makeNode('usecase', { x: 190, y: 100 }), id: 'alpha' },
    { ...model.makeNode('usecase', { x: 410, y: 100 }), id: 'beta' },
  ]
  straight.edges = [{ ...model.makeEdge('alpha', 'beta', 'include'), id: 'include', routing: 'orthogonal' }]
  await sandbox(straight, async ({ host, engine, canvas }) => {
    engine.setSelection(['include'])
    const original = model.clone(engine.getSnapshot().document.edges[0]),
      handle = [...host.querySelectorAll('.x6-edge-tool-segment')].find(
        (el) => el.getBoundingClientRect().width > 0,
      ),
      r = handle.getBoundingClientRect(),
      x = r.x + r.width / 2,
      y = r.y + r.height / 2
    pointer(handle, 'pointerdown', x, y)
    mouse(handle, 'mousedown', x, y)
    mouse(document, 'mousemove', x, y + 30)
    pointer(document, 'pointerup', x, y + 30)
    await Promise.resolve()
    mouse(document, 'mouseup', x, y + 30)
    await settle()
    const edited = engine.getSnapshot().document.edges[0]
    assert(
      edited.routing === 'manual' &&
        edited.sourceAnchor.mode === 'fixed' &&
        edited.targetAnchor.mode === 'fixed',
      'dragging a straight automatic segment switches to manual even when only endpoint anchors change',
    )
    engine.undo()
    assert(
      JSON.stringify(engine.getSnapshot().document.edges[0]) === JSON.stringify(original) &&
        !engine.getSnapshot().canUndo &&
        !canvas.graph.model.hasActiveBatch(),
      'anchor-only segment edit has one undo entry and restores the automatic route',
    )
  })
  const bends = model.emptyDiagram()
  bends.nodes = [
    { ...model.makeNode('usecase', { x: 190, y: 100 }), id: 'alpha' },
    { ...model.makeNode('usecase', { x: 410, y: 100 }), id: 'beta' },
  ]
  bends.edges = [
    {
      ...model.makeEdge('alpha', 'beta', 'include'),
      id: 'include',
      routing: 'manual',
      vertices: [
        { x: 350, y: 131 },
        { x: 365, y: 135 },
        { x: 365, y: 95 },
      ],
    },
  ]
  await sandbox(bends, async ({ host, engine, canvas }) => {
    engine.setSelection(['include'])
    const initial = model.clone(engine.getSnapshot().document.edges[0]),
      vertex = host.querySelector('.x6-edge-tool-vertex'),
      r = vertex.getBoundingClientRect(),
      x = r.x + r.width / 2,
      y = r.y + r.height / 2
    pointer(vertex, 'pointerdown', x, y)
    mouse(vertex, 'mousedown', x, y)
    mouse(document, 'mousemove', x + 15, y + 25)
    pointer(document, 'pointerup', x + 15, y + 25)
    await Promise.resolve() // Browser microtask checkpoint between pointerup and mouseup.
    mouse(document, 'mouseup', x + 15, y + 25)
    await settle()
    assert(
      engine.getSnapshot().document.edges[0].vertices.length < initial.vertices.length,
      'mouseup removes the redundant bend before committing the gesture',
    )
    engine.undo()
    assert(
      JSON.stringify(engine.getSnapshot().document.edges[0]) === JSON.stringify(initial) &&
        !engine.getSnapshot().canUndo,
      'vertex drag and mouseup cleanup occupy exactly one undo entry',
    )
    assert(!canvas.graph.model.hasActiveBatch(), 'vertex drag closes all X6 batches')
  })
  await sandbox(samples.bankSample(), async ({ host, engine, canvas }) => {
    const source = host.querySelector('[data-cell-id="user"] [port="right"]'),
      r = source.getBoundingClientRect(),
      target = canvas.graph.localToClient({ x: 280, y: 186 }),
      x = r.x + r.width / 2,
      y = r.y + r.height / 2
    pointer(source, 'pointerdown', x, y)
    mouse(source, 'mousedown', x, y)
    const blank = canvas.graph.localToClient({ x: 72, y: 32 })
    mouse(document, 'mousemove', blank.x, blank.y)
    assert(
      host.querySelector('.canvas-connection-tip[data-snapped="false"]') &&
        host.querySelector('.connection-drag-preview .aidraw-edge-ink') &&
        host.classList.contains('canvas-connecting'),
      'a pending connection shows one moving cursor tip',
    )
    mouse(document, 'mousemove', target.x, target.y)
    assert(
      host.querySelector('.canvas-connection-tip[data-snapped="true"]') &&
        host.querySelector('.connection-drag-snapped') &&
        host.querySelectorAll('.canvas-connection-target .connection-port').length === 8,
      'a valid connection shows eight target points and snapped feedback',
    )
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    mouse(document, 'mouseup', target.x, target.y)
    pointer(window, 'pointerup')
    await settle()
    assert(
      engine.getSnapshot().document.edges.length === 13 &&
        canvas.graph.getEdges().length === 13 &&
        !engine.getSnapshot().canUndo &&
        !canvas.graph.model.hasActiveBatch(),
      'canceling a new connection removes its temporary edge and closes its batch without history',
    )
    assert(
      !host.querySelector(
        '.canvas-connection-tip, .canvas-connection-target, .aidraw-snap-target, .connection-drag-preview',
      ) && !host.classList.contains('canvas-connecting'),
      'canceling a connection removes the tip and all transient highlighting',
    )
  })
  await sandbox(samples.bankSample(), async ({ host, engine, canvas }) => {
    engine.setSelection(['login'])
    const initial = engine.getSnapshot().document,
      handle = host.querySelector('.x6-widget-transform-resize[data-position="bottom-right"]'),
      r = handle.getBoundingClientRect(),
      x = r.x + r.width / 2,
      y = r.y + r.height / 2
    pointer(handle, 'pointerdown', x, y)
    mouse(handle, 'mousedown', x, y)
    mouse(document, 'mousemove', x + 30, y + 20)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    mouse(document, 'mouseup', x + 30, y + 20)
    pointer(window, 'pointerup')
    await settle()
    assert(
      engine.getSnapshot().document === initial &&
        !canvas.graph.model.hasActiveBatch() &&
        canvas.graph.getCellById('login').size().width === 142,
      'canceling resize restores geometry and does not lose its active batch during programmatic rendering',
    )
  })
  for (const cancel of ['Escape', 'blur', 'pointercancel'])
    await sandbox(samples.bankSample(), async ({ host, engine, canvas }) => {
      engine.setSelection(['login-password'])
      const initial = engine.getSnapshot().document
      const tool = host.querySelector('.x6-edge-tool-target-arrowhead'),
        r = tool.getBoundingClientRect(),
        x = r.x + r.width / 2,
        y = r.y + r.height / 2
      pointer(tool, 'pointerdown', x, y)
      mouse(tool, 'mousedown', x, y)
      mouse(document, 'mousemove', x + 80, y + 50)
      if (cancel === 'Escape')
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      else window.dispatchEvent(new Event(cancel))
      mouse(document, 'mouseup', x + 80, y + 50)
      pointer(window, 'pointerup')
      await settle()
      assert(
        engine.getSnapshot().document === initial && !canvas.graph.model.hasActiveBatch(),
        `${cancel} cancels an actual X6 arrowhead handler without leaking a batch`,
      )
      engine.setSelection(['login'])
      const node = host.querySelector('[data-cell-id="login"] ellipse'),
        b = node.getBoundingClientRect(),
        nx = b.x + b.width / 2,
        ny = b.y + b.height / 2
      pointer(node, 'pointerdown', nx, ny)
      mouse(node, 'mousedown', nx, ny)
      mouse(document, 'mousemove', nx + 30, ny)
      mouse(document, 'mouseup', nx + 30, ny)
      pointer(window, 'pointerup')
      await settle()
      assert(
        engine.getSnapshot().document.nodes.find((n) => n.id === 'login').x > 80 &&
          !canvas.graph.model.hasActiveBatch(),
        `node dragging works again after ${cancel} without an extra undo step`,
      )
    })
  return { passed, expectedValidationErrors: errors }
}
