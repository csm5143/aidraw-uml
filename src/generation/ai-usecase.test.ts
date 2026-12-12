import { describe, expect, it, vi } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import { EditorEngine } from '../core/editor'
import { applyAiOperations, type AiChanges } from './ai-usecase'
import { compileSpec } from './compile'
import { readExisting } from './existing-draft'
import { applyExisting, reconcile } from './reconcile'
import { compileAiDraft, validateAiDraft } from './ai-draft'
import { extractSpec } from './extract'
import { compareToOtherPaths } from './ai-route-checks'
import { crossesNode } from '../core/checks'
import { isBoundaryAttachment, pathPoints } from '../core/geometry'
import { inspectRouteCaptions } from '../core/orthogonal-layout'
import { edgeCaption, relationVisual } from '../core/uml'
import { worldPosition } from '../core/model'
import { renderSvg } from '../export/export'
import { findDraftOmissions } from './ai-draft-coverage'
import { activitySamples } from './activity-samples'
import { classSample } from './class-sample'
import { stateSample } from './state-sample'
import { sequenceSample } from './sequence-sample'

const config = { baseUrl: 'https://model.example/v1/', apiKey: 'test-key', model: 'test-model' }
const request = { mode: 'generate', prompt: '买家浏览商品，管理员审核商品' }
const spec = {
  specVersion: 1,
  title: '校园二手交易平台',
  actors: [
    { id: 'buyer', name: '买家' },
    { id: 'admin', name: '管理员' },
  ],
  usecases: [
    { id: 'browse', name: '浏览商品' },
    { id: 'review', name: '审核商品' },
  ],
  relations: [
    { kind: 'association', source: 'buyer', target: 'browse' },
    { kind: 'association', source: 'admin', target: 'review' },
  ],
  assumptions: [],
}
const completion = (content: unknown) =>
  Response.json({
    choices: [{ message: { content: typeof content === 'string' ? content : JSON.stringify(content) } }],
  })
const setup = () => {
  const engine = new EditorEngine(compileSpec(spec).document)
  const edit = readExisting(engine.getSnapshot().document)
  return { engine, edit }
}
const provider = (...responses: Response[]) => {
  const call = vi.fn<typeof fetch>()
  responses.forEach((response) => call.mockResolvedValueOnce(response))
  return call
}
const signal = () => new AbortController().signal

