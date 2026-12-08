import { expect, it } from 'vitest'
import { inspectDrawing } from '../core/checks'
import { compileAiDraft } from './ai-draft'
import { collectionCoverageIssues } from './ai-collection'
import { attributeSource, explicitAttributePlan, reconcileAttributeDraft } from './chen-attribute-source'
import { modelChecksSchema } from './draft-checks'
import { validateErDraft } from './er-draft'

const item = '分为炉体和测量两组。炉体参考铭牌编号、温度和备注。测量参考读数及备注，字段对应表8.2。'
const brief = '生成共一张 Chen 实体属性图。\n1. 「炉体与测量属性图」' + item
const tables = [
  '表8.1　炉体字段',
  '字段名\t字段含义\t主键',
  'tag\t铭牌编号\t否',
  'inlet\t入口温度\t否',
  'outlet\t出口温度\t否',
  'note\t备注\t否',
  '表8.2　测量字段',
  '字段名',
  '字段含义',
  '是否主键',
  'key',
  '测量键',
  '是',
  'value',
  '读数',
  '否',
  'note',
  '备注',
  '否',
].join('\n')

it('keeps an explicit inventory verbatim and defers incomplete or mixed plans', () => {
  expect(explicitAttributePlan(brief)?.tasks).toEqual([
    { kind: 'er', title: '炉体与测量属性图', requirements: item },
  ])
  expect(explicitAttributePlan(brief.replace('共一张', '共两张'))).toBeUndefined()
  expect(explicitAttributePlan(brief.replace('炉体和测量两组', '炉体和物料两组'))).toBeUndefined()
  expect(explicitAttributePlan(brief + '\n2. 「送检活动图」')).toBeUndefined()
})

it('checks key evidence and independently owned table rows before display', () => {
  const requirements = item.replace(
    '炉体参考铭牌编号、温度和备注。',
    '炉体参考铭牌编号、温度和备注，见表8.1。',
  )
  const { groups } = attributeSource(requirements, [tables])
  const wrong = validateErDraft({
    title: '属性图',
    entities: [
      {
        id: 'a',
        name: '炉体',
        attributes: [{ name: '铭牌编号', key: 'pk' }, { name: '温度' }, { name: '备注' }],
      },
      { id: 'b', name: '测量', attributes: [{ name: '读数' }, { name: '备注' }] },
    ],
  })
  const issues = (spec: typeof wrong) =>
    collectionCoverageIssues({
      kind: 'er',
      title: '属性图',
      requirements,
      candidate: compileAiDraft('er', spec),
      draftChecks: groups,
    })
  expect(issues(wrong).join(' ')).toMatch(/铭牌编号.*主键依据/)
  expect(issues(wrong).join(' ')).toContain('入口温度')
  expect(issues(wrong).join(' ')).toContain('测量键')
  const fixed = reconcileAttributeDraft(wrong, groups)
  expect(fixed.entities.map((e) => e.attributes.map((a) => [a.name, a.key]))).toEqual([
    [
      ['铭牌编号', 'none'],
      ['备注', 'none'],
      ['入口温度', 'none'],
      ['出口温度', 'none'],
    ],
    [
      ['读数', 'none'],
      ['备注', 'none'],
      ['测量键', 'pk'],
    ],
  ])
  expect(issues(fixed)).toEqual([])
  expect(reconcileAttributeDraft(fixed, groups)).toEqual(fixed)
  const doc = compileAiDraft('er', fixed).document
  expect(inspectDrawing(doc).some((i) => /重复使用属性名|有同名图形/u.test(i.message))).toBe(false)
  const sameOwner = doc.nodes.find((n) => n.label === '出口温度')!
  sameOwner.label = '入口温度'
  expect(inspectDrawing(doc).some((i) => i.code === 'er.duplicate-attribute')).toBe(true)
  expect(modelChecksSchema.parse(groups)).toEqual([])
})

it('keeps different physical fields with the same meaning and qualifies a document key separately from a business alias', () => {
  const { groups } = attributeSource('证书参考证书编号和时间，字段对应表4。', [
    'MongoDB\n表4 证书集合\n字段名|说明\n_id / serial|证书编号\ncreated|时间\nchanged|时间',
  ])
  expect(groups[0].fields.map((f) => f.name)).toEqual([
    '证书编号（_id）',
    '证书编号（serial）',
    '时间（created）',
    '时间（changed）',
  ])
  expect(groups[0].primary).toContain('证书编号（_id）')
  expect(groups[0].primary).not.toContain('证书编号（serial）')
})
