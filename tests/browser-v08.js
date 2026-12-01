export async function runV08() {
  const [
    React,
    { createRoot },
    { flushSync },
    { Workspace },
    { StructureEditDialog },
    { EditorEngine },
    { CanvasAdapter },
    { campusSample },
    { swimlaneSample },
    { LibraryRepository, MemoryLibraryStore, createLibraryStore },
    { WorkspaceSession, CreatedDocumentError },
    { readExisting },
    { reconcile, applyExisting },
    { renderSvg, exportPng },
    { readImportFile },
    { clone },
  ] = await Promise.all([
    import('react'),
    import('react-dom/client'),
    import('react-dom'),
    import('/src/ui/Workspace.tsx'),
    import('/src/ui/StructureEditDialog.tsx'),
    import('/src/core/editor.ts'),
    import('/src/canvas/adapter.ts'),
    import('/src/core/samples.ts'),
    import('/src/core/uml-samples.ts'),
    import('/src/persistence/library.ts'),
    import('/src/workspace/session.ts'),
    import('/src/generation/existing-draft.ts'),
    import('/src/generation/reconcile.ts'),
    import('/src/export/export.ts'),
    import('/src/persistence/import.ts'),
    import('/src/core/model.ts'),
  ])
  const passed = [],
    assert = (v, m) => {
      if (!v) throw Error(m)
      passed.push(m)
    },
    tick = () => new Promise((r) => setTimeout(r, 60)),
    host = document.createElement('div')
  Object.assign(host.style, {
    position: 'fixed',
    left: '-15000px',
    top: '0',
    width: '1280px',
    height: '900px',
  })
  document.body.append(host)
  const fixture = (id, text) => {
    const el = document.createElement('pre')
    el.hidden = true
    el.id = id
    el.textContent = text
    document.body.append(el)
  }
  const ui = document.createElement('div')
  host.append(ui)
  const button = (text) =>
    Array.from(ui.querySelectorAll('button')).find(
      (b) => b.textContent.trim() === text || b.getAttribute('aria-label') === text,
    )
  const click = async (text) => {
    const b = button(text)
    if (!b) throw Error('Missing button ' + text)
    flushSync(() => b.click())
    await tick()
  }
  const field = async (label, value) => {
    const input = ui.querySelector(`[aria-label="${label}"]`)
    if (!input) throw Error('missing input ' + label)
    flushSync(() => {
      if (input.tagName === 'SELECT') {
        input.value = value
        input.dispatchEvent(new Event('change', { bubbles: true }))
      } else {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, value)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      }
    })
    await tick()
  }
  const store = new MemoryLibraryStore(),
    repo = new LibraryRepository(store),
    ws = new WorkspaceSession(repo, true)
  await ws.start()
  const original = campusSample()
  original.edges[0] = {
    ...original.edges[0],
    routing: 'manual',
    vertices: [{ x: 190, y: 210 }],
    label: '保留标注',
    labelPosition: { distance: 0.3, offset: 18 },
  }
  original.nodes[1].locked = true
  original.nodes[1].style.fontSize = 18
  const session = await ws.create(original),
    base = clone(session.engine.getSnapshot().document),
    root = createRoot(ui),
    lease = { writable: true, reason: '', release() {} }
  let adopted
  try {
    flushSync(() => root.render(React.createElement(Workspace, { workspace: ws, lease })))
    await tick()
    await click('更多操作')
    await click('结构排版')
    await click('修改当前图结构')
    assert(
      ui.querySelectorAll('[role=dialog]').length === 1,
      'incremental editing opens exactly one dialog without help overlay',
    )
    assert(
      ui.querySelectorAll('.structure-relation').length === base.edges.length,
      'every existing relation has its own stable row',
    )
    assert(
      ui.querySelector('[aria-label="关系 1 起点"]').disabled,
      'existing relation endpoints are read-only',
    )
    await click('预览修改')
    assert(
      ui.textContent.includes('没有改动') && button('应用到当前图（可撤销）').disabled,
      'unchanged preview cannot create an edit',
    )
    assert(
      JSON.stringify(session.engine.getSnapshot().document) === JSON.stringify(base) &&
        !session.engine.getSnapshot().canUndo,
      'unchanged candidate does not mutate source or history',
    )
    assert(
      !ui.querySelector('.generation-canvas .connection-port'),
      'candidate has no editable connection ports',
    )
    await click('返回修改')
    await click('添加参与者')
    await click('预览修改')
    assert(
      ui.textContent.includes('不能为空') && ui.querySelector('[aria-label="参与者 3 名称"]').value === '',
      'invalid new name retains its input and exposes the validation error',
    )
    assert(
      document.activeElement?.getAttribute('aria-label') === '参与者 3 名称',
      'invalid name focus returns to the offending field',
    )
    await click('删除参与者 3')
    await field('参与者 1 名称', '学生')
    const input = ui.querySelector('[aria-label="参与者 1 名称"]')
    input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    await click('预览修改')
    assert(
      !ui.querySelector('.generation-review') && ui.textContent.includes('组词'),
      'composition blocks partial preview',
    )
    input.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, isComposing: true }),
    )
    await tick()
    assert(!!ui.querySelector('[aria-label="参与者 1 名称"]'), 'composition Escape does not close the draft')
    input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
    await tick()
    await click('删除用例 4')
    assert(
      ui.textContent.includes('1 个原图形、1 条原关系'),
      'node deletion exposes its related original-edge removal',
    )
    await click('添加用例')
    await field('用例 8 名称', '审核举报')
    await click('添加关系')
    const last = session.structureEdit.draft.relations.length,
      newId = session.structureEdit.draft.usecases.at(-1).rowId
    await field(`关系 ${last} 起点`, 'admin')
    await field(`关系 ${last} 终点`, newId)
    await click('预览修改')
    assert(
      ui.textContent.includes('连带删除') && ui.textContent.includes('审核举报'),
      'preview lists explicit and cascading changes',
    )
    assert(
      ui.querySelector('.structure-change.removed').disabled,
      'removed objects cannot incorrectly focus an unrelated candidate object',
    )
    const newChange = Array.from(ui.querySelectorAll('.structure-change')).find(
      (b) => b.textContent.includes('审核举报') && !b.disabled,
    )
    flushSync(() => newChange.click())
    await tick()
    assert(!!ui.querySelector('.generation-canvas .x6-node'), 'change focus keeps a real read-only preview')
    assert(
      JSON.stringify(session.engine.getSnapshot().document) === JSON.stringify(base),
      'editing and preview do not touch the source document',
    )
    session.engine.setSelection(['student', 'browse'])
    await click('应用到当前图（可撤销）')
    adopted = clone(session.engine.getSnapshot().document)
    assert(!ui.querySelector('[role=dialog]'), 'apply closes the structure dialog')
    assert(
      adopted.id === base.id && adopted.schemaVersion === 2,
      'apply keeps the library identity and source format',
    )
    assert(
      adopted.nodes.find((n) => n.id === 'student').label === '学生' &&
        adopted.nodes.find((n) => n.id === 'student').x === base.nodes[1].x &&
        adopted.nodes.find((n) => n.id === 'student').locked,
      'locked renamed actor preserves position and lock',
    )
    assert(
      JSON.stringify(adopted.edges[0]) === JSON.stringify(base.edges[0]),
      'old manual route, anchors and annotation remain byte-equivalent fields',
    )
    assert(session.engine.getSnapshot().selection.includes('browse'), 'apply retains surviving selection')
    assert(
      !adopted.nodes.some((n) => n.id === 'favorite') && adopted.nodes.some((n) => n.label === '审核举报'),
      'adopted source contains the intended structural difference',
    )
    assert(
      ui.querySelectorAll('.main-area .x6-node').length === adopted.nodes.length &&
        ui.querySelectorAll('.main-area .x6-edge').length === adopted.edges.length,
      'actual editable canvas matches all adopted cells',
    )
    session.engine.undo()
    await tick()
    assert(
      JSON.stringify({ ...session.engine.getSnapshot().document, revision: 0 }) === JSON.stringify(base) &&
        !session.engine.getSnapshot().canUndo,
      'one undo restores all original fields and leaves no extra edit',
    )
    session.engine.redo()
    await ws.prepare()
    assert(
      (await repo.scope(session.id).inspect()).document.nodes.some((n) => n.label === '审核举报'),
      'redo enters normal autosave and repository inspect roundtrip',
    )
    await click('修改当前图结构')
    await field('参与者 1 名称', '新的学生')
    flushSync(() => session.engine.updateNode('student', { label: '较新版本' }))
    await tick()
    assert(
      ui.textContent.includes('旧草稿不可采用') && button('预览修改').disabled,
      'external source update invalidates the draft',
    )
    await click('重新读取当前图')
    assert(ui.textContent.includes('将放弃此结构草稿'), 'reread explicitly explains draft replacement')
    await click('保留草稿')
    assert(
      ui.querySelector('[aria-label="参与者 1 名称"]').value === '新的学生',
      'cancel reread retains edited draft',
    )
    await click('重新读取当前图')
    await click('放弃草稿并重新读取')
    assert(
      ui.querySelector('[aria-label="参与者 1 名称"]').value === '较新版本',
      'confirmed reread constructs a fresh baseline rather than reusing old geometry',
    )
    await field('参与者 1 名称', '另存学生')
    await click('预览修改')
    await click('另存为新图')
    assert(
      ws.getSnapshot().active.id !== session.id && (await repo.list()).length === 2,
      'save as creates exactly one independent diagram',
    )
    assert(
      session.engine.getSnapshot().document.nodes.find((n) => n.id === 'student').label === '较新版本',
      'save as does not replace the original source',
    )
    const other = ws.getSnapshot().active
    await click('更多操作')
    await click('结构排版')
    await click('修改当前图结构')
    await field('参与者 1 名称', '会话草稿')
    await click('关闭结构修改')
    await click('修改当前图结构')
    assert(
      ui.querySelector('[aria-label="参与者 1 名称"]').value === '会话草稿',
      'closing and reopening retains the draft in the current session',
    )
    await click('关闭结构修改')
    await ws.open(session.id)
    await ws.open(other.id)
    await tick()
    await click('更多操作')
    await click('结构排版')
    await click('修改当前图结构')
    assert(
      ui.querySelector('[aria-label="参与者 1 名称"]').value === '会话草稿',
      'tab switching preserves the correct per-document incremental draft',
    )
    await click('关闭结构修改')
  } finally {
    flushSync(() => root.unmount())
    await ws.dispose()
    ui.remove()
  }
  const harness = document.createElement('div')
  host.append(harness)
  const hroot = createRoot(harness),
    engine = new EditorEngine(campusSample())
  let edit = readExisting(engine.getSnapshot().document),
    closed = 0,
    creates = 0,
    opens = 0,
    failCreate = true
  const rerender = () =>
    flushSync(() =>
      hroot.render(
        React.createElement(StructureEditDialog, {
          engine,
          edit,
          onChange: (e) => {
            edit = e
            rerender()
          },
          onApply: (c) => applyExisting(engine, edit, c),
          onCreate: async () => {
            creates++
            if (failCreate) throw new CreatedDocumentError('committed-id')
          },
          onOpenCreated: async (id) => {
            if (id === 'committed-id') opens++
          },
          onClose: () => {
            closed++
          },
          protectedStorage: false,
        }),
      ),
    )
  const hb = (s) =>
      Array.from(harness.querySelectorAll('button')).find(
        (b) => b.textContent.trim() === s || b.getAttribute('aria-label') === s,
      ),
    hc = async (s) => {
      flushSync(() => hb(s).click())
      await tick()
    }
  try {
    rerender()
    await tick()
    const t = harness.querySelector('textarea')
    flushSync(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, '测试学生')
      t.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await tick()
    await hc('预览修改')
    await hc('另存为新图')
    assert(
      creates === 1 && harness.textContent.includes('新图已创建') && !!hb('重试打开已创建图'),
      'committed-open failure exposes one specific created identity',
    )
    assert(
      !hb('另存为新图') && !hb('应用到当前图（可撤销）'),
      'committed failure cannot trigger duplicate creation or source application',
    )
    flushSync(() => hroot.render(null))
    rerender()
    await tick()
    assert(
      !!hb('重试打开已创建图') && !hb('另存为新图'),
      'committed identity survives closing and reopening the dialog',
    )
    await hc('重试打开已创建图')
    assert(
      opens === 1 && creates === 1 && closed === 1,
      'retry opens the already-created identity without creating again',
    )
  } finally {
    flushSync(() => hroot.unmount())
    harness.remove()
  }
  // Read-only protection and late computation cancellation use their own component lifetime.
  for (const protect of [true, false]) {
    const el = document.createElement('div')
    host.append(el)
    const r = createRoot(el),
      e = new EditorEngine(campusSample()),
      state = readExisting(e.getSnapshot().document)
    let local = state,
      closes = 0
    const draw = () =>
      flushSync(() =>
        r.render(
          React.createElement(StructureEditDialog, {
            engine: e,
            edit: local,
            onChange: (n) => {
              local = n
              draw()
            },
            onApply: () => {},
            onClose: () => {
              closes++
            },
            protectedStorage: protect,
          }),
        ),
      )
    try {
      draw()
      await tick()
      const preview = Array.from(el.querySelectorAll('button')).find((b) => b.textContent === '预览修改')
      if (protect) assert(preview.disabled, 'protected storage blocks incremental preview adoption entry')
      else {
        flushSync(() => {
          preview.click()
          Array.from(el.querySelectorAll('button'))
            .find((b) => b.getAttribute('aria-label') === '关闭结构修改')
            .click()
        })
        flushSync(() => r.unmount())
        await tick()
        assert(
          closes === 1 && !e.getSnapshot().canUndo,
          'closing before delayed computation prevents any late source edits',
        )
      }
    } finally {
      flushSync(() => r.unmount())
      el.remove()
    }
  }
  const holder = document.createElement('div')
  Object.assign(holder.style, { width: '1100px', height: '800px', position: 'relative' })
  host.append(holder)
  const canvas = new CanvasAdapter(
    holder,
    new EditorEngine(adopted),
    () => {},
    () => {},
    () => {},
    true,
  )
  try {
    await tick()
    const paths = canvas.edgePaths(),
      svg = renderSvg(adopted, paths)
    assert(
      Object.keys(paths).length === adopted.edges.length &&
        Object.values(paths).every((p) => !p.includes('NaN')),
      'adopted real routes are finite for every edge',
    )
    assert(
      !new DOMParser().parseFromString(svg.svg, 'image/svg+xml').querySelector('parsererror'),
      'adopted SVG is valid XML',
    )
    const captures = [],
      originalClick = HTMLAnchorElement.prototype.click
    try {
      HTMLAnchorElement.prototype.click = function () {
        if (this.download) captures.push(fetch(this.href).then((r) => r.blob()))
        else originalClick.call(this)
      }
      await exportPng(adopted, paths, { scale: 2, transparent: false })
      const blob = await captures[0],
        bitmap = await createImageBitmap(blob)
      assert(
        bitmap.width === svg.width * 2 && bitmap.height === svg.height * 2,
        'official adopted PNG has exact 2x export dimensions',
      )
      bitmap.close()
      const data = await new Promise((resolve) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result).split(',')[1])
        reader.readAsDataURL(blob)
      })
      fixture('v08-png', data)
    } finally {
      HTMLAnchorElement.prototype.click = originalClick
    }
    fixture('v08-svg', svg.svg)
    fixture('v08-source', JSON.stringify(adopted, null, 2))
    const parsed = await readImportFile(new File([JSON.stringify(adopted)], 'incremental.aidraw.json'))
    assert(
      JSON.stringify(parsed.documents[0]) === JSON.stringify(adopted),
      'source-file parser preserves all edited identities and route fields',
    )
  } finally {
    canvas.destroy()
    holder.remove()
  }
  const dbName = 'aidraw-v08-test-' + crypto.randomUUID(),
    actualStore = createLibraryStore(dbName),
    real = new LibraryRepository(actualStore)
  try {
    await real.initialize()
    const saved = await real.create(adopted)
    const inspect = await real.scope(saved.id).inspect()
    assert(
      JSON.stringify(inspect.document) === JSON.stringify(saved),
      'actual IndexedDB roundtrip retains complete edited source',
    )
    await real.create(swimlaneSample())
    const pack = await real.backup()
    fixture('v08-backup', JSON.stringify(pack, null, 2))
    let quota = false
    const faultRepo = new LibraryRepository({
      read: () => actualStore.read(),
      write: (changes) =>
        quota
          ? Promise.reject(new DOMException('injected quota', 'QuotaExceededError'))
          : actualStore.write(changes),
    })
    const faultWorkspace = new WorkspaceSession(faultRepo, true)
    await faultWorkspace.start()
    await faultWorkspace.open(saved.id)
    try {
      const active = faultWorkspace.getSnapshot().active,
        edit = readExisting(active.engine.getSnapshot().document),
        diskBefore = await real.scope(saved.id).inspect()
      edit.draft.actors[0].name = '保存失败时的内存内容'
      quota = true
      applyExisting(active.engine, edit, reconcile(edit))
      await active.autosave.flush()
      assert(
        active.autosave.dirty &&
          active.autosave.getSnapshot() === '保存失败' &&
          active.engine.getSnapshot().canUndo,
        'injected quota after adoption retains unsaved content and undo',
      )
      assert(
        JSON.stringify((await real.scope(saved.id).inspect()).document) ===
          JSON.stringify(diskBefore.document),
        'injected failed save does not overwrite real IndexedDB source',
      )
      let blocked = false
      try {
        await faultWorkspace.open(pack.diagrams.find((d) => d.id !== saved.id).id)
      } catch {
        blocked = true
      }
      assert(
        blocked && faultWorkspace.getSnapshot().active.id === saved.id,
        'failed adopted save blocks switching without losing its source session',
      )
      quota = false
      await active.autosave.flush()
      assert(
        (await real.scope(saved.id).inspect()).document.nodes.find((n) => n.kind === 'actor').label ===
          '保存失败时的内存内容',
        'retry saves the already adopted version without applying twice',
      )
      active.engine.undo()
      await active.autosave.flush()
      assert(
        (await real.scope(saved.id).inspect()).document.nodes.find((n) => n.kind === 'actor').label ===
          diskBefore.document.nodes.find((n) => n.kind === 'actor').label,
        'undo after save retry restores and persists the prior structure',
      )
    } finally {
      quota = false
      await faultWorkspace.dispose()
    }
    await real.importProject(pack)
    assert(
      (await real.list()).length === 4 && pack.diagrams.some((d) => d.schemaVersion === 4),
      'mixed incremental v2 and swimlane v4 backup imports independently',
    )
  } finally {
    await new Promise((resolve, reject) => {
      const q = indexedDB.deleteDatabase(dbName)
      q.onsuccess = resolve
      q.onerror = () => reject(q.error)
    })
  }
  host.remove()
  return {
    passed,
    limitations: [
      'composition and delayed-event cases are synthetic; actual mouse checked separately',
      'OS downloads, native system IME and Word/WPS require separate acceptance',
    ],
  }
}
