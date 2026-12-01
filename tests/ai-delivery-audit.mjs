import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { createServer, loadEnv } from 'vite'

// Approval scenario adapted from the existing lab-equipment exercise.
// The 48-hour threshold and the new automatic-return policy are test rules.
const source = {
  type: 'text',
  name: '实验室设备借用审批课设.txt',
  text: `实验室设备借用审批。交付借用审批活动图、借用申请状态图、借用数据类图各一张。
借用人提交申请后，申请进入待审批。教师可批准，或因资料不全将申请退回借用人，申请进入待修改。借用人补充资料后可重新提交。
申请提交满48小时仍未审批时，系统将申请转为待人工处理，设备管理员核对后退回给借用人，申请进入待修改。批准后结束审批流程。
活动图表达上述审批、退回、重提及超时处置。状态图表达待审批、待人工处理、待修改和已批准及其转移，标明48小时阈值。类图只表达借用人、借用申请、设备和审批记录的数据关系及多重性，不需要列举审批状态值和流程条件。`,
}
const deliverPrompt = '对照原课设材料，检查整套图是否遗漏关键业务规则。'
const rule = '把审批超时改成自动退回给借用人，申请进入待修改，不再转人工处理。'
const env = loadEnv('development', '.', 'AIDRAW_AI_')
const config = { baseUrl: env.AIDRAW_AI_BASE_URL, apiKey: env.AIDRAW_AI_API_KEY, model: env.AIDRAW_AI_MODEL }
const vite = await createServer({
  configLoader: 'runner',
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, ws: false, hmr: false },
})
const attempts = []
try {
  const { generateWithAi } = await vite.ssrLoadModule('/server/diagram-ai.ts')
  const { compileAiDraft } = await vite.ssrLoadModule('/src/generation/ai-draft.ts')
  const { compileCrossDiagramReview } = await vite.ssrLoadModule('/src/generation/ai-cross-review.ts')
  const { applyLocalEdit } = await vite.ssrLoadModule('/src/generation/ai-local-edit.ts')
  const { EditorEngine } = await vite.ssrLoadModule('/src/core/editor.ts')
  const request = async (label, body) => {
    const start = performance.now()
    const answer = await generateWithAi(
      { mode: 'chat', history: [], attachments: [], ...body },
      config,
      AbortSignal.timeout(60000),
      fetch,
      (entry) => attempts.push({ step: label, ...entry }),
    )
    console.log(label, answer.action, Math.round(performance.now() - start) + ' ms')
    return answer
  }
  const plan = await request('plan', {
    collectionMode: 'plan',
    prompt: '按这份文档生成一整套 UML 图',
    attachments: [source],
  })
  assert.equal(plan.action, 'planCollection')
  assert.deepEqual(plan.tasks.map((task) => task.kind).sort(), ['activity', 'class', 'state'])
  const coursework = { brief: plan.facts, rules: [], drawings: [] }
  const canvases = []
  for (const task of plan.tasks) {
    const answer = await request(task.kind, {
      collectionMode: task.kind,
      prompt: `画「${task.title}」。\n${task.requirements}`,
      coursework,
    })
    assert.equal(answer.action, 'generate')
    const result = compileAiDraft(task.kind, answer.spec)
    result.document.title = task.title
    canvases.push({ document: result.document, selected: [] })
  }
  // Remove the threshold from the state diagram to verify an actual first-draft omission.
  const state = canvases.find(({ document }) => document.diagramType === 'state').document
  for (const edge of state.edges)
    for (const field of ['label', 'guard', 'trigger', 'effect'])
      if (edge[field]) edge[field] = edge[field].replace(/(?:满|超过|达到)?\s*48\s*(?:小时|h)/giu, '一段时间')
  const delivery = { intent: 'edit', purpose: 'delivery', canvases }
  const checked = await request('delivery', {
    prompt: deliverPrompt,
    attachments: [source],
    coursework,
    crossDiagram: delivery,
  })
  assert.equal(checked.action, 'crossReview')
  const findings = compileCrossDiagramReview(delivery, checked, deliverPrompt)
  const stateFinding = findings.find(({ base }) => base.diagramType === 'state')
  assert.notEqual(stateFinding.status, 'keep')
  assert.match([stateFinding.reason, stateFinding.evidence].join(' '), /48/)
  const followUp = {
    intent: 'edit',
    purpose: 'ruleChange',
    canvases: canvases.map((canvas, index) => ({
      ...canvas,
      document: findings[index].candidate?.document ?? canvas.document,
    })),
  }
  const changed = await request('rule-change', { prompt: rule, coursework, crossDiagram: followUp })
  assert.equal(changed.action, 'crossReview')
  const rows = compileCrossDiagramReview(followUp, changed, rule)
  const results = rows.map(({ base, status, reason, evidence, candidate }) => {
    if (candidate) {
      const editor = new EditorEngine(base)
      assert.equal(applyLocalEdit(editor, base, candidate), true)
      editor.undo()
      const { revision: originalRevision, ...original } = base
      const { revision: undoRevision, ...undone } = editor.getSnapshot().document
      assert.deepEqual(undone, original)
    }
    return { kind: base.diagramType, status, reason, evidence, changes: candidate?.changes }
  })
  const output = {
    findings: findings.map(({ base, status, reason, evidence }) => ({
      kind: base.diagramType,
      status,
      reason,
      evidence,
    })),
    results,
    attempts,
  }
  await mkdir('work/qa', { recursive: true })
  await writeFile('work/qa/ai-delivery-audit.json', JSON.stringify(output, null, 2))
  console.log(JSON.stringify(output, null, 2))
  assert.equal(results.find(({ kind }) => kind === 'class').status, 'keep')
  const activity = rows.find(({ base }) => base.diagramType === 'activity').candidate?.document
  assert.ok(activity?.nodes.some(({ label }) => /自动.*退回/u.test(label)))
  assert.ok(!activity.nodes.some(({ label }) => /待人工处理/u.test(label)))
  const updatedState = rows.find(({ base }) => base.diagramType === 'state').candidate?.document
  const timeout = updatedState?.edges.find((edge) => /48/u.test([edge.trigger, edge.guard].join(' ')))
  assert.ok(timeout)
  assert.match(updatedState.nodes.find(({ id }) => id === timeout.target).label, /待修改|待补充/u)
  assert.doesNotMatch(timeout.effect ?? '', /转为待人工处理/u)
  assert.ok(!updatedState.nodes.some(({ label }) => /待人工处理/u.test(label)))
} finally {
  await vite.close()
}
