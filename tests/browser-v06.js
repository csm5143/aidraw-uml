export async function runV06() {
  const [
    { CanvasAdapter },
    { EditorEngine },
    { umlSample },
    { messageRange },
    { LibraryRepository, MemoryLibraryStore, createLibraryStore },
    { WorkspaceSession },
    React,
    { createRoot },
    { flushSync },
    { Workspace },
    { LibraryDialog },
    { readImportFile },
  ] = await Promise.all([
    import('/src/canvas/adapter.ts'),
    import('/src/core/editor.ts'),
    import('/src/core/uml-samples.ts'),
    import('/src/core/constraints.ts'),
    import('/src/persistence/library.ts'),
    import('/src/workspace/session.ts'),
    import('react'),
    import('react-dom/client'),
    import('react-dom'),
    import('/src/ui/Workspace.tsx'),
    import('/src/ui/LibraryDialog.tsx'),
    import('/src/persistence/import.ts'),
  ])
  const passed = [],
    performanceResults = [],
    assert = (v, m) => {
      if (!v) throw Error(m)
      passed.push(m)
    },
    tick = () => new Promise((r) => setTimeout(r, 55)),
    host = document.createElement('div')
  Object.assign(host.style, {
    position: 'fixed',
    left: '-15000px',
    top: '0',
    width: '1280px',
    height: '850px',
  })
  document.body.append(host)
  const holder = document.createElement('div')
  Object.assign(holder.style, { position: 'relative', width: '1100px', height: '800px' })
  host.append(holder)
  const d = umlSample('sequence'),
    engine = new EditorEngine(d),
    errors = [],
    adapter = new CanvasAdapter(
      holder,
      engine,
      (e) => errors.push(e),
      () => {},
      () => {},
    )
  const line = d.nodes[1],
    a = line.activations[0],
    getAct = () => engine.getSnapshot().document.nodes.find((n) => n.id === line.id).activations[0]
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
  const start = (mode) => {
    const button = holder.querySelector(`[data-activation="${a.id}"][data-mode="${mode}"]`)
    const b = button.getBoundingClientRect()
    pointer(button, 'pointerdown', b.x + b.width / 2, b.y + b.height / 2)
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
  }
  try {
    engine.setSelection([line.id])
    await tick()
    assert(
      holder.querySelectorAll('[data-activation]').length === 3,
      'activation exposes move/start/end handles only for selected lifeline',
    )
    for (const zoom of [0.5, 1, 2]) {
      adapter.graph.zoomTo(zoom)
      adapter.graph.translate(25, 35)
      await tick()
      let p = start('move')
      pointer(window, 'pointermove', p.x, p.y + 30 * zoom)
      pointer(window, 'pointerup', p.x, p.y + 30 * zoom)
      await tick()
      assert(
        getAct().start === a.start + 30 && getAct().end === a.end + 30,
        `activation move preserves duration at ${zoom * 100}%`,
      )
      engine.undo()
      assert(
        getAct().start === a.start && !engine.getSnapshot().canUndo,
        `activation move takes one undo at ${zoom * 100}%`,
      )
      p = start('end')
      pointer(window, 'pointermove', p.x, p.y + 20 * zoom)
      pointer(window, 'pointerup', p.x, p.y + 20 * zoom)
      await tick()
      assert(
        getAct().start === a.start && getAct().end === a.end + 20,
        `end handle changes only activation end at ${zoom * 100}%`,
      )
      engine.undo()
      p = start('start')
      pointer(window, 'pointermove', p.x, p.y + 15 * zoom)
      pointer(window, 'pointerup', p.x, p.y + 15 * zoom)
      await tick()
      assert(
        getAct().start === a.start + 15 && getAct().end === a.end,
        `start handle changes only activation start at ${zoom * 100}%`,
      )
      engine.undo()
    }
    for (const cancel of ['Escape', 'blur', 'pointercancel']) {
      const p = start('move')
      pointer(window, 'pointermove', p.x, p.y + 50)
      if (cancel === 'Escape')
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      else window.dispatchEvent(new Event(cancel))
      pointer(window, 'pointerup', p.x, p.y + 50)
      await tick()
      assert(
        getAct().start === a.start && !engine.getSnapshot().canUndo && !adapter.active,
        `${cancel} cancels activation preview with no history or active gesture`,
      )
    }
    const button = holder.querySelector(`[data-activation="${a.id}"][data-mode="move"]`)
    button.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', shiftKey: true, bubbles: true, cancelable: true }),
    )
    await tick()
    assert(getAct().start === a.start + 10, 'keyboard activation adjustment uses logical units')
    engine.undo()
    engine.updateNode(line.id, { locked: true })
    await tick()
    assert(!holder.querySelector('[data-activation]'), 'locked lifelines have no activation handles')
    engine.undo()
    const prior = adapter.edgePaths()[d.edges[0].id],
      p = start('start')
    pointer(window, 'pointermove', p.x, p.y + 130)
    await tick()
    assert(
      adapter.edgePaths()[d.edges[0].id] !== prior,
      'activation preview recomputes message endpoints before commit',
    )
    window.dispatchEvent(new Event('blur'))
    await tick()
    assert(adapter.edgePaths()[d.edges[0].id] === prior, 'cancellation restores visible message endpoint')
    engine.insertMessageGap(d.edges[0].id)
    await tick()
    assert(engine.getSnapshot().document.edges[1].messageY === 248, 'gap transaction moves later messages')
    engine.undo()
    engine.updateNode(line.id, { activations: [{ ...a, end: a.start + 0.0005 }] })
    const tiny = start('start')
    pointer(window, 'pointermove', tiny.x + 5, tiny.y)
    pointer(window, 'pointerup', tiny.x + 5, tiny.y)
    await tick()
    assert(
      getAct().start === a.start && getAct().end === a.start + 0.0005,
      'zero vertical drag preserves a valid old subpixel activation',
    )
    engine.undo()
    assert(getAct().end === a.end, 'subpixel no-op introduces no extra undo entry')
    assert(errors.length === 0, 'sequence interactions report no adapter errors')
  } finally {
    adapter.destroy()
    holder.remove()
  }

  const exportHost = document.createElement('div')
  Object.assign(exportHost.style, { width: '1100px', height: '800px' })
  host.append(exportHost)
  const { campusSample } = await import('/src/core/samples.ts'),
    { exportPng, renderSvg } = await import('/src/export/export.ts'),
    source = campusSample()
  const exportAdapter = new CanvasAdapter(
    exportHost,
    new EditorEngine(source),
    (e) => {
      throw Error(e)
    },
    () => {},
    () => {},
    true,
  )
  const originalClick = HTMLAnchorElement.prototype.click,
    files = []
  try {
    await tick()
    HTMLAnchorElement.prototype.click = function () {
      if (this.download) files.push(fetch(this.href).then((r) => r.blob()))
      else originalClick.call(this)
    }
    await exportPng(source, exportAdapter.edgePaths(), { scale: 2, transparent: false })
    const blob = await files[0],
      encoded = await new Promise((resolve, reject) => {
        const r = new FileReader()
        r.onload = () => resolve(String(r.result).split(',')[1])
        r.onerror = reject
        r.readAsDataURL(blob)
      })
    const artifact = (id, value) => {
      const el = document.createElement('pre')
      el.id = id
      el.hidden = true
      el.textContent = value
      document.body.append(el)
    }
    artifact('v06-usecase-png', encoded)
    artifact('v06-usecase-svg', renderSvg(source, exportAdapter.edgePaths()).svg)
    artifact('v06-usecase-source', JSON.stringify(source, null, 2))
    assert(blob.size > 1000, 'usecase official white-background PNG generated for report acceptance fixture')
  } finally {
    HTMLAnchorElement.prototype.click = originalClick
    exportAdapter.destroy()
    exportHost.remove()
  }

  const ui = document.createElement('div')
  host.append(ui)
  const root = createRoot(ui),
    store = new MemoryLibraryStore(),
    repo = new LibraryRepository(store),
    ws = new WorkspaceSession(repo, true)
  await ws.start()
  await ws.create(umlSample('sequence'))
  const lease = { writable: true, reason: '', release: () => {} },
    click = async (label) => {
      const b = Array.from(ui.querySelectorAll('button')).find((b) => b.textContent.trim() === label)
      if (!b) throw Error(`button missing ${label}`)
      flushSync(() => b.click())
      await tick()
    }
  const upload = async (input, doc, name = 'sample.json') => {
    const dt = new DataTransfer()
    dt.items.add(new File([JSON.stringify(doc)], name, { type: 'application/json' }))
    input.files = dt.files
    flushSync(() => input.dispatchEvent(new Event('change', { bubbles: true })))
    await tick()
    await tick()
  }
  try {
    flushSync(() => root.render(React.createElement(Workspace, { workspace: ws, lease })))
    await tick()
    const active = ws.getSnapshot().active,
      e = active.engine.getSnapshot().document.edges[0]
    flushSync(() => active.engine.setSelection([e.id]))
    await tick()
    await click('排列')
    assert(
      ui.querySelector('input[aria-label="消息位置 Y"]').max ===
        String(messageRange(active.engine.getSnapshot().document, e).max),
      'message field uses canonical upper bound',
    )
    await click('在此后留出一行')
    assert(
      active.engine.getSnapshot().document.edges[1].messageY === 248,
      'sequence inspector applies gap through normal transaction',
    )
    active.engine.undo()
    const before = JSON.stringify(store.data),
      count = ws.getSnapshot().items.length
    await upload(ui.querySelector('input[type=file]'), umlSample('class'))
    assert(
      !!ui.querySelector('[aria-label="导入预检"]') && ui.textContent.includes('类图'),
      'top open shows import preflight with diagram type',
    )
    assert(JSON.stringify(store.data) === before, 'preflight does not write storage')
    const preflight = ui.querySelector('.import-dialog')
    await click('取消')
    await Promise.allSettled(preflight.getAnimations().map((animation) => animation.finished))
    await tick()
    assert(ws.getSnapshot().items.length === count, 'cancel import creates no document')
    await upload(ui.querySelector('input[type=file]'), umlSample('class'))
    await click('确认导入')
    await tick()
    assert(
      ws.getSnapshot().items.length === count + 1 &&
        ws.getSnapshot().active.engine.getSnapshot().document.diagramType === 'class',
      'confirmed top import creates an independent class document despite modal guard',
    )
    flushSync(() => root.render(React.createElement(LibraryDialog, { workspace: ws, onClose: () => {} })))
    await tick()
    const pack = { projectVersion: 1, diagrams: [umlSample('activity'), umlSample('state')] }
    await upload(ui.querySelector('input[type=file]'), pack, 'mixed.aidraw-project.json')
    assert(
      ui.querySelectorAll('.import-list > div').length === 2,
      'project preflight lists every diagram before commit',
    )
    await click('确认导入')
    await tick()
    assert(
      ws.getSnapshot().items.length === count + 3,
      'confirmed mixed project import adds both diagrams atomically',
    )
    const plan = await readImportFile(new File([JSON.stringify(pack)], 'mixed.json'))
    assert(plan.documents[0].diagramType === 'activity', 'file parser preserves mixed diagram types')
  } finally {
    flushSync(() => root.unmount())
    await ws.dispose()
    ui.remove()
  }

  const dbName = `aidraw-v06-test-${crypto.randomUUID()}`,
    idb = createLibraryStore(dbName),
    actual = new LibraryRepository(idb)
  try {
    await actual.initialize()
    const good = await actual.create(umlSample('state')),
      raw = await idb.read(),
      index = raw['library-v1']
    index.order.unshift('missing')
    index.activeId = 'missing'
    await idb.write({ 'library-v1': index })
    await actual.initialize()
    assert(
      (await actual.list()).filter((i) => i.protected).length === 1,
      'real IndexedDB isolates a missing record',
    )
    assert(
      (await actual.scope(good.id).inspect()).document.id === good.id,
      'real IndexedDB healthy document still opens',
    )
    const before = JSON.stringify(await idb.read())
    let failed = false
    try {
      await idb.write({ 'must-rollback': 42, 'non-cloneable': () => {} })
    } catch {
      failed = true
    }
    assert(
      failed && JSON.stringify(await idb.read()) === before,
      'real IndexedDB DataCloneError aborts every write in the transaction',
    )
    const kept = await idb.read()
    await idb.write({ 'library-v1': { libraryVersion: 99 } })
    let protectedIndex = false
    try {
      await actual.initialize()
    } catch {
      protectedIndex = true
    }
    assert(
      protectedIndex && (await idb.read())['library-v1'].libraryVersion === 99,
      'real IndexedDB invalid index stays unchanged',
    )
    await idb.write(kept)
    const other = await actual.create(umlSample('class'))
    let failWrite = false
    const injected = new LibraryRepository({
      read: () => idb.read(),
      write: (changes) =>
        failWrite
          ? Promise.reject(new DOMException('Injected quota failure', 'QuotaExceededError'))
          : idb.write(changes),
    })
    const workspace = new WorkspaceSession(injected, true)
    await workspace.start()
    const active = workspace.getSnapshot().active
    active.engine.commit('保存失败样本', (doc) => {
      doc.title = '等待重试的内容'
    })
    const beforeFailure = JSON.stringify(await idb.read())
    failWrite = true
    let saveBlocked = false
    try {
      await workspace.open(active.id === other.id ? good.id : other.id)
    } catch {
      saveBlocked = true
    }
    assert(
      saveBlocked && workspace.getSnapshot().active === active && active.autosave.dirty,
      'injected quota failure blocks switching and retains unsaved session',
    )
    assert(
      JSON.stringify(await idb.read()) === beforeFailure,
      'injected failed save leaves real IndexedDB records unchanged',
    )
    failWrite = false
    await workspace.prepare()
    assert(
      (await injected.scope(active.id).inspect()).document.title === '等待重试的内容',
      'retry after injected failure saves the original diagram identity',
    )
    await workspace.dispose()
  } finally {
    await new Promise((resolve, reject) => {
      const req = indexedDB.deleteDatabase(dbName)
      req.onsuccess = resolve
      req.onerror = () => reject(req.error)
    })
  }

  for (const size of [10, 50, 100]) {
    const name = `aidraw-v06-perf-${crypto.randomUUID()}`,
      s = createLibraryStore(name),
      r = new LibraryRepository(s)
    await r.initialize()
    await r.importProject({
      projectVersion: 1,
      diagrams: Array.from({ length: size }, (_, i) => ({
        ...umlSample(['class', 'activity', 'state', 'sequence'][i % 4]),
        title: `性能样本 ${i}`,
      })),
    })
    try {
      const samples = []
      for (let run = 0; run < 5; run++) {
        const w = new WorkspaceSession(r, true),
          t = performance.now()
        await w.start()
        const startup = performance.now() - t
        const l = performance.now()
        await r.list()
        const list = performance.now() - l
        const ids = w.getSnapshot().items.map((i) => i.id),
          sw = performance.now()
        await w.open(ids[1])
        const change = performance.now() - sw
        await w.dispose()
        samples.push({ startup, list, change })
      }
      const median = (key) =>
        Number(
          samples
            .map((s) => s[key])
            .sort((a, b) => a - b)[2]
            .toFixed(2),
        )
      performanceResults.push({
        diagrams: size,
        samples,
        medianMs: { startup: median('startup'), list: median('list'), change: median('change') },
      })
      assert(samples.length === 5, `real IndexedDB ${size}-diagram library measured over five runs`)
    } finally {
      await new Promise((resolve, reject) => {
        const req = indexedDB.deleteDatabase(name)
        req.onsuccess = resolve
        req.onerror = () => reject(req.error)
      })
    }
  }
  host.remove()
  return {
    passed,
    performanceResults,
    environment: navigator.userAgent,
    limitations: [
      'synthetic pointer and file-input events; actual mouse is checked separately',
      'quota error is injected at the real store boundary, not actual disk exhaustion; OS download/IME/Word-WPS not simulated as actual verification',
    ],
  }
}
