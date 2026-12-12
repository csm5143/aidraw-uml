import { sourceErPrimaryKeys } from './chen-attribute-source'
import { assertErOverview } from '../../server/source-semantics'
import { describe, expect, it, vi } from 'vitest'
import { generateWithAi } from '../../server/diagram-ai'
import { EditorEngine } from '../core/editor'
import { edgeAnnotations, edgePathLengths } from '../core/annotations'
import { emptyDiagram, makeEdge, makeNode, validateDiagram } from '../core/model'
import { nodeParts } from '../core/notation'
import { renderSvg } from '../export/export'
import { chatTarget } from './ai-chat-target'
import { compileAiDraft } from './ai-draft'
import { applyLocalEdit, buildLocalEdit } from './ai-local-edit'
import { compileEr, validateErDraft } from './er-draft'
import { inspectAiRoutes, measureAiRoutes, routePoints } from './ai-route-checks'

const entities = [
  {
    id: 'student',
    name: '学生',
    module: '人员管理',
    attributes: [{ name: '学号', dataType: 'varchar(20)', key: 'pk' }],
  },
  {
    id: 'record',
    name: '借用记录',
    module: '设备借用',
    attributes: [
      { name: '记录号', key: 'pk' },
      { name: '学生学号', key: 'fk' },
    ],
  },
]
const relationship = {
  name: '提交',
  participants: [
    { entity: 'student', cardinality: '1' },
    { entity: 'record', cardinality: '0..*' },
  ],
}
const example = { title: '设备借用 E-R 图', entities, relationships: [relationship] }

