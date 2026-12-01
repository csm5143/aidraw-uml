import { CanvasAdapter } from '../src/canvas/adapter'
import { EditorEngine } from '../src/core/editor'
import { pathPoints, presetAnchor } from '../src/core/geometry'
import { emptyDiagram, newId } from '../src/core/model'
import { inspectUml } from '../src/core/uml-checks'
import { exportPng, renderSvg } from '../src/export/export'
import { compileActivity } from '../src/generation/activity-compile'
import { parseActivityPaste } from '../src/generation/activity-paste'
import { validateActivityDraft } from '../src/generation/activity-spec'
import { compileSpec } from '../src/generation/compile'
import { crossesNode } from '../src/generation/routing'
import { decodeProject } from '../src/persistence/import'
import { LibraryRepository, MemoryLibraryStore } from '../src/persistence/library'
import { equipment } from './fixtures/coursework-equipment'
import { room } from './fixtures/coursework-room'

const params = new URLSearchParams(location.search)
const baseline = params.has('baseline')
const assert = (condition, message) => {
  if (!condition) throw Error(message)
}
const add = (engine, kind, label, x, y, details = {}) => {
  engine.addNode(kind, { x, y })
  const id = engine.getSnapshot().selection[0]
  engine.updateNode(id, { label, ...details })
  return id
}
const clock = () => performance.now()
const elapsed = (since) => Math.round((clock() - since) * 10) / 10

