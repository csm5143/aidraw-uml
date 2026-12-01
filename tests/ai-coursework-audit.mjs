import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'vite'
import { equipmentIssues } from './fixtures/ai-equipment-rubric.mjs'

const brief = `课设题目《实验室设备借还》。系统有借用人、指导教师、设备管理员、责任认定小组四类校内角色。借用人提交借用申请，指导教师审批，拒绝则通知借用人并结束。审批通过后，设备管理员现场核验并登记借出。使用期间发现损坏或丢失可直接报告，借用人提交书面说明，责任认定小组认定责任，登记结论后结束。正常使用后，借用人提交归还，设备管理员判断是否逾期，逾期先登记，按期和逾期都必须验收设备与配件。验收正常办理入库并销账，异常则并入报告和责任认定流程。系统内只登记业务，不包含收费、赔偿或采购。
类模型包含借用人、指导教师、借用申请、借还登记、设备、归还验收、异常报告。每份申请对应一位借用人和一位指导教师，两人各自可对应零到多份申请。一份申请最多生成一份借还登记，每份登记对应一台设备，设备可有零到多次历史登记。每份登记最多有一次归还验收，可有多份异常报告。归还验收和异常报告须能通过借还登记追溯。`
const focus = {
  usecase:
    '画用例图。展示四个角色和各自直接参与的目标，尤其要分清借用人的报告和责任认定小组的认定。线上系统的边界不要包含角色，时间顺序用其他图表达。',
  activity:
    '画带泳道的活动图。四个泳道依次是借用人、指导教师、设备管理员、责任认定小组。完整覆盖拒绝、使用中异常、正常归还、逾期、验收异常。正常归还只在验收通过后销账。',
  class:
    '画领域类图，以题面列出的七个类为准，填写必要的属性、操作及两端多重性，用关联表达登记、验收和报告的追溯。',
  state:
    '画一份借用申请及其借还业务的生命周期状态图。至少区分待审批、已拒绝、待借出、借用中、待验收、待责任认定、已销账、已认定。逾期是待验收过程的登记动作，不单独作为状态。使用中发现异常或验收异常均进入待责任认定，验收通过才能进入已销账。',
  sequence:
    '画审批已通过后的一次归还时序图，只有借用人、借还系统、设备管理员、责任认定小组四条生命线。先提交归还，由系统请管理员验收并接收结果。用一个 alt 表达验收正常时管理员办理入库销账、系统确认归还，或者验收异常时系统请求借用人提供说明、借用人提交说明、系统移交小组、小组返回结论、系统通知借用人。',
}

const [phase, ...kinds] = process.argv.slice(2)
if (!/^[a-z0-9-]+$/.test(phase ?? '') || kinds.some((kind) => !Object.hasOwn(focus, kind)))
  throw Error('用法：node tests/ai-coursework-audit.mjs <阶段名或 replay-阶段名> [图种]')
