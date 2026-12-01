export async function runUmlSmoke() {
  const [
    { CanvasAdapter },
    { EditorEngine },
    { umlSample },
    { diagramDefinitions },
    { makeNode, validateDiagram },
    { renderSvg, exportPng },
    { LibraryRepository, MemoryLibraryStore },
    { WorkspaceSession },
    React,
    { createRoot },
    { flushSync },
    { Workspace },
  ] = await Promise.all([
    import('/src/canvas/adapter.ts'),
    import('/src/core/editor.ts'),
    import('/src/core/uml-samples.ts'),
    import('/src/core/uml.ts'),
    import('/src/core/model.ts'),
    import('/src/export/export.ts'),
    import('/src/persistence/library.ts'),
    import('/src/workspace/session.ts'),
    import('react'),
    import('react-dom/client'),
    import('react-dom'),
    import('/src/ui/Workspace.tsx'),
  ])
  const passed = [],
    assert = (v, m) => {
      if (!v) throw Error(m)
      passed.push(m)
    },
    tick = () => new Promise((r) => setTimeout(r, 45))
  const host = document.createElement('div')
  Object.assign(host.style, {
    position: 'fixed',
    left: '-18000px',
    top: '0',
    width: '1280px',
    height: '900px',
  })
  document.body.append(host)
  const gallery = document.querySelector('#gallery'),
    captures = []
  try {
    for (const type of ['class', 'activity', 'state', 'sequence']) {
      const doc = umlSample(type),
        engine = new EditorEngine(doc),
        holder = document.createElement('div')
      Object.assign(holder.style, { width: '1100px', height: '800px' })
      host.append(holder)
      const errors = [],
        adapter = new CanvasAdapter(
          holder,
          engine,
          (e) => errors.push(e),
          () => {},
          () => {},
        )
      try {
        await tick()
        assert(
          adapter.graph.getNodes().length === doc.nodes.length &&
            adapter.graph.getEdges().length === doc.edges.length,
          `${type}: all structured cells render`,
        )
        assert(
          Object.values(adapter.edgePaths()).every((p) => p && !/NaN|undefined/.test(p)),
          `${type}: actual edge path snapshots are finite`,
        )
        const text = holder.querySelector('.x6-node text')
        if (text) {
          const matrix = text.transform.baseVal.consolidate()?.matrix
          assert(
            !matrix || (Math.abs(matrix.e) < 0.1 && Math.abs(matrix.f) < 0.1),
            `${type}: text has no inherited center offset`,
          )
        }
        const svg = renderSvg(doc, adapter.edgePaths(), { transparent: false })
        const parsed = new DOMParser().parseFromString(svg.svg, 'image/svg+xml')
        assert(!parsed.querySelector('parsererror'), `${type}: official SVG is valid XML`)
        if (type === 'class') {
          assert(
            svg.svg.includes('interface') && svg.svg.includes('Long') && svg.svg.includes('0..*'),
            'class: compartments, interface and multiplicities export as editable text',
          )
        }
        if (type === 'activity') {
          assert(
            holder.querySelectorAll('ellipse').length >= 3,
            'activity: initial and activity-final rings render',
          )
          const { pathPoints } = await import('/src/core/geometry.ts')
          for (const edge of doc.edges.filter(
            (e) => doc.nodes.find((n) => n.id === e.target)?.kind === 'merge',
          )) {
            const expected = pathPoints(
              doc,
              edge.source,
              edge.target,
              edge.sourceAnchor,
              edge.targetAnchor,
              edge.vertices,
            ).at(-1)
            const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
            path.setAttribute('d', adapter.edgePaths()[edge.id])
            const end = path.getPointAtLength(path.getTotalLength())
            assert(
              Math.hypot(end.x - expected.x, end.y - expected.y) < 2,
              'activity: incoming arrow reaches the actual diamond contour',
            )
          }
        }
        if (type === 'sequence') {
          assert(
            svg.svg.includes('opt') && svg.svg.includes('stroke-dasharray'),
            'sequence: lifelines, fragment and dashed returns export',
          )
          const original = adapter.edgePaths()[doc.edges[0].id],
            line = doc.nodes[1]
          engine.setSelection([line.id])
          engine.moveSelection(100, 0)
          await tick()
          assert(
            adapter.edgePaths()[doc.edges[0].id] !== original,
            'sequence: moving a lifeline recomputes connected message endpoints',
          )
          engine.undo()
          const e = doc.edges[0],
            before = e.messageY,
            edgeView = adapter.graph.findViewByCell(adapter.graph.getCellById(e.id)).findOne('wrap')
          const graphPoint = adapter.graph.localToClient({ x: 250, y: before })
          assert(!!edgeView, 'sequence: message exposes a draggable hit path')
          if (edgeView) {
            edgeView.dispatchEvent(
              new PointerEvent('pointerdown', {
                bubbles: true,
                button: 0,
                clientX: graphPoint.x,
                clientY: graphPoint.y,
              }),
            )
            window.dispatchEvent(
              new PointerEvent('pointermove', {
                bubbles: true,
                buttons: 1,
                clientX: graphPoint.x,
                clientY: graphPoint.y + 35,
              }),
            )
            window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }))
            await tick()
            assert(
              engine.getSnapshot().document.edges[0].messageY === before + 35,
              'sequence: dragging a message updates only its time slot',
            )
            engine.undo()
            assert(
              engine.getSnapshot().document.edges[0].messageY === before,
              'sequence: message drag is one undo step',
            )
          }
        }
        captures.push({ type, svg: svg.svg })
        if (gallery) {
          const card = document.createElement('article')
          const h = document.createElement('h2')
          h.textContent = diagramDefinitions[type].name
          card.append(h)
          const img = new Image()
          img.src = URL.createObjectURL(new Blob([svg.svg], { type: 'image/svg+xml' }))
          card.append(img)
          gallery.append(card)
        }
        const originalClick = HTMLAnchorElement.prototype.click,
          downloads = []
        HTMLAnchorElement.prototype.click = function () {
          if (this.download && this.href.startsWith('blob:'))
            downloads.push(fetch(this.href).then((r) => r.blob()))
          else originalClick.call(this)
        }
        try {
          await exportPng(doc, adapter.edgePaths(), { scale: 2, transparent: true })
          const blobs = await Promise.all(downloads)
          assert(blobs.length === 1, `${type}: PNG exporter produces a file`)
          const bitmap = await createImageBitmap(blobs[0])
          assert(
            bitmap.width === svg.width * 2 && bitmap.height === svg.height * 2,
            `${type}: exported PNG matches dimensions`,
          )
          const record = document.createElement('pre')
          record.hidden = true
          record.id = `uml-png-${type}`
          record.textContent = await new Promise((resolve) => {
            const reader = new FileReader()
            reader.onload = () => resolve(String(reader.result).split(',')[1])
            reader.readAsDataURL(blobs[0])
          })
          document.body.append(record)
          bitmap.close()
        } finally {
          HTMLAnchorElement.prototype.click = originalClick
        }
        // Every palette shape must have matching exported and native notation, including less common control nodes.
        const all = {
          ...doc,
          edges: [],
          nodes: diagramDefinitions[type].nodes.map((kind, i) => ({
            ...makeNode(kind, { x: i * 270, y: 0 }),
          })),
        }
        if (all.nodes.some((n) => n.lanes)) all.schemaVersion = 4
        const other = new EditorEngine(validateDiagram(all))
        const otherHolder = document.createElement('div')
        host.append(otherHolder)
        const allAdapter = new CanvasAdapter(
          otherHolder,
          other,
          (e) => errors.push(e),
          () => {},
          () => {},
        )
        try {
          await tick()
          assert(
            allAdapter.graph.getNodes().length === all.nodes.length,
            `${type}: every palette symbol renders`,
          )
        } finally {
          allAdapter.destroy()
          otherHolder.remove()
        }
        assert(errors.length === 0, `${type}: editing/rendering reported no adapter errors`)
      } finally {
        adapter.destroy()
        holder.remove()
      }
    }
    const ws = new WorkspaceSession(new LibraryRepository(new MemoryLibraryStore()), true)
    await ws.start()
    const first = await ws.create(umlSample('class')),
      root = createRoot(host)
    const click = (text) => {
      const button = [...host.querySelectorAll('button')].find(
        (b) => b.textContent.trim() === text || b.getAttribute('aria-label') === text,
      )
      if (!button) throw Error('missing button ' + text)
      flushSync(() => button.click())
    }
    try {
      flushSync(() =>
        root.render(
          React.createElement(Workspace, {
            workspace: ws,
            lease: { writable: true, reason: '', release() {} },
          }),
        ),
      )
      await tick()
      assert(!host.textContent.includes('结构排版'), 'class workspace hides the usecase-only generator')
      const n = first.engine.getSnapshot().document.nodes[0]
      flushSync(() => first.engine.setSelection([n.id]))
      await tick()
      click('添加属性')
      await tick()
      assert(
        first.engine.getSnapshot().document.nodes[0].classifier.attributes.length === 3,
        'class inspector appends a structured attribute',
      )
      first.engine.undo()
      await tick()
      assert(
        first.engine.getSnapshot().document.nodes[0].classifier.attributes.length === 2,
        'class attribute insertion is one undo step',
      )
      for (const type of ['activity', 'state', 'sequence']) {
        await ws.create(umlSample(type))
        await tick()
        assert(
          host.querySelector(`[aria-label="${diagramDefinitions[type].name}编辑画布"]`),
          `${type}: tab uses the correct palette and editor`,
        )
        assert(!host.textContent.includes('结构排版'), `${type}: usecase-only tools remain hidden`)
      }
      const pack = await ws.backup()
      assert(
        pack.diagrams.length === 4 && new Set(pack.diagrams.map((d) => d.diagramType)).size === 4,
        'mixed library backup preserves all four diagram types',
      )
      const out = document.createElement('pre')
      out.hidden = true
      out.id = 'uml-backup'
      out.textContent = JSON.stringify(pack)
      document.body.append(out)
      await ws.open(first.id)
      await tick()
      assert(ws.getSnapshot().active === first, 'mixed tab switching retains class session identity')
    } finally {
      root.unmount()
      await ws.dispose()
    }
    for (const capture of captures) {
      const out = document.createElement('pre')
      out.hidden = true
      out.id = `uml-svg-${capture.type}`
      out.textContent = capture.svg
      document.body.append(out)
    }
    return { passed }
  } finally {
    host.remove()
  }
}