describe('AI use-case layout', () => {
  const withDependencies = {
    ...spec,
    usecases: [...spec.usecases, { id: 'check', name: '核验资料' }, { id: 'print', name: '打印凭证' }],
    relations: [...spec.relations,
      { kind: 'include', source: 'review', target: 'check' },
      { kind: 'extend', source: 'print', target: 'review' },
    ],
  }

  it('groups mandatory and optional behaviors without a frame and preserves their arrow direction', () => {
    const { document, warnings } = compileAiDraft('usecase', withDependencies)
    expect(document.nodes.every((n) => n.kind !== 'boundary' && !n.parentId)).toBe(true)
    const node = (label: string) => document.nodes.find((n) => n.label === label)!
    const main = node('审核商品')
    expect(node('管理员').x).toBeLessThan(main.x)
    for (const [kind, name, source, target] of [
      ['include', '核验资料', main, node('核验资料')],
      ['extend', '打印凭证', node('打印凭证'), main],
    ] as const) {
      expect(node(name).x).toBeGreaterThan(main.x + main.width)
      const edge = document.edges.find((e) => e.kind === kind)!
      expect(edge).toMatchObject({ source: source.id, target: target.id })
      expect(edgeCaption(edge)).toBe(`«${kind}»`)
      expect(relationVisual(edge)).toMatchObject({ dashed: true, none: false })
    }
    expect(document.edges.some((edge) => crossesNode(document, edge))).toBe(false)
    expect(warnings).not.toContainEqual(expect.stringContaining('归入系统边界'))
  })

  it.each([false, true])('routes dependencies around intermediate use cases (frame: %s)', (systemBoundary) => {
    const usecases = [
      { id: 'pick', name: '共同选菜' },
      { id: 'recipe', name: '使用成员共享菜谱' },
      { id: 'progress', name: '查看食材清单并更新备菜进度' },
      { id: 'check', name: '核验选菜权限' },
      { id: 'replace', name: '按需替换菜品' },
    ]
    const dependencies = [
      { kind: 'include', source: 'pick', target: 'check' },
      { kind: 'extend', source: 'replace', target: 'pick' },
    ]
    const { document } = compileAiDraft(
      'usecase',
      {
        ...spec,
        systemBoundary,
        actors: [{ id: 'member', name: '协作成员' }],
        usecases,
        relations: [
          ...usecases.map(({ id }) => ({ kind: 'association', source: 'member', target: id })),
          ...dependencies,
        ],
      },
      { repairLayout: true },
    )
    const paths = new Map(
      document.edges.map((edge) => [
        edge.id,
        pathPoints(document, edge.source, edge.target, edge.sourceAnchor, edge.targetAnchor, edge.vertices),
      ]),
    )
    const frame = document.nodes.find((node) => node.kind === 'boundary')
    const node = (id: string) => {
      const name = usecases.find((row) => row.id === id)!.name
      return document.nodes.find((item) => item.label === name)!
    }
    const captions = inspectRouteCaptions(document, paths)
    const { svg, layout } = renderSvg(document, {}, { collectLayout: true })
    for (const { kind, source, target } of dependencies) {
      const from = node(source)
      const to = node(target)
      const edge = document.edges.find((item) => item.kind === kind)!
      const points = paths.get(edge.id)!
      expect(edge).toMatchObject({ source: from.id, target: to.id })
      expect(crossesNode(document, edge)).toBe(false)
      expect(captions).not.toContain(edge.id)
      expect(isBoundaryAttachment(from, edge.sourceAnchor) && isBoundaryAttachment(to, edge.targetAnchor)).toBe(true)
      const compare = compareToOtherPaths([...paths].filter(([id]) => id !== edge.id).map(([, path]) => path))
      expect(compare(points).overlap).toBe(0)
      expect(layout?.routes.find((item) => item.cell === edge.id)?.markers).toEqual([{ at: 'end', size: 8 }])
      if (frame) {
        const origin = worldPosition(frame, document.nodes)
        for (const point of points) {
          expect(point.x).toBeGreaterThan(origin.x)
          expect(point.x).toBeLessThan(origin.x + frame.width)
          expect(point.y).toBeGreaterThan(origin.y + 40)
          expect(point.y).toBeLessThan(origin.y + frame.height)
        }
      }
    }
    expect(svg).toContain('«include»')
    expect(svg).toContain('«extend»')
    expect(svg.match(/stroke-dasharray="5 4" marker-end="url\(#arrow\)"/g)).toHaveLength(2)
  })

  it('round-trips a frameless drawing through structure editing and honors an explicit frame', () => {
    const { document } = compileAiDraft('usecase', withDependencies)
    const edit = readExisting(document)
    edit.draft.usecases.push({ rowId: 'new', name: '查看审核结果' })
    edit.draft.relations.push({ rowId: 'new-link', kind: 'association', source: edit.draft.actors[0].rowId, target: 'new' })
    const updated = reconcile(edit).document
    expect(updated.nodes.find((n) => n.id === 'new')?.label).toBe('查看审核结果')
    expect(compileSpec(extractSpec(updated)).document.nodes.some((n) => n.kind === 'boundary')).toBe(false)
    expect(compileAiDraft('usecase', { ...spec, systemBoundary: true }).document.nodes.filter((n) => n.kind === 'boundary')).toHaveLength(1)
  })
})

