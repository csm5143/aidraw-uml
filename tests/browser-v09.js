export async function runV09() {
  const [
    React,
    { createRoot },
    { flushSync },
    { Workspace },
    { WorkspaceSession },
    { LibraryRepository, MemoryLibraryStore },
    { EditorEngine },
    { CanvasAdapter },
    { campusSample },
    { activitySamples },
    { compileActivity },
    { renderSvg, exportPng },
    { readImportFile },
    { emptyDiagram },
  ] = await Promise.all([
    import('react'),
    import('react-dom/client'),
    import('react-dom'),
    import('/src/ui/Workspace.tsx'),
    import('/src/workspace/session.ts'),
    import('/src/persistence/library.ts'),
    import('/src/core/editor.ts'),
    import('/src/canvas/adapter.ts'),
    import('/src/core/samples.ts'),
    import('/src/generation/activity-samples.ts'),
    import('/src/generation/activity-compile.ts'),
    import('/src/export/export.ts'),
    import('/src/persistence/import.ts'),
    import('/src/core/model.ts'),
  ])
  const passed = [],
    exports = []
  const assert = (test, message) => {
    if (!test) throw Error(message)
    passed.push(message)
  }
  const frame = () => new Promise((resolve) => setTimeout(resolve, 45))
  const host = document.createElement('div')
  Object.assign(host.style, { position: 'fixed', left: '-14000px', width: '1280px', height: '900px' })
  document.body.append(host)
  const ui = document.createElement('div')
  host.append(ui)
  const root = createRoot(ui)
  const repo = new LibraryRepository(new MemoryLibraryStore())
  const ws = new WorkspaceSession(repo, true)
  const buttons = () => [...ui.querySelectorAll('button')]
  const button = (name) =>
    buttons().find((b) => b.textContent.trim() === name || b.getAttribute('aria-label') === name)
  const click = async (name) => {
    const b = button(name)
    if (!b || b.disabled) throw Error('Button unavailable: ' + name)
    flushSync(() => b.click())
    await frame()
  }
  const dialog = () => ui.querySelector('.activity-dialog')
  const field = (name) => dialog()?.querySelector(`[data-field="${name}"]`)
  const change = async (el, value) => {
    if (!el) throw Error('Field unavailable')
    flushSync(() => {
      Object.getOwnPropertyDescriptor(
        el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype,
        'value',
      ).set.call(el, value)
      el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
    })
    await frame()
  }
  const open = async () => {
    await click('更多操作')
    await click('从流程起稿')
  }
  const chooseSample = async (i) => {
    await change(dialog().querySelector('.activity-sample select'), String(i))
    await click('加载示例')
    if (button('确认替换草稿')) await click('确认替换草稿')
  }
  const fixture = (name, content) => {
    const p = document.createElement('pre')
    p.hidden = true
    p.id = name
    p.textContent = content
    document.body.append(p)
  }
  try {
    await ws.start()
    const original = await ws.create(campusSample())
    const activityDraft = await ws.createDraft(emptyDiagram('activity'))
    const baseline = JSON.stringify(original.engine.getSnapshot().document)
    flushSync(() => root.render(React.createElement(Workspace, { workspace: ws, lease: { writable: true } })))
    await frame()
    await open()
    assert(
      document.activeElement === field('title') && ui.querySelector('.workspace-editor').inert,
      'new workflow opens a focused modal and isolates the background',
    )
    await click('预览活动图')
    const errors = dialog().querySelector('.activity-errors')
    assert(
      errors.querySelectorAll('li').length === 2 && document.activeElement === errors,
      'empty draft reports exactly the two missing fields and focuses the summary',
    )
    flushSync(() => errors.querySelector('button').click())
    await frame()
    assert(
      document.activeElement === field('title') && field('title').getAttribute('aria-invalid') === 'true',
      'summary links focus the invalid control',
    )
    await change(field('title'), '从空白起稿')
    await change(field('steps.0.label'), '填写申请')
    await click('添加步骤')
    await change(field('steps.1.label'), '提交申请')
    assert(
      field('steps.0.next').value === '$next' && field('steps.1.next').value === '$next',
      'default flow follows order and ends at the final step',
    )
    field('steps.1.label').dispatchEvent(
      new CompositionEvent('compositionstart', { bubbles: true, data: '字' }),
    )
    await click('预览活动图')
    assert(
      dialog().textContent.includes('请先完成输入法组词') && !dialog().querySelector('.generation-canvas'),
      'unfinished composition blocks preview',
    )
    field('steps.1.label').dispatchEvent(
      new CompositionEvent('compositionend', { bubbles: true, data: '字' }),
    )
    await click('预览活动图')
    assert(
      dialog().querySelectorAll('.x6-edge').length === 3 && !dialog().querySelector('[port]'),
      'ordinary draft generates start, two actions and end in a read-only preview',
    )
    assert(
      JSON.stringify(original.engine.getSnapshot().document) === baseline && (await repo.list()).length === 1,
      'preview never mutates the original diagram or creates a record',
    )
    await click('返回修改')
    assert(
      field('title').value === '从空白起稿' && field('steps.1.label').value === '提交申请',
      'return from preview preserves draft values',
    )
    await chooseSample(1)
    assert(
      field('roles.0.name').value === '学生' && field('steps.1.branches.1.target').value === 'fix',
      'the repair sample populates real editable roles and branch destinations',
    )
    await click('删除第 3 步')
    await click('预览活动图')
    assert(
      field('steps.1.branches.1.target').value === '' &&
        field('steps.1.branches.1.target').hasAttribute('aria-invalid'),
      'deleting a referenced step leaves a clear missing target and blocks adoption',
    )
    await chooseSample(1)
    await click('关闭')
    await open()
    assert(
      field('title').value === '宿舍报修' && field('steps.4.label').value === '完成维修并填写结果',
      'closing and reopening the form retains the session draft',
    )
    await click('预览活动图')
    assert(
      dialog().querySelectorAll('.x6-edge').length === 8 && !dialog().querySelector('[port]'),
      'repair preview renders eight control flows without edit ports',
    )

    const rawCreate = repo.create.bind(repo),
      rawActivate = repo.activate.bind(repo)
    let created = 0,
      failWrite = true,
      failOpen = true
    repo.create = async (doc) => {
      if (failWrite) throw Error('测试：磁盘写入失败')
      const result = await rawCreate(doc)
      created++
      return result
    }
    repo.activate = async (id) => {
      if (id !== original.id && failOpen) throw Error('测试：暂时无法打开')
      return rawActivate(id)
    }
    await click('保存为新图并打开')
    assert(
      dialog().textContent.includes('磁盘写入失败') && !!button('保存为新图并打开') && created === 0,
      'a pre-commit failure leaves the same preview available for retry',
    )
    failWrite = false
    await click('保存为新图并打开')
    assert(
      !!button('重试打开') && !button('保存为新图并打开') && created === 1,
      'a committed-open failure offers only reopening the one saved identity',
    )
    await click('关闭')
    await open()
    assert(!!button('重试打开'), 'pending committed identity survives closing and reopening')
    failOpen = false
    await click('重试打开')
    const newSession = ws.getSnapshot().active
    const adopted = newSession.engine.getSnapshot().document
    assert(
      !dialog() && created === 1 && newSession.id !== original.id && adopted.schemaVersion === 4,
      'retry opens the same editable v4 diagram without creating a duplicate',
    )
    assert(
      JSON.stringify(original.engine.getSnapshot().document) === baseline && (await repo.list()).length === 2,
      'creating a new activity preserves the original document and identity',
    )
    const newNode = adopted.nodes.find((n) => n.label === '分派报修单')
    newSession.engine.setSelection([newNode.id])
    newSession.engine.moveSelection(0, 8)
    assert(
      newSession.engine.getSnapshot().document.nodes.find((n) => n.id === newNode.id).y === newNode.y + 8,
      'generated activity nodes can move through the normal editor transaction',
    )
    newSession.engine.undo()
    assert(
      newSession.engine.getSnapshot().document.nodes.find((n) => n.id === newNode.id).y === newNode.y,
      'one undo restores the generated node position',
    )
    await ws.close(newSession.id)
    const reopened = await ws.open(newSession.id)
    assert(
      reopened.engine
        .getSnapshot()
        .document.edges.map((e) => e.id)
        .join() === adopted.edges.map((e) => e.id).join(),
      'saved generated diagram reopens with stable connection identities',
    )
    await click('更多操作')
    await click('从流程起稿')
    await change(field('title'), '活动图独立草稿')
    await click('关闭')
    await ws.open(activityDraft.id)
    await frame()
    await open()
    assert(
      field('title').value === '',
      'the source activity draft resets after creation and stays independent of the generated diagram draft',
    )
    await click('关闭')
    await ws.open(newSession.id)
    await frame()
    await click('更多操作')
    await click('从流程起稿')
    assert(field('title').value === '活动图独立草稿', 'activity diagram draft follows its own open tab')
    await click('关闭')
    assert(
      emptyDiagram('activity').schemaVersion === 3,
      'ordinary new activity documents retain their existing format',
    )
  } finally {
    flushSync(() => root.unmount())
    await ws.dispose()
    ui.remove()
  }
  try {
    for (const [i, spec] of activitySamples.entries()) {
      const { document: doc } = compileActivity(spec)
      const engine = new EditorEngine(doc),
        errors = []
      const holder = document.createElement('div')
      Object.assign(holder.style, { width: '1280px', height: '900px', position: 'relative' })
      host.append(holder)
      const canvas = new CanvasAdapter(
        holder,
        engine,
        (e) => errors.push(e),
        () => {},
        () => {},
      )
      try {
        await frame()
        const paths = canvas.edgePaths()
        assert(
          Object.keys(paths).length === doc.edges.length &&
            Object.values(paths).every((d) => !/NaN|Infinity/.test(d)),
          spec.title + ': actual canvas has valid paths for every edge',
        )
        const svg = renderSvg(doc, paths)
        const xml = new DOMParser().parseFromString(svg.svg, 'image/svg+xml')
        assert(
          !xml.querySelector('parsererror') &&
            spec.steps.every((s) => xml.documentElement.textContent.includes(s.label)),
          spec.title + ': formal SVG preserves all Chinese step labels',
        )
        const group = doc.nodes.find((n) => n.kind === 'swimlaneGroup')
        if (group) {
          const rendered = document.importNode(xml.documentElement, true)
          holder.append(rendered)
          try {
            let laneX = group.x
            const dividers = group.lanes.slice(0, -1).map((lane) => (laneX += lane.width))
            const guards = [...rendered.querySelectorAll('text')].filter((text) =>
              text.textContent.trim().startsWith('['),
            )
            assert(
              guards.length === 2 &&
                guards.every((text) => {
                  const box = text.getBBox()
                  return dividers.every((x) => x < box.x - 3 || x > box.x + box.width + 3)
                }),
              spec.title + ': actual SVG guard labels do not interrupt lane dividers',
            )
          } finally {
            rendered.remove()
          }
        }
        const previousClick = HTMLAnchorElement.prototype.click
        let download
        HTMLAnchorElement.prototype.click = function () {
          download = fetch(this.href).then((r) => r.blob())
        }
        try {
          await exportPng(doc, paths, { scale: 2, transparent: false })
          const blob = await download
          const bmp = await createImageBitmap(blob)
          assert(
            bmp.width === svg.width * 2 && bmp.height === svg.height * 2 && blob.type === 'image/png',
            spec.title + ': official PNG has the exact double resolution',
          )
          exports.push({ title: spec.title, width: bmp.width, height: bmp.height, bytes: blob.size })
          bmp.close()
          fixture(
            `v09-${i}-png`,
            await new Promise((resolve) => {
              const reader = new FileReader()
              reader.onload = () => resolve(String(reader.result).split(',')[1])
              reader.readAsDataURL(blob)
            }),
          )
        } finally {
          HTMLAnchorElement.prototype.click = previousClick
        }
        const source = JSON.stringify(doc)
        const roundtrip = await readImportFile(
          new File([source], 'test.aidraw.json', { type: 'application/json' }),
        )
        assert(
          roundtrip.documents[0].edges.length === doc.edges.length &&
            roundtrip.documents[0].schemaVersion === doc.schemaVersion &&
            !errors.length,
          spec.title + ': exported source reimports as editable graph',
        )
        fixture(`v09-${i}-svg`, svg.svg)
        fixture(`v09-${i}-source`, source)
      } finally {
        canvas.destroy()
        holder.remove()
      }
    }
  } finally {
    host.remove()
  }
  return { passed, exports }
}
