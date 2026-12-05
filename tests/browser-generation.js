// Synthetic browser integration tests. No IndexedDB or external service is used.
export async function runGenerationSmoke() {
  const [
    React,
    { createRoot },
    { flushSync },
    { GenerationDialog },
    { App },
    { EditorEngine },
    { campusSample },
    { campusSpec, librarySpec },
    { compileSpec },
    { applyCandidate },
    { DocumentRepository, savedRecord },
    { Autosave },
  ] = await Promise.all([
    import('react'),
    import('react-dom/client'),
    import('react-dom'),
    import('/src/ui/GenerationDialog.tsx'),
    import('/src/ui/App.tsx'),
    import('/src/core/editor.ts'),
    import('/src/core/samples.ts'),
    import('/src/generation/samples.ts'),
    import('/src/generation/compile.ts'),
    import('/src/generation/session.ts'),
    import('/src/persistence/storage.ts'),
    import('/src/persistence/autosave.ts'),
  ])
  const passed = [],
    assert = (v, message) => {
      if (!v) throw Error(message)
      passed.push(message)
    }
  const host = document.createElement('div')
  Object.assign(host.style, { position: 'fixed', left: '-15000px', width: '1200px', height: '900px' })
  document.body.append(host)
  let root = createRoot(host),
    engine = new EditorEngine(campusSample()),
    draft = campusSpec(),
    closed = 0,
    adopted = 0
  const initial = JSON.stringify(engine.getSnapshot().document)
  const tick = async () => {
    await new Promise((resolve) => setTimeout(resolve, 25))
    await new Promise(requestAnimationFrame)
  }
  const waitForClose = async () => {
    await tick()
    const panel = host.querySelector('[data-dialog-phase="closing"]')
    await Promise.allSettled((panel?.getAnimations() ?? []).map((animation) => animation.finished))
    await tick()
  }
  const click = (text) => {
    const b = [...host.querySelectorAll('button')].find(
      (b) => b.textContent.trim() === text || b.getAttribute('aria-label') === text,
    )
    if (!b) throw Error(`missing ${text}`)
    flushSync(() => b.click())
    return b
  }
  const value = (label, text) => {
    const e = host.querySelector(`[aria-label="${label}"]`)
    Object.getOwnPropertyDescriptor(
      e instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype,
      'value',
    ).set.call(e, text)
    flushSync(() => e.dispatchEvent(new Event('input', { bubbles: true })))
  }
  function Harness({ protectedStorage = false }) {
    const [spec, setSpec] = React.useState(draft)
    const [open, setOpen] = React.useState(true)
    if (!open) return null
    return React.createElement(GenerationDialog, {
      engine,
      draft: spec,
      onDraft: (n) => {
        draft = n
        setSpec(n)
      },
      protectedStorage,
      onClose: () => {
        closed++
        setOpen(false)
      },
      onApply: (c, b) => {
        applyCandidate(engine, c, b)
        adopted++
      },
    })
  }
  const render = (props = {}) => flushSync(() => root.render(React.createElement(Harness, props)))
  try {
    render()
    await tick()
    click('删除参与者 1')
    assert(
      draft.actors.length === 1 && draft.relations.every((r) => r.source !== 'student'),
      'removing an actor removes its relations and keeps one actor',
    )
    click('校园二手')
    click('删除用例 1')
    assert(
      draft.usecases.length === 7 && draft.relations.every((r) => r.target !== 'u0'),
      'removing a use case removes references without renaming other IDs',
    )
    click('图书借阅')
    click('生成预览')
    await tick()
    assert(
      host.querySelector('.generation-canvas svg') && !host.querySelector('.generation-canvas .x6-port'),
      'preview renders real X6 shapes with no connection ports',
    )
    assert(
      !host.querySelector('.generation-canvas .x6-widget-transform') &&
        !host.querySelector('.generation-canvas .x6-edge-tools'),
      'read-only preview contains no resize or edge tools',
    )
    assert(
      JSON.stringify(engine.getSnapshot().document) === initial && !engine.getSnapshot().canUndo,
      'building a candidate does not change source document or history',
    )
    const node = host.querySelector('.generation-canvas .x6-node'),
      pos = node.getBoundingClientRect()
    for (const type of ['pointerdown', 'pointerup'])
      node.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX: pos.x + 10, clientY: pos.y + 10 }))
    for (const type of ['mousedown', 'mousemove', 'mouseup', 'dblclick'])
      node.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: pos.x + 40, clientY: pos.y + 40 }))
    assert(
      JSON.stringify(engine.getSnapshot().document) === initial,
      'preview pointer and double click events never edit the source',
    )
    flushSync(() =>
      engine.commit('外部编辑', (d) => {
        d.title = '新修改'
      }),
    )
    assert(
      [...host.querySelectorAll('button')].find((b) => b.textContent === '应用到画布').disabled,
      'stale preview disables adoption after source revision changes',
    )
    click('以当前版本重新确认')
    click('应用到画布')
    assert(
      adopted === 1 && engine.getSnapshot().document.title === '图书借阅系统',
      'explicit rebasing applies one complete candidate',
    )
    engine.undo()
    assert(
      engine.getSnapshot().document.title === '新修改',
      'undo restores source modifications made after preview began',
    )
    await waitForClose()
    assert(!host.querySelector('[role=dialog]') && closed === 1, 'a successful apply dismisses exactly once')
    render({ key: 'reopened' })
    value('用例 1 名称', '')
    click('生成预览')
    await tick()
    assert(
      host.querySelector('[role=alert]') && !host.querySelector('.generation-canvas'),
      'invalid draft remains editable without opening a broken preview',
    )
    const field = host.querySelector('[aria-label="用例 1 名称"]')
    flushSync(() => field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })))
    click('生成预览')
    click('关闭结构排版')
    assert(
      closed === 1 && host.textContent.includes('请先完成输入法组词'),
      'composition blocks both generate and close actions',
    )
    flushSync(() =>
      field.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '检索图书' })),
    )
    click('校园二手')
    click('生成预览')
    click('关闭结构排版')
    await waitForClose()
    assert(
      !host.querySelector('.generation-canvas') && closed === 2,
      'closing before scheduled layout invalidates the candidate task',
    )
    root.unmount()
    root = createRoot(host)
    draft = campusSpec()
    render({ protectedStorage: true })
    click('生成预览')
    await tick()
    assert(
      [...host.querySelectorAll('button')].find((b) => b.textContent === '应用到画布').disabled,
      'protected storage blocks candidate adoption without granting save access',
    )
    root.unmount()
    root = createRoot(host)
    engine = new EditorEngine(campusSample())
    let records = { current: savedRecord(engine.getSnapshot().document) },
      writes = 0
    const repository = new DocumentRepository({
      read: async () => structuredClone(records),
      write: async (r) => {
        writes++
        records = structuredClone(r)
      },
    })
    const autosave = new Autosave(repository, true, engine.getSnapshot().document, 5)
    flushSync(() =>
      root.render(
        React.createElement(App, {
          engine,
          autosave,
          initialWarning: '',
          lease: { writable: true, reason: '', release() {} },
          startup: { status: 'loaded', document: engine.getSnapshot().document, records, message: '' },
        }),
      ),
    )
    await tick()
    await autosave.flush()
    const count = writes
    click('更多操作')
    click('结构排版')
    click('图书借阅')
    click('生成预览')
    await tick()
    await autosave.flush()
    assert(writes === count, 'App preview does not write or rotate existing autosave records')
    click('应用到画布')
    await waitForClose()
    await autosave.flush()
    assert(
      engine.getSnapshot().document.title === '图书借阅系统' &&
        records.current.document.title === '图书借阅系统',
      'App adoption enters the existing autosave queue',
    )
    assert(
      !host.querySelector('[aria-labelledby="generation-title"]') && engine.getSnapshot().canUndo,
      'successful adoption closes modal and retains normal undo',
    )
    flushSync(() => engine.undo())
    await tick()
    await autosave.flush()
    assert(
      records.current.document.title === '校园二手交易平台' && !engine.getSnapshot().canUndo,
      'one undo restores and saves the exact prior diagram',
    )
    // Return a source-validated candidate to ensure there is no test-only rendering format.
    assert(
      compileSpec(librarySpec()).document.schemaVersion === 2,
      'generated diagram stays on the existing v2 source format',
    )
    return { passed }
  } finally {
    root.unmount()
    host.remove()
  }
}