describe('unified AI conversation', () => {
  const chat = { mode: 'chat', prompt: '参考附件画设备借用流程', history: [], attachments: [] }

  it('sends a picture and extracted document together and compiles the inferred diagram kind', async () => {
    const draft = activitySamples[0]
    const answer = { action: 'generate', diagramType: 'activity', spec: draft }
    const call = provider(completion(answer))
    const result = await generateWithAi(
      {
        ...chat,
        attachments: [
          { type: 'image', name: '草图.png', mime: 'image/png', data: 'AQID' },
          { type: 'text', name: '规则.docx', text: '超期需要补录原因。' },
        ],
        history: [{ role: 'assistant', text: '借用是否需要审批？' }],
      },
      { ...config, baseUrl: 'https://api.deepseek.com', model: 'deepseek-flash' },
      signal(),
      call,
    )
    expect(result).toMatchObject({ action: 'generate', diagramType: 'activity' })
    expect('spec' in result && compileAiDraft('activity', result.spec).document.diagramType).toBe('activity')
    expect(call).toHaveBeenCalledOnce()
    const [text, image] = JSON.parse(String(call.mock.calls[0][1]?.body)).messages[1].content
    expect(text).toMatchObject({ type: 'text', text: expect.stringContaining('超期需要补录原因。') })
    expect(JSON.parse(text.text).history).toEqual([{ role: 'assistant', text: '借用是否需要审批？' }])
    expect(image).toEqual({ type: 'image_url', image_url: { url: 'data:image/png;base64,AQID' } })
  })

  it('validates a text-only edit against the current draft and refuses edits without it', async () => {
    const { edit } = setup()
    const answer = {
      action: 'edit',
      operations: [{ type: 'rename', id: edit.draft.actors[0].rowId, name: '采购员' }],
    }
    const input = { ...chat, prompt: '把当前图的买家改成采购员' }
    await expect(
      generateWithAi(
        { ...input, current: { title: edit.base.title, kind: 'usecase', draft: edit.draft } },
        config,
        signal(),
        provider(completion(answer)),
      ),
    ).resolves.toEqual(answer)
    await expect(
      generateWithAi(
        { ...input, current: { title: '班级结构', kind: 'class' } },
        config,
        signal(),
        provider(completion(answer)),
      ),
    ).resolves.toMatchObject({ action: 'question', message: expect.stringContaining('暂不支持') })
  })

  it('rejects malformed attachments before contacting the model', async () => {
    const call = provider()
    await expect(
      generateWithAi(
        {
          ...chat,
          attachments: [{ type: 'image', name: '不支持.svg', mime: 'image/svg+xml', data: 'AQID' }],
        },
        config,
        signal(),
        call,
      ),
    ).rejects.toMatchObject({ status: 400 })
    expect(call).not.toHaveBeenCalled()
  })

  it('keeps attachment text in a focused activity draft and asks for scope when both attempts exceed capacity', async () => {
    const draft = activitySamples[0]
    const oversized = { ...draft, steps: Array.from({ length: 23 }, () => draft.steps[0]) }
    const call = provider(completion(oversized), completion(oversized))
    const attachment = { type: 'text', name: '课程要求.txt', text: '取消订单时结束流程' }
    await expect(
      generateWithAi(
        { ...chat, prompt: '按附件画活动图', attachments: [attachment] },
        config,
        signal(),
        call,
      ),
    ).resolves.toMatchObject({ action: 'question', message: expect.stringContaining('哪一段') })
    expect(call).toHaveBeenCalledTimes(2)
    const messages = JSON.parse(String(call.mock.calls[0][1]?.body)).messages
    expect(messages[0].content).not.toContain('生命线')
    expect(JSON.parse(messages[1].content).files).toEqual([attachment])
  })

  it('flags an omitted exception in a valid first draft without calling the provider again', async () => {
    const simple = {
      title: '酒店预订',
      mode: 'plain',
      roles: [],
      steps: [
        { id: 'reserve', kind: 'action', label: '提交预订', next: 'checkin' },
        { id: 'checkin', kind: 'action', label: '办理入住', next: '$end' },
      ],
    }
    const call = provider(completion(simple))
    const result = await generateWithAi(
      {
        ...chat,
        prompt: '按附件画活动图',
        attachments: [
          {
            type: 'text',
            name: '课设.txt',
            text: '客人可以主动取消预订，取消后结束流程。若客人未按时到店，系统登记未到店。',
          },
        ],
      },
      config,
      signal(),
      call,
    )
    expect(result).toMatchObject({
      action: 'generate',
      coverageWarnings: [expect.stringContaining('未到店'), expect.stringContaining('取消或撤回')],
    })
    expect(call).toHaveBeenCalledTimes(1)
  })

  it('uses the focused contract for a new drawing in the same chat and sends duplicate material once', async () => {
    const material = '读者可查阅图书。馆员管理馆藏并负责借阅。'
    const attachment = { type: 'text', name: '题目.txt', text: material }
    const call = provider(completion(spec))
    await expect(
      generateWithAi(
        {
          ...chat,
          prompt: '再按同一份材料画一张用例图',
          attachments: [attachment],
          coursework: { brief: material, rules: ['访客仅能浏览。'], drawings: [] },
          history: [
            { role: 'user', text: material },
            { role: 'assistant', text: '已保存为新图。' },
            { role: 'user', text: '馆员不负责采购。' },
          ],
        },
        config,
        signal(),
        call,
      ),
    ).resolves.toHaveProperty('diagramType', 'usecase')
    const messages = JSON.parse(String(call.mock.calls[0][1]?.body)).messages
    expect(messages[0].content).not.toContain('生命线')
    expect(JSON.parse(messages[1].content)).toMatchObject({
      history: [{ role: 'user', text: '馆员不负责采购。' }],
      coursework: { rules: ['访客仅能浏览。'] },
      files: [attachment],
    })
    expect(JSON.parse(messages[1].content).coursework).not.toHaveProperty('brief')
  })

  it('distinguishes voluntary cancellation from closing a no-show booking', () => {
    const existing = { steps: [{ label: '登记未到店，取消预订' }, { label: '申请续住' }] }
    expect(
      findDraftOmissions('activity', existing, {
        latest: '只画从订房到退房的流程，保留取消、未到店和续住。',
        sources: ['题目另有会员积分逾期规则。'],
      }),
    ).toEqual([expect.stringContaining('主动取消')])
    expect(
      findDraftOmissions(
        'activity',
        { steps: [...existing.steps, { label: '客人主动取消预订' }] },
        {
          latest: '保留取消、未到店和续住。',
          sources: [],
        },
      ),
    ).toEqual([])
  })

  it('uses a single contract for an explicit new class diagram and maps per-object counts to UML ends', async () => {
    const draft = {
      title: '借阅记录',
      classifiers: [
        { id: 'reader', kind: 'class', name: '读者' },
        {
          id: 'record',
          kind: 'class',
          name: '记录',
          operations: [{ name: '续借', parameters: [{ name: '截止日', type: 'Date' }] }],
        },
      ],
      relations: [
        {
          kind: 'association',
          source: 'reader',
          target: 'record',
          eachSourceHasTargets: '0..*',
          eachTargetHasSources: '1',
        },
      ],
    }
    const call = provider(completion(draft))
    const result = await generateWithAi(
      { ...chat, prompt: '画图书馆类图。每位读者有零到多条记录，每条记录只有一位读者。' },
      config,
      signal(),
      call,
    )
    expect(result).toMatchObject({
      action: 'generate',
      diagramType: 'class',
      spec: {
        specVersion: 1,
        diagramType: 'class',
        relations: [{ sourceMultiplicity: '1', targetMultiplicity: '0..*' }],
        classifiers: [
          expect.objectContaining({ id: 'reader' }),
          expect.objectContaining({ operations: [expect.objectContaining({ parameters: '截止日: Date' })] }),
        ],
      },
    })
    expect(call).toHaveBeenCalledOnce()
    const instructions = JSON.parse(String(call.mock.calls[0][1]?.body)).messages[0].content
    expect(instructions).not.toContain('生命线')
  })
})