function build(fixture) {
  const stats = {}
  const start = clock()
  const actors = fixture.actors.map((name, i) => ({ id: 'a' + i, name }))
  const usecases = fixture.usecases.map(([name], i) => ({ id: 'u' + i, name }))
  const useCase = compileSpec({
    specVersion: 1,
    title: fixture.title + ' · 用例图',
    actors,
    usecases,
    relations: fixture.usecases.flatMap(([, roles], i) =>
      roles.map((person) => ({ kind: 'association', source: actors[person].id, target: usecases[i].id })),
    ),
    assumptions: [],
  })
  const pasted = parseActivityPaste(fixture.activity, fixture.title + ' · 活动图')
  assert(pasted.imported?.notes.length === 0, JSON.stringify(pasted))
  const activitySpec = validateActivityDraft(pasted.imported.draft)
  assert(activitySpec.spec, JSON.stringify(activitySpec))
  const activity = compileActivity(activitySpec.spec)
  stats.compileMs = elapsed(start)
  stats.layoutWarnings = { usecase: useCase.warnings, activity: activity.warnings }
  stats.useCaseRouteEdits = 0
  if (fixture === room && !baseline) {
    const engine = new EditorEngine(useCase.document)
    const detours = [
      ['同行预约人', '刷卡签到', 210, 111, 'top'],
      ['主预约人', '释放研讨室', 226, 316, 'bottom'],
      ['主预约人', '刷卡签到', 218, 208, 'bottom'],
    ]
    for (const [actor, usecase, x, y, side] of detours) {
      const d = engine.getSnapshot().document
      const a = d.nodes.find((n) => n.label === actor)
      const b = d.nodes.find((n) => n.label === usecase)
      const edge = d.edges.find((e) => e.source === a.id && e.target === b.id)
      const targetAnchor = presetAnchor(side)
      const [start, end] = pathPoints(d, a.id, b.id, edge.sourceAnchor, targetAnchor, [])
      engine.updateEdge(edge.id, {
        targetAnchor,
        routing: 'manual',
        vertices: [
          { x, y: start.y },
          { x, y },
          { x: end.x, y },
        ],
      })
    }
    useCase.document = engine.getSnapshot().document
    stats.useCaseRouteEdits = useCase.document.revision
    const remaining = useCase.document.edges
      .filter((edge) => crossesNode(useCase.document, edge))
      .map((edge) =>
        [edge.source, edge.target].map((id) => useCase.document.nodes.find((n) => n.id === id).label),
      )
    assert(!remaining.length, '预约用例图仍存在穿图 ' + JSON.stringify(remaining))
  }

  const classEngine = new EditorEngine({ ...emptyDiagram('class'), title: fixture.title + ' · 类图' })
  const classIds = fixture.classifiers.map(([name, x, y]) =>
    add(classEngine, 'class', name, x, y, { width: 290 }),
  )
  for (const [a, b, sourceMultiplicity, targetMultiplicity] of fixture.links)
    classEngine.connect(classIds[a], classIds[b], 'association', { sourceMultiplicity, targetMultiplicity })
  const beforeMembers = classEngine.getSnapshot().document.revision
  const memberTime = clock()
  for (const [index, [, , , lines]] of fixture.classifiers.entries()) {
    const id = classIds[index]
    if (!baseline) {
      classEngine.appendClassMembers(id, lines.join('\n'))
      continue
    }
    for (const line of lines) {
      const classifier = classEngine.getSnapshot().document.nodes.find((n) => n.id === id).classifier
      const [, visibility, name, parameters, type] = /^([+\-#~]) ([^(:]+?)(?:\((.*)\))?: (.+)$/.exec(line)
      const key = parameters === undefined ? 'attributes' : 'operations'
      const row = newId()
      const defaults = {
        id: row,
        name: key === 'attributes' ? 'attribute' : 'operation',
        type: key === 'attributes' ? 'String' : 'void',
        visibility: key === 'attributes' ? '-' : '+',
        ...(parameters === undefined ? {} : { parameters: '' }),
      }
      const patch = (values) => classEngine.updateNode(id, { classifier: { ...classifier, [key]: values } })
      patch([...classifier[key], defaults])
      patch([...classifier[key], { ...defaults, name }])
      patch([...classifier[key], { ...defaults, name, type }])
      if (parameters !== undefined || visibility !== defaults.visibility)
        patch([
          ...classifier[key],
          { ...defaults, name, type, ...(parameters === undefined ? {} : { parameters }), visibility },
        ])
    }
  }
  const klass = classEngine.getSnapshot().document
  stats.classMembers = {
    rows: fixture.classifiers.reduce((sum, [, , , rows]) => sum + rows.length, 0),
    changes: klass.revision - beforeMembers,
    processingMs: elapsed(memberTime),
  }

  const sequenceEngine = new EditorEngine({ ...emptyDiagram('sequence'), title: fixture.title + ' · 时序图' })
  const seqIds = fixture.lifelines.map((label, i) =>
    add(sequenceEngine, 'lifeline', label, 64 + i * 260, 48, { height: 780 }),
  )
  const connect = ([a, b, kind, label], after) => {
    const last = sequenceEngine.getSnapshot().document.edges.at(-1)
    const legacyRow = baseline ? { messageY: (last?.messageY ?? 92) + 48 } : {}
    sequenceEngine.connect(seqIds[a], seqIds[b], kind, { label, ...legacyRow }, after)
    return sequenceEngine.getSnapshot().selection[0]
  }
  const messages = fixture.messages
    .filter((_, i) => i !== fixture.insertIndex)
    .map((message) => connect(message))
  const beforeInsert = sequenceEngine.getSnapshot().document.revision
  const messageTime = clock()
  const inserted = connect(
    fixture.messages[fixture.insertIndex],
    baseline ? undefined : messages[fixture.insertIndex - 1],
  )
  if (baseline)
    for (let i = messages.length; i > fixture.insertIndex; i--) sequenceEngine.shiftMessage(inserted, -1)
  stats.sequenceInsert = {
    changes: sequenceEngine.getSnapshot().document.revision - beforeInsert,
    processingMs: elapsed(messageTime),
  }
  const ordered = sequenceEngine.getSnapshot().document.edges.toSorted((a, b) => a.messageY - b.messageY)
  assert(
    ordered.every((e, i) => e.label === fixture.messages[i][3]),
    '消息顺序错误',
  )
  const { first, second, guard, elseGuard } = fixture.fragment
  const y = ordered[first].messageY - 42
  add(sequenceEngine, 'fragment', '', 43, y, {
    width: 174 + (seqIds.length - 1) * 260,
    height: ordered.at(-1).messageY - y + 38,
    fragment: { operator: 'alt', guard, elseGuard, divider: ordered[second].messageY - y - 23 },
  })
  const sequence = sequenceEngine.getSnapshot().document
  const docs = [useCase.document, activity.document, klass, sequence]
  stats.umlWarnings = Object.fromEntries(docs.map((d) => [d.diagramType, inspectUml(d)]))
  if (!baseline) {
    assert(stats.classMembers.changes === fixture.classifiers.length, '每个类应只提交一次')
    assert(stats.sequenceInsert.changes === 1, '插入消息应一次完成')
    assert(
      !stats.umlWarnings.sequence.some((issue) => issue.code === 'sequence.message-spacing'),
      '时序消息间距不足',
    )
  }
  return { stats, docs }
}

async function run() {
  const aiAudit = params.get('ai')
  const studentAudit = params.get('student') === '1'
  let project, stats
  if (studentAudit || (aiAudit && /^[a-z0-9-]+$/.test(aiAudit))) {
    const source = studentAudit ? 'ai-student-review/reviewed' : `ai-equipment-coursework/${aiAudit}`
    const response = await fetch(`/work/qa/${source}.aidraw-project.json`)
    if (!response.ok) throw Error('找不到通过校验的 AI 课设源文件')
    project = await response.json()
    stats = { actualAiExport: true, textOverlaps: {} }
  } else {
    const built = build(params.get('case') === 'room' ? room : equipment)
    project = { projectVersion: 1, diagrams: built.docs }
    stats = built.stats
  }
  const reopened = decodeProject(JSON.parse(JSON.stringify(project)))
  const repo = new LibraryRepository(new MemoryLibraryStore())
  await repo.initialize()
  const stored = await repo.importProject(project)
  assert(
    reopened.length === (aiAudit && !studentAudit ? 5 : 4) && stored.length === reopened.length,
    '整套源图回读失败',
  )
  const output = document.createElement('script')
  output.type = 'application/json'
  output.id = 'project'
  output.textContent = JSON.stringify(project)
  document.body.append(output)
  const port = document.createElement('div')
  Object.assign(port.style, { position: 'fixed', left: '-15000px', width: '1200px', height: '900px' })
  document.body.append(port)
  const started = clock()
  try {
    for (const doc of reopened) {
      const adapter = new CanvasAdapter(
        port,
        new EditorEngine(doc),
        (msg) => {
          throw Error(msg)
        },
        () => {},
        () => {},
      )
      try {
        await new Promise((r) => requestAnimationFrame(r))
        const paths = adapter.edgePaths()
        assert(Object.keys(paths).length === doc.edges.length, doc.title + ' 画布缺少边')
        const { svg } = renderSvg(doc, paths)
        assert(
          !new DOMParser().parseFromString(svg, 'image/svg+xml').querySelector('parsererror'),
          doc.title + ' SVG 格式错误',
        )
        const resultKey = studentAudit ? doc.id : doc.diagramType
        if (aiAudit || studentAudit) {
          const parsed = new DOMParser().parseFromString(svg, 'image/svg+xml')
          const drawing = document.importNode(parsed.documentElement, true)
          drawing.style.position = 'fixed'
          drawing.style.left = '-30000px'
          document.body.append(drawing)
          try {
            const labels = [...drawing.querySelectorAll('text')].filter((element) =>
              element.textContent.trim(),
            )
            const boxes = labels.map((element) => ({
              label: element.textContent,
              box: element.getBoundingClientRect(),
            }))
            stats.textOverlaps[resultKey] = boxes.flatMap(({ label, box }, i) =>
              boxes
                .slice(i + 1)
                .filter(
                  ({ box: b }) =>
                    Math.min(box.right, b.right) - Math.max(box.left, b.left) > 1 &&
                    Math.min(box.bottom, b.bottom) - Math.max(box.top, b.top) > 1,
                )
                .map((other) => [label, other.label]),
            )
          } finally {
            drawing.remove()
          }
        }
        const click = HTMLAnchorElement.prototype.click
        let raster
        try {
          HTMLAnchorElement.prototype.click = function () {
            if (this.download) raster = fetch(this.href).then((response) => response.blob())
            else click.call(this)
          }
          await exportPng(doc, paths, { scale: 2 })
        } finally {
          HTMLAnchorElement.prototype.click = click
        }
        const png = await raster
        assert(png.size > 1000, doc.title + ' PNG 为空')
        const pngUrl = await new Promise((resolve, reject) => {
          const reader = new FileReader()
          reader.onerror = () => reject(reader.error)
          reader.onload = () => resolve(reader.result)
          reader.readAsDataURL(png)
        })
        const image = document.createElement('img')
        image.style = 'display: block; max-width: 760px; max-height: 900px; object-fit: contain'
        image.id = resultKey + '-png'
        image.src = pngUrl
        image.alt = doc.title
        document.querySelector('#gallery').append(image)
        const svgData = document.createElement('script')
        svgData.type = 'application/xml'
        svgData.id = resultKey + '-svg'
        svgData.textContent = svg
        document.body.append(svgData)
      } finally {
        adapter.destroy()
      }
    }
  } finally {
    port.remove()
  }
  return {
    ...stats,
    exportMs: elapsed(started),
    counts: reopened.map((d) => [d.diagramType, d.nodes.length, d.edges.length]),
    ...(studentAudit && {
      diagrams: reopened.map(({ id, title, diagramType }) => ({ id, title, diagramType })),
    }),
  }
}

try {
  document.querySelector('#result').textContent = JSON.stringify(
    { status: 'passed', ...(await run()) },
    null,
    2,
  )
} catch (error) {
  document.querySelector('#result').textContent = JSON.stringify(
    { status: 'failed', error: error.stack },
    null,
    2,
  )
}
