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
  const dismissDialog = async (button) => {
    const panel = click(button).closest('[data-dialog-phase]')
    if (panel?.isConnected) await Promise.allSettled(panel.getAnimations().map((a) => a.finished))
    await tick()
    assert(!panel?.isConnected, button + ' dismisses the panel after its exit transition')
  }
  const value = (label, text) => {
    const el = host.querySelector(`:is(input, textarea)[aria-label="${label}"]`)
    const proto =
      el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, text)
    flushSync(() => el.dispatchEvent(new Event('input', { bubbles: true })))
  }
  try {
    mount()
    await tick()
    if (new URLSearchParams(location.search).get('case') === 'drawing-agent') {
      await checkDrawingAgent()
      return { passed }
    }
    if (new URLSearchParams(location.search).get('case') === 'chat-reading') {
      await checkChatReadingPosition()
      return { passed }
    }
    if (new URLSearchParams(location.search).get('case') === 'canvas-controls') {
      await checkCanvasControls()
      return { passed }
    }
    if (new URLSearchParams(location.search).get('case') === 'reference-feedback') {
      await checkReferenceFeedback()
      return { passed }
    }
    if (new URLSearchParams(location.search).get('case') === 'route-compare') {
      await checkRouteComparison()
      return { passed }
    }
    if (new URLSearchParams(location.search).get('case') === 'color-exit') {
      await checkColorExit()
      await checkContextReopen()
      return { passed }
    }
    if (new URLSearchParams(location.search).get('case') === 'document-tabs') {
      await checkDocumentTabs()
      return { passed }
    }
    if (new URLSearchParams(location.search).get('case') === 'library-motion') {
      await checkPalettePreviews()
      click('图纸库')
      click('模板')
      await tick()
      await checkTemplateReturn()
      return { passed }
    }
    checkCustomZoom()
    if (new URLSearchParams(location.search).get('case') === 'zoom') return { passed }
    if (new URLSearchParams(location.search).get('case') === 'canvas-label') {
      await checkCanvasLabels()
      return { passed }
    }
    await checkErConnector()
    if (new URLSearchParams(location.search).get('case') === 'er-connector') return { passed }
    if (window.matchMedia('(min-width: 1101px)').matches) await checkSidebarResize()
    await checkDiagramTypePicker()
    await checkPalettePreviews()
    await checkCanvasLabels()
    await checkSpecializedPalette()
    await checkDocumentTabs()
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
    await checkCanvasControls()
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
      checkPreviewMenu()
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
    await dismissDialog('关闭图纸库')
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
          '#studio-library > .library-content > .shape-library > :first-child input[type="search"]',
        ),
      'the labeled shape sidebar starts with the unified search field',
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
      !host.querySelector('.color-popover:not([inert])') &&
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
      !host.querySelector('.color-popover:not([inert])') && document.activeElement === colorTrigger,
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
      !host.querySelector('.color-popover:not([inert])') &&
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
    await dismissDialog('关闭导出设置')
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
    await checkTemplateReturn()
    assert(
      ![...host.querySelectorAll('.library-dialog button')].some(
        (button) => button.textContent.trim() === '回收站',
      ),
      'the library has no recycle bin tab',
    )
    const confirmDelete = window.confirm
    try {
      window.confirm = () => false
      click('删除模板')
      assert((await ws.repository.templates()).length === 1, 'cancelling deletion keeps the local template')
      window.confirm = (message) => message.includes('永久删除模板')
      click('删除模板')
    } finally {
      window.confirm = confirmDelete
    }
    await tick()
    assert(
      (await ws.repository.templates()).length === 0 &&
        !!host.querySelector('[aria-label="内置模板"] article'),
      'confirming deletion removes only the local template',
    )
    await dismissDialog('关闭图纸库')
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
    await dismissDialog('关闭图纸库')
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

  async function checkCanvasControls() {
    const canvas = host.querySelector('.canvas-host')
    const controls = host.querySelector('.canvas-status-tools')
    const grid = controls.querySelector('button[title="网格"]')
    assert(grid && controls.querySelectorAll('button').length === 1, 'only the grid toggle remains beside the document tabs')
    const gridUnit = parseFloat(canvas.style.getPropertyValue('--wb-grid-unit'))
    const majorUnit = parseFloat(canvas.style.getPropertyValue('--wb-grid-major-unit'))
    const zoomPercent = parseFloat(host.querySelector('.zoom-percentage').value)
    assert(
      Math.abs(gridUnit - zoomPercent / 10) <= 0.051 && Math.abs(majorUnit / gridUnit - 5) < 0.001,
      'the workspace displays a 10-unit grid with a major line every five steps at the current zoom',
    )
    const openSnapSetting = () => {
      click('设置')
      click('绘图')
      return [...host.querySelectorAll('.settings-row')].find((row) => row.textContent === '吸附到网格')
        .querySelector('input')
    }
    const snap = openSnapSetting()
    const initialSnap = snap.checked
    flushSync(() => snap.click())
    await dismissDialog('关闭设置')
    assert(document.activeElement?.hasAttribute('data-open-settings'), 'closing settings restores its toolbar trigger')
    assert(parseFloat(canvas.style.getPropertyValue('--wb-grid-unit')) === gridUnit, 'the snap preference preserves grid spacing')
    const originalGrid = grid.getAttribute('aria-pressed')
    click('网格')
    assert(grid.getAttribute('aria-pressed') !== originalGrid && canvas.classList.contains('studio-grid-hidden') === (originalGrid === 'true'), 'the footer grid toggle updates the canvas independently')
    click('网格')
    const saved = openSnapSetting()
    assert(saved.checked !== initialSnap, 'the snap preference is retained when drawing settings are reopened')
    flushSync(() => saved.click())
    await dismissDialog('关闭设置')
    click('更多操作')
    click('整图走线优化')
    await tick()
    const dialog = host.querySelector('.route-optimization-dialog')
    assert(dialog && !controls.querySelector('[title="检查"]'), 'route optimization opens directly from the toolbar menu')
    flushSync(() => dialog.querySelector('footer button').click())
    await Promise.allSettled(dialog.getAnimations().map((animation) => animation.finished))
    await tick()
    assert(document.activeElement.title === '更多操作', 'closing route optimization returns focus to the toolbar')
  }

  async function checkReferenceFeedback() {
    const original = first.engine.getSnapshot().document
    const open = (label) => {
      click('更多操作')
      click(label)
      return host.querySelector('[data-close-reference]').closest('[role="dialog"]')
    }
    const waitForExit = async (panel) => {
      await Promise.allSettled(panel.getAnimations().map((animation) => animation.finished))
      await tick()
      assert(
        !panel.isConnected && document.activeElement.title === '更多操作',
        'the reference dialog closes and returns focus to More',
      )
    }
    const help = open('操作指南')
    assert(help.contains(document.activeElement), 'keyboard focus enters the guide')
    flushSync(() =>
      document.activeElement.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      ),
    )
    await waitForExit(help)
    const guide = open('操作指南')
    const backdrop = guide.closest('.modal-backdrop')
    flushSync(() => {
      guide.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
      backdrop.click()
    })
    assert(guide.dataset.dialogPhase === 'open', 'releasing on the backdrop after pressing inside keeps the guide open')
    flushSync(() => {
      backdrop.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }))
      backdrop.click()
    })
    await waitForExit(guide)
    const list = open('从模板开始')
    flushSync(() => list.querySelectorAll('.sample-options button')[1].click())
    await waitForExit(list)
    const loaded = first.engine.getSnapshot().document
    assert(
      loaded.id === original.id && loaded.title !== original.title,
      'loading a sample keeps the drawing identity and applies the chosen content',
    )
    flushSync(() => first.engine.undo())
    assert(
      first.engine.getSnapshot().document.title === original.title,
      'one undo restores the previous drawing',
    )
    click('导出')
    click('导出设置与预览')
    const preview = host.querySelector('.export-dialog')
    document.activeElement.blur()
    flushSync(() => document.body.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Escape', bubbles: true, cancelable: true,
    })))
    await Promise.allSettled(preview.getAnimations().map((animation) => animation.finished))
    await tick()
    assert(
      !preview.isConnected && document.activeElement.getAttribute('aria-label') === '导出',
      'Escape closes export preview after focus falls back to the page and restores its trigger',
    )

    const anchorClick = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = () => {}
    try {
      const download = () => {
        click('导出')
        flushSync(() =>
          [...host.querySelectorAll('.export-dropdown button')]
            .find((button) => button.textContent.includes('可编辑源文件'))
            .click(),
        )
      }
      const animation = (element) => element.getAnimations().find((a) => a.id === 'workspace-change')
      download()
      const toast = host.querySelector('.toast')
      const firstFade = animation(toast)
      const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
      assert(
        toast.textContent.includes('文件已生成') && !!firstFade === !reduced,
        'successful exports respect the motion preference',
      )
      download()
      assert(
        host.querySelector('.toast') === toast && (reduced || animation(toast) !== firstFade),
        'a repeated success renews the feedback in the same status region',
      )
      const input = host.querySelector('.app-shell input[accept=".json,.aidraw.json"]')
      const files = new DataTransfer()
      files.items.add(new File(['invalid json'], 'invalid.json'))
      input.files = files.files
      input.dispatchEvent(new Event('change', { bubbles: true }))
      await tick()
      assert(
        toast.textContent.includes('JSON') && !animation(toast),
        'an error replaces the success immediately at full opacity',
      )
    } finally {
      HTMLAnchorElement.prototype.click = anchorClick
    }
  }

  async function checkColorExit() {
    flushSync(() => first.engine.setSelection([first.engine.getSnapshot().document.edges[0].id]))
    click('样式')
    const trigger = click('线条颜色')
    const picker = host.querySelector('.color-popover')
    await Promise.allSettled(picker.getAnimations().map((animation) => animation.finished))
    const original = first.engine.getSnapshot().document
    value('十六进制颜色', '#fb0')
    flushSync(() => first.engine.setSelection([]))
    assert(
      !trigger.isConnected && (picker.inert || !picker.isConnected),
      'replacing the inspector immediately releases the color picker',
    )
    await Promise.allSettled(picker.getAnimations().map((animation) => animation.finished))
    await tick()
    assert(
      !picker.isConnected && first.engine.getSnapshot().document === original,
      'dismissal discards the pending color and removes its overlay',
    )
    flushSync(() => first.engine.setSelection([original.edges[0].id]))
    const reopened = click('线条颜色')
    value('十六进制颜色', '#fb0')
    click('应用')
    assert(
      first.engine.getSnapshot().document.edges[0].appearance.stroke === '#ffbb00' &&
        document.activeElement === reopened,
      'the reopened picker commits to the selected edge and returns keyboard focus',
    )
  }

  async function checkContextReopen() {
    const canvas = host.querySelector('.canvas-host')
    const pointer = (type, button, bubbles = true) => canvas.dispatchEvent(
      new PointerEvent(type, { button, bubbles, cancelable: true, pointerId: 1, clientX: 128, clientY: 180 }),
    )
    const open = (x) => canvas.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2, clientX: x, clientY: 180 }),
    )
    flushSync(() => open(64))
    const menu = host.querySelector('.canvas-context-menu')
    await Promise.allSettled(menu.getAnimations().map((animation) => animation.finished))
    flushSync(() => pointer('pointerdown', 0))
    assert(menu.inert || !menu.isConnected, 'an outside canvas press immediately releases the menu')
    // A canvas tool may consume pointerup. Right-click again before the fallback timer runs.
    flushSync(() => {
      pointer('pointerup', 0, false)
      pointer('pointerdown', 2)
      open(128)
    })
    const reopened = host.querySelector('.canvas-context-menu:not([inert])')
    assert(reopened?.style.left === '128px', 'a second right-click immediately opens at the new canvas position')
    flushSync(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  }

  async function checkRouteComparison() {
    const { emptyDiagram, makeNode, makeEdge } = await import('/src/core/model.ts')
    const doc = emptyDiagram('class')
    doc.nodes = [80, 570].map((x, i) => ({ ...makeNode('class', { x, y: 150 }), id: 'node-' + i }))
    doc.edges = [0.5, 0.55].map((y, i) => ({
      ...makeEdge('node-0', 'node-1'),
      id: 'edge-' + i,
      label: i ? '退款记录' : '支付记录',
      sourceAnchor: { mode: 'fixed', x: 1, y },
      targetAnchor: { mode: 'fixed', x: 0, y },
    }))
    const tab = await ws.create(doc)
    await tick()
    const original = tab.engine.getSnapshot().document
    click('更多操作')
    click('整图走线优化')
    await tick()
    const panel = host.querySelector('.route-optimization-dialog')
    await Promise.allSettled(panel.getAnimations().map((a) => a.finished))
    const viewport = () => panel.querySelector('.x6-graph-svg-viewport')
    const graph = viewport()
    const paths = () =>
      Array.from(panel.querySelectorAll('.x6-edge .aidraw-edge-ink'), (el) => el.getAttribute('d')).join('|')
    const matrix = () => {
      const { a, b, c, d, e, f } = viewport().getScreenCTM()
      return [a, b, c, d, e, f].join(',')
    }
    const fitted = matrix()
    click('放大候选图')
    const zoomed = matrix()
    assert(zoomed !== fitted, 'the comparison can zoom away from its initial fit')
    const pan = (target, type, x, y, buttons) =>
      target.dispatchEvent(
        new MouseEvent(type, { bubbles: true, cancelable: true, button: 1, buttons, clientX: x, clientY: y }),
      )
    pan(panel.querySelector('.generation-canvas'), 'mousedown', 400, 300, 4)
    pan(window, 'mousemove', 450, 332, 4)
    pan(window, 'mouseup', 450, 332, 0)
    const positioned = matrix()
    assert(positioned !== zoomed, 'the comparison can pan away from the zoomed position')
    const optimized = paths()
    click('原图')
    await tick()
    assert(
      paths() !== optimized && graph === viewport() && matrix() === positioned,
      'the original routes replace the optimized paths at the same screen coordinates',
    )
    click('优化结果')
    await tick()
    assert(
      paths() === optimized && graph === viewport() && matrix() === positioned,
      'returning to the result preserves the exact comparison viewport',
    )
    assert(
      tab.engine.getSnapshot().document === original,
      'switching the comparison leaves the source untouched',
    )
    await dismissDialog('应用走线')
    assert(tab.engine.getSnapshot().document !== original, 'applying the preview commits the routes')
    tab.engine.undo()
    assert(
      JSON.stringify(tab.engine.getSnapshot().document.edges) === JSON.stringify(original.edges),
      'one undo restores the original paths',
    )
  }

  function checkCustomZoom() {
    const field = host.querySelector('.zoom-percentage')
    const start = () => {
      field.focus()
      flushSync(() => field.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))
    }
    const key = (key) => flushSync(() => field.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })))
    const type = (text) => value('画布缩放百分比', text)
    start()
    assert(!field.readOnly && field.selectionEnd - field.selectionStart === field.value.length, 'double-click selects the entire zoom percentage for replacement')
    type('87.5%')
    key('Enter')
    const grid = host.querySelector('.canvas-host').style.getPropertyValue('--wb-grid-unit')
    assert(field.readOnly && field.value === '87.5%' && parseFloat(grid) === 8.75, 'a decimal percentage updates both the toolbar and canvas scale')
    key('Enter')
    type('180')
    key('Escape')
    assert(field.readOnly && field.value === '87.5%', 'Escape discards a keyboard zoom edit')
    start()
    type('１２５％')
    flushSync(() => field.blur())
    assert(field.value === '125%', 'clicking away commits a full-width percentage')
    for (const [input, expected] of [['abc', '125%'], ['', '125%'], ['500', '250%'], ['1', '20%']]) {
      start()
      type(input)
      key('Enter')
      assert(field.value === expected, 'zoom input ' + JSON.stringify(input) + ' resolves to ' + expected)
    }
    click('放大')
    assert(field.value === '30%', 'the zoom buttons continue from the custom scale')
    click('适应画布')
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
    const openMenu = () => act(tabHost.querySelector('.document-tab.selected .tab-menu-trigger'))
    const tabPositions = () =>
      [...tabHost.querySelectorAll('.document-tab, .tab-menu-trigger, .studio-new')].map((element) => {
        const rect = element.getBoundingClientRect()
        return [rect.left, rect.width]
      })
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
      await Promise.allSettled(name.closest('dialog').getAnimations().map((a) => a.finished))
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
      const confirmDelete = window.confirm
      try {
        window.confirm = (message) => message.includes('永久删除图纸')
        act(item('删除图纸'))
      } finally {
        window.confirm = confirmDelete
      }
      await tick()
      const remaining = await local.repository.list()
      assert(
        !visibleOrder().includes(copy.id) &&
          !remaining.some(({ id }) => id === copy.id) &&
          remaining.some(({ id }) => id === b.id),
        'deleting a saved tab removes only that drawing',
      )
      const title = '图2.2 家庭菜单成员用例图'
      const group = '基于微信小程序的菜单规划与饮食记录系统'
      const longTitle = '图3.5 菜单规划、备菜进度与家庭成员协作模块功能结构图'
      const [member, list] = await local.saveCollection('coursework-tabs', group, [
        { ...campusSample(), id: 'coursework-member', title },
        { ...campusSample(), id: 'coursework-module', title: longTitle },
      ])
      await local.open(member)
      await tick()
      const collectionTab = tabHost.querySelector('.collection-tab.selected')
      const folderButton = collectionTab.querySelector('.tab-collection-trigger')
      assert(
        folderButton.title === group && folderButton.textContent === '' &&
          folderButton.getBoundingClientRect().width === 30 &&
          collectionTab.querySelector('.tab-sheet-name').textContent === title &&
          [...tabHost.querySelectorAll('.document-tab')].every((tab) => tab.querySelector('.tab-menu-trigger')) &&
          tabHost.querySelector('.document-tab-list').nextElementSibling.classList.contains('studio-new'),
        'the folder uses an icon-only 30px button and every drawing has its own action arrow',
      )
      const positions = JSON.stringify(tabPositions())
      act(folderButton)
      await tick()
      const popover = tabHost.querySelector('.document-collection-popover')
      assert(popover.querySelector('header strong').textContent === group, 'the folder menu shows the full project name')
      act([...popover.querySelectorAll('li button')].find((button) => button.title === longTitle))
      await tick()
      assert(
        local.getSnapshot().active.id === list && !tabHost.querySelector('.document-collection-popover'),
        'the folder icon switches drawings within the folder',
      )
      assert(JSON.stringify(tabPositions()) === positions, 'switching to a longer sheet name preserves tab, arrow and add button positions')
      act(tabHost.querySelector(`[data-tab-id="${a.id}"]`))
      await tick()
      assert(JSON.stringify(tabPositions()) === positions, 'activating an independent tab preserves the entire strip geometry')
      act(tabHost.querySelector('.collection-tab .tab-menu-trigger'))
      await tick()
      assert(
        tabHost.querySelector('.document-tab-menu[role="menu"]').getAttribute('aria-label') === longTitle + '的图纸操作' &&
          local.getSnapshot().active.id === a.id,
        'an inactive folder sheet opens its own actions without changing the active drawing',
      )
    } finally {
      tabRoot.unmount()
      await local.dispose()
      tabHost.remove()
    }
  }

  async function checkDiagramTypePicker() {
    const initial = first.engine.getSnapshot().document
    const searchLabel = '搜索图形、连线或图种'
    const input = host.querySelector(`input[aria-label="${searchLabel}"]`)
    const trigger = click('切换图种')
    await tick()
    const picker = host.querySelector('.diagram-type-picker:popover-open')
    const { umlDiagramTypes } = await import('/src/core/uml.ts')
    assert(
      picker?.querySelectorAll('button').length === umlDiagramTypes.length &&
        picker.querySelector('[aria-pressed="true"]')?.textContent.trim() === '用例图' &&
        picker.querySelector('[aria-pressed="true"]') === document.activeElement &&
        host.querySelectorAll('.shape-library input[type="search"]').length === 1,
      'the compact type picker focuses its current type and shares the single sidebar search',
    )
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await tick()
    value(searchLabel, 'ER图')
    assert(
      !picker.matches(':popover-open') &&
        host.querySelector('.palette-type-results button')?.textContent.trim() === 'E-R 图',
      'diagram type search accepts E-R without spaces or hyphens',
    )
    input.focus()
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await tick()
    assert(
      document.activeElement === input &&
        !input.value &&
        host.querySelector('.shape-library-group h3').textContent === 'E-R 图' &&
        first.engine.getSnapshot().document === initial,
      'choosing another type changes the palette without editing the drawing',
    )
    click('切换图种')
    await tick()
    flushSync(() =>
      [...host.querySelectorAll('.diagram-type-picker button')]
        .find((button) => button.textContent.trim() === '用例图').click(),
    )
    await tick()
    assert(
      document.activeElement === host.querySelector('.diagram-type-trigger') && !trigger.isConnected,
      'choosing from the type picker returns focus to its compact control',
    )
    click('用例图')
    const currentGrid = host.querySelector('.shape-library-group .palette-grid')
    assert(currentGrid.hidden && getComputedStyle(currentGrid).display === 'none', 'the active notation group collapses')
    click('用例图')
    click('通用')
    value(searchLabel, '跨页连接')
    assert(
      !!host.querySelector('.shape-library button[aria-label="跨页连接"]') &&
        !host.querySelector('.shape-library button[aria-label="参与者"]'),
      'the unified search finds less common shapes while the general section is collapsed',
    )
    value(searchLabel, '')
    const common = host.querySelector('.shape-library button[aria-label="直线"]').parentElement
    assert(common.hidden && getComputedStyle(common).display === 'none', 'clearing the search restores the collapsed state')
    click('通用')
    value(searchLabel, '纯文本')
    assert(
      host.querySelectorAll('.shape-library button[aria-label="纯文本"]').length === 1,
      'search shows one shared annotation instead of repeating it among diagram groups',
    )
    value(searchLabel, '')
  }

  async function checkTemplateReturn() {
    const list = host.querySelector('.library-content-area')
    list.scrollTop = list.scrollHeight
    const offset = list.scrollTop
    const lastTemplate = [...list.querySelectorAll('[data-template]')].at(-1)
    flushSync(() => lastTemplate.click())
    await tick()
    click('返回模板库')
    await tick()
    assert(
      offset > 0 && host.querySelector('.library-content-area').scrollTop === offset &&
        document.activeElement?.dataset.template === lastTemplate.dataset.template,
      'returning from a template near the bottom restores its list offset and keyboard focus',
    )
  }

  async function checkPalettePreviews() {
    const shape = host.querySelector('.shape-library button[aria-label="参与者"]')
    const line = host.querySelector('.shape-library button[aria-label="单箭头"]')
    const relation = host.querySelector('.shape-library button[aria-label^="包含 include"]')
    const common = line?.parentElement
    assert(
      relation?.parentElement === shape?.parentElement &&
        common?.querySelectorAll('button').length === 28 &&
        !!common.querySelector('button[aria-label="圆角矩形"]') &&
        ['云朵', '标题分组框', '链接文字', '通用表格'].every((name) =>
          common.querySelector(`button[aria-label="${name}"]`),
        ) &&
        !common.querySelector('button[aria-label="右箭头"]'),
      'the general grid contains the curated shapes, document tools and lines',
    )
    assert(
      [shape, line, relation].every((item) => item?.querySelector('svg') && item.draggable) &&
        [...host.querySelectorAll('.shape-library .palette-item')].every(
          (item) => !item.textContent.trim() && item.getAttribute('aria-label'),
        ),
      'the icon-only palette keeps accessible names and drag support',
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
    const gap = shape.parentElement
    flushSync(() => shape.dispatchEvent(
      new PointerEvent('pointerout', { bubbles: true, pointerType: 'mouse', relatedTarget: gap }),
    ))
    over(gap, shape)
    gap.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, pointerType: 'mouse', relatedTarget: line }))
    over(line, gap)
    await tick()
    assert(
      host.querySelector('.palette-preview') === preview && preview.textContent.trim() === '单箭头',
      'crossing the gap between palette items updates the same preview',
    )
    line.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await tick()
    assert(!host.querySelector('.palette-preview'), 'Escape dismisses the palette preview')
  }

  async function checkCanvasLabels() {
    const { emptyDiagram, makeNode } = await import('/src/core/model.ts')
    const module = makeNode('functionModule', { x: 100, y: 140 })
    const sheet = await ws.create({
      ...emptyDiagram('functionTree'),
      nodes: [makeNode('functionRoot', { x: 56, y: 30 }), module],
    })
    const { engine } = sheet
    const currentLabel = () => engine.getSnapshot().document.nodes.find(({ id }) => id === module.id).label
    const input = () => host.querySelector('.canvas-label-editor textarea')
    const doubleClick = async (id) => {
      const shape = host.querySelector(`.canvas-host .x6-node[data-cell-id="${id}"] rect`)
      if (!shape) throw Error('missing canvas shape ' + id)
      const bounds = shape.getBoundingClientRect()
      flushSync(() => shape.dispatchEvent(new MouseEvent('dblclick', {
        bubbles: true,
        detail: 2,
        clientX: bounds.left + bounds.width / 2,
        clientY: bounds.top + bounds.height / 2,
      })))
      await tick()
    }
    const key = (element, key, options) => flushSync(() => element.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, ...options }),
    ))
    try {
      await tick()
      await doubleClick(module.id)
      assert(
        input() === document.activeElement && input().value === module.label &&
          getComputedStyle(input()).writingMode === 'vertical-rl',
        'double-clicking a function module focuses its vertical canvas label editor',
      )
      value('图形文字', '')
      key(input(), 'Enter')
      await tick()
      await doubleClick(module.id)
      assert(input()?.value === '' && currentLabel() === '', 'a cleared label can be edited again on the canvas')
      value('图形文字', '食材清单生成')
      key(input(), 'Enter', { isComposing: true })
      assert(input() && currentLabel() === '', 'IME confirmation keeps the canvas label editor open')
      key(input(), 'Enter')
      await tick()
      assert(!input() && currentLabel() === '食材清单生成', 'Enter commits the newly added canvas label')
      flushSync(() => engine.undo())
      assert(currentLabel() === '', 'one undo restores the empty canvas label')
      await doubleClick(module.id)
      value('图形文字', '取消这次修改')
      key(input(), 'Escape')
      await tick()
      assert(!input() && currentLabel() === '', 'Escape closes the canvas label editor without committing')

      click('通用表格')
      await tick()
      const tableId = engine.getSnapshot().selection[0]
      await doubleClick(tableId)
      const firstCell = host.querySelector('textarea[aria-label="第 1 行第 1 列"]')
      assert(firstCell === document.activeElement, 'double-clicking a table focuses its first editable cell')
      value('第 1 行第 1 列', '食材')
      key(firstCell, 'Enter')
      click('添加列')
      await tick()
      const doc = engine.getSnapshot().document
      const table = doc.nodes.find(({ id }) => id === tableId)
      assert(
        doc.diagramType === 'functionTree' && table.tableCells[0].join('|') === '食材|内容|备注|',
        'editing and expanding the table preserves its cells and the active diagram type',
      )

      click('链接文字')
      await tick()
      const linkId = engine.getSnapshot().selection[0]
      const address = host.querySelector('textarea[aria-label="链接地址"]')
      address.focus()
      value('链接地址', 'https://example.com/menu')
      key(address, 'Enter')
      await tick()
      assert(
        host.querySelector('.common-link-fields a')?.href === 'https://example.com/menu' &&
          engine.getSnapshot().document.nodes.find(({ id }) => id === linkId).href === 'https://example.com/menu',
        'a configured hyperlink can be opened from its properties',
      )

      click('矩形')
      await tick()
      const rectangleId = engine.getSnapshot().selection[0]
      const shapeStyle = engine.getSnapshot().document.nodes.find(({ id }) => id === rectangleId).style
      flushSync(() => engine.updateNode(rectangleId, { label: '', style: { ...shapeStyle, textColor: '#4e6288' } }))
      await doubleClick(rectangleId)
      assert(input()?.value === '', 'a plain empty rectangle opens an editable canvas label')
      const resizeWidget = () => host.querySelector('.canvas-host .x6-widget-transform')
      const selection = host.querySelector('.canvas-host .x6-widget-selection')
      const editingStyle = getComputedStyle(input())
      assert(
        !resizeWidget().getClientRects().length && !selection.getClientRects().length &&
          editingStyle.borderTopWidth === '0px' && editingStyle.backgroundColor === 'rgba(0, 0, 0, 0)' &&
          editingStyle.boxShadow === 'none' && editingStyle.outlineStyle === 'none',
        'inline editing shows the shape without selection handles or an input frame',
      )
      value('图形文字', '补充说明')
      const field = input().getBoundingClientRect()
      const overlay = input().parentElement.getBoundingClientRect()
      assert(
        Math.abs(field.top + field.height / 2 - overlay.top - overlay.height / 2) < 1 &&
          editingStyle.color === 'rgb(78, 98, 136)',
        'the typed label is centered and uses the shape text color',
      )
      flushSync(() => host.querySelector('.diagram-type-trigger').focus({ preventScroll: true }))
      await tick()
      assert(
        !input() && engine.getSnapshot().document.nodes.find(({ id }) => id === rectangleId).label === '补充说明',
        'moving focus away from an ordinary shape commits its canvas label',
      )
      assert(
        resizeWidget()?.getClientRects().length && engine.getSnapshot().selection.includes(rectangleId),
        'finishing the label immediately restores the selected shape resize handles',
      )
    } finally {
      await ws.close(sheet.id)
      await ws.open(firstId)
      await tick()
    }
  }

  async function checkErConnector() {
    const { emptyDiagram, makeNode } = await import('/src/core/model.ts')
    const { CanvasAdapter } = await import('/src/canvas/adapter.ts')
    const a = makeNode('erEntity', { x: 50, y: 60 })
    const b = makeNode('erRelationship', { x: 430, y: 60 })
    const attribute = makeNode('erAttribute', { x: 450, y: 260 })
    const tables = [40, 410].map((x) => makeNode('erTable', { x, y: 410 }))
    const sheet = await ws.create({ ...emptyDiagram('er'), nodes: [a, b, attribute, ...tables] })
    const { engine } = sheet
    // A second real canvas drives the X6 terminal events on the same document as the workbench.
    const surface = document.createElement('div')
    Object.assign(surface.style, { position: 'fixed', left: '-5000px', width: '800px', height: '550px' })
    document.body.append(surface)
    const errors = []
    const adapter = new CanvasAdapter(surface, engine, (message) => errors.push(message), () => {}, () => {})
    const graph = adapter.graph
    const documentEdge = (id) => engine.getSnapshot().document.edges.find((edge) => edge.id === id)
    const press = (input, key) => flushSync(() => input.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
    ))
    const edit = async (id, ratio, field, text, key = 'Enter') => {
      const path = host.querySelector(`.canvas-host [data-cell-id="${id}"] .aidraw-edge-ink`)
      if (!path) throw Error('missing E-R connector path')
      const point = path.getPointAtLength(path.getTotalLength() * ratio).matrixTransform(path.getScreenCTM())
      flushSync(() => path.dispatchEvent(new MouseEvent('dblclick', {
        bubbles: true, detail: 2, clientX: point.x, clientY: point.y,
      })))
      await tick()
      const input = host.querySelector('.edge-end-label-editor textarea')
      assert(input?.getAttribute('aria-label') === field && input === document.activeElement, 'double-click focuses ' + field)
      value(field, text)
      press(input, key)
      await tick()
    }
    try {
      await tick()
      const tools = host.querySelectorAll('.shape-library-group:first-of-type .palette-relation')
      assert(tools.length === 1 && tools[0].getAttribute('aria-label').startsWith('E-R 连线'), 'E-R palette has one connector')
      flushSync(() => tools[0].click())
      const id = engine.getSnapshot().selection[0]
      assert(documentEdge(id).pendingRelation === 'erAuto', 'the palette creates a pending automatic connector')
      graph.getCellById(id).setSource({ cell: a.id })
      await tick()
      assert(documentEdge(id).source === a.id && documentEdge(id).pendingRelation === 'erAuto', 'a single attached end can be saved')
      graph.getCellById(id).setTarget({ cell: b.id })
      await tick()
      assert(documentEdge(id).kind === 'erParticipation' && !documentEdge(id).pendingRelation, 'attaching the second end resolves participation')
      await edit(id, 0.16, '起点基数', 'n')
      await edit(id, 0.84, '终点文字', '负责')
      assert(documentEdge(id).sourceMultiplicity === 'n' && documentEdge(id).targetRole === '负责', 'opposite end edits retain their independent values')
      await edit(id, 0.16, '起点基数', '1', 'Escape')
      assert(documentEdge(id).sourceMultiplicity === 'n', 'Escape leaves the previous cardinality intact')
      flushSync(() => engine.undo())
      assert(!documentEdge(id).targetRole && documentEdge(id).sourceMultiplicity === 'n', 'undo removes only the last endpoint annotation')
      const svg = renderSvg(engine.getSnapshot().document).svg
      assert(svg.includes('>n</tspan>'), 'export preserves the typed cardinality')
      graph.getCellById(id).setTarget({ cell: attribute.id })
      await tick()
      assert(documentEdge(id).kind === 'erAttributeLink' && !documentEdge(id).sourceMultiplicity, 'reconnecting a line updates its type and clears invalid cardinality')
      const direct = graph.options.connecting.createEdge.call(graph)
      graph.addEdge(direct)
      direct.setSource({ cell: b.id })
      direct.setTarget({ cell: a.id })
      await tick()
      assert(documentEdge(direct.id)?.kind === 'erParticipation', 'a connector started at a node resolves in reverse drawing direction')
      const tableEdge = graph.options.connecting.createEdge.call(graph)
      graph.addEdge(tableEdge)
      tableEdge.setSource({ cell: tables[0].id })
      tableEdge.setTarget({ cell: tables[1].id })
      await tick()
      await edit(tableEdge.id, 0.15, '起点基数', '1')
      await edit(tableEdge.id, 0.85, '终点基数', 'n')
      assert(documentEdge(tableEdge.id).sourceMultiplicity === '1' && documentEdge(tableEdge.id).targetMultiplicity === 'n', 'both ends of a table relationship accept typed cardinalities')
      await edit(tableEdge.id, 0.80, '终点基数', '')
      assert(!documentEdge(tableEdge.id).targetMultiplicity && documentEdge(tableEdge.id).sourceMultiplicity === '1', 'clearing one end preserves the other cardinality')
      assert(!errors.length, 'accepted E-R connections produce no canvas error')
    } finally {
      adapter.destroy()
      surface.remove()
      await ws.close(sheet.id)
      await ws.open(firstId)
      await tick()
    }
  }

  async function checkSpecializedPalette() {
    const { emptyDiagram } = await import('/src/core/model.ts')
    const temporary = []
    const open = async (type) => {
      const sheet = await ws.create(emptyDiagram(type))
      temporary.push(sheet.id)
      await tick()
      return sheet.engine
    }
    const diagramButton = (label) => {
      const selector = `.shape-library-group:first-of-type button[aria-label^="${label}"]`
      const button = host.querySelector(selector)
      if (!button) throw Error(`missing diagram tool ${label}`)
      return button
    }

    try {
      const communication = await open('communication')
      assert(
        diagramButton('编号消息').getAttribute('aria-disabled') === 'true',
        'the communication palette explains when a numbered message can be added',
      )
      click('参与者')
      const actor = communication.getSnapshot().selection[0]
      click('控制对象')
      const controller = communication.getSnapshot().selection[0]
      flushSync(() => communication.connect(actor, controller, 'communicationLink'))
      await tick()
      flushSync(() => diagramButton('编号消息').click())
      await tick()
      const dialogue = communication.getSnapshot().document
      assert(
        dialogue.diagramType === 'communication' &&
          dialogue.nodes.some(({ label }) => label === '«control»\n控制器') &&
          dialogue.edges[0].messages[0].number === '1' &&
          host.querySelector('.member-row summary')?.textContent.trim() === '1: 新消息',
        'the communication palette adds typed objects and numbered messages and opens their editor',
      )

      const seq = await open('sequence')
      const fragment = diagramButton('循环片段 loop')
      const canvas = host.querySelector('.canvas-host')
      const bounds = canvas.getBoundingClientRect()
      const transfer = new DataTransfer()
      const drag = (target, type) => flushSync(() => target.dispatchEvent(new DragEvent(type, {
        bubbles: true,
        cancelable: true,
        dataTransfer: transfer,
        clientX: bounds.left + bounds.width / 2,
        clientY: bounds.top + bounds.height / 2,
      })))
      drag(fragment, 'dragstart')
      drag(canvas, 'dragover')
      assert(!!canvas.querySelector('.canvas-drop-preview'), 'dragging a sequence fragment shows a canvas preview')
      drag(canvas, 'drop')
      drag(fragment, 'dragend')
      assert(
        seq.getSnapshot().document.nodes[0].fragment.operator === 'loop',
        'a dragged sequence fragment keeps the operator selected in its palette',
      )

      const architecture = await open('architecture')
      flushSync(() => diagramButton('直角箭头').click())
      const layers = architecture.getSnapshot().document
      assert(
        layers.diagramType === 'architecture' && layers.edges[0].routing === 'orthogonal' &&
          layers.edges[0].lineStyle.end === 'solid',
        'specialized architecture arrows preserve the original diagram type',
      )
    } finally {
      for (const id of temporary) await ws.close(id)
      await ws.open(firstId)
      await tick()
    }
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
    const zoom = host.querySelector('.zoom-percentage').value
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
        host.querySelector('.zoom-percentage').value === zoom,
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

  function checkPreviewMenu() {
    const previewOptions = host.querySelector('.ai-preview-more')
    const optionsTrigger = previewOptions.querySelector('summary')
    optionsTrigger.focus()
    flushSync(() => optionsTrigger.click())
    assert(previewOptions.open, 'preview actions open within the current AI review')
    flushSync(() => optionsTrigger.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Escape', bubbles: true, cancelable: true,
    })))
    assert(!previewOptions.open && document.activeElement === optionsTrigger &&
      host.querySelector('.ai-review .ai-preview-toggle').getAttribute('aria-expanded') === 'true',
      'closing the preview menu keeps the review open and restores keyboard focus')
  }

  async function checkChatReadingPosition() {
    const { summarizeAiConversation } = await import('/src/persistence/ai-history.ts')
    const chat = emptyAiConversation()
    chat.turns = Array.from({ length: 32 }, (_, id) => ({
      id, role: id % 2 ? 'assistant' : 'user', text: `第 ${id + 1} 条消息。请核对图纸内容。`,
    }))
    chat.collectionBatch = {
      id: 'reading-test', turnId: 9, title: '图纸预览', facts: '', delivery: 'checked',
      tasks: ['借阅用例', '归还用例'].map((title) => ({
        kind: 'usecase', title, requirements: title, candidate: compileSpec(librarySpec()),
      })),
    }
    await aiHistory.save(chat, summarizeAiConversation(chat))
    root.unmount()
    root = createRoot(host)
    mount()
    click('AI 画图')
    const thread = host.querySelector('.ai-thread')
    const rows = () => [...thread.querySelectorAll('.ai-collection-row button[aria-expanded]')]
    for (let i = 0; i < 30 && rows().length !== 2; i++) await tick()
    assert(rows().length === 2, 'the saved conversation restores both previews')
    const [first, second] = rows()
    first.scrollIntoView({ block: 'center' })
    flushSync(() => first.click())
    await tick()
    second.scrollIntoView({ block: 'center' })
    await tick()
    const offset = () => second.getBoundingClientRect().top - thread.getBoundingClientRect().top
    const before = offset()
    flushSync(() => second.click())
    await tick()
    assert(second.getAttribute('aria-expanded') === 'true' && first.getAttribute('aria-expanded') === 'false',
      'switching previews closes the previous diagram and opens the selected one')
    assert(Math.abs(offset() - before) <= 1, 'opening a different historical preview preserves the reading anchor')
    click('对话记录')
    await tick()
    click('对话记录')
    await tick()
    assert(Math.abs(offset() - before) <= 1, 'returning from history keeps the same reading position')
    const originalFetch = window.fetch
    let reply
    window.fetch = (url, options) => url === '/api/diagrams/generate'
      ? new Promise((resolve) => { reply = resolve })
      : originalFetch(url, options)
    try {
      value('描述要画或修改的内容', '介绍一下用例图中的参与者')
      click('发送')
      for (let i = 0; i < 30 && !reply; i++) await tick()
      assert(!!reply, 'the new question awaits a reply')
      second.scrollIntoView({ block: 'center' })
      await tick()
      const reading = offset()
      reply(Response.json({ action: 'reply', message: '参与者代表与系统交互的角色。' }))
      for (let i = 0; i < 30 && !thread.textContent.includes('参与者代表'); i++) await tick()
      assert(thread.textContent.includes('参与者代表') && Math.abs(offset() - reading) <= 1,
        'a new reply arrives without pulling a reader away from a historical preview')
    } finally {
      window.fetch = originalFetch
    }
  }

  async function checkDrawingAgent() {
    const { activitySamples } = await import('/src/generation/activity-samples.ts')
    const source = '归还时验收设备，验收记录须保存。'
    const calls = []
    let flagCoverage = false
    let reviewWasHidden = false
    const originalFetch = window.fetch
    window.fetch = (url, options) => {
      if (url !== '/api/diagrams/generate') return originalFetch(url, options)
      const body = JSON.parse(options.body)
      calls.push(body)
      if (!body.collectionMode && !body.crossDiagram) {
        const id = body.current?.canvas?.selected[0]
        return Promise.resolve(Response.json(id
          ? { action: 'edit', operations: [{ type: 'rename', id, name: '借阅人' }] }
          : { action: 'generate', diagramType: 'usecase', spec: librarySpec() }))
      }
      if (body.collectionMode === 'plan') return Promise.resolve(Response.json({
        action: 'planCollection', title: '借还课设', facts: '设备借还', tasks: [
          { kind: 'activity', title: '归还活动图', requirements: '归还时验收设备。' },
          { kind: 'usecase', title: '借还用例图', requirements: '用户办理借还。' },
        ],
      }))
      if (body.crossDiagram) {
        if (body.crossDiagram.canvases.length === 1) {
          const node = body.crossDiagram.canvases[0].document.nodes.find(n => n.kind === 'action')
          return Promise.resolve(Response.json({ action: 'crossReview', message: '按答复修改。', drawings: [{
            diagram: 'd1', status: 'change', reason: '写明验收责任人。', evidence: '由归还人登记',
            operations: [{ type: 'rename', id: node.id, name: '归还人登记验收记录' }],
          }] }))
        }
        reviewWasHidden = !host.querySelector('.ai-collection-row button[aria-expanded], .ai-collection-actions button')
        return Promise.resolve(Response.json({
          action: 'crossReview', message: '已核对两个预览。', drawings: [
            { diagram: 'd1', status: 'review', reason: '材料未指定登记人。', question: '验收记录由谁登记？' },
            { diagram: 'd2', status: 'keep', reason: '已核对。' },
          ],
        }))
      }
      const activity = body.collectionMode === 'activity'
      return Promise.resolve(Response.json({
        action: 'generate', diagramType: body.collectionMode,
        spec: activity ? activitySamples[0] : librarySpec(),
        ...(activity && flagCoverage && { coverageWarnings: ['可能遗漏验收记录。'] }),
      }))
    }
    const waitFor = async (condition) => {
      for (let attempt = 0; attempt < 40; attempt++) {
        if (await condition()) return
        await tick()
      }
      throw Error('AI workflow timed out: ' + host.querySelector('#ai-drawing-panel')?.textContent.slice(-450))
    }
    const send = async (prompt) => {
      value('描述要画或修改的内容', prompt)
      await waitFor(() => host.querySelector('#ai-drawing-panel button[aria-label="发送"]:enabled'))
      click('发送')
    }
    const showPreview = async () => {
      await waitFor(() => host.querySelector('.ai-review .ai-preview-toggle'))
      const toggle = host.querySelector('.ai-review .ai-preview-toggle[aria-expanded="false"]')
      if (toggle) flushSync(() => toggle.click())
    }
    async function submit(flag) {
      flagCoverage = flag
      click('新对话')
      const picker = host.querySelector('#ai-drawing-panel input[type=file]')
      const attachments = new DataTransfer()
      attachments.items.add(new File([source], '任务书.txt', { type: 'text/plain' }))
      picker.files = attachments.files
      flushSync(() => picker.dispatchEvent(new Event('change', { bubbles: true })))
      await waitFor(() => host.querySelector('.ai-queued-files')?.textContent.includes('任务书.txt'))
      await send('按文档生成一整套课设图')
      await waitFor(async () => (await aiHistory.load()).conversation?.collectionBatch?.delivery === 'checked')
    }
    try {
      click('AI 画图')
      await send('画图书借阅用例图')
      await showPreview()
      checkPreviewMenu()
      click('保存到画布')
      await waitFor(() => ws.getSnapshot().active.id !== firstId)
      const active = ws.getSnapshot().active
      const original = active.engine.getSnapshot().document
      assert(calls.length === 1 && original.diagramType === 'usecase', 'single generation opens the saved preview')
      const target = original.nodes.find(({ kind }) => kind === 'actor')
      flushSync(() => active.engine.setSelection([target.id]))
      await send('把选中的参与者名称改为「借阅人」')
      await waitFor(() => host.querySelector('.ai-preview-name')?.textContent.includes('待应用'))
      await showPreview()
      assert(active.engine.getSnapshot().document === original && calls[1].current.canvas.selected[0] === target.id,
        'local edit sends the selected ID and preserves the live canvas while previewing')
      click('应用修改')
      await waitFor(() => active.engine.getSnapshot().document.nodes.some(({ label }) => label === '借阅人'))
      const changed = active.engine.getSnapshot().document
      assert(JSON.stringify(changed.edges) === JSON.stringify(original.edges) &&
        JSON.stringify(changed.nodes.filter(({ id }) => id !== target.id)) === JSON.stringify(original.nodes.filter(({ id }) => id !== target.id)),
      'applying the edit preserves unrelated nodes and edges')
      calls.length = 0
      await submit(false)
      assert(calls.map(({ collectionMode }) => collectionMode).join() === 'plan,activity,usecase',
        'clean collection uses three requests for planning and two drafts')
      assert(calls[0].attachments[0].text === source && calls.slice(1).every(({ collectionSources }) =>
        collectionSources[0].text === source), 'each collection draft receives its original document')
      click('保存为集合')
      await waitFor(async () => (await aiHistory.load()).conversation?.collectionBatch?.tasks.every(({ diagramId }) => diagramId))
      assert(ws.getSnapshot().active.engine.getSnapshot().document.title === '归还活动图',
        'a locally checked collection can be saved and opened')
      calls.length = 0
      await submit(true)
      assert(calls.length === 4 && calls[3].crossDiagram.purpose === 'delivery' && calls[3].attachments[0].text === source &&
        calls[3].prompt.includes('归还活动图 · 可能遗漏验收记录。'),
        'a coverage warning triggers one automatic cross-diagram review against the original')
      assert(reviewWasHidden && host.querySelector('.ai-thread').textContent.includes('验收记录由谁登记？') &&
        !host.querySelector('.ai-cross-review'), 'the first collection preview is released with only the business question')
      click('保存为集合')
      await waitFor(async () => (await aiHistory.load()).conversation?.collectionBatch?.tasks.every(t => t.diagramId))
      const prior = ws.getSnapshot().active.engine.getSnapshot().document
      await send('由归还人登记')
      await waitFor(() => ws.getSnapshot().active.engine.getSnapshot().document.nodes.some(n => n.label === '归还人登记验收记录'))
      const updated = ws.getSnapshot().active.engine.getSnapshot().document
      assert(calls.length === 5 && calls[4].crossDiagram.canvases.length === 1 &&
        calls[4].crossDiagram.canvases[0].document.id === prior.id && JSON.stringify(updated.edges) === JSON.stringify(prior.edges) &&
        !host.querySelector('.ai-cross-review'), 'one natural reply edits only the reviewed drawing, through the chat')
      const { compileCrossDiagramReview } = await import('/src/generation/ai-cross-review.ts')
      const { summarizeAiConversation } = await import('/src/persistence/ai-history.ts')
      async function restorePendingSuggestion(name) {
        const chat = (await aiHistory.load()).conversation
        const doc = ws.getSnapshot().active.engine.getSnapshot().document
        const action = doc.nodes.find(n => n.kind === 'action')
        const rows = compileCrossDiagramReview({ intent: 'edit', purpose: 'delivery',
          canvases: [{ document: doc, selected: [] }] }, { action: 'crossReview', message: '旧版交付检查',
          drawings: [{ diagram: 'd1', status: 'change', reason: `将动作改为「${name}」`,
            operations: [{ type: 'rename', id: action.id, name }] }] })
        const id = chat.turns.at(-1).id + 1
        const legacy = { ...chat, turns: [...chat.turns, { id, role: 'assistant', text: '旧版交付检查',
          deliveryCollectionId: chat.collectionBatch.id, crossResult: { purpose: 'delivery', message: '旧版交付检查', rows: [] } }],
          crossPreview: { turnId: id, rows, applied: [], automatic: true } }
        await aiHistory.save(legacy, summarizeAiConversation(legacy))
        root.unmount()
        root = createRoot(host)
        mount()
        click('AI 画图')
        await waitFor(() => host.querySelector('.ai-thread').textContent.includes('要按这个建议修改吗'))
        assert(!host.querySelector('.ai-cross-review') && ws.getSnapshot().active.engine.getSnapshot().document.nodes.find(n => n.id === action.id).label === action.label,
          'restoring an old suggestion shows a plain question and leaves the saved drawing alone')
        return action.id
      }
      const confirmed = await restorePendingSuggestion('复核验收记录')
      await send('好')
      await waitFor(() => ws.getSnapshot().active.engine.getSnapshot().document.nodes.find(n => n.id === confirmed)?.label === '复核验收记录')
      assert(calls.length === 5, 'confirming an existing suggestion in chat reuses its edit without a model call')
      const stale = await restorePendingSuggestion('更新验收记录')
      const live = ws.getSnapshot().active.engine
      flushSync(() => live.commit('用户编辑', doc => { doc.nodes.find(n => n.id === stale).label = '我刚改的名称' }))
      await send('可以')
      await waitFor(() => host.querySelector('.ai-thread').textContent.includes('已保留你最新的修改'))
      await send('先不改')
      await waitFor(() => host.querySelector('.ai-thread').textContent.includes('好的，保留当前图纸'))
      assert(calls.length === 5 && live.getSnapshot().document.nodes.find(n => n.id === stale).label === '我刚改的名称',
        'a stale confirmation and a later decline preserve the manual edit without sending any model requests')
    } finally {
      window.fetch = originalFetch
    }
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
        !chat.querySelector('.ai-coursework') &&
          (await aiHistory.load()).conversation?.diagramIds.join() === [activity.id, usecase.id].join(),
        'saved drawings remain associated with the conversation without a header listing',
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
      assert(!chat.querySelector('.ai-turn'), 'a new chat starts with no previous messages')
      click('对话记录')
      const savedCourse = host.querySelector('.ai-history li:first-child button').title
      click(savedCourse)
      await tick()
      const stored = await aiHistory.load()
      assert(
        stored.conversation?.diagramIds.join() === [activity.id, usecase.id].join(),
        'opening a history item restores its diagram associations',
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
          (await aiHistory.load()).conversation?.references.some((file) => file.name === '需求.txt') &&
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
