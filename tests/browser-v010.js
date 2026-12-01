export async function runPasteWorkflow() {
  const [
    React,
    { createRoot },
    { flushSync },
    { Workspace },
    { WorkspaceSession },
    { LibraryRepository, MemoryLibraryStore },
    { emptyDiagram },
    { FLOW_EXAMPLE },
    { CanvasAdapter },
    { renderSvg, exportPng },
  ] = await Promise.all([
    import('react'),
    import('react-dom/client'),
    import('react-dom'),
    import('/src/ui/Workspace.tsx'),
    import('/src/workspace/session.ts'),
    import('/src/persistence/library.ts'),
    import('/src/core/model.ts'),
    import('/src/generation/activity-paste.ts'),
    import('/src/canvas/adapter.ts'),
    import('/src/export/export.ts'),
  ])
  const passed = []
  const assert = (v, message) => {
    if (!v) throw Error(message)
    passed.push(message)
  }
  const tick = () => new Promise((resolve) => setTimeout(resolve, 45))
  const el = document.createElement('div')
  Object.assign(el.style, { position: 'fixed', left: '-12000px', width: '1280px', height: '900px' })
  document.body.append(el)
  const root = createRoot(el)
  const repo = new LibraryRepository(new MemoryLibraryStore())
  const ws = new WorkspaceSession(repo, true)
  const find = (label) =>
    [...el.querySelectorAll('button')].find(
      (b) =>
        !b.closest('[inert]') &&
        (typeof label === 'string'
          ? b.textContent.trim() === label || b.getAttribute('aria-label') === label
          : label.test(b.textContent)),
    )
  const click = async (name) => {
    const b = find(name)
    if (!b || b.disabled) throw Error('找不到按钮：' + name)
    flushSync(() => b.click())
    await tick()
  }
  const by = (selector) => el.querySelector(selector)
  const input = () => by('#activity-pasted-steps')
  const field = (path) => by(`[data-field="${path}"]`)
  const fill = async (control, value) => {
    const proto = { INPUT: HTMLInputElement, TEXTAREA: HTMLTextAreaElement, SELECT: HTMLSelectElement }[
      control.tagName
    ].prototype
    flushSync(() => {
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(control, value)
      control.dispatchEvent(new Event(control.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
    })
    await tick()
  }
  try {
    await ws.start()
    const original = await ws.create(emptyDiagram('activity'))
    const prior = JSON.stringify(original.engine.getSnapshot().document)
    flushSync(() => root.render(React.createElement(Workspace, { workspace: ws, lease: { writable: true } })))
    await tick()
    await click('更多操作')
    await click('从流程起稿')
    await fill(field('title'), '保留标题')
    await fill(field('steps.0.label'), '已有手填步骤')
    await click('粘贴流程清单')
    assert(document.activeElement === input(), '清单页打开后聚焦输入框')
    await fill(input(), '1. 提交\n\n这行未编号')
    await click('识别清单')
    assert(!find('替换表单内容'), '有语法错误时不可部分替换草稿')
    await click(/第 3 行/)
    assert(
      input().value.slice(input().selectionStart, input().selectionEnd) === '这行未编号',
      '错误能选择原文的实际行（计入空行）',
    )
    await click('返回表单')
    assert(field('steps.0.label').value === '已有手填步骤', '返回保留已有表单')
    await click('粘贴流程清单')
    assert(input().value.includes('这行未编号'), '返回后再次打开能恢复粘贴原文')
    await fill(input(), FLOW_EXAMPLE.replace('不完整 → 第 3 步', '不完整 → 待定'))
    input().dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '字' }))
    await click('识别清单')
    assert(!find('替换表单内容'), '系统组词期间不使用未提交文字进行识别')
    input().dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '字' }))
    await click('识别清单')
    assert(!!find('替换表单内容') && !!find(/第 2 行.*分支 2/), '可修复的分支提示不会丢失其他步骤')
    await fill(input(), input().value + '\n')
    assert(!find('替换表单内容'), '编辑原文使旧识别结果立即失效')
    await click('识别清单')
    await click('替换表单内容')
    assert(
      field('title').value === '保留标题' && field('steps.0.label').value === '提交报修',
      '确认后替换步骤但保留标题',
    )
    assert(
      field('steps.1.branches.1.target').value === '' && !!find(/原文第 2 行.*去向/),
      '未识别的去向保持空白并保留原文行号',
    )
    await click('预览活动图')
    assert(!by('.generation-canvas'), '未补选时不能继续预览')
    await fill(field('steps.1.branches.1.target'), 'paste-3')
    await click('预览活动图')
    assert(
      by('.generation-canvas')?.getAttribute('aria-label') === '候选活动图画布' &&
        (await repo.list()).length === 1,
      '补选后只读预览且未创建图纸',
    )
    await click('保存为新图并打开')
    const created = ws.getSnapshot().active.engine.getSnapshot().document
    const byId = new Map(created.nodes.map((n) => [n.id, n]))
    assert(
      created.schemaVersion === 4 &&
        created.edges
          .filter((e) => e.guard)
          .every((e) => byId.get(e.target)?.label === (e.guard === '完整' ? '处理报修' : '补充信息')),
      '两条已确认分支连接到准确的可编辑节点',
    )
    assert(
      JSON.stringify(original.engine.getSnapshot().document) === prior && (await repo.list()).length === 2,
      '另存只添加独立图纸，不触碰当前图',
    )
    await ws.close(created.id)
    const reopened = await ws.open(created.id)
    assert(
      reopened.engine.getSnapshot().document.edges.length === created.edges.length,
      '新图重开保留全部关系',
    )
    const host = document.createElement('div')
    Object.assign(host.style, { position: 'fixed', left: '-14000px', width: '1280px', height: '900px' })
    document.body.append(host)
    const canvas = new CanvasAdapter(
      host,
      reopened.engine,
      () => {},
      () => {},
      () => {},
      true,
    )
    try {
      await tick()
      const paths = canvas.edgePaths()
      const svg = renderSvg(created, paths)
      let exported
      const clickAnchor = HTMLAnchorElement.prototype.click
      HTMLAnchorElement.prototype.click = function () {
        exported = fetch(this.href).then((r) => r.blob())
      }
      try {
        await exportPng(created, paths, { scale: 2, transparent: false })
        const blob = await exported
        const bitmap = await createImageBitmap(blob)
        assert(
          bitmap.width === svg.width * 2 && bitmap.height === svg.height * 2,
          '清单生成的图可通过正式导出生成完整的 2 倍 PNG',
        )
        bitmap.close()
        const result = document.createElement('pre')
        result.id = 'repair-export'
        result.hidden = true
        result.textContent = await new Promise((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result).split(',')[1])
          reader.onerror = reject
          reader.readAsDataURL(blob)
        })
        document.body.append(result)
      } finally {
        HTMLAnchorElement.prototype.click = clickAnchor
      }
    } finally {
      canvas.destroy()
      host.remove()
    }
    return passed
  } finally {
    flushSync(() => root.unmount())
    await ws.dispose()
    el.remove()
  }
}
