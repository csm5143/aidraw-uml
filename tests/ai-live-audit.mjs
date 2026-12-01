import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer, loadEnv } from 'vite'

const cases = {
  usecase: {
    prompt:
      '画校园二手交易平台用例图。游客浏览或搜索商品；学生发布商品、管理自己的商品、联系卖家并举报商品；管理员审核商品、处理举报。交易双方线下交接，平台功能以题目为准。',
    terms: ['游客', '学生', '管理员', '搜索', '发布', '举报', '审核'],
  },
  activity: {
    prompt:
      '画课设活动图，用学生、平台、负责人三个泳道。负责人发布活动并配置名额，学生报名，满额拒绝；报名成功创建记录。活动开始前至少6小时可取消报名，取消后退回名额。未取消则签到，开始前后30分钟有效；超时未签到记异常。签到成功后在结束前后30分钟签退；超时未签退也记异常。正常则记录完成，负责人查看结果。',
    terms: ['学生', '负责人', '名额', '6小时|6h', '签到', '签退', '异常', '30分钟'],
  },
  'repair-activity': {
    diagramType: 'activity',
    prompt:
      '请画三泳道的宿舍报修活动图。学生提交报修，平台检查资料；不完整就退回学生补充并重新提交，完整则派给维修员。维修员提交结果，学生验收；通过后平台关闭工单，不通过则返回维修员继续维修。只有验收通过才能关闭。',
    terms: ['学生', '平台', '维修员', '资料', '补充', '派', '验收', '关闭'],
  },
  class: {
    prompt:
      '画图书借阅 UML 类图。只画读者、馆藏副本、借阅记录、电子借阅凭证接口、PDF 借阅凭证五项。每条借阅记录关联一位读者和一本馆藏副本，读者和副本均可关联零到多条历史借阅记录。借阅记录保存借出日期、到期日、归还日期，并能归还。PDF 借阅凭证实现电子借阅凭证接口，两者都有导出操作。借阅记录可选地拥有一张 PDF 借阅凭证，凭证随借阅记录删除，使用组合。',
    terms: ['读者', '副本', '借阅记录', '到期|dueDate', '归还|return', '凭证', 'PDF', '导出|export'],
  },
  state: {
    prompt:
      '画维修工单状态图。创建进入待派工，维修员接单后维修中，提交结果后待验收。验收不合格返回维修中，合格标记已关闭并结束。维修中更新进度时保留维修中状态。待派工时学生可取消，进入已取消并结束。',
    terms: ['待派工', '维修中', '待验收', '不合格', '合格', '进度', '关闭', '取消'],
  },
  sequence: {
    prompt:
      '画实验室预约时序图。参与对象只有学生、预约页面、预约服务、预约库。学生提交预约，页面调用服务，服务查询预约库，预约库返回可用情况。用一个 alt 表达两个分支：有空位时，服务写预约库、库返回预约号，再由服务经页面回给学生；没有空位时，由服务经页面提示学生改选时段。保留这两条路径的消息次序。',
    terms: ['学生', '页面', '服务', '预约库', '空位', '预约号', '时段'],
  },
}

