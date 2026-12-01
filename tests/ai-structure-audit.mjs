import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer, loadEnv } from 'vite'

const cases = {
  component: {
    name: '组件图',
    prompt:
      '请画文本分析平台组件图。只画这些组件和接口：Flask 应用、路由控制、文本分类 API、文本聚类 API、可视化接口、错误处理、文本分类模型、文本聚类模型、Jieba 分词、可视化图表。Flask 应用依赖路由控制，路由控制依赖两个 API 和错误处理。文本分类 API 依赖文本分类模型，文本聚类 API 依赖文本聚类模型，两个模型都依赖 Jieba 分词。可视化图表实现可视化接口，两个 API 都使用可视化接口。箭头按 UML 表达，保留每个模块和关系。',
    nodes: [
      'Flask 应用',
      '路由控制',
      '文本分类 API',
      '文本聚类 API',
      '可视化接口',
      '错误处理',
      '文本分类模型',
      '文本聚类模型',
      'Jieba 分词',
      '可视化图表',
    ],
    relations: [
      ['dependency', 'Flask 应用', '路由控制'],
      ...['文本分类 API', '文本聚类 API', '错误处理'].map((name) => ['dependency', '路由控制', name]),
      ...['分类', '聚类'].flatMap((kind) => [
        ['dependency', `文本${kind} API`, `文本${kind}模型`],
        ['dependency', `文本${kind}模型`, 'Jieba 分词'],
        ['usage', `文本${kind} API`, '可视化接口'],
      ]),
      ['realization', '可视化图表', '可视化接口'],
    ],
    kinds: [
      ['可视化接口', 'interface'],
      ['文本分类 API', 'component'],
      ['文本聚类 API', 'component'],
    ],
  },
  deployment: {
    name: '部署图',
    prompt:
      '请画药品信息管理系统的 UML 部署图。硬件节点是数据库服务器、售货机 1、售货机 2、库存管理终端、系统管理终端、订货管理终端、统计分析终端。其他 6 个节点各自直接与数据库服务器通信，终端之间不通信。数据库服务器内运行 SQL Server 执行环境，库存管理终端内部署 inventory-client.exe 产物。体现硬件、执行环境、产物和无方向通信路径，产物用容纳表达部署。',
    nodes: [
      '数据库服务器',
      '售货机 1',
      '售货机 2',
      '库存管理终端',
      '系统管理终端',
      '订货管理终端',
      '统计分析终端',
      'SQL Server',
      'inventory-client.exe',
    ],
    relations: ['售货机 1', '售货机 2', '库存管理终端', '系统管理终端', '订货管理终端', '统计分析终端'].map(
      (name) => ['communicationPath', name, '数据库服务器'],
    ),
    parents: [
      ['SQL Server', '数据库服务器'],
      ['inventory-client.exe', '库存管理终端'],
    ],
    kinds: [
      ['数据库服务器', 'device'],
      ['SQL Server', 'executionEnvironment'],
      ['inventory-client.exe', 'artifact'],
    ],
  },
  package: {
    name: '包图',
    prompt:
      '请画多层应用的 UML 包图。顶层包为表现层、服务层、业务层、数据层、横切层。表现层包含用户界面和展示逻辑，服务层包含服务接口和消息类型，业务层包含应用门面、业务逻辑和业务实体，数据层包含数据访问和服务代理，横切层包含安全和通信。依赖方向为表现层→业务层、服务层→业务层、业务层→数据层，表现层和数据层均依赖横切层。应用门面依赖业务逻辑和业务实体；服务接口导入消息类型；数据访问依赖横切层里的通信包。只画以上关系。',
    nodes: [
      '表现层',
      '服务层',
      '业务层',
      '数据层',
      '横切层',
      '用户界面',
      '展示逻辑',
      '服务接口',
      '消息类型',
      '应用门面',
      '业务逻辑',
      '业务实体',
      '数据访问',
      '服务代理',
      '安全',
      '通信',
    ],
    relations: [
      ['dependency', '表现层', '业务层'],
      ['dependency', '服务层', '业务层'],
      ['dependency', '业务层', '数据层'],
      ['dependency', '表现层', '横切层'],
      ['dependency', '数据层', '横切层'],
      ['dependency', '应用门面', '业务逻辑'],
      ['dependency', '应用门面', '业务实体'],
      ['packageImport', '服务接口', '消息类型'],
      ['dependency', '数据访问', '通信'],
    ],
    parents: [
      ['用户界面', '表现层'],
      ['展示逻辑', '表现层'],
      ['服务接口', '服务层'],
      ['消息类型', '服务层'],
      ['应用门面', '业务层'],
      ['业务逻辑', '业务层'],
      ['业务实体', '业务层'],
      ['数据访问', '数据层'],
      ['服务代理', '数据层'],
      ['安全', '横切层'],
      ['通信', '横切层'],
    ],
  },
}

