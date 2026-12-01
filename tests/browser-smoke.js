export async function runCanvasSmoke() {
  const { CanvasAdapter } = await import(/* @vite-ignore */ '/src/canvas/adapter.ts?qa=' + Date.now())
  const { EditorEngine } = await import('/src/core/editor.ts')
  const { bankSample } = await import('/src/core/samples.ts')
  const { renderSvg } = await import('/src/export/export.ts')
  const host = document.createElement('div')
  Object.assign(host.style, {
    position: 'fixed',
    left: '-10000px',
    top: '0',
    width: '1000px',
    height: '900px',
  })
  document.body.append(host)
  const engine = new EditorEngine(bankSample()),
    errors = [],
    passed = []
  const canvas = new CanvasAdapter(
    host,
    engine,
    (message) => errors.push(message),
    () => {},
    () => {},
  )
  const assert = (condition, name) => {
    if (!condition) throw new Error(name)
    passed.push(name)
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 40))
  const gesture = async (fn) => {
    host.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    fn()
    window.dispatchEvent(new PointerEvent('pointerup'))
    await settle()
  }
  try {
    await settle()
    assert(
      canvas.graph.getNodes().length === 12 && canvas.graph.getEdges().length === 13,
      'X6 renders document cells',
    )
    assert(
      canvas.graph.findViewByCell(canvas.graph.getEdges()[0]).findOne('line').getAttribute('marker-end') ===
        'none',
      'association has no arrowhead',
    )
    assert(
      Object.values(canvas.edgePaths()).every((d) => d && d.includes('M')),
      'actual SVG edge paths available',
    )
    await gesture(() => canvas.graph.getCellById('bank-system').setPosition(240, 55, { deep: true }))
    let doc = engine.getSnapshot().document
    assert(
      doc.nodes.find((n) => n.id === 'bank-system').x === 240 &&
        doc.nodes.find((n) => n.id === 'login').x === 80,
      'moving container preserves child local coordinates',
    )
    assert(
      canvas.graph.getCellById('login').position().x === 320,
      'child canvas world position follows container',
    )
    engine.undo()
    await settle()
    assert(
      canvas.graph.getCellById('login').position().x === 280,
      'undo restores canvas and document together',
    )
    host.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    canvas.graph.getCellById('login').position(310, 170)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    canvas.graph.getCellById('login').position(340, 185)
    window.dispatchEvent(new PointerEvent('pointerup'))
    await settle()
    assert(
      canvas.graph.getCellById('login').position().x === 280 &&
        engine.getSnapshot().document.nodes.find((n) => n.id === 'login').x === 80,
      'Escape cancels the entire drag, including late mouse events',
    )
    await gesture(() => canvas.graph.getCellById('login').resize(160, 70))
    assert(
      engine.getSnapshot().document.nodes.find((n) => n.id === 'login').width === 160,
      'canvas resize commits',
    )
    engine.undo()
    engine.updateNode('login', { locked: true })
    await gesture(() => canvas.graph.getCellById('login').position(500, 500))
    assert(
      canvas.graph.getCellById('login').position().x === 280 &&
        engine.getSnapshot().document.nodes.find((n) => n.id === 'login').x === 80,
      'locked geometry snaps back without persisting',
    )
    engine.undo()
    const include = canvas.graph.getCellById('login-password')
    await gesture(() =>
      include.setVertices(
        [
          { x: 480, y: 170 },
          { x: 480, y: 125 },
        ],
        { ui: true },
      ),
    )
    const edge = engine.getSnapshot().document.edges.find((e) => e.id === 'login-password')
    assert(edge.routing === 'manual' && edge.vertices.length === 2, 'manual vertices persist')
    engine.undo()
    assert(canvas.graph.getCellById('login-password').getVertices().length === 0, 'manual path undo works')
    engine.redo()
    await gesture(() =>
      canvas.graph.getCellById('login-password').setLabelAt(0, { position: { distance: 0.3, offset: -25 } }),
    )
    assert(
      engine.getSnapshot().document.edges.find((e) => e.id === 'login-password').labelPosition.offset === -25,
      'relation label offset persists',
    )
    const beforeEdges = engine.getSnapshot().document.edges.length
    await gesture(() => {
      const edge = canvas.graph.addEdge({ source: 'login', target: 'bill', data: { kind: 'include' } })
      canvas.graph.trigger('edge:connected', { edge })
    })
    assert(engine.getSnapshot().document.edges.length === beforeEdges + 1, 'new edge is committed')
    engine.undo()
    await gesture(() => {
      const edge = canvas.graph.addEdge({ source: 'user', target: 'bank', data: { kind: 'include' } })
      canvas.graph.trigger('edge:connected', { edge })
    })
    assert(
      engine.getSnapshot().document.edges.length === beforeEdges &&
        canvas.graph.getEdges().length === beforeEdges &&
        errors.length === 1,
      'invalid relation rolls canvas back',
    )
    doc = engine.getSnapshot().document
    const { svg, width, height } = renderSvg(doc, canvas.edgePaths())
    const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml')
    assert(!parsed.querySelector('parsererror') && width > 0 && height > 0, 'export is valid SVG')
    const blobUrl = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
    try {
      const img = new Image()
      await new Promise((resolve, reject) => {
        img.onload = resolve
        img.onerror = reject
        img.src = blobUrl
      })
      const output = document.createElement('canvas')
      output.width = width * 2
      output.height = height * 2
      output.getContext('2d').drawImage(img, 0, 0)
      const blob = await new Promise((resolve) => output.toBlob(resolve, 'image/png'))
      assert(blob && blob.size > 1000, 'SVG rasterizes into a nonempty PNG')
    } finally {
      URL.revokeObjectURL(blobUrl)
    }
    return { passed, expectedValidationErrors: errors }
  } finally {
    canvas.destroy()
    host.remove()
  }
}