const output = 'work/qa/ai-equipment-coursework'
const replay = phase.startsWith('replay-') && phase.slice(7)
const followUp = phase.startsWith('verify-') && phase.slice(7)
const feedback = {
  usecase: '如无明确复用要求，只画角色与业务用例的无箭头关联。',
  activity:
    '明确拆开“验收设备与配件”和“验收是否通过？”两步，前者是动作、后者是分支。使用中异常和验收异常都先报告并提交书面说明，再进入认定。',
  class:
    '只允许七个类：借用人、指导教师、借用申请、借还登记、设备、归还验收、异常报告。设备管理员和责任认定小组只是本题的角色，不建类。借用申请一端是 1，借还登记一端是 0..1；借还登记一端是 0..*，设备一端是 1。提供必要属性即可。',
  state:
    '待验收在逾期条件下执行登记逾期并仍处于待验收；拒绝、销账和完成认定各接一个结束圆点。所有业务状态都填 name。',
  sequence: '异常分支保留借用人提交说明和小组回传结论，消息按给定参与者的方向。',
}
await mkdir(output, { recursive: true })
const server = await createServer({
  server: { host: '127.0.0.1', port: 5195, strictPort: true, hmr: false },
  ...(replay && { configFile: false }),
})
try {
  if (!replay) await server.listen()
  const [compiler, routes, checks, uml, model, renderer, migrations, swimlanes, imports] = await Promise.all(
    [
      '/src/generation/ai-draft.ts',
      '/src/generation/ai-route-checks.ts',
      '/src/core/checks.ts',
      '/src/core/uml-checks.ts',
      '/src/core/model.ts',
      '/src/export/export.ts',
      '/src/core/migrations.ts',
      '/src/core/swimlanes.ts',
      '/src/persistence/import.ts',
    ].map((path) => server.ssrLoadModule(path)),
  )
  const results = []
  const documents = []
  for (const kind of kinds.length ? kinds : Object.keys(focus)) {
    const prompt = `${focus[kind]}\n\n${brief}${followUp ? '\n补充验收条件：' + feedback[kind] : ''}`
    const row = { kind }
    try {
      let spec
      if (replay) spec = JSON.parse(await readFile(`${output}/${replay}-${kind}.spec.json`, 'utf8'))
      else {
        const start = performance.now()
        const document = model.emptyDiagram('free')
        const response = await fetch('http://127.0.0.1:5195/api/diagrams/generate', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            mode: 'chat',
            prompt,
            history: [],
            attachments: [],
            current: { kind: 'free', title: document.title, canvas: { document, selected: [] } },
          }),
          signal: AbortSignal.timeout(60000),
        })
        const payload = await response.json()
        Object.assign(row, {
          status: response.status,
          requestMs: Math.round(performance.now() - start),
          attempts: JSON.parse(response.headers.get('x-aidraw-ai-attempts') ?? '[]'),
        })
        if (payload.action !== 'generate' || payload.diagramType !== kind)
          throw Error(payload.error ?? payload.message ?? '图种或响应动作不匹配')
        spec = payload.spec
      }
      const start = performance.now()
      const candidate = compiler.compileAiDraft(kind, spec)
      row.compileMs = Math.round(performance.now() - start)
      const saved = JSON.stringify(candidate.document, null, 2)
      const doc = migrations.decodeDocument(JSON.parse(saved))
      const { svg, width, height } = renderer.renderSvg(doc)
      const boxes = doc.nodes
        .filter((n) => !swimlanes.isContainer(n) && n.kind !== 'fragment')
        .map((n) => ({
          ...n,
          ...model.worldPosition(n, doc.nodes),
          height: n.kind === 'lifeline' ? 60 : n.height,
        }))
      const overlaps = boxes.flatMap((a, i) =>
        boxes
          .slice(i + 1)
          .filter(
            (b) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y,
          )
          .map((b) => [a.label, b.label]),
      )
      Object.assign(row, {
        width,
        height,
        nodes: doc.nodes.length,
        edges: doc.edges.length,
        ...routes.measureAiRoutes(doc),
        nodeOverlaps: overlaps,
        throughNodes: doc.edges.filter((e) => e.messageY === undefined && checks.crossesNode(doc, e)).length,
        umlIssues: uml.inspectUml(doc).map((i) => i.message),
        businessIssues: equipmentIssues(kind, spec),
        warnings: candidate.warnings,
      })
      await Promise.all([
        writeFile(`${output}/${phase}-${kind}.spec.json`, JSON.stringify(spec, null, 2) + '\n'),
        writeFile(`${output}/${phase}-${kind}.aidraw.json`, saved + '\n'),
        writeFile(`${output}/${phase}-${kind}.svg`, svg),
      ])
      documents.push(doc)
    } catch (error) {
      row.error = error.message
    }
    results.push(row)
    console.log(JSON.stringify(row))
    await writeFile(`${output}/${phase}.json`, JSON.stringify(results, null, 2) + '\n')
  }
  const passed = results.every(
    (row) =>
      !row.error &&
      !row.crossings &&
      !row.overlap &&
      !row.throughNodes &&
      !row.nodeOverlaps?.length &&
      !row.umlIssues?.length &&
      !row.businessIssues?.length,
  )
  if (passed && documents.length === Object.keys(focus).length) {
    const project = { projectVersion: 1, diagrams: documents }
    imports.decodeProject(project)
    await writeFile(`${output}/${phase}.aidraw-project.json`, JSON.stringify(project, null, 2) + '\n')
  }
  if (results.some((row) => row.error) || (followUp && !passed)) process.exitCode = 1
} finally {
  await server.close()
}
