import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'vite'
import { assignments } from './fixtures/ai-student-assignments.mjs'
import { editPlans } from './fixtures/ai-student-edits.mjs'

const [phase, stage = 'all', ...requested] = process.argv.slice(2)
if (!/^[a-z0-9-]+$/.test(phase ?? '') || !['draft', 'edit', 'all'].includes(stage))
  throw Error('用法：node tests/ai-student-audit.mjs <记录名> [draft|edit|all] [hotel-activity …]')
const output = `work/qa/ai-student-${phase}`
await mkdir(output, { recursive: true })
const port = Number(process.env.AIDRAW_AUDIT_PORT ?? 5196)
const server = await createServer({
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { host: '127.0.0.1', port, strictPort: true, hmr: false },
})
try {
  await server.listen()
  const load = (path) => server.ssrLoadModule(`/src/${path}.ts`)
  const [drafts, edits, editor, routes, check, exporter, imports] = await Promise.all(
    [
      'generation/ai-draft',
      'generation/ai-local-edit',
      'core/editor',
      'generation/ai-route-checks',
      'core/checks',
      'export/export',
      'persistence/import',
    ].map(load),
  )
  const metrics = (doc) => ({
    ...routes.measureAiRoutes(doc),
    through: doc.edges.filter((e) => e.messageY === undefined && check.crossesNode(doc, e)).length,
    issues: check
      .inspectDrawing(doc)
      .filter((i) => i.code !== 'drawing.basic' && !i.message.includes('连线可能经过'))
      .map((i) => i.message),
  })
  const pretty = (path, value) => writeFile(`${output}/${path}.json`, JSON.stringify(value, null, 2) + '\n')
  const get = async (path) => JSON.parse(await readFile(`${output}/${path}.json`, 'utf8'))
  const call = async (prompt, history, attachments, current) => {
    const start = performance.now()
    const res = await fetch(`http://127.0.0.1:${port}/api/diagrams/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'chat', prompt, history, attachments, current }),
      signal: AbortSignal.timeout(56000),
    })
    return {
      status: res.status,
      ms: Math.round(performance.now() - start),
      attempts: JSON.parse(res.headers.get('x-aidraw-ai-attempts') ?? '[]'),
      answer: await res.json(),
    }
  }
  const exportFile = async (name, doc) => {
    const project = { projectVersion: 1, diagrams: [doc] }
    imports.decodeProject(JSON.parse(JSON.stringify(project)))
    await Promise.all([
      pretty(`${name}.aidraw-project`, project),
      writeFile(`${output}/${name}.svg`, exporter.renderSvg(doc).svg),
    ])
  }
  const run = async (key, assignment, kind, prompt) => {
    const files = [{ type: 'text', name: assignment.file, text: assignment.text }]
    let data
    if (stage !== 'edit') {
      const approvedScope = process.env.AIDRAW_AUDIT_CLARIFY === '1' ? assignment.clarify?.[kind] : undefined
      let result =
        approvedScope && process.env.AIDRAW_AUDIT_SCOPE_ONLY === '1'
          ? await call(`${prompt}。${approvedScope}`, [], files)
          : await call(prompt, [], files)
      data = { key, prompt, result }
      if (approvedScope) data.scopeFollowUp = approvedScope
      if (
        result.answer.action !== 'generate' &&
        approvedScope &&
        process.env.AIDRAW_AUDIT_SCOPE_ONLY !== '1'
      ) {
        result = await call(`${prompt}。${data.scopeFollowUp}`, [], files)
        data.followUp = result
      }
      if (result.answer.action === 'generate' && result.answer.diagramType === kind) {
        const { document, warnings } = drafts.compileAiDraft(kind, result.answer.spec)
        data.first = { document, warnings, metrics: metrics(document) }
        await exportFile(`${key}-first`, document)
      }
      await pretty(`${key}-draft`, data)
      console.log(
        JSON.stringify({
          key,
          stage: 'draft',
          ms: result.ms,
          action: result.answer.action,
          message: result.answer.message ?? result.answer.error,
          metrics: data.first?.metrics,
        }),
      )
    } else data = await get(`${key}-draft`)
    if (stage === 'draft' || !data.first) return
    const engine = new editor.EditorEngine(data.first.document)
    const history = [
      { role: 'user', text: prompt },
      { role: 'assistant', text: '已生成图纸预览。' },
      { role: 'assistant', text: '已保存为新图。' },
    ]
    const records = []
    for (const plan of editPlans[key]) {
      const before = engine.getSnapshot().document
      let planned
      try {
        planned = plan(before, routes.measureAiRoutes)
      } catch (error) {
        const row = { skipped: error.message }
        records.push(row)
        console.log(JSON.stringify({ key, stage: 'edit', ...row }))
        await pretty(`${key}-edits`, records)
        continue
      }
      const { request, select, verify } = planned
      const result = await call(request, history.slice(-10), files, {
        kind,
        title: before.title,
        canvas: { document: before, selected: select ?? [] },
      })
      const row = { request, select, ...result }
      if (result.answer.action === 'edit') {
        try {
          const candidate = edits.buildLocalEdit(before, result.answer.operations)
          Object.assign(row, {
            changes: candidate.changes,
            warnings: candidate.warnings,
            correct: verify(before, candidate.document),
            metrics: metrics(candidate.document),
          })
          if (row.correct && candidate.changes.length) edits.applyLocalEdit(engine, before, candidate)
        } catch (error) {
          row.error = error.message
        }
      }
      records.push(row)
      history.push(
        { role: 'user', text: request },
        {
          role: 'assistant',
          text: row.correct
            ? '已应用修改。'
            : (row.answer.message ?? row.answer.error ?? '预览需要更正。').slice(0, 1200),
        },
      )
      console.log(
        JSON.stringify({
          key,
          stage: 'edit',
          request,
          ms: result.ms,
          action: row.answer.action,
          correct: row.correct,
          message: row.answer.message ?? row.answer.error ?? row.error,
          changes: row.changes,
        }),
      )
      await pretty(`${key}-edits`, records)
    }
    await exportFile(`${key}-final`, engine.getSnapshot().document)
    await pretty(`${key}-summary`, {
      metrics: metrics(engine.getSnapshot().document),
      applied: records.filter((r) => r.correct && r.changes?.length).length,
      total: records.length,
    })
  }
  const entries = Object.entries(assignments).flatMap(([id, assignment]) =>
    Object.entries(assignment.drawings).map(([kind, prompt]) => [id + '-' + kind, assignment, kind, prompt]),
  )
  for (const entry of entries) if (!requested.length || requested.includes(entry[0])) await run(...entry)
} finally {
  await server.close()
}