describe('AI use case drafting', () => {
  it('sends the semantic prompt to the configured compatible API and returns a compilable spec', async () => {
    const call = provider(completion(spec))
    const result = await generateWithAi(request, config, signal(), call)
    expect(result).toEqual({ spec })
    expect(call).toHaveBeenCalledOnce()
    const [url, options] = call.mock.calls[0]
    expect(String(url)).toBe('https://model.example/v1/chat/completions')
    expect(options?.headers).toMatchObject({ authorization: 'Bearer test-key' })
    expect(JSON.parse(String(options?.body))).toMatchObject({
      model: 'test-model',
      messages: [
        { role: 'system', content: expect.stringContaining('用例图') },
        { role: 'user', content: request.prompt },
      ],
    })
    expect(compileSpec('spec' in result ? result.spec : null).document.edges).toHaveLength(2)
  })

  it('repairs invalid structure once and accepts an explicit clarification', async () => {
    const call = provider(
      completion({ ...spec, relations: [{ kind: 'association', source: 'ghost', target: 'browse' }] }),
      completion(spec),
    )
    await expect(generateWithAi(request, config, signal(), call)).resolves.toEqual({ spec })
    expect(call).toHaveBeenCalledTimes(2)
    expect(JSON.parse(String(call.mock.calls[1][1]?.body)).messages.at(-1).content).toContain('不存在')
    const question = { question: '哪些角色能提交举报？' }
    await expect(generateWithAi(request, config, signal(), provider(completion(question)))).resolves.toEqual(
      question,
    )
  })

  it('reports missing configuration and keeps provider credentials out of errors', async () => {
    const call = provider(new Response('secret provider details', { status: 401 }))
    await expect(generateWithAi(request, {}, signal(), call)).rejects.toMatchObject({ status: 503 })
    expect(call).not.toHaveBeenCalled()
    await expect(generateWithAi(request, config, signal(), call)).rejects.toMatchObject({
      status: 502,
      message: '模型 API 拒绝访问，请检查密钥和模型权限。',
    })
    const invalid = provider(completion('bad json'), completion('still invalid'))
    await expect(generateWithAi(request, config, signal(), invalid)).rejects.toMatchObject({ status: 422 })
    expect(invalid).toHaveBeenCalledTimes(2)
  })
})

