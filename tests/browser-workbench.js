export async function runWorkbenchSmoke() {
  const [
    React,
    { createRoot },
    { flushSync },
    { Workspace },
    { WorkspaceSession },
    { LibraryRepository, MemoryLibraryStore },
    { campusSample },
    { librarySpec },
    { compileSpec },
    { selectionDocument },
    { renderSvg },
    { exportPng, exportSvg },
    { downloadRaw, decodeDocument },
    { createAiHistoryStore, emptyAiConversation },
    { deleteDB },
  ] = await Promise.all([
    import('react'),
    import('react-dom/client'),
    import('react-dom'),
    import('/src/ui/Workspace.tsx'),
    import('/src/workspace/session.ts'),
    import('/src/persistence/library.ts'),
    import('/src/core/samples.ts'),
    import('/src/generation/samples.ts'),
    import('/src/generation/compile.ts'),
    import('/src/export/selection.ts'),
    import('/src/export/export.ts'),
    import('/src/export/export.ts'),
    Promise.all([import('/src/persistence/storage.ts'), import('/src/core/migrations.ts')]).then(
      ([s, m]) => ({ ...s, ...m }),
    ),
    import('/src/persistence/ai-history.ts'),
    import('idb'),
  ])
  const passed = [],
    assert = (v, m) => {
      if (!v) throw Error(m)
      passed.push(m)
    },
    host = document.createElement('div')
  Object.assign(host.style, { position: 'fixed', left: '-15000px', width: '1280px', height: '900px' })
  document.body.append(host)
  const ws = new WorkspaceSession(new LibraryRepository(new MemoryLibraryStore()), true)
  await ws.start()
  const first = await ws.create(campusSample()),
    firstId = first.id
  const historyDb = 'aidraw-ai-history-smoke-' + crypto.randomUUID()
  let root = createRoot(host)
  let aiHistory = createAiHistoryStore(historyDb)
  const mount = () =>
    flushSync(() =>
      root.render(
        React.createElement(Workspace, {
          workspace: ws,
          lease: { writable: true, reason: '', release() {} },
          aiHistory,
        }),
      ),
    )
  const themeKey = 'aidraw-workspace-theme'
  const priorTheme = localStorage.getItem(themeKey)
  localStorage.removeItem(themeKey)
  const sidebarKey = 'aidraw-sidebar-widths'
  const priorWidths = localStorage.getItem(sidebarKey)
  localStorage.removeItem(sidebarKey)
  const tick = async () => {
    await new Promise((r) => setTimeout(r, 35))
    await new Promise(requestAnimationFrame)
  }
  const click = (text) => {
    const b = [...host.querySelectorAll('button')].find(
      (b) => b.textContent.trim() === text || b.getAttribute('aria-label') === text || b.title === text,
    )
    if (!b) throw Error('missing ' + text)
    flushSync(() => b.click())
    return b
  }
  const value = (label, text) => {
    const el = host.querySelector(`[aria-label="${label}"]`)
    const proto =
      el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, text)
    flushSync(() => el.dispatchEvent(new Event('input', { bubbles: true })))
  }
  try {
    mount()
    await tick()
    if (window.matchMedia('(min-width: 1101px)').matches) await checkSidebarResize()
    await checkPalettePreviews()
    const shell = host.querySelector('.workspace-root')
    const canvas = host.querySelector('.canvas-host')
    const sourceBefore = first.engine.getSnapshot()
    const printBefore = renderSvg(sourceBefore.document).svg
    assert(shell.dataset.workspaceTheme === 'dark', 'the workspace defaults to charcoal')
    click('切换到浅色主题')
    assert(
      shell.dataset.workspaceTheme === 'light' && localStorage.getItem(themeKey) === 'light',
      'light theme is applied and persisted',
    )
    assert(
      host.querySelector('.canvas-host') === canvas &&
        first.engine.getSnapshot() === sourceBefore &&
        renderSvg(first.engine.getSnapshot().document).svg === printBefore,
      'switching the theme preserves the live canvas, history and printed colors',
    )
    click('切换到深色主题')
    const relationTrigger = click('新连线的关系类型')
    await tick()
    const relationMenu = host.querySelector('.relation-menu')
    const checkedRelation = () => relationMenu.querySelector('[aria-checked="true"]')
    assert(
      relationMenu.matches(':popover-open') &&
        relationMenu.querySelectorAll('[role="menuitemradio"] svg').length >= 4 &&
        document.activeElement === checkedRelation() &&
        checkedRelation().textContent.trim() === '关联',
      'the relationship menu previews each available line and focuses the current choice',
    )
    const pressRelationKey = (key) =>
      flushSync(() =>
        document.activeElement.dispatchEvent(
          new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
        ),
      )
    pressRelationKey('ArrowDown')
    assert(
      document.activeElement.textContent.trim() === '包含 include',
      'relation menu supports arrow navigation',
    )
    flushSync(() => document.activeElement.click())
    await tick()
    assert(
      relationTrigger.textContent.trim() === '包含 include' &&
        !relationMenu.matches(':popover-open') &&
        document.activeElement === relationTrigger &&
        first.engine.getSnapshot().document === sourceBefore.document,
      'choosing a new relationship updates the toolbar without changing the current drawing',
    )
    pressRelationKey('ArrowDown')
    await tick()
    pressRelationKey('Escape')
    await tick()
    assert(
      !relationMenu.matches(':popover-open') && document.activeElement === relationTrigger,
      'Escape returns focus from the relation menu to its trigger',
    )
    click('新连线的关系类型')
    await tick()
    flushSync(() => relationMenu.querySelector('button').click())
    await tick()
    const selectedNode = first.engine.getSnapshot().document.nodes.find(({ kind }) => kind === 'usecase')
    flushSync(() => first.engine.setSelection([selectedNode.id]))
    const frame = canvas.querySelector('.x6-widget-transform')
    const box = canvas.querySelector('.x6-widget-selection-box')
    const grip = frame.querySelector('.x6-widget-transform-resize[data-position="bottom-right"]')
    const port = canvas.querySelector(`[data-cell-id="${selectedNode.id}"] .connection-port`)
    assert(
      getComputedStyle(frame).borderStyle === 'solid' &&
        getComputedStyle(box).borderColor === 'rgba(0, 0, 0, 0)' &&
        grip.getBoundingClientRect().width >= 10 &&
        getComputedStyle(port).opacity === '0' &&
        getComputedStyle(port).pointerEvents === 'none' &&
        getComputedStyle(port).transitionProperty === 'none',
      'single selection shows one solid frame and a full-size corner hit target without idle port dots',
    )
    for (const tool of [port.closest('.x6-node').querySelector('ellipse'), grip]) {
      flushSync(() => tool.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 })))
      assert(
        canvas.classList.contains('canvas-node-gesture'),
        'moving or resizing a shape hides connection hover cues',
      )
      window.dispatchEvent(new PointerEvent('pointerup'))
      await tick()
      assert(
        !canvas.classList.contains('canvas-node-gesture'),
        'finishing a shape gesture releases the hover state',
      )
    }
    flushSync(() => first.engine.setSelection([]))
    const grid = host.querySelector('.statusbar button[aria-pressed]')
    const gridUnit = parseFloat(canvas.style.getPropertyValue('--wb-grid-unit'))
    const majorUnit = parseFloat(canvas.style.getPropertyValue('--wb-grid-major-unit'))
    const zoomPercent = parseFloat(host.querySelector('.zoom-control span').textContent)
    assert(
      Math.abs(gridUnit - zoomPercent / 10) <= 0.051 && Math.abs(majorUnit / gridUnit - 5) < 0.001,
      'the workspace displays a 10-unit grid with a major line every five steps at the current zoom',
    )
    click('吸附')
    assert(
      !canvas.classList.contains('studio-grid-hidden') &&
        parseFloat(canvas.style.getPropertyValue('--wb-grid-unit')) === gridUnit,
      'disabling snap keeps the same visible grid spacing',
    )
    click('网格')
    assert(
      grid.getAttribute('aria-pressed') === 'false' && canvas.classList.contains('studio-grid-hidden'),
      'grid visibility is independent',
    )
    click('网格')
    click('吸附')
    if (host.querySelector('[data-sidebar-reopen]')) click('打开侧栏')
    click('AI 画图')
    await tick()
    const ai = host.querySelector('#ai-drawing-panel')
    const prompt = ai.querySelector('textarea')
    assert(
      ai.closest('.ai-dock-slot') && !host.querySelector('.workspace-editor').inert,
      'the AI panel opens docked and leaves the canvas interactive',
    )
    assert(
      !ai.querySelector('.ai-dialog-header') &&
        !host.querySelector('[data-sidebar-reopen]') &&
        !!host.querySelector('.property-header .ai-dock-actions button[aria-label="新对话"]'),
      'docked chat uses one header with the new conversation action beside the sidebar tabs',
    )
    const nativeSet = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    flushSync(() => {
      nativeSet.call(prompt, '生成宿舍报修用例图')
      prompt.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const previousFetch = window.fetch
    let respond
    const requests = []
    window.fetch = (url, options) => {
      if (url !== '/api/diagrams/generate') return previousFetch(url, options)
      requests.push(JSON.parse(options.body))
      return new Promise((resolve) => {
        respond = resolve
      })
    }
    try {
      assert(
        !ai.querySelector('select') && ai.querySelectorAll('textarea').length === 1,
        'AI uses one composer without a diagram type selector',
      )
      const { readAiAttachment } = await import('/src/ui/ai-attachments.ts')
      const { zipSync, strToU8 } = await import('fflate')
      const word = zipSync({
        'word/document.xml': strToU8(
          '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>审批通过后发放设备。</w:t></w:r></w:p></w:body></w:document>',
        ),
      })
      const imageBytes = Uint8Array.from(
        atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ZkAAAAASUVORK5CYII='),
        (char) => char.charCodeAt(0),
      )
      const [wordFile, pdfFile, imageFile] = await Promise.all([
        readAiAttachment(new File([word], '需求.docx')),
        readAiAttachment(new File([samplePdf()], '需求.pdf')),
        readAiAttachment(new File([imageBytes], '草图.png', { type: 'image/png' })),
      ])
      assert(
        wordFile.text === '审批通过后发放设备。' &&
          pdfFile.text === 'Equipment checkout' &&
          imageFile.mime === 'image/png' &&
          imageFile.data.startsWith('iVBOR'),
        'the browser extracts DOCX and PDF text and reads a PNG attachment',
      )
      const picker = ai.querySelector('input[type=file]')
      const dropFiles = new DataTransfer()
      dropFiles.items.add(new File([imageBytes], '拖入草图.png', { type: 'image/png' }))
      dropFiles.items.add(new File(['报修流程'], '拖入需求.txt', { type: 'text/plain' }))
      const dropTarget = ai.querySelector('.ai-thread')
      const dragFile = (type, target) =>
        target.dispatchEvent(
          new DragEvent(type, { dataTransfer: dropFiles, bubbles: true, cancelable: true }),
        )
      flushSync(() => dragFile('dragenter', dropTarget))
      await tick()
      assert(
        ai.querySelector('.ai-file-drop')?.textContent.includes('松开添加附件'),
        'chat shows a file drop target',
      )
      let intercepted
      flushSync(() => {
        intercepted = !dragFile('drop', dropTarget)
      })
      await tick()
      assert(
        intercepted &&
          !ai.querySelector('.ai-file-drop') &&
          ai.querySelector('.ai-queued-files img')?.src.startsWith('data:image/png;base64,') &&
          ai.querySelector('.ai-queued-files').textContent.includes('拖入需求.txt') &&
          requests.length === 0,
        'dropping an image and document into the chat queues both without sending or navigating',
      )
      click('移除 拖入草图.png')
      click('移除 拖入需求.txt')
      const files = new DataTransfer()
      files.items.add(new File(['报修后由维修员接单。'], '需求.txt', { type: 'text/plain' }))
      picker.files = files.files
      flushSync(() => picker.dispatchEvent(new Event('change', { bubbles: true })))
      await tick()
      assert(
        ai.querySelector('.ai-queued-files')?.textContent.includes('需求.txt') && requests.length === 0,
        'attachments remain local until sending',
      )
      const thread = ai.querySelector('.ai-thread')
      const threadHeight = thread.clientHeight
      click('对话记录')
      await tick()
      assert(
        ai.querySelector('.ai-chat-content').inert &&
          document.activeElement?.id === 'ai-history-search' &&
          thread.clientHeight === threadHeight,
        'history fills the AI pane without changing the transcript layout',
      )
      click('返回聊天')
      await tick()
      assert(
        !ai.querySelector('.ai-chat-content').inert &&
          document.activeElement === prompt &&
          prompt.value === '生成宿舍报修用例图' &&
          ai.querySelector('.ai-queued-files')?.textContent.includes('需求.txt') &&
          requests.length === 0,
        'returning from history keeps the unsent message and queued attachment',
      )
      click('发送')
      click('弹出 AI 面板')
      await tick()
      assert(
        ai.closest('.ai-floating-host') &&
          prompt.readOnly &&
          !!ai.querySelector('.ai-dialog-header') &&
          !!host.querySelector('[data-sidebar-reopen]') &&
          ai.querySelector('.ai-turn.is-user')?.textContent.includes('生成宿舍报修用例图'),
        'detaching preserves the composer and in-flight request',
      )
      assert(
        requests[0].mode === 'chat' &&
          requests[0].attachments[0].text === '报修后由维修员接单。' &&
          !('diagramType' in requests[0]),
        'the chat sends local document text with the request and no diagram type selection',
      )
      respond(Response.json({ action: 'question', message: '有哪些参与者？' }))
      await tick()
      click('停靠到右侧')
      await tick()
      assert(
        ai.closest('.ai-dock-slot') &&
          ai.querySelector('textarea') === prompt &&
          ai.querySelector('.ai-turn.is-assistant')?.textContent.trim() === '有哪些参与者？',
        'docking keeps the clarification and the same composer',
      )
      const write = (value) =>
        flushSync(() => {
          nativeSet.call(prompt, value)
          prompt.dispatchEvent(new Event('input', { bubbles: true }))
        })
      write('学生和维修员')
      flushSync(() =>
        prompt.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })),
      )
      const generated = {
        action: 'generate',
        diagramType: 'usecase',
        spec: librarySpec(),
        coverageWarnings: ['必画项「打印凭证」未找到同名图元，请核对是否用了别名。'],
      }
      respond(Response.json(generated))
      await tick()
      assert(
        requests.length === 2 &&
          requests[1].history.at(-1).text === '有哪些参与者？' &&
          requests[1].attachments.length === 1,
        'Enter submits the clarification answer with prior context and reference files',
      )
      assert(
        !ai.querySelector('.generation-preview') && ai.querySelector('textarea') === prompt,
        'the diagram preview starts collapsed in the same conversation',
      )
      click('查看预览')
      await tick()
      assert(
        ai.querySelector('.generation-preview') &&
          ai.querySelector('.ai-preview-toggle').getAttribute('aria-expanded') === 'true' &&
          ai.querySelector('.ai-review-details .ai-actions').textContent.includes('保存为新图'),
        'expanding the preview reveals the diagram and save action',
      )
      assert(
        ai.querySelector('.ai-warnings[open]').textContent.includes('打印凭证') &&
          ai.querySelector('.ai-thread').textContent.includes('1 项题面要求待核对'),
        'a suspected first-draft omission is visible from the chat and its preview',
      )
      click('收起预览')
      write('把预览里的学生改成研究生')
      click('发送')
      const previewBase = requests[2].current?.canvas?.document
      const previewActor = previewBase?.nodes.find(({ kind }) => kind === 'actor')
      assert(
        requests[2].current?.pending &&
          requests[2].current?.unpublished &&
          !!previewActor &&
          previewBase.id !== first.id,
        'follow-up requests edit the unsaved diagram and never target the live drawing',
      )
      respond(
        Response.json({
          action: 'edit',
          operations: [{ type: 'rename', id: previewActor.id, name: '研究生' }],
        }),
      )
      await tick()
      write('此消息尚未发送')
      click('收起侧栏')
      await tick()
      assert(
        ai.hidden && !!host.querySelector('[data-sidebar-reopen]'),
        'collapsing AI restores the single toolbar reopen control',
      )
      click('打开侧栏')
      await tick()
      assert(
        !ai.hidden &&
          ai.closest('.ai-dock-slot') &&
          prompt.value === '此消息尚未发送' &&
          !!ai.querySelector('.ai-turn'),
        'reopening a collapsed AI panel restores its conversation and unsent composer',
      )
      click('新对话')
      assert(
        !ai.querySelector('.generation-preview') && !ai.querySelector('.ai-turn'),
        'a new conversation clears the current thread',
      )
      const beforeEdit = first.engine.getSnapshot().document
      const picked = beforeEdit.edges[0]
      const target = beforeEdit.nodes.find((node) => node.label === '审核商品')
      flushSync(() => first.engine.setSelection([picked.id]))
      write('把这根线的终点改接到审核商品')
      click('发送')
      assert(
        requests[3].current.canvas.selected.join() === picked.id &&
          requests[3].current.canvas.document.id === beforeEdit.id,
        'AI edits receive the live selection and current document',
      )
      respond(
        Response.json({
          action: 'edit',
          operations: [{ type: 'reconnect', id: picked.id, target: target.id }],
        }),
      )
      await tick()
      click('查看预览')
      await tick()
      assert(
        !!ai.querySelector(`.generation-canvas .ai-preview-changed[data-cell-id="${picked.id}"]`) &&
          first.engine.getSnapshot().document === beforeEdit,
        'the AI preview highlights the changed edge and leaves the live canvas untouched',
      )
      write('这根线加上关系文字：提交审核')
      click('发送')
      assert(
        requests[4].current.pending === true &&
          requests[4].current.canvas.document.edges.find((edge) => edge.id === picked.id).target ===
            target.id,
        'another turn uses the same pending patch as its input',
      )
      respond(
        Response.json({
          action: 'edit',
          operations: [{ type: 'editRelation', id: picked.id, fields: { label: '提交审核' } }],
        }),
      )
      await tick()
      click('查看预览')
      click('应用修改')
      await tick()
      const editedEdge = first.engine.getSnapshot().document.edges.find((edge) => edge.id === picked.id)
      assert(
        editedEdge.target === target.id && editedEdge.label === '提交审核',
        'applying an AI patch commits both turns to the original edge',
      )
      flushSync(() => first.engine.undo())
      assert(
        !first.engine.getSnapshot().canUndo &&
          first.engine.getSnapshot().document.edges.find((edge) => edge.id === picked.id).target ===
            picked.target,
        'one undo restores the canvas before the AI patch',
      )
      flushSync(() => first.engine.setSelection([]))
      click('属性')
      assert(
        ai.hidden && !host.querySelector('.properties-scroll').hidden,
        'switching to Properties preserves the shared sidebar header',
      )
    } finally {
      window.fetch = previousFetch
    }
    click('图纸库')
    await tick()
    assert(
      host.querySelector('[role=dialog][aria-labelledby="library-dialog-title"]') &&
        host.querySelector('#library-dialog-title')?.textContent === '图纸库' &&
        ws.getSnapshot().active === first,
      'library opens without changing the current document',
    )
    click('关闭图纸库')
    await tick()
    click('更多操作')
    click('结构排版')
    click('从当前图读取结构')
    await tick()
    assert(
      host.querySelector('[aria-label="参与者 1 名称"]').value === '学生用户',
      'current canvas extracts into the canonical UML structure form',
    )
    click('生成预览')
    await tick()
    assert(
      host.textContent.includes('保存为新图并打开'),
      'candidate offers separate create and replacement actions',
    )
    click('保存为新图并打开')
    await tick()
    await tick()
    const second = ws.getSnapshot().active
    assert(
      second.id !== firstId && ws.getSnapshot().items.length === 2,
      'candidate creates a new document with a unique library identity',
    )
    assert(
      first.engine.getSnapshot().document.title === '校园二手交易平台' && !first.engine.getSnapshot().canUndo,
      'candidate creation preserves the original diagram and history',
    )
    click('更多操作')
    click('结构排版')
    click('从当前图读取结构')
    click('生成预览')
    await tick()
    click('替换当前图（可撤销）')
    await tick()
    assert(
      ws.getSnapshot().active.id === second.id && second.engine.getSnapshot().document.id === second.id,
      'explicit replacement preserves the active library identity',
    )
    assert(second.engine.getSnapshot().canUndo, 'replacement is a single normal editor transaction')
    assert(
      host.querySelector('#studio-library')?.getAttribute('aria-label') === '图形库' &&
        !!host.querySelector(
          '#studio-library > .library-content > .shape-library > :first-child input[aria-label="搜索图形和连线"]',
        ),
      'the labeled shape sidebar starts with search',
    )
    flushSync(() => {
      const usecase = second.engine.getSnapshot().document.nodes.find((node) => node.kind === 'usecase')
      second.engine.setSelection([usecase.id])
      second.engine.copySelection()
    })
    const edgeOnlyRevision = second.engine.getSnapshot().document.revision
    flushSync(() => {
      second.engine.setSelection([second.engine.getSnapshot().document.edges[0].id])
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'd', ctrlKey: true, bubbles: true, cancelable: true }),
      )
    })
    assert(
      second.engine.getSnapshot().document.revision === edgeOnlyRevision,
      'duplicating an edge-only selection never pastes an unrelated old clipboard',
    )
    if (host.querySelector('[data-sidebar-reopen]')) click('打开侧栏')
    const inspector = host.querySelector('.studio-inspector')
    const chooseVisual = (label, option) => {
      click(label)
      const menu = inspector.querySelector('[popover]:popover-open')
      const item = [...menu.querySelectorAll('[role="menuitemradio"]')].find(
        (button) => button.textContent.trim() === option,
      )
      if (!item?.querySelector('svg')) throw Error('Missing visual option ' + option)
      flushSync(() => item.click())
    }
    const selectedEdgeId = second.engine.getSnapshot().selection[0]
    const selectedEdge = () =>
      second.engine.getSnapshot().document.edges.find(({ id }) => id === selectedEdgeId)
    click('红色线色')
    assert(
      selectedEdge().appearance.stroke === '#973749' &&
        !!host.querySelector(`[data-cell-id="${selectedEdgeId}"] path[stroke="#973749"]`) &&
        !!inspector.querySelector('select[aria-label="关系类型"]'),
      'line color controls style the live UML edge and retain the relationship type',
    )
    flushSync(() => second.engine.undo())
    const node = second.engine.getSnapshot().document.nodes.find(({ kind }) => kind === 'usecase')
    flushSync(() => second.engine.setSelection([node.id]))
    click('蓝色配色')
    chooseVisual('边框线型', '长虚线')
    flushSync(() => inspector.querySelector('.shape-style-switch input').click())
    const noFill = second.engine.getSnapshot().document
    assert(
      !!host.querySelector(`[data-cell-id="${node.id}"] ellipse[fill="none"][stroke-dasharray="12 7"]`) &&
        renderSvg(noFill).svg.includes('stroke-dasharray="12 7"'),
      'shape fill and illustrated border patterns update the canvas and printed SVG',
    )
    flushSync(() => {
      second.engine.undo()
      second.engine.undo()
    })
    click('文本')
    click('粗体')
    click('排列')
    assert(
      second.engine.getSnapshot().document.nodes.find(({ id }) => id === node.id).style.bold &&
        !!inspector.querySelector('input[aria-label="宽度"]') &&
        !inspector.querySelector('textarea[aria-label="图形名称"]'),
      'selected node settings separate palette, typography and arrangement without losing changes',
    )
    flushSync(() => {
      second.engine.undo()
      second.engine.undo()
    })
    const { freeLinePresets } = await import('/src/core/free-lines.ts')
    flushSync(() => second.engine.addFreeLine({ x: 25, y: 35 }, { x: 260, y: 45 }, freeLinePresets[0]))
    const freeId = second.engine.getSnapshot().selection[0]
    const getFreeLine = () => second.engine.getSnapshot().document.edges.find(({ id }) => id === freeId)
    value('起点 X', '42')
    flushSync(() => second.engine.flushEdit())
    click('样式')
    click('绿色线色')
    chooseVisual('自由线线型', '点划线')
    chooseVisual('终点样式', '实心菱形')
    const styledFree = renderSvg(second.engine.getSnapshot().document).svg
    assert(
      getFreeLine().sourcePoint.x === 42 &&
        getFreeLine().lineStyle.pattern === 'dashDot' &&
        !!host.querySelector(
          `[data-cell-id="${freeId}"] path[stroke="#2b6945"][stroke-dasharray="9 4 1 4"][marker-end^="url"]`,
        ) &&
        styledFree.includes('marker-end="url(#free-filledDiamond-2b6945)"'),
      'illustrated free-line options apply dash and endpoint shapes on canvas and in export',
    )
    const widthField = inspector.querySelector('input[aria-label="线宽"]')
    widthField.focus({ preventScroll: true })
    const focusStyle = getComputedStyle(widthField)
    assert(
      document.activeElement === widthField &&
        focusStyle.outlineStyle === 'none' &&
        focusStyle.boxShadow === 'none',
      'focused numeric fields avoid stacked focus outlines',
    )
    const pickColor = () => {
      const trigger = click('线条颜色')
      assert(
        trigger.getAttribute('aria-expanded') === 'true' && !!host.querySelector('.color-popover'),
        'line color opens an in-app popover',
      )
      return trigger
    }
    let colorTrigger = pickColor()
    const colorRevision = second.engine.getSnapshot().document.revision
    value('十六进制颜色', '#a0b')
    flushSync(() =>
      inspector
        .querySelector('.property-header')
        .dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })),
    )
    assert(
      !host.querySelector('.color-popover') &&
        colorTrigger.getAttribute('aria-expanded') === 'false' &&
        second.engine.getSnapshot().document.revision === colorRevision,
      'an outside click dismisses the picker without applying its pending color',
    )
    colorTrigger = pickColor()
    const hex = () => host.querySelector('input[aria-label="十六进制颜色"]')
    flushSync(() =>
      hex().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })),
    )
    assert(
      !host.querySelector('.color-popover') && document.activeElement === colorTrigger,
      'Escape dismisses the picker and returns focus to the swatch',
    )
    pickColor()
    value('十六进制颜色', 'bad!')
    click('应用')
    assert(
      hex().getAttribute('aria-invalid') === 'true' && getFreeLine().appearance.stroke === '#2b6945',
      'invalid HEX stays in the popover for correction',
    )
    value('十六进制颜色', '#a0b')
    click('应用')
    assert(
      !host.querySelector('.color-popover') &&
        getFreeLine().appearance.stroke === '#aa00bb' &&
        second.engine.getSnapshot().document.revision === colorRevision + 1,
      'applying HEX updates the free line in one undoable operation',
    )
    flushSync(() => {
      for (let i = 0; i < 6; i++) second.engine.undo()
    })
    click('导出')
    click('导出设置与预览')
    await tick()
    assert(!!host.querySelector('.export-image-preview img'), 'export settings render a snapshot preview')
    click('关闭导出设置')
    await Promise.allSettled(
      host
        .querySelector('.export-dialog')
        .getAnimations()
        .map((animation) => animation.finished),
    )
    await tick()
    click('更多操作')
    click('保存为模板')
    await tick()
    await tick()
    assert(
      (await ws.repository.templates()).length === 1,
      'saving a local template creates an independent snapshot',
    )
    const personalTemplate = host.querySelector('[aria-label="我的模板"] article')
    assert(
      !!personalTemplate && !!host.querySelector('[aria-label="内置模板"] article'),
      'template library lists personal and built-in templates with the default filter',
    )
    value('搜索图纸或模板', 'zz-no-such-template')
    assert(!!host.querySelector('.library-empty'), 'template search shows a clearable empty state')
    click('清除筛选')
    await tick()
    const template = host.querySelector('[aria-label="我的模板"] article')
    const previewButton = template.querySelector('[data-template]')
    flushSync(() => previewButton.click())
    await tick()
    assert(!!host.querySelector('.library-template-preview'), 'a local template opens its preview')
    click('返回模板库')
    await tick()
    assert(document.activeElement?.hasAttribute('data-template'), 'returning from preview refocuses its card')
    const removeTemplate = host.querySelector('[aria-label="我的模板"] article button:last-child')
    flushSync(() => removeTemplate.click())
    await tick()
    click('回收站')
    await tick()
    assert(
      !!host.querySelector('.library-cards article'),
      'trashed templates use the shared library card layout',
    )
    click('恢复模板')
    await tick()
    assert(!!host.querySelector('.library-empty'), 'restoring the only item empties the recycle bin')
    click('关闭图纸库')
    await tick()
    await ws.open(firstId)
    await tick()
    assert(ws.getSnapshot().active === first, 'tab switching reuses the original editor session')
    assert(
      !first.engine.getSnapshot().canUndo,
      'another diagram replacement does not add undo steps to the original',
    )
    click('图纸库')
    await tick()
    const cards = [...host.querySelectorAll('.library-cards article')]
    assert(cards.length === 2, 'library lists both diagrams after save and switching')
    click('关闭图纸库')
    await tick()
    const source = compileSpec(librarySpec()).document,
      svg = renderSvg(source, {}, { transparent: true }).svg
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
    try {
      const img = new Image()
      await new Promise((resolve, reject) => {
        img.onload = resolve
        img.onerror = reject
        img.src = url
      })
      const canvas = document.createElement('canvas')
      canvas.width = img.width
      canvas.height = img.height
      const ctx = canvas.getContext('2d')
      ctx.drawImage(img, 0, 0)
      assert(
        ctx.getImageData(0, 0, 1, 1).data[3] === 0,
        'transparent export has a real transparent background',
      )
    } finally {
      URL.revokeObjectURL(url)
    }
    const sub = selectionDocument(source, [source.nodes.find((n) => n.kind === 'boundary').id])
    assert(
      sub.nodes.every((n) => n.kind !== 'actor'),
      'boundary export expands descendants without importing external actors',
    )
    // Capture download bytes only in this disposable test page; never intercept the product page.
    const priorClick = HTMLAnchorElement.prototype.click,
      files = []
    HTMLAnchorElement.prototype.click = function () {
      if (this.download && this.href.startsWith('blob:')) {
        files.push(fetch(this.href).then(async (r) => ({ name: this.download, blob: await r.blob() })))
      } else priorClick.call(this)
    }
    try {
      const paths = Object.fromEntries(
        source.edges.map((edge) => [
          edge.id,
          // The candidate compiler supplies manual routes; use an actual adapter snapshot below instead.
          '',
        ]),
      )
      const { CanvasAdapter } = await import('/src/canvas/adapter.ts')
      const { EditorEngine } = await import('/src/core/editor.ts')
      const holder = document.createElement('div')
      Object.assign(holder.style, { width: '1000px', height: '900px' })
      host.append(holder)
      const adapter = new CanvasAdapter(
        holder,
        new EditorEngine(source),
        () => {},
        () => {},
        () => {},
      )
      try {
        await tick()
        Object.assign(paths, adapter.edgePaths())
        for (const scale of [1, 2, 3]) await exportPng(source, paths, { scale, transparent: scale === 3 })
        exportSvg(sub, paths, { transparent: true })
        downloadRaw(await ws.backup(), 'workbench-backup.aidraw-project.json')
      } finally {
        adapter.destroy()
        holder.remove()
      }
      const captured = await Promise.all(files)
      assert(captured.length === 5, 'official export and backup create all five expected files')
      const size = renderSvg(source, paths),
        metrics = []
      for (const [index, file] of captured.entries()) {
        const record = document.createElement('pre')
        record.hidden = true
        record.id = `workbench-file-${index}`
        record.textContent = await new Promise((resolve) => {
          const r = new FileReader()
          r.onload = () => resolve(String(r.result).split(',')[1])
          r.readAsDataURL(file.blob)
        })
        document.body.append(record)
        if (index < 3) {
          const bitmap = await createImageBitmap(file.blob),
            scale = index + 1
          assert(
            bitmap.width === size.width * scale && bitmap.height === size.height * scale,
            `PNG ${scale}x has the expected dimensions`,
          )
          const canvas = document.createElement('canvas')
          canvas.width = bitmap.width
          canvas.height = bitmap.height
          const ctx = canvas.getContext('2d')
          ctx.drawImage(bitmap, 0, 0)
          assert(
            ctx.getImageData(0, 0, 1, 1).data[3] === (scale === 3 ? 0 : 255),
            `PNG ${scale}x has the expected background alpha`,
          )
          metrics.push({ name: file.name, bytes: file.blob.size, width: bitmap.width, height: bitmap.height })
          bitmap.close()
        }
      }
      const pack = JSON.parse(await captured[4].blob.text())
      assert(
        pack.projectVersion === 1 &&
          pack.diagrams.length === 2 &&
          pack.diagrams.every((d) => decodeDocument(d)),
        'whole backup bytes contain both validated editable diagrams',
      )
      const imported = await ws.repository.importProject(pack)
      assert(
        imported.length === 2 && imported.every((d) => !pack.diagrams.some((old) => old.id === d.id)),
        'backup reimport assigns fresh identities without replacing originals',
      )
      await checkCourseworkChat()
      checkFreeLineDrop()
      await checkDocumentTabs()
      return { passed, files: metrics }
    } finally {
      HTMLAnchorElement.prototype.click = priorClick
    }
  } finally {
    root.unmount()
    await aiHistory.load().catch(() => {})
    await deleteDB(historyDb)
    await ws.dispose()
    host.remove()
    if (priorTheme === null) localStorage.removeItem(themeKey)
    else localStorage.setItem(themeKey, priorTheme)
    if (priorWidths === null) localStorage.removeItem(sidebarKey)
    else localStorage.setItem(sidebarKey, priorWidths)
  }

  async function checkDocumentTabs() {
    const local = new WorkspaceSession(new LibraryRepository(new MemoryLibraryStore()), true)
    await local.start(true)
    const a = local.getSnapshot().active
    await local.renameTab(a.id, '设备借用')
    const b = await local.createDraft()
    await local.renameTab(b.id, '设备归还')
    await local.saveActive()
    const tabHost = document.createElement('div')
    Object.assign(tabHost.style, { position: 'fixed', left: '-12000px', width: '1000px' })
    document.body.append(tabHost)
    const tabRoot = createRoot(tabHost)
    const render = () =>
      flushSync(() =>
        tabRoot.render(
          React.createElement(Workspace, {
            workspace: local,
            lease: { writable: true, reason: '', release() {} },
          }),
        ),
      )
    const visibleOrder = () =>
      [...tabHost.querySelectorAll('.studio-statusbar [role="tab"]')].map((button) => button.dataset.tabId)
    const act = (button) => flushSync(() => button.click())
    const openMenu = () => act(tabHost.querySelector('.tab-menu-trigger'))
    const item = (label) =>
      [...tabHost.querySelectorAll('.document-tab-menu button')].find(
        (button) => button.textContent === label,
      )
    try {
      render()
      await tick()
      assert(
        visibleOrder().join() === [a.id, b.id].join() &&
          !tabHost.querySelector('.studio-titlebar .document-tab-list') &&
          !/个图形|条连线|已选|滚轮缩放|中键平移/u.test(
            tabHost.querySelector('.studio-statusbar').textContent,
          ),
        'document tabs occupy the bottom bar without the redundant canvas text',
      )
      const from = tabHost.querySelector('.document-tab.selected')
      const to = tabHost.querySelector('.document-tab:not(.selected)')
      const data = new DataTransfer()
      const drag = (element, type, clientX) =>
        flushSync(() =>
          element.dispatchEvent(
            new DragEvent(type, {
              dataTransfer: data,
              clientX,
              bubbles: true,
              cancelable: true,
            }),
          ),
        )
      drag(from, 'dragstart', from.getBoundingClientRect().left + 2)
      drag(to, 'dragover', to.getBoundingClientRect().left + 2)
      await tick()
      assert(to.dataset.drop === 'before', 'dragging a document tab indicates the insertion side')
      drag(to, 'drop', to.getBoundingClientRect().left + 2)
      await tick()
      assert(
        visibleOrder().join() === [b.id, a.id].join() && local.getSnapshot().active.id === b.id,
        'dropping reorders the tabs without switching canvases',
      )
      openMenu()
      act(item('重命名'))
      await tick()
      const name = tabHost.querySelector('dialog[open] input')
      flushSync(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(name, '设备归还流程')
        name.dispatchEvent(new Event('input', { bubbles: true }))
      })
      flushSync(() => name.form.requestSubmit())
      await tick()
      assert(
        tabHost.querySelector('[role="tab"][aria-selected="true"]').textContent === '设备归还流程' &&
          !tabHost.querySelector('dialog[open]'),
        'the active tab menu renames the focused drawing through a labelled modal',
      )
      openMenu()
      act(item('复制图纸'))
      await tick()
      const copy = local.getSnapshot().active
      assert(
        copy.id !== b.id && copy.engine.getSnapshot().document.title === '设备归还流程 副本',
        'the tab menu opens a separate drawing copy',
      )
      openMenu()
      act(item('移入回收站'))
      await tick()
      assert(
        !visibleOrder().includes(copy.id) &&
          (await local.repository.list()).find(({ id }) => id === copy.id).trashedAt &&
          !(await local.repository.list()).find(({ id }) => id === b.id).trashedAt,
        'deleting a saved tab sends only that drawing to the recycle bin',
      )
    } finally {
      tabRoot.unmount()
      await local.dispose()
      tabHost.remove()
    }
  }

  async function checkPalettePreviews() {
    const shape = host.querySelector('.shape-library button[aria-label="参与者"]')
    const line = host.querySelector('.shape-library button[aria-label="单箭头"]')
    assert(
      [shape, line].every((item) => item?.querySelector('svg') && !item.textContent.trim() && item.draggable),
      'the palette shows unlabeled glyphs but keeps accessible names and drag support',
    )
    const over = (button, relatedTarget) =>
      button.dispatchEvent(
        new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse', relatedTarget }),
      )
    over(shape, null)
    await tick()
    const preview = host.querySelector('.palette-preview')
    assert(
      preview?.textContent.trim() === '参与者' &&
        preview.querySelector('svg') &&
        !preview.closest('.library-content'),
      'hover opens a full shape preview outside the scrollable panel',
    )
    shape.dispatchEvent(
      new PointerEvent('pointerout', { bubbles: true, pointerType: 'mouse', relatedTarget: line }),
    )
    over(line, shape)
    await tick()
    assert(
      host.querySelectorAll('.palette-preview').length === 1 &&
        host.querySelector('.palette-preview').textContent.trim() === '单箭头',
      'moving between items replaces the preview with the correct line',
    )
    line.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await tick()
    assert(!host.querySelector('.palette-preview'), 'Escape dismisses the palette preview')
  }

  function checkFreeLineDrop() {
    const engine = ws.getSnapshot().active.engine
    const count = engine.getSnapshot().document.edges.length
    const line = host.querySelector('.shape-library button[aria-label="单箭头"]')
    const canvas = host.querySelector('.canvas-host')
    const bounds = canvas.getBoundingClientRect()
    const transfer = new DataTransfer()
    const drag = (element, type) =>
      flushSync(() =>
        element.dispatchEvent(
          new DragEvent(type, {
            bubbles: true,
            cancelable: true,
            dataTransfer: transfer,
            clientX: bounds.left + bounds.width / 2,
            clientY: bounds.top + bounds.height / 2,
          }),
        ),
      )
    drag(line, 'dragstart')
    drag(canvas, 'dragover')
    drag(canvas, 'drop')
    drag(line, 'dragend')
    assert(
      transfer.getData('application/aidraw-free-line') === '单箭头' &&
        engine.getSnapshot().document.edges.length === count + 1,
      'dragging a free-line icon onto the canvas still adds the selected preset',
    )
    const relation = host.querySelector('.shape-library button[aria-label^="包含 include"]')
    const toolbar = host.querySelector('[aria-label="新连线的关系类型"]')
    const toolbarBefore = toolbar.textContent
    flushSync(() => relation.click())
    assert(
      engine.getSnapshot().document.edges.at(-1).pendingRelation === 'include' &&
        toolbar.textContent === toolbarBefore,
      'clicking a UML line inserts a pending relation without switching the toolbar type',
    )
    drag(relation, 'dragstart')
    drag(canvas, 'dragover')
    assert(
      !!canvas.querySelector('.canvas-drop-preview')?.textContent.includes('«include»'),
      'dragging a UML palette line previews its notation',
    )
    drag(canvas, 'drop')
    drag(relation, 'dragend')
    assert(
      engine.getSnapshot().document.edges.length === count + 3 &&
        engine.getSnapshot().document.edges.at(-1).pendingRelation === 'include' &&
        !canvas.querySelector('.canvas-drop-preview'),
      'a dropped UML palette line stays editable and clears the drag preview',
    )
  }

  async function checkSidebarResize() {
    const leftHandle = host.querySelector('.sidebar-resize-left')
    const rightHandle = host.querySelector('.sidebar-resize-right')
    const left = () => host.querySelector('#studio-library').offsetWidth
    const right = () => host.querySelector('#studio-inspector').offsetWidth
    const main = host.querySelector('.main-area')
    const zoom = host.querySelector('.zoom-control > span').textContent
    const doc = first.engine.getSnapshot().document
    const [initialLeft, initialRight, initialCanvas] = [left(), right(), main.offsetWidth]
    const pointer = (handle, type, clientX) =>
      flushSync(() =>
        handle.dispatchEvent(
          new PointerEvent(type, { bubbles: true, pointerId: 1, isPrimary: true, button: 0, clientX }),
        ),
      )
    // Synthetic pointer IDs cannot be captured by the browser.
    for (const handle of [leftHandle, rightHandle]) handle.setPointerCapture = () => {}
    pointer(leftHandle, 'pointerdown', 200)
    pointer(leftHandle, 'pointermove', 248)
    await tick()
    const grip = getComputedStyle(leftHandle, '::after')
    assert(
      getComputedStyle(leftHandle).outlineStyle === 'none' && grip.height === '28px' && grip.width === '3px',
      'dragging marks the divider with a compact grip and no full-height focus outline',
    )
    assert(
      left() === initialLeft + 48 && right() === initialRight && main.offsetWidth === initialCanvas - 48,
      'dragging the left divider resizes only the library and canvas',
    )
    pointer(leftHandle, 'pointerup', 248)
    pointer(rightHandle, 'pointerdown', 900)
    pointer(rightHandle, 'pointermove', 832)
    pointer(rightHandle, 'pointerup', 832)
    await tick()
    assert(
      right() === initialRight + 68 &&
        left() === initialLeft + 48 &&
        first.engine.getSnapshot().document === doc &&
        host.querySelector('.zoom-control > span').textContent === zoom,
      'dragging the right divider preserves the library width, diagram and zoom',
    )
    const saved = JSON.parse(localStorage.getItem(sidebarKey))
    pointer(rightHandle, 'pointerdown', 900)
    pointer(rightHandle, 'pointermove', 200)
    pointer(rightHandle, 'pointercancel', 200)
    assert(
      right() === saved.right && JSON.parse(localStorage.getItem(sidebarKey)).right === saved.right,
      'cancelling a drag restores the previous width',
    )
    for (const handle of [leftHandle, rightHandle])
      flushSync(() => handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })))
    assert(main.offsetWidth >= 400, 'both sidebars at maximum width still leave room for the canvas')
    click('AI 画图')
    const shared = right()
    click('属性')
    assert(right() === shared, 'AI and properties use the same right sidebar width')
    const finalLeft = left()
    click('收起侧栏')
    assert(
      right() === 0 && left() === finalLeft && !host.querySelector('.sidebar-resize-right'),
      'collapse hides only the right handle',
    )
    click('打开侧栏')
    assert(right() === shared, 'reopening the sidebar restores its width')
    root.unmount()
    root = createRoot(host)
    mount()
    await tick()
    assert(
      left() === finalLeft && right() === shared,
      'a new workbench restores both widths from browser storage',
    )
  }

  async function checkCourseworkChat() {
    const { activitySamples } = await import('/src/generation/activity-samples.ts')
    const { applyMemoryChanges } = await import('/src/generation/ai-memory.ts')
    const calls = []
    let answer
    let compact = false
    const originalFetch = window.fetch
    window.fetch = (url, options) => {
      if (url !== '/api/diagrams/generate') return originalFetch(url, options)
      const body = JSON.parse(options.body)
      calls.push(body)
      const { batch, checkpoint } = body.memoryContext ?? {}
      if (compact && batch) {
        const source = batch.find(({ role, text }) => role === 'user' && text === '学生和维修员')
        const changes = source
          ? [
              {
                op: 'keep',
                kind: 'rule',
                text: '报修参与者为学生和维修员',
                turn: source.id,
                quote: source.text,
              },
            ]
          : []
        return Promise.resolve(
          Response.json({ ...answer, memoryCheckpoint: applyMemoryChanges(checkpoint, batch, { changes }) }),
        )
      }
      return Promise.resolve(Response.json(answer))
    }
    const chat = host.querySelector('#ai-drawing-panel')
    const write = (text) => value('描述要画或修改的内容', text)
    async function generate(prompt, result) {
      answer = result
      write(prompt)
      click('发送')
      await tick()
      click('查看预览')
      await tick()
      click('保存为新图')
      await tick()
      await tick()
      return ws.getSnapshot().active
    }
    try {
      if (host.querySelector('[data-sidebar-reopen]')) click('打开侧栏')
      click('AI 画图')
      click('新对话')
      const course = '课程题目：学生提交报修申请，维修员先检查再处理；材料不齐时退回学生补交。'
      const activity = await generate('画一张活动图。' + course, {
        action: 'generate',
        diagramType: 'activity',
        spec: { ...activitySamples[0], title: '课设活动流程' },
      })
      write('补充课设规则：维修员验收失败时要先退回补材料')
      click('发送')
      const usecase = await generate('再画一张用例图', {
        action: 'generate',
        diagramType: 'usecase',
        spec: { ...librarySpec(), title: '课设参与者与目标' },
      })
      assert(
        activity.id !== usecase.id &&
          calls[1].coursework.brief.includes(course) &&
          calls[1].coursework.rules[0] === '维修员验收失败时要先退回补材料' &&
          calls[1].coursework.drawings[0].kind === 'activity' &&
          !calls[1].current,
        'one chat retains coursework across separate generated diagrams',
      )
      assert(
        chat.querySelectorAll('.ai-coursework-diagram').length === 2,
        'saved coursework drawings are listed in the same conversation',
      )
      const action = activity.engine.getSnapshot().document.nodes.find((n) => n.kind === 'action')
      answer = { action: 'edit', operations: [{ type: 'rename', id: action.id, name: '确认课设材料' }] }
      write(`把活动图里的「${action.label}」改成「确认课设材料」`)
      click('发送')
      await tick()
      await tick()
      assert(
        calls[2].current.canvas.document.id === activity.id,
        'a named diagram gets its own canvas even when another canvas was active',
      )
      await ws.open(usecase.id)
      await tick()
      const untouched = usecase.engine.getSnapshot().document
      click('新对话')
      click('对话记录')
      click(host.querySelector('.ai-history li:first-child button').title)
      await tick()
      assert(
        chat.querySelector('.ai-review-target')?.textContent.includes('课设活动流程'),
        'a saved pending review restores its original target after switching drawings and chats',
      )
      answer = { action: 'reply', message: '正在预览刚才修改的活动图。' }
      write('刚才改的是哪个节点？')
      click('发送')
      await tick()
      await tick()
      assert(
        calls.at(-1).current?.pending &&
          calls.at(-1).current.canvas.document.id === activity.id &&
          calls.at(-1).current.canvas.document.nodes.some(({ label }) => label === '确认课设材料'),
        'an unspecific follow-up after switching tabs uses the restored patch on its original drawing',
      )
      click('查看预览')
      click('应用修改')
      await tick()
      await tick()
      assert(
        activity.engine
          .getSnapshot()
          .document.nodes.some((n) => n.id === action.id && n.label === '确认课设材料') &&
          usecase.engine.getSnapshot().document === untouched,
        'applying a cross-tab preview modifies only the diagram bound to that preview',
      )
      await ws.close(usecase.id)
      await tick()
      answer = {
        action: 'crossReview',
        message: '只需调整活动图。',
        drawings: [
          {
            diagram: 'd1',
            status: 'change',
            reason: '统一材料节点名称。',
            operations: [{ type: 'rename', id: action.id, name: '核对课设材料' }],
          },
          { diagram: 'd2', status: 'keep', reason: '用例图无需修改。' },
        ],
      }
      write('跨图检查并修改：统一材料节点名称。')
      click('发送')
      await tick()
      await tick()
      const scanned = calls.at(-1)
      assert(
        scanned.crossDiagram?.canvases.map(({ document }) => document.id).join() ===
          [activity.id, usecase.id].join() &&
          !scanned.current &&
          ws.getSnapshot().active.id === activity.id &&
          !ws.getSnapshot().tabs.some(({ id }) => id === usecase.id),
        'cross-diagram review reads a closed linked drawing without activating or reopening it',
      )
      const result = chat.querySelector('.ai-cross-review')
      const summary = result.querySelector('.ai-cross-summary')
      const resultRows = [...result.querySelectorAll('.ai-cross-results > li')]
      const threadBounds = chat.querySelector('.ai-thread').getBoundingClientRect()
      assert(
        summary.textContent.includes('检查 2 张图 · 1 张待应用') &&
          summary.getBoundingClientRect().top >= threadBounds.top &&
          resultRows[0].querySelector('[data-status="change"]') &&
          !resultRows[1].querySelector('details').open,
        'a new cross-diagram reply starts at its overview, with pending edits first and unchanged reasons folded',
      )
      click('预览「课设活动流程」')
      click('应用这张图')
      await tick()
      assert(
        activity.engine
          .getSnapshot()
          .document.nodes.some((n) => n.id === action.id && n.label === '核对课设材料') &&
          JSON.stringify(await ws.readDiagramForReview(usecase.id)) === JSON.stringify(untouched) &&
          chat.querySelector('.ai-cross-review').textContent.includes('已应用'),
        'applying one cross-diagram preview changes only the selected drawing',
      )
      activity.engine.undo()
      await tick()
      assert(
        activity.engine
          .getSnapshot()
          .document.nodes.some((n) => n.id === action.id && n.label === '确认课设材料'),
        'a cross-diagram change is independently undoable on its target drawing',
      )
      click('新对话')
      assert(
        !chat.querySelector('.ai-coursework') && !chat.querySelector('.ai-turn'),
        'a new chat starts with no coursework materials or drawing shortcuts',
      )
      click('对话记录')
      const savedCourse = host.querySelector('.ai-history li:first-child button').title
      click(savedCourse)
      await tick()
      const stored = await aiHistory.load()
      assert(
        stored.conversation?.diagramIds.join() === [activity.id, usecase.id].join() &&
          host.querySelectorAll('.ai-coursework-diagram').length === 2,
        'opening a history item restores its own diagram shortcuts',
      )
      for (const [daysAgo, title] of [
        [1, '昨天的图纸'],
        [3, '较早的图纸'],
      ]) {
        const timestamp = new Date()
        timestamp.setDate(timestamp.getDate() - daysAgo)
        timestamp.setHours(14, 35, 0, 0)
        const oldChat = emptyAiConversation()
        await aiHistory.save(oldChat, { id: oldChat.id, updatedAt: timestamp.getTime(), title })
      }
      await aiHistory.select(stored.conversation.id)

      root.unmount()
      root = createRoot(host)
      aiHistory = createAiHistoryStore(historyDb)
      mount()
      await tick()
      click('AI 画图')
      await tick()
      const restored = host.querySelector('#ai-drawing-panel')
      assert(
        restored.querySelector('.ai-thread').textContent.includes('确认课设材料') &&
          restored.querySelectorAll('.ai-coursework-diagram').length === 2 &&
          restored.querySelector('.ai-cross-review [data-status="applied"]'),
        'a new app instance restores the active chat and its saved transcript from IndexedDB',
      )
      answer = { action: 'reply', message: '已参考原来的规则。' }
      write('刚才补充了什么规则？')
      click('发送')
      await tick()
      assert(
        calls.at(-1).coursework.rules[0] === '维修员验收失败时要先退回补材料' &&
          calls.at(-1).coursework.brief.includes(course),
        'following up after reloading reuses the original brief and confirmed rules',
      )
      click('对话记录')
      const historyPane = restored.querySelector('.ai-history')
      const currentTime = historyPane.querySelector('[aria-current="true"] time')
      const yesterdayTime = historyPane.querySelector('[aria-label="昨天"] time')
      const olderTime = historyPane.querySelector('[aria-label="更早"] time')
      assert(
        !!historyPane.querySelector('[aria-label="今天"] [aria-current="true"]') &&
          /^\d{2}:\d{2}$/.test(currentTime.textContent) &&
          yesterdayTime.textContent === '14:35' &&
          olderTime.textContent.includes('月') &&
          olderTime.title.endsWith('14:35'),
        'history groups by local date and shows a compact time with the full date available',
      )
      value('搜索对话', ' 不存在的测试对话 ')
      assert(
        historyPane.textContent.includes('没有匹配的对话'),
        'history shows feedback when search has no match',
      )
      value('搜索对话', ' 宿舍报修 ')
      assert(
        historyPane.querySelectorAll('.ai-history-row').length === 1,
        'history filters across date groups',
      )
      click('生成宿舍报修用例图')
      await tick()
      assert(
        restored.querySelector('.ai-thread').textContent.includes('有哪些参与者？') &&
          restored.querySelector('.ai-coursework').textContent.includes('需求.txt') &&
          !restored.querySelector('.ai-preview-unavailable') &&
          !!restored.querySelector('.ai-review'),
        'another saved chat restores its attachment and unapplied diagram preview',
      )
      write('继续参考附件')
      click('发送')
      await tick()
      assert(
        calls.at(-1).attachments[0].text === '报修后由维修员接单。' &&
          !calls.at(-1).coursework &&
          calls.at(-1).current?.unpublished &&
          calls.at(-1).current.canvas.document.nodes.some(({ label }) => label === '研究生'),
        'a follow-up after reloading sees the original attachment and previously revised draft',
      )
      compact = true
      for (let index = 0; index < 12; index++) {
        answer = { action: 'reply', message: '这是报修图里的处理步骤。' }
        write('解释一下第 ' + (index + 1) + ' 个细节')
        click('发送')
        await tick()
      }
      write('参考之前确认的参与者，继续调整草稿。')
      click('发送')
      await tick()
      const longChat = calls.at(-1)
      assert(
        longChat.history.length <= 10 &&
          longChat.memoryContext.checkpoint.entries.some(({ text }) => text === '报修参与者为学生和维修员') &&
          !longChat.history.some(({ text }) => text === '学生和维修员') &&
          restored.querySelector('.ai-thread').textContent.includes('学生和维修员') &&
          !longChat.history.some(({ text }) => text.includes('课设材料')) &&
          longChat.current.canvas.document.nodes.some(({ label }) => label === '研究生'),
        'a long conversation compresses the early answer without deleting raw history or losing the latest draft',
      )
      answer = { action: 'generate', diagramType: 'usecase', spec: librarySpec() }
      write('把参与者改名，其他保留')
      click('发送')
      await tick()
      assert(
        restored.querySelector('.ai-chat-error').textContent.includes('已保留原预览') &&
          (await aiHistory.load()).conversation?.preview.candidate.document.nodes.some(
            ({ label }) => label === '研究生',
          ),
        'an unexpected redraw never replaces the current preview or the saved conversation state',
      )
      const savedMemory = (await aiHistory.load()).conversation.memory
      root.unmount()
      root = createRoot(host)
      aiHistory = createAiHistoryStore(historyDb)
      mount()
      await tick()
      click('AI 画图')
      await tick()
      answer = { action: 'reply', message: '可以继续按原规则。' }
      write('现在按之前确认的规则继续。')
      click('发送')
      await tick()
      assert(
        calls.at(-1).memoryContext.checkpoint.through === savedMemory.through &&
          calls.at(-1).memoryContext.checkpoint.entries[0].text === '报修参与者为学生和维修员' &&
          calls.at(-1).current.unpublished,
        'remounting restores the memory checkpoint and pending drawing together',
      )
    } finally {
      window.fetch = originalFetch
    }
  }
}

function samplePdf() {
  const content = 'BT /F1 12 Tf 24 80 Td (Equipment checkout) Tj ET\n'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${content.length} >>\nstream\n${content}endstream`,
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = objects.map((object, index) => {
    const offset = pdf.length
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`
    return String(offset).padStart(10, '0') + ' 00000 n \n'
  })
  const start = pdf.length
  return (
    pdf +
    `xref\n0 6\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`
  )
}