describe('E-R diagrams', () => {
  it('reports a contact in the middle of a bent participation line', () => {
    const document = emptyDiagram('er')
    const centered = (kind: 'erEntity' | 'erRelationship', x: number, y: number) => {
      const node = makeNode(kind, { x: 0, y: 0 })
      return { ...node, x: x - node.width / 2, y: y - node.height / 2 }
    }
    const a = centered('erEntity', 100, 140)
    const b = centered('erEntity', 325, 240)
    const first = centered('erRelationship', 425, 400)
    const second = centered('erRelationship', 525, 40)
    document.nodes = [a, b, first, second]
    document.edges = [
      { ...makeEdge(a.id, first.id, 'erParticipation'), routing: 'manual', vertices: [{ x: 425, y: 140 }] },
      makeEdge(b.id, second.id, 'erParticipation'),
    ]
    expect(inspectAiRoutes(document)).toContainEqual(expect.objectContaining({ kind: '连线交叉' }))
  })
  it('groups attributes around the outside of a short Chen overview', () => {
    const { document } = compileEr({
      title: '选修 E-R 总图', scope: 'system', notation: 'chen',
      entities: [
        { id: 'student', name: '学生', attributes: [{ name: '学号', key: 'pk' }, { name: '姓名' }] },
        { id: 'course', name: '课程', attributes: [{ name: '课程号' }, { name: '课程名' }] },
        { id: 'teacher', name: '教师', attributes: [{ name: '教师编号' }, { name: '教师姓名' }] },
      ],
      relationships: [
        { name: '选修', attributes: [{ name: '成绩' }], participants: [
          { entity: 'student', cardinality: 'M' }, { entity: 'course', cardinality: 'N' },
        ] },
        { name: '讲授', participants: [{ entity: 'teacher', cardinality: '1' }, { entity: 'course', cardinality: 'N' }] },
      ],
    })
    const item = (label: string) => document.nodes.find((node) => node.label === label)!
    expect(item('学生').y).toBe(item('课程').y)
    expect(item('教师').x).toBe(item('课程').x)
    expect(item('学号').x).toBe(item('姓名').x)
    expect(item('学号').x).toBeLessThan(item('学生').x)
    expect(item('课程号').y).toBe(item('课程名').y)
    expect(item('课程号').y).toBeLessThan(item('课程').y)
    expect(item('教师编号').y).toBe(item('教师姓名').y)
    expect(document.edges.find(({ target }) => target === item('成绩').id)?.source).toBe(item('选修').id)
    expect(measureAiRoutes(document).crossings).toBe(0)
    expect(inspectAiRoutes(document).some(({ kind }) => kind === '连线穿过图形')).toBe(false)
  })

  it('uses entity-end counts and keeps role names only for a self-relationship in a Chen overview', () => {
    const { document } = compileEr({
      title: '教学 E-R 总图', scope: 'system', notation: 'chen',
      entities: [{ id: 'student', name: '学生' }, { id: 'course', name: '课程' }],
      relationships: [
        { name: '选修', participants: [
          { entity: 'student', role: '学生', cardinality: '*' },
          { entity: 'course', role: '课程', cardinality: '*' },
        ] },
        { name: '先修', participants: [
          { entity: 'course', role: '先修课', cardinality: '1' },
          { entity: 'course', role: '后续课', cardinality: 'N' },
        ] },
      ],
    })
    const nodes = new Map(document.nodes.map((node) => [node.id, node.label]))
    expect(document.edges.map((edge) => [nodes.get(edge.target), edge.sourceRole, edge.sourceMultiplicity])).toEqual([
      ['选修', undefined, 'M'], ['选修', undefined, 'N'],
      ['先修', '先修课', '1'], ['先修', '后续课', 'N'],
    ])
  })

  it('lays out independent entity attribute groups with straight spokes and no invented relation', () => {
    const { document } = compileEr({
      title: '菜单及餐次安排实体属性图',
      entities: [
        {
          id: 'menu',
          name: '菜单',
          attributes: ['菜单编号', '标题与说明', '创建者身份', '起止日期', '内容版本', '成员集合'].map(
            (name) => ({ name }),
          ),
        },
        {
          id: 'meal',
          name: '餐次安排',
          attributes: [
            '安排编号',
            '来源条目编号',
            '菜谱编号',
            '安排日期',
            '餐次标识',
            '食材快照',
            '准备状态',
          ].map((name) => ({ name })),
        },
      ],
    })
    const nodes = new Map(document.nodes.map((node) => [node.id, node]))
    const center = (node: NonNullable<ReturnType<typeof nodes.get>>) => [
      node.x + node.width / 2,
      node.y + node.height / 2,
    ]
    expect(document.edges).toHaveLength(13)
    for (const entity of document.nodes.filter((node) => node.kind === 'erEntity')) {
      const [x, y] = center(entity)
      const positions = document.edges
        .filter((edge) => edge.source === entity.id)
        .map(({ target }) => center(nodes.get(target)!))
      expect(positions.some(([ax]) => ax < x)).toBe(true)
      expect(positions.some(([ax]) => ax > x)).toBe(true)
      expect(positions.some(([, ay]) => ay < y)).toBe(true)
      expect(positions.some(([, ay]) => ay > y)).toBe(true)
    }
    expect(
      document.edges.every((edge) => edge.kind === 'erAttributeLink' && edge.routing === 'straight'),
    ).toBe(true)
    expect(inspectAiRoutes(document)).toEqual([])
  })

  it('keeps textbook cardinalities on the correct ends and attributes on their relationship', () => {
    const { document } = compileEr({
      title: '选课系统 E-R 图',
      scope: 'system',
      entities: [
        { id: 'dept', name: '系', attributes: [{ name: '名称' }] },
        {
          id: 'student',
          name: '学生',
          attributes: ['学号', '姓名', '性别', '年龄', '平均成绩'].map((name) => ({ name })),
        },
        { id: 'course', name: '课程', attributes: ['课程号', '课程名', '教师号'].map((name) => ({ name })) },
      ],
      relationships: [
        {
          name: '拥有',
          participants: [
            { entity: 'dept', cardinality: '1' },
            { entity: 'student', cardinality: 'N' },
          ],
        },
        {
          name: '开设',
          participants: [
            { entity: 'dept', cardinality: '1' },
            { entity: 'course', cardinality: 'N' },
          ],
        },
        {
          name: '选修',
          participants: [
            { entity: 'student', cardinality: 'm' },
            { entity: 'course', cardinality: 'n' },
          ],
          attributes: [{ name: '成绩' }],
        },
      ],
    })
    const elective = document.nodes.find((node) => node.label === '选修')!
    const grade = document.nodes.find((node) => node.label === '成绩')!
    const ends = document.edges.filter((edge) => edge.target === elective.id)
    expect(
      ends.map((edge) => [
        document.nodes.find((node) => node.id === edge.source)?.label,
        edge.sourceMultiplicity,
      ]),
    ).toEqual([
      ['学生', 'M'],
      ['课程', 'N'],
    ])
    expect(document.edges.find((edge) => edge.target === grade.id)).toMatchObject({
      kind: 'erAttributeLink',
      source: elective.id,
    })
    expect(inspectAiRoutes(document)).toEqual([])
    for (const edge of document.edges.filter(({ kind }) => kind === 'erParticipation')) {
      const ends = edgePathLengths(routePoints(document, edge))
      const cardinality = edgeAnnotations(edge, ends.length, ends).find(
        ({ text }) => text === edge.sourceMultiplicity,
      )!
      expect(cardinality.distance * ends.length).toBeGreaterThanOrEqual(36)
    }
    expect(
      buildLocalEdit(document, [
        { type: 'editRelation', id: ends[0].id, fields: { sourceMultiplicity: 'n' } },
      ]).document.edges.find(({ id }) => id === ends[0].id)?.sourceMultiplicity,
    ).toBe('N')
    const svg = renderSvg(document, {}).svg
    expect(svg).toMatch(/>M<\/tspan>|>M<\/text>/)
    expect(svg).toMatch(/>N<\/tspan>|>N<\/text>/)
  })

  it('compiles Chen shapes, underlines the key, and labels the counted ends', () => {
    const { document } = compileAiDraft('er', example)
    expect(document.diagramType).toBe('er')
    expect(document.erScope).toBe('module')
    const names = new Map(document.nodes.map((node) => [node.id, node.label]))
    const primary = document.nodes.find(({ label }) => label === '学号')!
    expect(nodeParts(primary)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ tag: 'ellipse' }),
        expect.objectContaining({
          tag: 'text',
          attrs: expect.objectContaining({ textDecoration: 'underline' }),
        }),
      ]),
    )
    const relation = document.nodes.find(({ kind }) => kind === 'erRelationship')!
    expect(nodeParts(relation)[0].tag).toBe('path')
    expect(
      document.edges
        .filter(({ kind }) => kind === 'erParticipation')
        .map((edge) => [names.get(edge.source), names.get(edge.target), edge.sourceMultiplicity]),
    ).toEqual([
      ['学生', '提交', '1'],
      ['借用记录', '提交', '0..*'],
    ])
    const svg = renderSvg(document, {}).svg
    expect(svg).toContain('text-decoration="underline"')
    expect(svg).toContain('0..*')
    expect(validateDiagram(JSON.parse(JSON.stringify(document)))).toEqual(document)
  })

  it.each(['module', 'system'] as const)('keeps Chen entity names separate from their %s metadata', (scope) => {
    const { document } = compileEr({ ...example, scope, notation: 'chen', entities: [{ ...entities[0], module: '学生' }, entities[1]] })
    const names = document.nodes.filter(({ kind }) => kind === 'erEntity')
    for (const node of names) {
      expect(node.erModule).toBeTruthy()
      expect(nodeParts(node).filter(({ tag }) => tag === 'text').map(({ text }) => text)).toEqual([node.label])
    }
    const svg = renderSvg(document).svg
    expect(svg).not.toContain('设备借用</text>')
    expect(svg.match(/>学生<\/text>/g)).toHaveLength(1)
  })

  it('keeps one shared table in a system diagram and exports key and crow-foot notation', () => {
    const { document } = compileEr({ ...example, scope: 'system', notation: 'crow' })
    expect(document.nodes).toHaveLength(2)
    expect(document.erScope).toBe('system')
    expect(new Set(document.nodes.map(({ erModule }) => erModule))).toEqual(new Set(['设备借用', '人员管理']))
    const edge = document.edges[0]
    expect(edge).toMatchObject({ kind: 'erForeignKey', sourceMultiplicity: '1', targetMultiplicity: '0..*' })
    const svg = renderSvg(document, {}).svg
    expect(svg).toContain('PK  学号')
    expect(svg).toContain('FK  学生学号')
    expect(svg).toContain('marker-start="url(#er-one)"')
    expect(svg).toContain('marker-end="url(#er-optional-many)"')
  })

  it('checks unknown endpoints, duplicate names, and unsupported table relationships', () => {
    expect(() =>
      validateErDraft({
        ...example,
        relationships: [{ ...relationship, participants: [{ entity: 'nope' }, { entity: 'student' }] }],
      }),
    ).toThrow('不存在')
    expect(() =>
      validateErDraft({ ...example, entities: [...entities, { ...entities[0], id: 'same' }] }),
    ).toThrow('实体名称重复')
    expect(() =>
      validateErDraft({
        ...example,
        notation: 'crow',
        relationships: [{ ...relationship, attributes: [{ name: '日期' }] }],
      }),
    ).toThrow('关联表')
    const draft = compileEr({
      ...example,
      relationships: [{ ...relationship, participants: [{ entity: 'student' }, { entity: 'record' }] }],
    })
    expect(draft.warnings.some((warning) => warning.includes('未标基数'))).toBe(true)
    expect(draft.document.edges.every((edge) => edge.sourceMultiplicity === undefined)).toBe(true)
  })

  it('supports a local table-field edit and rejects a duplicate without altering the base', () => {
    const { document } = compileEr({ ...example, notation: 'crow' })
    const table = document.nodes.find((node) => node.label === '借用记录')!
    const operation = { type: 'setErColumn', id: table.id, fields: { name: '归还日期', dataType: 'date' } }
    const candidate = buildLocalEdit(document, [operation])
    expect(candidate.document.nodes.find(({ id }) => id === table.id)!.erColumns?.at(-1)).toMatchObject(
      operation.fields,
    )
    expect(() => buildLocalEdit(candidate.document, [operation])).toThrow('字段名称或编号重复')
    const engine = new EditorEngine(document)
    expect(applyLocalEdit(engine, document, candidate)).toBe(true)
    engine.undo()
    expect(engine.getSnapshot().document.nodes).toEqual(document.nodes)
  })

  it('routes 系统ER图 to the same native AI compiler and edits existing E-R aliases', async () => {
    const response = async () =>
      Response.json({ choices: [{ message: { content: JSON.stringify(example) } }] })
    const answer = await generateWithAi(
      { mode: 'chat', prompt: '画一张系统ER图，标题为设备借用 E-R 图', attachments: [], history: [] },
      { baseUrl: 'https://model.example', apiKey: 'test', model: 'test' },
      new AbortController().signal,
      response,
    )
    expect(answer).toMatchObject({ action: 'generate', diagramType: 'er', spec: { scope: 'system' } })
    const diagram = { id: 'er', kind: 'er' as const, title: '设备数据模型' }
    expect(chatTarget('在「ER图」中添加借用日期', [diagram])).toMatchObject({ action: 'target', diagram })
  })

  it('verifies faint underlines from the image without assigning keys to unmarked IDs', async () => {
    const spec = {
      title: '图片 E-R 图',
      entities: [
        { id: 'a', name: '项目', attributes: [{ name: '项目编号' }] },
        { id: 'b', name: '分类', attributes: [{ name: '分类编号', key: 'none' }] },
      ],
    }
    const completion = (value: unknown) =>
      Response.json({ choices: [{ message: { content: JSON.stringify(value) } }] })
    const call = vi
      .fn()
      .mockResolvedValueOnce(completion(spec))
      .mockResolvedValueOnce(
        completion({
          marks: [
            { id: 1, underline: 'visible' },
            { id: 2, underline: 'absent' },
          ],
        }),
      )
    const answer = await generateWithAi(
      {
        mode: 'chat',
        prompt: '参考附件画一张 Chen E-R 图',
        history: [],
        attachments: [{ type: 'image', mime: 'image/jpeg', name: 'test.jpg', data: 'AAAA' }],
      },
      { baseUrl: 'https://model.example', apiKey: 'test', model: 'test' },
      new AbortController().signal,
      call,
    )
    expect(call).toHaveBeenCalledTimes(2)
    expect(answer).toMatchObject({
      action: 'generate',
      diagramType: 'er',
      spec: {
        entities: [
          { id: 'a', attributes: [{ name: '项目编号', key: 'pk' }] },
          { id: 'b', attributes: [{ name: '分类编号', key: 'none' }] },
        ],
      },
    })
  })

  it('asks which keys are marked when both passes miss the photo underlines', async () => {
    const completion = (value: unknown) =>
      Response.json({ choices: [{ message: { content: JSON.stringify(value) } }] })
    const call = vi
      .fn()
      .mockResolvedValueOnce(
        completion({
          title: '照片 E-R 图',
          entities: [{ id: 'a', name: '项目', attributes: [{ name: '项目编号' }] }],
        }),
      )
      .mockResolvedValueOnce(completion({ marks: [{ id: 1, underline: 'absent' }] }))
    const answer = await generateWithAi(
      {
        mode: 'chat',
        prompt: '参考照片画一张 Chen E-R 图，照图识别主键',
        history: [],
        attachments: [{ type: 'image', mime: 'image/jpeg', name: 'test.jpg', data: 'AAAA' }],
      },
      { baseUrl: 'https://model.example', apiKey: 'test', model: 'test' },
      new AbortController().signal,
      call,
    )
    expect(answer).toMatchObject({
      action: 'question',
      message: expect.stringContaining('「项目」的「项目编号」'),
    })
  })
})