// Checked against the visible endpoints, not against an earlier model response.
const componentGroups = {
  Web服务层: ['Flask应用', '路由控制'],
  API接口: ['文本分析API', '文本聚类API', '可视化接口', '错误处理'],
  核心模型: ['命名实体识别', '文本分类模型', '序列标注模型', '文本聚类模型'],
  工具层: ['Jieba分词', '跨域处理'],
  静态资源: ['首页文件', '可视化图表'],
}
const rootPackage = 'Multi-Layered Application'
const packageGroups = {
  [rootPackage]: [
    'Users',
    'External Systems',
    'Presentation Layer',
    'Services Layer',
    'Business Layer',
    'Data Layer',
    'Cross Cutting',
    'Data Sources',
    'External Services',
  ],
  'Presentation Layer': ['User Interface', 'Presentation Logic'],
  'Services Layer': ['Service Interfaces', 'Message Types'],
  'Business Layer': ['Application Facade', 'Business Workflow', 'Business Components', 'Business Entities'],
  'Data Layer': ['Data Access', 'Service Agents'],
  'Cross Cutting': ['Security', 'Operational Management', 'Communication'],
}
const deploymentLeaves = [
  '售货机1',
  '售货机n',
  '库存管理节点',
  '系统管理节点',
  '订货管理节点',
  '统计分析节点',
]
const memberships = (groups) =>
  Object.entries(groups).flatMap(([parent, members]) => members.map((name) => [name, parent]))
const dependencies = (pairs) => pairs.map(([source, target]) => ['dependency', source, target])
const imageCases = {
  component: {
    nodes: [...Object.keys(componentGroups), ...Object.values(componentGroups).flat()],
    parents: memberships(componentGroups),
    kinds: Object.values(componentGroups)
      .flat()
      .map((name) => [name, 'component']),
    relations: dependencies([
      ['Flask应用', '路由控制'],
      ...componentGroups.API接口.map((name) => ['路由控制', name]),
      ...componentGroups.核心模型.slice(0, 3).map((name) => ['文本分析API', name]),
      ['文本分析API', 'Jieba分词'],
      ['文本聚类API', '文本聚类模型'],
      ['文本聚类API', 'Jieba分词'],
      ['可视化接口', '可视化图表'],
    ]),
  },
  deployment: {
    nodes: ['数据库服务器', ...deploymentLeaves],
    relations: deploymentLeaves.map((name) => ['communicationPath', name, '数据库服务器']),
  },
  package: {
    nodes: [rootPackage, ...Object.values(packageGroups).flat()],
    parents: memberships(packageGroups),
    aliases: {
      'External System': 'External Systems',
      'Service Interface': 'Service Interfaces',
      'Cross-Cutting': 'Cross Cutting',
      '«model» Multi-Layered Application': rootPackage,
      '(model) Multi-Layered Application': rootPackage,
    },
    relations: dependencies([
      ['Users', 'Presentation Layer'],
      ['External Systems', 'Services Layer'],
      ['Presentation Layer', 'Business Layer'],
      ['Services Layer', 'Business Layer'],
      ['Presentation Layer', 'Cross Cutting'],
      ['Services Layer', 'Cross Cutting'],
      ['Business Layer', 'Cross Cutting'],
      ['Business Layer', 'Data Layer'],
      ['Data Layer', 'Cross Cutting'],
      ['Data Layer', 'Data Sources'],
      ['Data Layer', 'External Services'],
      ...packageGroups['Business Layer'].slice(1).map((name) => ['Application Facade', name]),
    ]),
  },
}

