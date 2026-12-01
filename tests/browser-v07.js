export async function runV07() {
  const [
    { CanvasAdapter },
    { EditorEngine },
    { swimlaneSample },
    { clone, worldPosition, makeNode },
    { renderSvg, exportPng },
    { selectionDocument },
    { LibraryRepository, MemoryLibraryStore, createLibraryStore },
    { WorkspaceSession },
    React,
    { createRoot },
    { flushSync },
    { Workspace },
    { readImportFile },
  ] = await Promise.all([
    import('/src/canvas/adapter.ts'),
    import('/src/core/editor.ts'),
    import('/src/core/uml-samples.ts'),
    import('/src/core/model.ts'),
    import('/src/export/export.ts'),
    import('/src/export/selection.ts'),
    import('/src/persistence/library.ts'),
    import('/src/workspace/session.ts'),
    import('react'),
    import('react-dom/client'),
    import('react-dom'),
    import('/src/ui/Workspace.tsx'),
    import('/src/persistence/import.ts'),
  ])
  const passed = [],
    assert = (v, m) => {
      if (!v) throw Error(m)
      passed.push(m)
    },
    tick = () => new Promise((r) => setTimeout(r, 50)),
    host = document.createElement('div')
  Object.assign(host.style, {
    position: 'fixed',
    left: '-15000px',
    top: '0',
    width: '1280px',
    height: '900px',
  })
  document.body.append(host)
  const fixture = (id, value) => {
    const el = document.createElement('pre')
    el.hidden = true
    el.id = id
    el.textContent = value
    document.body.append(el)
  }
  const holder = document.createElement('div')
  Object.assign(holder.style, { position: 'relative', width: '1100px', height: '800px' })
  host.append(holder)
  const d = swimlaneSample(),
    g = d.nodes[0],
    engine = new EditorEngine(d),
    errors = [],
    adapter = new CanvasAdapter(
      holder,
      engine,
      (e) => errors.push(e),
      () => {},
      () => {},
    )
  const pointer = (target, type, x, y) =>
    target.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId: 1,
        button: 0,
        buttons: type === 'pointerup' ? 0 : 1,
        clientX: x,
        clientY: y,
      }),
    )
  const handle = (label) => {
    const b = Array.from(holder.querySelectorAll('button')).find(
      (b) => b.getAttribute('aria-label') === label,
    )
    if (!b) throw Error('missing handle ' + label)
    const r = b.getBoundingClientRect()
    const p = { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    pointer(b, 'pointerdown', p.x, p.y)
    return p
  }
  const moveNode = async (id, dx, dy) => {
    const cell = adapter.graph.getCellById(id),
      p = cell.position(),
      client = adapter.graph.localToClient(p),
      view = adapter.graph.findViewByCell(cell),
      target = view.container.querySelector('rect') ?? view.container
    pointer(target, 'pointerdown', client.x, client.y)
    cell.position(p.x + dx, p.y + dy, { ui: true })
    pointer(window, 'pointermove', client.x + dx, client.y + dy)
    pointer(window, 'pointerup', client.x + dx, client.y + dy)
    await tick()
  }
  try {
    await tick()
    assert(
      adapter.graph.getNodes().length === d.nodes.length &&
        adapter.graph.getEdges().length === d.edges.length,
      'v4 renders all nodes and flows',
    )
    assert(
      adapter.graph.getCellById(g.id).getPorts().length === 0,
      'swimlane group cannot start a connection',
    )
    const groupView = adapter.graph.findViewByCell(g.id)
    assert(
      groupView.container.querySelector('rect').getAttribute('fill') === 'none',
      'container content stays transparent to blank selection',
    )
    assert(
      holder.textContent.includes('学生') && holder.textContent.includes('管理员'),
      'native canvas renders responsibility titles',
    )
    const svg = renderSvg(d, adapter.edgePaths())
    assert(
      !new DOMParser().parseFromString(svg.svg, 'image/svg+xml').querySelector('parsererror'),
      'swimlane SVG is valid XML',
    )
    assert(svg.svg.indexOf('管理员') < svg.svg.indexOf('发布商品'), 'SVG paints group before activity nodes')
    assert(
      Object.values(adapter.edgePaths()).every((p) => p && !/NaN|undefined/.test(p)),
      'all actual cross-lane paths are finite',
    )
    engine.setSelection([g.id])
    await tick()
    assert(
      holder.querySelectorAll('[data-swimlane]').length === 4,
      'selected group has three width and one bottom handle',
    )
    for (const zoom of [0.5, 1, 2]) {
      adapter.graph.zoomTo(zoom)
      adapter.graph.translate(30, 40)
      await tick()
      let p = handle('调整第 1 列宽度')
      pointer(window, 'pointermove', p.x + 40 * zoom, p.y)
      pointer(window, 'pointerup', p.x + 40 * zoom, p.y)
      await tick()
      assert(
        engine.getSnapshot().document.nodes[0].lanes[0].width === 300,
        `column width drag uses logical geometry at ${zoom * 100}%`,
      )
      assert(
        engine.getSnapshot().document.nodes[3].x === d.nodes[3].x + 40,
        `later-lane member follows width at ${zoom * 100}%`,
      )
      engine.undo()
      assert(
        engine.getSnapshot().document.nodes[0].width === 780 && !engine.getSnapshot().canUndo,
        `width drag is one undo at ${zoom * 100}%`,
      )
      p = handle('调整泳道高度')
      pointer(window, 'pointermove', p.x, p.y + 30 * zoom)
      pointer(window, 'pointerup', p.x, p.y + 30 * zoom)
      await tick()
      assert(
        engine.getSnapshot().document.nodes[0].height === g.height + 30,
        `bottom height drag keeps contents at ${zoom * 100}%`,
      )
      engine.undo()
    }
    for (const cancel of ['Escape', 'blur', 'pointercancel']) {
      const p = handle('调整第 1 列宽度')
      pointer(window, 'pointermove', p.x + 60, p.y)
      if (cancel === 'Escape')
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      else window.dispatchEvent(new Event(cancel))
      pointer(window, 'pointerup', p.x + 60, p.y)
      await tick()
      assert(
        engine.getSnapshot().document.nodes[0].width === 780 &&
          !engine.getSnapshot().canUndo &&
          !adapter.active,
        `${cancel} restores the complete resize preview without history`,
      )
      assert(
        adapter.graph.getCellById(d.nodes[3].id).position().x === worldPosition(d.nodes[3], d.nodes).x,
        `${cancel} restores visible child geometry`,
      )
    }
    const widthHandle = holder.querySelector('[aria-label="调整第 1 列宽度"]')
    widthHandle.focus()
    widthHandle.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true, cancelable: true }),
    )
    assert(
      engine.getSnapshot().document.nodes[0].lanes[0].width === 270,
      'keyboard width adjustment uses ten logical units with Shift',
    )
    assert(
      document.activeElement?.getAttribute('aria-label') === '调整第 1 列宽度',
      'keyboard adjustment restores focus to the replacement handle',
    )
    engine.undo()
    engine.updateNode(d.nodes[3].id, { locked: true })
    const locked = clone(engine.getSnapshot().document)
    let p = handle('调整第 1 列宽度')
    pointer(window, 'pointermove', p.x + 80, p.y)
    pointer(window, 'pointerup', p.x + 80, p.y)
    await tick()
    assert(
      JSON.stringify(engine.getSnapshot().document) === JSON.stringify(locked),
      'locked descendant prevents the whole column resize',
    )
    engine.undo()
    errors.length = 0
    adapter.graph.zoomTo(1)
    engine.setSelection([d.nodes[2].id])
    await moveNode(d.nodes[2].id, 260, 0)
    assert(
      engine.getSnapshot().document.nodes[2].laneId === g.lanes[1].id,
      'canvas capture reassigns a dragged node to its target column',
    )
    engine.undo()
    await moveNode(d.nodes[2].id, -300, 0)
    assert(
      !engine.getSnapshot().document.nodes[2].parentId && !engine.getSnapshot().document.nodes[2].laneId,
      'canvas capture detaches a node dragged outside',
    )
    engine.undo()
    await moveNode(d.nodes[2].id, 200, 0)
    assert(
      engine.getSnapshot().document.nodes[2].laneId === g.lanes[0].id && !engine.getSnapshot().canUndo,
      'partial-containment drop rolls the whole gesture back',
    )
    errors.length = 0
    engine.setSelection([g.id])
    engine.moveSelection(40, 30)
    await tick()
    assert(
      adapter.graph.getCellById(d.nodes[2].id).position().x === worldPosition(d.nodes[2], d.nodes).x + 40,
      'group movement updates native child coordinates once',
    )
    engine.undo()
    engine.removeSelection()
    await tick()
    assert(
      adapter.graph.getNodes().length === d.nodes.length - 1 &&
        adapter.graph.getEdges().length === d.edges.length,
      'deleting container retains every child and incident flow in X6',
    )
    engine.undo()
    assert(
      adapter.graph.getCellById(d.nodes[2].id).getParentId() === g.id,
      'undo restores native parent attachment',
    )
    const one = selectionDocument(d, [d.nodes[2].id])
    assert(
      !one.nodes[0].laneId && !one.nodes[0].parentId,
      'standalone selection export clears both membership references',
    )
    const originalClick = HTMLAnchorElement.prototype.click,
      captures = []
    try {
      HTMLAnchorElement.prototype.click = function () {
        if (this.download) captures.push(fetch(this.href).then((r) => r.blob()))
        else originalClick.call(this)
      }
      await exportPng(d, adapter.edgePaths(), { scale: 2, transparent: false })
      const blob = await captures[0],
        bitmap = await createImageBitmap(blob)
      assert(
        bitmap.width === svg.width * 2 && bitmap.height === svg.height * 2,
        'official swimlane PNG has the expected 2x dimensions',
      )
      bitmap.close()
      const base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result).split(',')[1])
        reader.onerror = reject
        reader.readAsDataURL(blob)
      })
      fixture('v07-png', base64)
      fixture('v07-svg', svg.svg)
      fixture('v07-source', JSON.stringify(d, null, 2))
    } finally {
      HTMLAnchorElement.prototype.click = originalClick
    }
    assert(errors.length === 0, 'successful swimlane interactions leave no adapter errors')
  } finally {
    adapter.destroy()
    holder.remove()
  }
  const ui = document.createElement('div')
  host.append(ui)
  const root = createRoot(ui),
    ws = new WorkspaceSession(new LibraryRepository(new MemoryLibraryStore()), true)
  await ws.start()
  const session = await ws.create(swimlaneSample()),
    lease = { writable: true, reason: '', release: () => {} }
  const click = async (label) => {
    const button = Array.from(ui.querySelectorAll('button')).find(
      (b) => b.textContent.trim() === label || b.getAttribute('aria-label') === label,
    )
    if (!button) throw Error('missing ' + label)
    flushSync(() => button.click())
    await tick()
  }
  try {
    flushSync(() => root.render(React.createElement(Workspace, { workspace: ws, lease })))
    await tick()
    const doc = session.engine.getSnapshot().document,
      group = doc.nodes[0]
    flushSync(() => session.engine.setSelection([group.id]))
    await tick()
    assert(
      ui.querySelectorAll('[data-lane-property]').length === 3,
      'group inspector exposes exactly the actual columns',
    )
    await click('＋ 列')
    assert(
      session.engine.getSnapshot().document.nodes[0].lanes.length === 4,
      'column add uses the normal editor transaction',
    )
    session.engine.undo()
    await click('右移第 1 列')
    assert(
      session.engine.getSnapshot().document.nodes[0].lanes[1].id === group.lanes[0].id,
      'column reorder uses identity rather than name',
    )
    session.engine.undo()
    await click('删除列')
    assert(
      session.engine.getSnapshot().document.nodes[0].lanes.length === 3 &&
        ui.textContent.includes('保留位置和连线'),
      'populated column removal previews retained content before applying',
    )
    await click('删除列并保留图形')
    assert(
      session.engine.getSnapshot().document.nodes[0].lanes.length === 2 &&
        session.engine.getSnapshot().document.edges.length === doc.edges.length,
      'confirmed column deletion retains flows',
    )
    session.engine.undo()
    const source = await readImportFile(new File([JSON.stringify(doc)], 'swimlane.aidraw.json'))
    assert(source.documents[0].schemaVersion === 4, 'preflight accepts v4 with exact membership')
    await ws.saveTemplate()
    assert(
      (await ws.repository.templates())[0].document.nodes[0].lanes.length === 3,
      'local template retains lane identities',
    )
    const pack = await ws.backup()
    fixture('v07-backup', JSON.stringify(pack, null, 2))
    assert(
      pack.diagrams[0].schemaVersion === 4,
      'project backup retains v4 without changing project container version',
    )
  } finally {
    flushSync(() => root.unmount())
    await ws.dispose()
    ui.remove()
  }
  const dbName = `aidraw-v07-test-${crypto.randomUUID()}`,
    repo = new LibraryRepository(createLibraryStore(dbName))
  try {
    await repo.initialize()
    const saved = await repo.create(swimlaneSample(1)),
      reopened = await repo.scope(saved.id).inspect()
    assert(
      JSON.stringify(reopened.document) === JSON.stringify(saved),
      'actual IndexedDB roundtrip preserves all lane and member fields',
    )
    const pack = await repo.backup()
    await repo.importProject(pack)
    assert(
      (await repo.list()).length === 2,
      'actual IndexedDB mixed source-container import creates independent identity',
    )
  } finally {
    await new Promise((resolve, reject) => {
      const r = indexedDB.deleteDatabase(dbName)
      r.onsuccess = resolve
      r.onerror = () => reject(r.error)
    })
  }
  // Keep a separate repair SVG using actual X6 routes for visual review.
  const repair = swimlaneSample(1),
    repairHost = document.createElement('div')
  Object.assign(repairHost.style, { position: 'relative', width: '1100px', height: '800px' })
  host.append(repairHost)
  const repairAdapter = new CanvasAdapter(
    repairHost,
    new EditorEngine(repair),
    () => {},
    () => {},
    () => {},
  )
  try {
    await tick()
    const paths = repairAdapter.edgePaths()
    assert(
      Object.keys(paths).length === repair.edges.length &&
        Object.values(paths).every((p) => p && !/NaN|undefined/.test(p)),
      'parallel repair template has valid actual cross-column routes',
    )
    fixture('v07-repair-svg', renderSvg(repair, paths).svg)
    fixture('v07-repair-source', JSON.stringify(repair, null, 2))
  } finally {
    repairAdapter.destroy()
    repairHost.remove()
  }
  host.remove()
  return {
    passed,
    limitations: [
      'pointer matrices are synthetic; representative real mouse is checked separately',
      'actual OS download, system IME and Word/WPS are not covered by this page',
    ],
  }
}
