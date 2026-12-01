// API smoke check; timings are observations, not a frame-rate benchmark.
export async function runScaleSmoke() {
  const [{ CanvasAdapter }, { EditorEngine }, model] = await Promise.all([
    import('/src/canvas/adapter.ts'),
    import('/src/core/editor.ts'),
    import('/src/core/model.ts'),
  ])
  const results = []
  for (const count of [50, 100]) {
    const doc = model.emptyDiagram()
    doc.title = `规模检查 ${count}`
    for (let i = 0; i < count; i++)
      doc.nodes.push({
        ...model.makeNode(i % 2 ? 'usecase' : 'actor', { x: (i % 10) * 210, y: Math.floor(i / 10) * 150 }),
        id: `node-${i}`,
      })
    for (let i = 0; i < count * 2; i++)
      doc.edges.push({
        ...model.makeEdge(
          `node-${(i % (count / 2)) * 2}`,
          `node-${((i * 3 + Math.floor(i / (count / 2))) % (count / 2)) * 2 + 1}`,
        ),
        id: `edge-${i}`,
      })
    const engine = new EditorEngine(doc),
      host = document.createElement('div')
    Object.assign(host.style, { width: '1200px', height: '800px', position: 'fixed', left: '-15000px' })
    document.body.append(host)
    const errors = [],
      start = performance.now(),
      canvas = new CanvasAdapter(
        host,
        engine,
        (e) => errors.push(e),
        () => {},
        () => {},
      )
    const opened = performance.now() - start
    try {
      canvas.fit()
      engine.setSelection(['node-1'])
      for (let i = 0; i < 10; i++) engine.moveSelection(2, 1)
      const saved = JSON.stringify(engine.getSnapshot().document),
        roundtrip = model.validateDiagram(JSON.parse(saved))
      if (
        roundtrip.nodes.length !== count ||
        roundtrip.edges.length !== count * 2 ||
        errors.length ||
        Object.keys(canvas.edgePaths()).length !== count * 2
      )
        throw new Error(`scale ${count} failed`)
      results.push({
        nodes: count,
        edges: count * 2,
        openMs: Math.round(opened),
        jsonBytes: new TextEncoder().encode(saved).length,
        roundtrip: true,
      })
    } finally {
      canvas.destroy()
      host.remove()
    }
  }
  return results
}