function drawingMetrics(doc, geometry, uml, checks) {
  const paths = doc.edges.map(
    (edge) =>
      uml.specialRoute(doc, edge) ??
      geometry.pathPoints(doc, edge.source, edge.target, edge.sourceAnchor, edge.targetAnchor, edge.vertices),
  )
  const segments = paths.map((path) => path.slice(1).map((point, index) => [path[index], point]))
  const diff = (a, b) => [b.x - a.x, b.y - a.y]
  const cross = ([a, b], [c, d]) => a * d - b * c
  const dot = ([a, b], [c, d]) => a * c + b * d
  const inside = (fraction) => fraction > 0.0001 && fraction < 0.9999
  let crossings = 0
  let overlap = 0
  let closeParallel = 0
  for (const [i, route] of segments.entries()) {
    for (const other of segments.slice(0, i)) {
      for (const [a, b] of route)
        for (const [c, d] of other) {
          const u = diff(a, b),
            v = diff(c, d),
            offset = diff(a, c)
          const length = Math.hypot(...u)
          if (length < 0.001 || Math.hypot(...v) < 0.001) continue
          const det = cross(u, v)
          if (Math.abs(det) >= 0.001) {
            if (inside(cross(offset, v) / det) && inside(cross(offset, u) / det)) crossings++
            continue
          }
          const start = dot(u, offset) / length,
            end = dot(u, diff(a, d)) / length
          const shared = Math.max(
            0,
            Math.min(length, Math.max(start, end)) - Math.max(0, Math.min(start, end)),
          )
          const separation = Math.abs(cross(u, offset)) / length
          if (separation < 0.001) overlap += shared
          else if (separation < 12) closeParallel += shared
        }
    }
  }
  const signatures = doc.edges.map((edge) =>
    JSON.stringify([
      edge.kind,
      edge.source,
      edge.target,
      uml.edgeCaption(edge).trim(),
      edge.sourceRole,
      edge.targetRole,
      edge.sourceMultiplicity,
      edge.targetMultiplicity,
      edge.wholeEnd,
    ]),
  )
  return {
    nodes: doc.nodes.length,
    edges: doc.edges.length,
    throughNodes:
      doc.diagramType === 'sequence'
        ? null
        : doc.edges.filter((edge) => checks.crossesNode(doc, edge)).length,
    crossings,
    overlap: Math.round(overlap * 100) / 100,
    closeParallel: Math.round(closeParallel * 100) / 100,
    repeatedEdgeSignatures: signatures.length - new Set(signatures).size,
    ...(doc.diagramType === 'sequence'
      ? {
          repeatedMessageRows: doc.edges.length - new Set(doc.edges.map((edge) => edge.messageY)).size,
        }
      : {}),
  }
}

const [phase, ...selected] = process.argv.slice(2)
if (!/^[a-z0-9-]+$/.test(phase ?? '') || selected.some((kind) => !Object.hasOwn(cases, kind)))
  throw Error('Usage: node tests/ai-live-audit.mjs <phase> [usecase activity class state sequence]')