describe('AI drafting contracts and provider usage', () => {
  it.each([
    ['activity', activitySamples[0]],
    ['class', classSample],
    ['state', stateSample],
    ['sequence', sequenceSample],
  ] as const)(
    'validates and compiles a %s response without requiring the model to draw geometry',
    async (diagramType, draft) => {
      const result = await generateWithAi(
        { ...request, diagramType },
        config,
        signal(),
        provider(completion(draft)),
      )
      expect('spec' in result && compileAiDraft(diagramType, result.spec).document.diagramType).toBe(
        diagramType,
      )
    },
  )

  it('keeps low-cost JSON mode for an empty DeepSeek completion and records both attempts', async () => {
    const call = provider(
      Response.json({
        choices: [{ message: { content: ' ' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 200, completion_tokens: 35 },
      }),
      Response.json({
        choices: [{ message: { content: JSON.stringify(spec) } }],
        usage: { prompt_tokens: 250, completion_tokens: 170 },
      }),
    )
    const report = vi.fn()
    await expect(
      generateWithAi(request, { ...config, baseUrl: 'https://api.deepseek.com' }, signal(), call, report),
    ).resolves.toEqual({ spec })
    expect(JSON.parse(String(call.mock.calls[0][1]?.body))).toMatchObject({
      thinking: { type: 'disabled' },
      response_format: { type: 'json_object' },
    })
    expect(JSON.parse(String(call.mock.calls[1][1]?.body))).toMatchObject({
      thinking: { type: 'disabled' },
      response_format: { type: 'json_object' },
    })
    expect(report).toHaveBeenNthCalledWith(1, expect.objectContaining({ inputTokens: 200, outputTokens: 35 }))
    expect(report).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ inputTokens: 250, outputTokens: 170, retryCause: 'format' }),
    )
  })

  it('removes exact duplicate relations while preserving distinct timed transitions and repeated messages', () => {
    const usecase = validateAiDraft('usecase', { ...spec, relations: [...spec.relations, spec.relations[0]] })
    expect(compileAiDraft('usecase', usecase).document.edges).toHaveLength(spec.relations.length)
    const first = stateSample.transitions[0]
    const other = { ...stateSample.transitions[1], trigger: '紧急接单' }
    const state = validateAiDraft('state', {
      ...stateSample,
      transitions: [first, ...stateSample.transitions, other],
    })
    expect(compileAiDraft('state', state).document.edges).toHaveLength(stateSample.transitions.length + 1)
    const sequence = validateAiDraft('sequence', {
      ...sequenceSample,
      steps: [sequenceSample.steps[0], sequenceSample.steps[0]],
    })
    expect(compileAiDraft('sequence', sequence).document.edges).toHaveLength(2)
  })
})

