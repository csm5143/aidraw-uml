import { describe, expect, it, vi } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import { compileAiDraft } from './ai-draft'
import type { AiDiagramKind } from './ai-draft'
import { thesisFigureFontWarning } from '../export/paper-export'
import { compileSpec } from './compile'
import { fitUseCasePaper } from './usecase-paper-layout'

const config = { baseUrl: 'https://model.example', apiKey: 'test', model: 'test' }
const provider = (...drafts: unknown[]) =>
  vi.fn<typeof fetch>(async () =>
    Response.json({ choices: [{ message: { content: JSON.stringify(drafts.shift()) } }] }),
  )
const call = (kind: AiDiagramKind, prompt: string, fetch: ReturnType<typeof provider>) =>
  generateWithAi({ mode: 'generate', diagramType: kind, prompt }, config, new AbortController().signal, fetch)
const specOf = (answer: Awaited<ReturnType<typeof call>>) => ('spec' in answer ? answer.spec : undefined)

describe('论文图纸生成回归', () => {
  it('compacts framed use-case groups for the thesis page without changing dependencies', () => {
    const spec = {
      specVersion: 1,
      title: '档案管理系统用例图',
      systemBoundary: true,
      actors: [{ id: 'operator', name: '操作员' }],
      usecases: Array.from({ length: 16 }, (_, i) => ({ id: `case-${i}`, name: `档案操作${i + 1}` })),
      relations: Array.from({ length: 16 }, (_, i) => ({
        kind: i < 9 ? 'association' : 'include',
        source: i < 9 ? 'operator' : 'case-8',
        target: `case-${i}`,
      })),
      assumptions: [],
    }
    const original = compileSpec(spec, 1).document
    expect(thesisFigureFontWarning(original)).toMatch(/低于 6 pt/u)
    const candidate = fitUseCasePaper(original)?.document
    expect(candidate).toBeDefined()
    const connections = ({ edges }: typeof original) =>
      edges.map(({ id, source, target, kind }) => [id, source, target, kind])
    expect(connections(candidate!)).toEqual(connections(original))
    expect(thesisFigureFontWarning(candidate!)).toBeUndefined()
  })

  it('uses the explicit table owner, field list, and primary key in an attribute diagram', async () => {
    const fetch = provider({
      title: '候选人属性图',
      entities: [
        {
          id: 'admin',
          name: '候选人',
          attributes: [{ name: 'id', dataType: 'pk' }, { name: '用户名' }, { name: '多余字段' }],
        },
      ],
    })
    const answer = await call(
      'er',
      '画管理员实体属性图。中心矩形仅写实体「管理员」，逐个呈现详细表字段：id、用户名、角色。字段 id 是主键。图注为候选人，以数据表为准。',
      fetch,
    )
    const drawing = compileAiDraft('er', specOf(answer)).document
    expect(drawing.nodes.map(({ kind, label, erKey }) => [kind, label, erKey])).toEqual([
      ['erEntity', '管理员', undefined],
      ['erAttribute', 'id', 'pk'],
      ['erAttribute', '用户名', 'none'],
      ['erAttribute', '角色', 'none'],
    ])
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('recovers only explicit misplaced key markers and leaves an ordinary ID unmarked', async () => {
    const fetch = provider({
      title: '沟通信息属性图',
      entities: [
        {
          id: 'communication',
          name: '沟通信息',
          attributes: [
            { name: 'id', dataType: 'PRIMARY KEY' },
            { name: '账号', dataType: 'varchar(40)' },
            { name: 'other_id' },
          ],
        },
      ],
    })
    const answer = await call('er', '画沟通信息的属性图。', fetch)
    expect(specOf(answer)).toMatchObject({
      entities: [
        {
          attributes: [
            { name: 'id', key: 'pk' },
            { name: '账号', dataType: 'varchar(40)' },
            { name: 'other_id' },
          ],
        },
      ],
    })
    expect(specOf(answer)).not.toMatchObject({ entities: [{ attributes: [{ dataType: 'PRIMARY KEY' }] }] })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('requests a repair for an orphan and clears unsupported cardinalities after repair', async () => {
    const entities = [
      { id: 'company', name: '企业' },
      { id: 'job', name: '职位需求' },
      { id: 'commission', name: '佣金信息' },
    ]
    const evidence = '每个企业可以有多条职位需求'
    const publish = {
      name: '发布',
      participants: [
        { entity: 'company' },
        { entity: 'job', cardinality: 'N', cardinalityEvidence: evidence },
      ],
    }
    const draft = { title: '数据库E-R总图', entities, relationships: [publish] }
    const fetch = provider(draft, {
      ...draft,
      relationships: [
        publish,
        {
          name: '发放',
          participants: [
            { entity: 'company', cardinality: 'M' },
            { entity: 'commission', cardinality: 'N' },
          ],
        },
      ],
    })
    const answer = await call('er', `画数据库E-R总图。企业发放佣金并保存在佣金信息中。${evidence}。`, fetch)
    const drawing = compileAiDraft('er', specOf(answer)).document
    expect(drawing.erScope).toBe('system')
    expect(
      drawing.edges
        .filter(({ sourceMultiplicity }) => sourceMultiplicity)
        .map(({ sourceMultiplicity }) => sourceMultiplicity),
    ).toEqual(['N'])
    expect(drawing.edges.filter(({ kind }) => kind === 'erParticipation')).toHaveLength(4)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(String(fetch.mock.calls[1][1]?.body)).toContain('佣金信息')
  })

  it('treats CRUD as separate goals, extends optional behavior, and retains a required include', async () => {
    const usecases = [
      { id: 'manage', name: '管理候选人库' },
      { id: 'create', name: '添加候选人信息' },
      { id: 'find', name: '搜索候选人信息' },
      { id: 'post', name: '发布职位需求' },
      { id: 'select', name: '选择猎头' },
      { id: 'describe', name: '说明职位' },
    ]
    const fetch = provider({
      title: '招聘用例',
      actors: [{ id: 'operator', name: '用人方' }],
      usecases,
      relations: [
        { kind: 'association', source: 'operator', target: 'manage' },
        { kind: 'association', source: 'operator', target: 'post' },
        { kind: 'include', source: 'manage', target: 'create' },
        { kind: 'include', source: 'manage', target: 'find' },
        { kind: 'include', source: 'post', target: 'select' },
        { kind: 'include', source: 'post', target: 'describe' },
      ],
    })
    const answer = await call(
      'usecase',
      '管理候选人库支持添加候选人信息和搜索候选人信息。发布职位需求时可选择猎头。发布职位需求每次必须说明职位。',
      fetch,
    )
    expect(specOf(answer)).toMatchObject({
      relations: [
        { kind: 'association', source: 'operator', target: 'manage' },
        { kind: 'association', source: 'operator', target: 'post' },
        { kind: 'association', source: 'operator', target: 'create' },
        { kind: 'association', source: 'operator', target: 'find' },
        { kind: 'extend', source: 'select', target: 'post' },
        { kind: 'include', source: 'post', target: 'describe' },
      ],
    })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('splits a three-way action locally and retains all the original destination steps', async () => {
    const choices = [
      { guard: '企业', target: 'a' },
      { guard: '猎头', target: 'b' },
      { guard: '候选人', target: 'c' },
    ]
    const fetch = provider({
      title: '添加用户流程图',
      mode: 'plain',
      roles: [],
      steps: [
        { id: 'choose', kind: 'decision', label: '用户类型？', branches: choices },
        ...choices.map(({ guard, target }) => ({
          id: target,
          kind: 'action',
          label: '添加' + guard,
          next: '$end',
        })),
      ],
    })
    const answer = await call('activity', '画添加用户流程图。', fetch)
    expect(specOf(answer)).toMatchObject({
      steps: [
        { id: 'choose', branches: [choices[0], { guard: '其他情况', target: 'choose_case_2' }] },
        { id: 'choose_case_2', branches: choices.slice(1) },
        { id: 'a', next: '$end' },
        { id: 'b', next: '$end' },
        { id: 'c', next: '$end' },
      ],
    })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('gives an existing account a direct login path in a plain flowchart', async () => {
    const steps = [
      { id: 'register', kind: 'action', label: '进入注册界面', next: 'login', roleId: 'u' },
      { id: 'login', kind: 'action', label: '进入登录界面', next: '$end', roleId: 'u' },
    ]
    const fetch = provider({
      title: '注册登录流程图',
      mode: 'lanes',
      roles: [{ id: 'u', name: '用户' }],
      steps,
    })
    const answer = await call('activity', '画注册登录流程图。已有账号可登录。', fetch)
    expect(specOf(answer)).toMatchObject({
      mode: 'plain',
      roles: [],
      steps: [
        { kind: 'decision', branches: [{ target: 'login' }, { target: 'register' }] },
        { id: 'register' },
        { id: 'login' },
      ],
    })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('asks for a focused repair when a required role has no action in the swimlane', async () => {
    const roles = [
      { id: 'hunter', name: '猎头' },
      { id: 'candidate', name: '候选人' },
    ]
    const initial = {
      title: '候选人联系泳道图',
      mode: 'lanes',
      roles,
      steps: [{ id: 'contact', kind: 'action', label: '联系候选人', roleId: 'hunter', next: '$end' }],
    }
    const fetch = provider(initial, {
      ...initial,
      steps: [
        { ...initial.steps[0], next: 'reply' },
        { id: 'reply', kind: 'action', label: '回复意向', roleId: 'candidate', next: '$end' },
      ],
    })
    const answer = await call(
      'activity',
      '猎头和候选人各一个泳道。猎头联系候选人，然后候选人回复意向。',
      fetch,
    )
    expect(specOf(answer)).toMatchObject({ steps: [{ id: 'contact' }, { id: 'reply', roleId: 'candidate' }] })
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(String(fetch.mock.calls[1][1]?.body)).toContain('没有业务动作')
  })

  it('repairs a sequence message sent to the wrong object when the source explicitly names the endpoint', async () => {
    const lifelines = [
      { id: 'company', name: '企业' },
      { id: 'headhunter', name: '猎头' },
      { id: 'job', name: '职位需求' },
    ]
    const message = {
      type: 'message',
      kind: 'sync',
      source: 'company',
      target: 'headhunter',
      label: '提交修改',
    }
    const fetch = provider(
      { title: '咨询时序图', lifelines, steps: [message] },
      { title: '咨询时序图', lifelines, steps: [{ ...message, target: 'job' }] },
    )
    const answer = await call('sequence', '画咨询时序图。\n「企业」→「职位需求」：「提交修改」', fetch)
    expect(specOf(answer)).toMatchObject({ steps: [{ target: 'job' }] })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('selects a horizontal left-to-right structure for a WBS without model-specific options', async () => {
    const fetch = provider({
      title: 'Project Work Breakdown',
      root: 'PMS',
      functions: [
        { id: 'analysis', name: 'System Analysis' },
        { id: 'account', name: 'Create Account', parent: 'analysis' },
      ],
    })
    const answer = await call('functionTree', 'Draw the project WBS.', fetch)
    const { document } = compileAiDraft('functionTree', specOf(answer))
    expect(document.nodes[1].functionTextHorizontal).toBe(true)
    expect(document.nodes.map(({ x }) => x)).toEqual([0, 336, 626])
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})