it('recovers explicit table primary keys without guessing keys or inventing links for declared standalone tables', () => {
  const facts = [
    '各表的 id 均为资料明确给出的主键。',
    '字典表为独立表。',
    '表 4-1 客户表\n字段名称 | 项目名称 | 主键\ncustomer_code | 客户编号 | 是\nref | 引用编号 | 否',
  ]
  const draft = validateErDraft({
    title: '数据库表关系', scope: 'system', notation: 'crow', entities: [
      { id: 'customer', name: '客户', attributes: [{ name: '客户编号', key: 'none' }, { name: 'ref' }] },
      { id: 'order', name: '订单', attributes: [{ name: 'id', key: 'none' }, { name: 'user_id' }] },
      { id: 'dictionary', name: '字典', attributes: [{ name: 'id' }] },
    ], relationships: [{ name: '创建订单', participants: [{ entity: 'customer', role: '被引用客户' },
      { entity: 'order', role: '订单' }] }],
  })
  const sourced = sourceErPrimaryKeys(draft, facts)
  expect(() => assertErOverview(sourced, facts)).not.toThrow()
  expect(() => assertErOverview(sourced, [])).toThrow('字典')
  const { document } = compileEr(sourced)
  expect(document.edges).toHaveLength(1)
  expect(document.edges[0].sourceRole).toBeUndefined()
  expect(document.edges[0].targetRole).toBeUndefined()
  const svg = renderSvg(document).svg
  expect(svg).toContain('PK  客户编号')
  expect(svg.match(/PK  id</gu)).toHaveLength(2)
  expect(svg).not.toContain('PK  user_id')
})