describe('AI use case edits', () => {
  it('validates local operations, preserves existing routes, and commits and undoes as one edit', async () => {
    const { engine, edit } = setup()
    const [buyer, admin] = edit.draft.actors
    const changes: AiChanges = {
      operations: [
        { type: 'rename', id: buyer.rowId, name: '购买者' },
        { type: 'addUseCase', id: 'report', name: '处理举报' },
        { type: 'addRelation', kind: 'association', source: admin.rowId, target: 'report' },
      ],
    }
    const request = {
      mode: 'edit',
      prompt: '更名买家，给管理员添加处理举报',
      title: edit.base.title,
      draft: edit.draft,
    }
    await expect(generateWithAi(request, config, signal(), provider(completion(changes)))).resolves.toEqual(
      changes,
    )
    expect(edit.draft.actors[0].name).toBe('买家')
    edit.draft = applyAiOperations(edit.draft, changes, edit.base.title)
    const candidate = reconcile(edit)
    expect(candidate.changes.map((change) => change.action)).toEqual(['增高', '改名', '新增', '新增'])
    for (const node of edit.base.nodes.filter((node) => node.kind !== 'boundary')) {
      expect(candidate.document.nodes.find((item) => item.id === node.id)).toMatchObject({
        x: node.x,
        y: node.y,
        width: node.width,
        height: node.height,
      })
    }
    expect(candidate.document.edges.slice(0, edit.base.edges.length)).toEqual(edit.base.edges)
    expect(applyExisting(engine, edit, candidate)).toBe(true)
    expect(engine.getSnapshot().document.nodes.some((node) => node.label === '处理举报')).toBe(true)
    engine.undo()
    expect(engine.getSnapshot().document.nodes).toEqual(edit.base.nodes)
    expect(engine.getSnapshot().document.edges).toEqual(edit.base.edges)
  })

  it('rejects unknown edit targets and refuses to overwrite a newer revision', async () => {
    const { engine, edit } = setup()
    const changes: AiChanges = { operations: [{ type: 'rename', id: 'unknown', name: '买方' }] }
    expect(() => applyAiOperations(edit.draft, changes, edit.base.title)).toThrow('不存在')
    const request = { mode: 'edit', prompt: '改名', title: edit.base.title, draft: edit.draft }
    const call = provider(completion(changes), completion({ question: '你要修改哪个参与者？' }))
    await expect(generateWithAi(request, config, signal(), call)).resolves.toHaveProperty('question')
    expect(call).toHaveBeenCalledTimes(2)
    changes.operations[0] = { type: 'rename', id: edit.draft.actors[0].rowId, name: '买方' }
    edit.draft = applyAiOperations(edit.draft, changes, edit.base.title)
    const candidate = reconcile(edit)
    engine.commit('另一处编辑', (doc) => {
      doc.title = '最新图纸'
    })
    expect(() => applyExisting(engine, edit, candidate)).toThrow('已更新')
    expect(engine.getSnapshot().document.title).toBe('最新图纸')
  })
})