function reviewedSpec(kind) {
  const scenario = imageCases[kind]
  const ids = new Map(scenario.nodes.map((name, i) => [name, `n${i + 1}`]))
  const parents = new Map(scenario.parents)
  const nodes = scenario.nodes.map((name) => ({
    id: ids.get(name),
    name,
    ...(parents.has(name) && { parent: ids.get(parents.get(name)) }),
  }))
  const relations = scenario.relations.map(([type, a, b]) => ({
    kind: type,
    source: ids.get(a),
    target: ids.get(b),
  }))
  const spec = { title: cases[kind].name + ' · 人工核对原图', relations }
  if (kind === 'package') return { ...spec, packages: nodes }
  if (kind === 'deployment')
    return { ...spec, nodes: nodes.map((node) => ({ kind: 'deploymentNode', ...node })) }
  const groups = nodes.filter((node) => !node.parent)
  return {
    ...spec,
    groups,
    nodes: nodes.filter((node) => node.parent).map((node) => ({ kind: 'component', ...node })),
  }
}

const [phase, mode = 'text', ...selected] = process.argv.slice(2)
if (
  !/^[a-z0-9-]+$/.test(phase ?? '') ||
  !['text', 'image'].includes(mode) ||
  selected.some((kind) => !cases[kind])
)
  throw Error('Usage: node tests/ai-structure-audit.mjs <phase> [text|image] [component deployment package]')

const output = 'work/qa/ai-structure'
await mkdir(output, { recursive: true })
const server = await createServer({
  configLoader: 'runner',
  server: { middlewareMode: true, hmr: false, ws: false },
})

function checkSemantics(doc, scenario) {
  const normalize = (label) => {
    const name = label?.split('\n', 1)[0].trim()
    return (scenario.aliases?.[name] ?? name)?.replace(/\s+/g, '').toLowerCase()
  }
  const nodes = new Map(doc.nodes.map((node) => [normalize(node.label), node]))
  const expectedNodes = new Set(scenario.nodes.map(normalize))
  const relationKey = (kind, a, b) =>
    JSON.stringify([kind, ...(kind === 'communicationPath' ? [a, b].sort() : [a, b])])
  const labels = new Map(doc.nodes.map((node) => [node.id, normalize(node.label)]))
  const actual = new Set(
    doc.edges.map((edge) => relationKey(edge.kind, labels.get(edge.source), labels.get(edge.target))),
  )
  const expected = new Set(
    scenario.relations.map(([kind, a, b]) => relationKey(kind, normalize(a), normalize(b))),
  )
  return {
    missingNodes: scenario.nodes.filter((name) => !nodes.has(normalize(name))),
    extraNodes: doc.nodes.map((node) => node.label).filter((name) => !expectedNodes.has(normalize(name))),
    missingRelations: [...expected].filter((relation) => !actual.has(relation)).map(JSON.parse),
    extraRelations: [...actual].filter((relation) => !expected.has(relation)).map(JSON.parse),
    wrongParents: (scenario.parents ?? []).filter(([name, parent]) => {
      const child = nodes.get(normalize(name))
      return !child || labels.get(child.parentId) !== normalize(parent)
    }),
    wrongKinds: (scenario.kinds ?? []).filter(([name, kind]) => nodes.get(normalize(name))?.kind !== kind),
  }
}

