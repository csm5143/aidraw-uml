import { associationInterference, courseworkCases, courseworkMetrics } from './fixtures/coursework-audit'

export async function runConnectorAudit() {
  const [
    { CanvasAdapter },
    { EditorEngine },
    { campusSample, bankSample },
    { umlTemplates, umlSample, swimlaneSample },
    { generationCases },
    { compileSpec },
    model,
    geometry,
    connections,
    { renderSvg, exportPng },
    { activitySamples },
    { compileActivity },
    { parseActivityPaste },
    { validateActivityDraft },
    { default: library },
    { default: lab },
    { default: courses },
    { default: atm },
    { default: pizza },
    { default: vending },
    { default: ticket },
    { default: labApproval },
    { compileClass },
    { default: equipmentClass },
    { default: libraryClass },
    { compileSequence },
    { default: equipmentSeq },
    { default: moodleSeq },
    { compileState },
    { default: equipmentState },
    { default: repairState },
    contours,
  ] = await Promise.all([
    import('/src/canvas/adapter.ts'),
    import('/src/core/editor.ts'),
    import('/src/core/samples.ts'),
    import('/src/core/uml-samples.ts'),
    import('/src/generation/catalogue.ts'),
    import('/src/generation/compile.ts'),
    import('/src/core/model.ts'),
    import('/src/core/geometry.ts'),
    import('/src/canvas/connections.ts'),
    import('/src/export/export.ts'),
    import('/src/generation/activity-samples.ts'),
    import('/src/generation/activity-compile.ts'),
    import('/src/generation/activity-paste.ts'),
    import('/src/generation/activity-spec.ts'),
    import('/tests/fixtures/structured/v011-library-renewal.txt?raw'),
    import('/tests/fixtures/structured/v011-lab-reschedule.txt?raw'),
    import('/tests/fixtures/structured/v011-course-add.txt?raw'),
    import('/tests/fixtures/structured/v012-atm.txt?raw'),
    import('/tests/fixtures/structured/v012-pizza.txt?raw'),
    import('/tests/fixtures/structured/v012-vending.txt?raw'),
    import('/tests/fixtures/structured/v012-ticket.txt?raw'),
    import('/tests/fixtures/structured/v012-lab-approval.txt?raw'),
    import('/src/generation/class-compile.ts'),
    import('/tests/fixtures/structured/v014-equipment-class-spec.json'),
    import('/tests/fixtures/structured/v014-library-class-spec.json'),
    import('/src/generation/sequence-compile.ts'),
    import('/tests/fixtures/structured/v015-equipment-sequence-spec.json'),
    import('/tests/fixtures/structured/v015-moodle-sequence-spec.json'),
    import('/src/generation/state-compile.ts'),
    import('/tests/fixtures/structured/v016-equipment-state-spec.json'),
    import('/tests/fixtures/structured/v016-repair-state-spec.json'),
    import('/src/core/contours.ts'),
  ])
  const passed = [],
    measurements = [],
    assert = (v, m) => {
      if (!v) throw Error(m)
      passed.push(m)
    },
    tick = () => new Promise((r) => setTimeout(r, 40)),
    host = document.createElement('div')
  Object.assign(host.style, {
    position: 'fixed',
    left: '-15000px',
    top: '0',
    width: '1300px',
    height: '1000px',
  })
  document.body.append(host)
  const coursework = [
    ['library-renewal', '图书续借', library],
    ['lab-reschedule', '实验换时段', lab],
    ['course-add', '加课申请', courses],
    ['atm', 'ATM 取款', atm],
    ['pizza', '披萨配送', pizza],
    ['vending', '自动售货机', vending],
    ['ticket', '电子购票', ticket],
    ['lab-approval', '实验项目审批', labApproval],
  ].map(([key, title, text]) => ({
    key,
    document: compileActivity(validateActivityDraft(parseActivityPaste(text, title).imported.draft).spec)
      .document,
  }))
  coursework.push(
    { key: 'equipment-class', document: compileClass(equipmentClass).document },
    { key: 'library-class', document: compileClass(libraryClass).document },
    { key: 'equipment-sequence', document: compileSequence(equipmentSeq).document },
    { key: 'moodle-sequence', document: compileSequence(moodleSeq).document },
    { key: 'equipment-state', document: compileState(equipmentState).document },
    { key: 'repair-state', document: compileState(repairState).document },
  )
  const courseworkRun = courseworkCases()
  coursework.push(...courseworkRun.cases)
  for (const { key, crossings, warnings } of courseworkMetrics(courseworkRun).diagrams) {
    if (crossings) assert(crossings.length === 0, key + ' no shapes crossed')
    assert(
      warnings.every((message) => message.startsWith('待确认：')),
      key + ' no layout warnings',
    )
  }
  const roomCase = courseworkRun.cases.find(({ key }) => key === 'v017-room-usecase').document
  const campusActivity = courseworkRun.cases.find(({ key }) => key === 'v017-campus-activity').document
  const roomInterference = associationInterference(roomCase)
  assert(roomInterference.overlap < 0.01, 'room associations do not share a path segment')
  assert(roomInterference.crossings <= 1, 'room association crossings stay below the four-crossing baseline')
  assert(roomInterference.closeDepartures === 0, 'room associations separate after shared terminals')
  const fixtures = [
    campusSample(),
    bankSample(),
    ...generationCases.map((c) => compileSpec(c.spec).document),
    ...umlTemplates.map((t) => t.create()),
    ...activitySamples.map((spec) => compileActivity(spec).document),
    ...coursework.map(({ document }) => document),
  ]
  const cache = new WeakMap()
  function strokeDistance(container, clientPoint) {
    let best = Infinity
    for (const el of container.querySelectorAll('path,rect,circle,ellipse,line')) {
      const stroke = el.getAttribute('stroke')
      if (
        !stroke ||
        ['none', 'transparent'].includes(stroke) ||
        el.closest('[port]') ||
        el.classList.contains('connection-port')
      )
        continue
      const matrix = el.getScreenCTM()
      if (!matrix) continue
      const p = new DOMPoint(clientPoint.x, clientPoint.y).matrixTransform(matrix.inverse()),
        key = el.outerHTML
      let value = cache.get(el)
      if (!value || value.key !== key) {
        const length = el.getTotalLength(),
          steps = Math.min(6000, Math.max(20, Math.ceil(length / 0.4)))
        const points = Array.from({ length: steps + 1 }, (_, i) => el.getPointAtLength((length * i) / steps))
        value = { key, points }
        cache.set(el, value)
      }
      for (const sample of value.points) best = Math.min(best, Math.hypot(p.x - sample.x, p.y - sample.y))
    }
    return best
  }
  const fixture = (id, value) => {
    const p = document.createElement('pre')
    p.hidden = true
    p.id = id
    p.textContent = value
    document.body.append(p)
  }
  async function sandbox(doc, fn) {
    const holder = document.createElement('div')
    Object.assign(holder.style, { width: '1200px', height: '900px', position: 'relative' })
    host.append(holder)
    const engine = new EditorEngine(doc),
      errors = [],
      canvas = new CanvasAdapter(
        holder,
        engine,
        (e) => errors.push(e),
        () => {},
        () => {},
      )
    try {
      await tick()
      await fn({ holder, engine, canvas, errors })
    } finally {
      canvas.destroy()
      holder.remove()
    }
  }
  function guardsInsideLanes(doc, canvas, svg) {
    const group = doc.nodes.find((node) => node.kind === 'swimlaneGroup')
    let x = group.x
    const lanes = group.lanes.map((lane) => {
      const left = x
      x += lane.width
      return [
        { x: left, y: group.y + 80 },
        { x, y: group.y + group.height },
      ]
    })
    const fits = (label, toClient) => {
      if (!label) return false
      const { left, right, top, bottom, width } = label.getBoundingClientRect()
      return (
        width > 0 &&
        lanes.some(([a, b]) => {
          const start = toClient(a)
          const end = toClient(b)
          return left >= start.x + 1 && right <= end.x - 1 && top >= start.y + 1 && bottom <= end.y - 1
        })
      )
    }
    const guards = doc.edges.filter((edge) => edge.guard)
    assert(guards.length === 8, 'campus activity keeps all eight guards')
    for (const edge of guards) {
      const label = canvas.graph.findViewByCell(edge.id).container.querySelector('text')
      const exportLabel = Array.from(svg.querySelectorAll('text')).find(
        (text) => text.textContent.trim() === '[' + edge.guard + ']',
      )
      assert(
        fits(label, (p) => canvas.graph.localToClient(p)),
        'canvas guard stays within a lane: ' + edge.guard,
      )
      assert(
        fits(exportLabel, (p) => new DOMPoint(p.x, p.y).matrixTransform(svg.getScreenCTM())),
        'SVG guard stays within a lane: ' + edge.guard,
      )
    }
  }
  function endpointGaps(canvas, doc, svg) {
    const gaps = []
    for (const e of doc.edges) {
      const view = canvas.graph.findViewByCell(e.id)
      for (const [side, id, p] of [
        ['source', e.source, view.sourcePoint],
        ['target', e.target, view.targetPoint],
      ]) {
        const nodeView = canvas.graph.findViewByCell(id),
          client = canvas.graph.localToClient(p)
        const gap = strokeDistance(nodeView.container, client)
        gaps.push({ edge: e.id, side, node: doc.nodes.find((n) => n.id === id).kind, gap })
        if (svg) {
          const exported = Array.from(svg.querySelectorAll('[data-node-id]')).find(
              (n) => n.getAttribute('data-node-id') === id,
            ),
            q = new DOMPoint(p.x, p.y).matrixTransform(svg.getScreenCTM())
          gaps.push({
            edge: e.id,
            side,
            node: doc.nodes.find((n) => n.id === id).kind,
            export: true,
            gap: strokeDistance(exported, q),
          })
        }
      }
    }
    return gaps
  }
  for (const [index, doc] of fixtures.entries())
    await sandbox(doc, async ({ engine, canvas, holder, errors }) => {
      const all = []
      for (const zoom of [0.5, 1, 2]) {
        canvas.graph.zoomTo(zoom)
        canvas.graph.translate(23, 41)
        await tick()
        const gaps = endpointGaps(canvas, engine.getSnapshot().document)
        all.push(...gaps)
        assert(
          gaps.every((g) => g.gap < 0.7),
          `${index + 1}. ${doc.title}: endpoints touch visible strokes at ${zoom * 100}% ${JSON.stringify(gaps.filter((g) => g.gap >= 0.7).slice(0, 2))}`,
        )
      }
      const portGaps = []
      for (const n of doc.nodes)
        for (const p of holder.querySelectorAll(`[data-cell-id="${n.id}"] .connection-port`)) {
          const r = p.getBoundingClientRect()
          portGaps.push({
            kind: n.kind,
            port: p.getAttribute('port'),
            gap: strokeDistance(canvas.graph.findViewByCell(n.id).container, {
              x: r.x + r.width / 2,
              y: r.y + r.height / 2,
            }),
          })
        }
      assert(
        portGaps.every(({ gap }) => gap < 0.7),
        `${index + 1}. ${doc.title}: connection ports are on visible ink ${JSON.stringify(portGaps.filter(({ gap }) => gap >= 0.7).slice(0, 4))}`,
      )
      const result = renderSvg(doc, canvas.edgePaths()),
        mount = document.createElement('div')
      mount.innerHTML = result.svg
      host.append(mount)
      const svg = mount.querySelector('svg'),
        exportGaps = endpointGaps(canvas, doc, svg).filter((g) => g.export)
      assert(
        exportGaps.every((g) => g.gap < 0.7),
        `${index + 1}. ${doc.title}: formal SVG endpoints match exported shapes ${JSON.stringify(exportGaps.filter((g) => g.gap >= 0.7).slice(0, 2))}`,
      )
      if (doc === campusActivity) guardsInsideLanes(doc, canvas, svg)
      mount.remove()
      assert(errors.length === 0, `${index + 1}. ${doc.title}: rendering has no errors`)
      measurements.push({
        title: doc.title,
        type: doc.diagramType,
        edges: doc.edges.length,
        maxCanvasGap: Math.max(...all.map((g) => g.gap)),
        maxExportGap: Math.max(...exportGaps.map((g) => g.gap)),
      })
    })
  // Deliberately use diagonal envelope corners, and enlarged actors/circles.
  for (const [type, kind] of [
    ['usecase', 'actor'],
    ['activity', 'action'],
    ['state', 'state'],
    ['activity', 'initial'],
    ['class', 'class'],
  ]) {
    const doc = model.emptyDiagram(type),
      a = model.makeNode(kind, { x: 100, y: 100 }),
      b = model.makeNode(type === 'usecase' ? 'usecase' : type === 'activity' ? 'action' : kind, {
        x: 550,
        y: 350,
      })
    doc.nodes.push(a, b)
    const e = model.makeEdge(
      a.id,
      b.id,
      type === 'usecase'
        ? 'association'
        : type === 'activity'
          ? 'controlFlow'
          : type === 'state'
            ? 'transition'
            : 'association',
    )
    e.sourceAnchor = geometry.projectAttachment(a, { x: a.width, y: a.height })
    e.targetAnchor = geometry.projectAttachment(b, { x: 0, y: 0 })
    e.routing = 'manual'
    e.vertices = [{ x: 450, y: 90 }]
    doc.edges.push(e)
    await sandbox(doc, async ({ canvas, engine, holder }) => {
      const original = model.clone(engine.getSnapshot().document),
        cell = canvas.graph.getCellById(a.id)
      holder.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
      cell.resize(a.width + 140, a.height + 80, { ui: true })
      await tick()
      const previewGap = strokeDistance(
        canvas.graph.findViewByCell(a.id).container,
        canvas.graph.localToClient(canvas.graph.findViewByCell(e.id).sourcePoint),
      )
      assert(previewGap < 0.7, `${kind}: endpoint follows visible geometry during live resize`)
      window.dispatchEvent(new PointerEvent('pointerup'))
      await tick()
      assert(
        endpointGaps(canvas, engine.getSnapshot().document).every((g) => g.gap < 0.7),
        `${kind}: fixed diagonal attachments remain on the shape after resize`,
      )
      assert(
        JSON.stringify(engine.getSnapshot().document.edges[0]) === JSON.stringify(original.edges[0]),
        `${kind}: visual repair preserves stored anchor and manual vertices`,
      )
      engine.undo()
      await tick()
      assert(
        endpointGaps(canvas, engine.getSnapshot().document).every((g) => g.gap < 0.7),
        `${kind}: undo restores attached endpoints`,
      )
      engine.setSelection([a.id])
      engine.moveSelection(30, 20)
      await tick()
      assert(
        endpointGaps(canvas, engine.getSnapshot().document).every((g) => g.gap < 0.7),
        `${kind}: moving a connected node keeps endpoints attached`,
      )
    })
  }
  for (const type of ['usecase', 'class', 'activity', 'state']) {
    const doc = type === 'usecase' ? campusSample() : umlSample(type)
    await sandbox(doc, async ({ canvas, engine }) => {
      const e = doc.edges[0]
      canvas.setRouting(e.id, 'orthogonal')
      await tick()
      assert(
        endpointGaps(canvas, engine.getSnapshot().document).every((g) => g.gap < 0.7),
        `${type}: orthogonal routing stays attached to visible shapes`,
      )
      const old = canvas.edgePaths()[e.id]
      canvas.setRouting(e.id, 'manual')
      await tick()
      assert(
        canvas.edgePaths()[e.id] === old,
        `${type}: switching orthogonal to manual preserves the exact visible route`,
      )
    })
  }
  await sandbox(umlSample('sequence'), async ({ canvas, engine, holder }) => {
    const d = engine.getSnapshot().document,
      n = d.nodes.find((n) => n.kind === 'lifeline'),
      cell = canvas.graph.getCellById(n.id)
    holder.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    cell.translate(50, 10, { ui: true })
    await tick()
    assert(
      endpointGaps(canvas, d).every((g) => g.gap < 0.7),
      'sequence: message endpoints follow actual lifelines during a live drag',
    )
    window.dispatchEvent(new PointerEvent('pointercancel'))
    await tick()
    assert(
      endpointGaps(canvas, engine.getSnapshot().document).every((g) => g.gap < 0.7) &&
        !engine.getSnapshot().canUndo,
      'sequence: cancelling a live node drag restores all attached messages without history',
    )
  })
  await sandbox(campusSample(), async ({ canvas, engine, holder }) => {
    const doc = engine.getSnapshot().document,
      actor = doc.nodes[1],
      view = canvas.graph.findViewByCell(actor.id)
    for (const side of contours.connectionPortIds(actor.kind)) {
      const port = holder.querySelector(`[data-cell-id="${actor.id}"] [port="${side}"]`),
        edge = canvas.graph.createEdge({}),
        t = view.getEdgeTerminal(port, 999, 999, edge, 'source')
      assert(
        connections.asAnchor(t).x === contours.portAnchor(actor, side).x &&
          connections.asAnchor(t).y === contours.portAnchor(actor, side).y,
        `actor ${side}: new connection keeps logical port identity while touching the glyph`,
      )
    }
    const edge = doc.edges[0],
      other = doc.nodes[2],
      otherView = canvas.graph.findViewByCell(other.id),
      terminal = otherView.getEdgeTerminal(
        otherView.container,
        other.x + other.width,
        other.y + other.height / 2,
        canvas.graph.getCellById(edge.id),
        'source',
      )
    engine.updateEdge(edge.id, { source: other.id, sourceAnchor: connections.asAnchor(terminal) })
    await tick()
    assert(
      endpointGaps(canvas, engine.getSnapshot().document).every((g) => g.gap < 0.7),
      'reconnecting to another actor attaches to the new visible glyph',
    )
    engine.undo()
    assert(
      engine.getSnapshot().document.edges[0].source === actor.id,
      'reconnect undo restores the original relationship identity',
    )
  })
  // Preserve representative formal exports for reviewing all five types and swimlanes.
  const captureDocs = [
    compileSpec(generationCases[0].spec).document,
    umlSample('class'),
    umlSample('activity'),
    umlSample('state'),
    umlSample('sequence'),
    swimlaneSample(),
    ...coursework.map(({ document }) => document),
  ]
  for (const [index, doc] of captureDocs.entries())
    await sandbox(doc, async ({ canvas }) => {
      const name = [
          'usecase',
          'class',
          'activity',
          'state',
          'sequence',
          'swimlane',
          ...coursework.map((c) => c.key),
        ][index],
        svg = renderSvg(doc, canvas.edgePaths()),
        originalClick = HTMLAnchorElement.prototype.click,
        captures = []
      try {
        HTMLAnchorElement.prototype.click = function () {
          if (this.download) captures.push(fetch(this.href).then((r) => r.blob()))
          else originalClick.call(this)
        }
        await exportPng(doc, canvas.edgePaths(), { scale: 2, transparent: false })
        const blob = await captures[0],
          bitmap = await createImageBitmap(blob)
        assert(
          bitmap.width === svg.width * 2 && bitmap.height === svg.height * 2,
          `${name}: formal 2x PNG rasterizes with correct dimensions`,
        )
        bitmap.close()
        const base64 = await new Promise((resolve) => {
          const r = new FileReader()
          r.onload = () => resolve(String(r.result).split(',')[1])
          r.readAsDataURL(blob)
        })
        fixture('cf-' + name + '-png', base64)
      } finally {
        HTMLAnchorElement.prototype.click = originalClick
      }
      fixture('cf-' + name + '-svg', svg.svg)
      fixture('cf-' + name + '-source', JSON.stringify(doc, null, 2))
      const figure = document.createElement('figure'),
        caption = document.createElement('figcaption'),
        image = document.createElement('img')
      caption.textContent = doc.title
      image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.svg)
      figure.append(caption, image)
      document.querySelector('#gallery').append(figure)
    })
  host.remove()
  return {
    passed,
    measurements,
    roomInterference,
    toleranceLogicalUnits: 0.7,
    method:
      'Independent distances to samples of actual visible SVG strokes; excludes hit rectangles, text and port circles. Canvas and exported SVG audited separately.',
    limits: [
      'synthetic resize/reconnect cases; representative native mouse checked separately',
      'does not assert global crossing-free routing or semantic business correctness',
    ],
  }
}