const output = 'work/qa/ai-five-uml'
await mkdir(output, { recursive: true })
const server = await createServer({ server: { host: '127.0.0.1', port: 5194, strictPort: true, hmr: false } })
try {
  await server.listen()
  const origin = 'http://127.0.0.1:5194'
  const [compiler, geometry, uml, checks, renderer, migrations] = await Promise.all(
    [
      '/src/generation/ai-draft.ts',
      '/src/core/geometry.ts',
      '/src/core/uml.ts',
      '/src/core/checks.ts',
      '/src/export/export.ts',
      '/src/core/migrations.ts',
    ].map((path) => server.ssrLoadModule(path)),
  )
  const results = []
  let legacy
  if (phase === 'baseline') {
    const env = loadEnv('development', '.', 'AIDRAW_AI_')
    if (!env.AIDRAW_AI_API_KEY || !env.AIDRAW_AI_BASE_URL || !env.AIDRAW_AI_MODEL)
      throw Error('AI 配置不完整')
    const { generationInstructions } = await server.ssrLoadModule('/src/generation/instructions.ts')
    const { validateSpec } = await server.ssrLoadModule('/src/generation/spec.ts')
    const { readDraftJson } = await server.ssrLoadModule('/src/generation/structured-draft.ts')
    legacy = async (prompt) => {
      const started = performance.now()
      const response = await fetch(env.AIDRAW_AI_BASE_URL.replace(/\/+$/, '') + '/chat/completions', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + env.AIDRAW_AI_API_KEY, 'content-type': 'application/json' },
        body: JSON.stringify({
          model: env.AIDRAW_AI_MODEL,
          messages: [
            {
              role: 'system',
              content:
                generationInstructions() +
                '\n如果关键信息不足或目标无法唯一确定，仅返回 {"question":"一个具体的澄清问题"}。',
            },
            { role: 'user', content: JSON.stringify({ mode: 'generate', prompt }) },
          ],
          stream: false,
        }),
        signal: AbortSignal.timeout(50000),
        redirect: 'error',
      })
      if (!response.ok)
        return { status: response.status, payload: { error: 'Legacy provider request failed' }, attempts: [] }
      const data = await response.json()
      const attempts = [
        {
          ms: Math.round(performance.now() - started),
          inputTokens: data.usage?.prompt_tokens ?? null,
          outputTokens: data.usage?.completion_tokens ?? null,
        },
      ]
      try {
        const spec = validateSpec(readDraftJson(data.choices[0].message.content, 'AI'))
        return { status: 200, payload: { spec }, attempts }
      } catch (error) {
        return { status: 422, payload: { error: error.message }, attempts }
      }
    }
  }
  for (const scenario of selected.length
    ? selected
    : Object.keys(cases).filter((key) => !cases[key].diagramType)) {
    const { prompt, terms, diagramType = scenario } = cases[scenario]
    const kind = diagramType
    const started = performance.now()
    const result = { kind, scenario, prompt }
    try {
      const response = await (phase.startsWith('replay-')
        ? (async () => {
            const source = phase.slice('replay-'.length)
            const spec = JSON.parse(await readFile(`${output}/${source}-${scenario}.spec.json`, 'utf8'))
            return { status: 200, payload: { spec }, attempts: [] }
          })()
        : kind === 'usecase' && legacy
          ? legacy(prompt)
          : (async () => {
              const response = await fetch(origin + '/api/diagrams/generate', {
                method: 'POST',
                headers: { 'content-type': 'application/json', origin },
                body: JSON.stringify({ mode: 'generate', diagramType: kind, prompt }),
                signal: AbortSignal.timeout(65000),
              })
              return {
                status: response.status,
                payload: await response.json(),
                attempts: JSON.parse(response.headers.get('x-aidraw-ai-attempts') ?? '[]'),
              }
            })())
      Object.assign(result, {
        status: response.status,
        attempts: response.attempts,
        requestMs: Math.round(performance.now() - started),
      })
      const { spec, error, question } = response.payload
      if (!spec) Object.assign(result, { error, question })
      else {
        const began = performance.now()
        const candidate = compiler.compileAiDraft(kind, spec)
        const saved = JSON.stringify(candidate.document, null, 2) + '\n'
        const doc = migrations.decodeDocument(JSON.parse(saved))
        const { svg, width, height } = renderer.renderSvg(doc)
        const labels = doc.nodes.flatMap((node) => [
          node.label,
          ...(node.lanes ?? []).map((lane) => lane.name),
          ...Object.values(node.classMembers ?? {})
            .flat()
            .map((member) => member.name),
          node.fragment?.guard,
          node.fragment?.elseGuard,
        ])
        const documentText = [doc.title, ...labels, ...doc.edges.map(uml.edgeCaption), JSON.stringify(spec)]
          .join(' ')
          .replace(/\s/g, '')
        Object.assign(result, {
          compileMs: Math.round(performance.now() - began),
          warnings: candidate.warnings,
          missingTerms: terms.filter((term) => !term.split('|').some((word) => documentText.includes(word))),
          width,
          height,
          ...drawingMetrics(doc, geometry, uml, checks),
        })
        await Promise.all([
          writeFile(`${output}/${phase}-${scenario}.spec.json`, JSON.stringify(spec, null, 2) + '\n'),
          writeFile(`${output}/${phase}-${scenario}.aidraw.json`, saved),
          writeFile(`${output}/${phase}-${scenario}.svg`, svg),
        ])
      }
    } catch (error) {
      result.error = error.message
    }
    results.push(result)
    console.log(JSON.stringify(result))
    await writeFile(`${output}/${phase}.json`, JSON.stringify(results, null, 2) + '\n')
  }
  if (results.some((row) => row.status !== 200 || row.error || row.question)) process.exitCode = 1
} finally {
  await server.close()
}