try {
  const [api, compiler, routeChecks, checks, renderer, migrations] = await Promise.all(
    [
      '/server/diagram-ai.ts',
      '/src/generation/ai-draft.ts',
      '/src/generation/ai-route-checks.ts',
      '/src/core/checks.ts',
      '/src/export/export.ts',
      '/src/core/migrations.ts',
    ].map((file) => server.ssrLoadModule(file)),
  )
  const env = loadEnv('development', '.', 'AIDRAW_AI_')
  const config = {
    baseUrl: env.AIDRAW_AI_BASE_URL,
    model: env.AIDRAW_AI_MODEL,
    apiKey: env.AIDRAW_AI_API_KEY,
  }
  const results = await Promise.all(
    (selected.length ? selected : Object.keys(cases)).map(async (kind) => {
      const scenario = cases[kind]
      const attempts = []
      const completions = []
      const prompt =
        mode === 'text'
          ? scenario.prompt
          : `请根据附件重绘一张可编辑的 UML ${scenario.name}。保留看得清的名称、分组、关系和方向；看不清的关系不要猜。`
      const prefix = `${output}/${phase}-${mode}-${kind}`
      const row = { kind, mode, prompt, attempts }
      const started = performance.now()
      try {
        const reference = phase === 'reviewed-reference' && mode === 'image'
        const replay = phase.startsWith('replay-')
        const attachments =
          mode === 'image' && !replay && !reference
            ? [
                {
                  type: 'image',
                  name: `${kind}.jpg`,
                  mime: 'image/jpeg',
                  data: (await readFile(`${output}/references/${kind}.jpg`)).toString('base64'),
                },
              ]
            : []
        const payload = reference
          ? { action: 'generate', diagramType: kind, spec: reviewedSpec(kind) }
          : replay
            ? {
                action: 'generate',
                diagramType: kind,
                spec: JSON.parse(
                  await readFile(`${output}/${phase.slice(7)}-${mode}-${kind}.spec.json`, 'utf8'),
                ),
              }
            : await api.generateWithAi(
                { mode: 'chat', prompt, attachments, history: [] },
                config,
                AbortSignal.timeout(65000),
                async (...args) => {
                  const response = await fetch(...args)
                  if (process.env.AIDRAW_AUDIT_RAW && response.ok) {
                    const body = await response.clone().json()
                    completions.push(body.choices?.[0])
                  }
                  return response
                },
                (attempt) => attempts.push(attempt),
              )
        row.requestMs = Math.round(performance.now() - started)
        row.action = payload.action
        if (payload.action !== 'generate' || payload.diagramType !== kind)
          throw Error(payload.message ?? '未生成指定图种')
        const compiled = compiler.compileAiDraft(kind, payload.spec)
        const doc = migrations.decodeDocument(compiled.document)
        const { svg, width, height } = renderer.renderSvg(doc)
        Object.assign(row, {
          nodes: doc.nodes.length,
          edges: doc.edges.length,
          width,
          height,
          throughNodes: doc.edges.filter((edge) => checks.crossesNode(doc, edge)).length,
          routes: routeChecks.measureAiRoutes(doc),
          warnings: compiled.warnings,
          semantic: checkSemantics(doc, mode === 'text' ? scenario : imageCases[kind]),
          ...(payload.coverageWarnings && { coverageWarnings: payload.coverageWarnings }),
        })
        row.passed =
          !row.throughNodes &&
          !row.routes.crossings &&
          !row.routes.overlap &&
          Object.values(row.semantic).every((differences) => differences.length === 0)
        await Promise.all([
          writeFile(`${prefix}.spec.json`, JSON.stringify(payload.spec, null, 2) + '\n'),
          writeFile(`${prefix}.aidraw.json`, JSON.stringify(doc, null, 2) + '\n'),
          writeFile(`${prefix}.svg`, svg),
        ])
      } catch (error) {
        row.error = error.message
        row.status = error.status
      }
      if (completions.length)
        await writeFile(`${prefix}.model.json`, JSON.stringify(completions, null, 2) + '\n')
      console.log(JSON.stringify(row))
      return row
    }),
  )
  await writeFile(`${output}/${phase}-${mode}.json`, JSON.stringify(results, null, 2) + '\n')
  if (results.some((row) => !row.passed)) process.exitCode = 1
} finally {
  await server.close()
}
