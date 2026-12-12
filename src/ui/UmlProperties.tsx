import { messageRange, activationRange, dividerRange } from '../core/constraints'
import { useState, useRef } from 'react'
import { NameField, NumberField } from './Fields'
import type {
  Diagram,
  DiagramNode,
  DiagramEdge,
  ClassMember,
  ObjectSlot,
  RelationKind,
  CommunicationMessage,
} from '../core/model'
import { compareMessageNumbers } from '../core/communication'
import { isCompositeConnector } from '../core/composite'
import { chenCardinalities, erCardinalities, erKeyNames, erKeys, hasErCardinality } from '../core/er'
import {
  profileAttributeText,
  profileConstraintLabel,
  profileMemberLimit,
  type ProfileStereotype,
} from '../core/profile'
import { newId, relationNames } from '../core/model'
import { canConnect, diagramDefinitions, edgeDiagramType } from '../core/uml'
import { contentSize, memberText } from '../core/notation'
import type { EditorEngine } from '../core/editor'
import { EdgeAppearance, EdgeLabelPosition, EdgeTypography, type PropertyTab } from './PropertyAppearance'
type Run = (fn: () => unknown) => void
function ClassMemberInput({ nodeId, engine }: { nodeId: string; engine: EditorEngine }) {
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const composing = useRef(false)
  return (
    <details className="member-row">
      <summary>批量添加成员</summary>
      <label className="uml-text-property">
        <span>每行一条属性或操作</span>
        <textarea
          aria-label="批量成员"
          aria-invalid={!!error}
          placeholder={'- 编号: String\n+ 审核(结果: String): void'}
          rows={4}
          value={value}
          onChange={(event) => {
            setValue(event.target.value)
            setError('')
          }}
          onCompositionStart={() => {
            composing.current = true
          }}
          onCompositionEnd={() => {
            composing.current = false
          }}
        />
      </label>
      {error && (
        <p className="activity-inline-error" role="alert">
          {error}
        </p>
      )}
      <button
        className="button full"
        disabled={!value.trim()}
        onClick={() => {
          try {
            if (composing.current) throw Error('请先完成输入法组词。')
            engine.appendClassMembers(nodeId, value)
            setValue('')
            setError('')
          } catch (error) {
            setError(error instanceof Error ? error.message : '暂时无法添加成员。')
          }
        }}
      >
        添加成员
      </button>
    </details>
  )
}
function TextProperty({
  label,
  value,
  engine,
  apply,
}: {
  label: string
  value: string
  engine: EditorEngine
  apply: (value: string) => void
}) {
  return (
    <label className="uml-text-property">
      <span>{label}</span>
      <NameField engine={engine} label={label} value={value} apply={apply} />
    </label>
  )
}
function InstanceProperties({ node, engine, run }: { node: DiagramNode; engine: EditorEngine; run: Run }) {
  const instance = node.instance!
  const current = () => engine.getSnapshot().document.nodes.find((item) => item.id === node.id)!.instance!
  const saveSlots = (slots: ObjectSlot[]) =>
    engine.updateNode(node.id, { instance: { ...current(), slots } }, '修改实例属性')
  const editSlot = (id: string, patch: Partial<ObjectSlot>) =>
    saveSlots(current().slots.map((slot) => (slot.id === id ? { ...slot, ...patch } : slot)))
  return (
    <section className="property-section">
      <TextProperty
        label="所属类"
        value={instance.className}
        engine={engine}
        apply={(className) =>
          engine.updateNode(node.id, { instance: { ...current(), className } }, '修改所属类')
        }
      />
      <div className="section-title">
        <h4>属性值</h4>
        <button
          type="button"
          className="button compact"
          disabled={instance.slots.length >= 24}
          onClick={() =>
            run(() => {
              const slots = current().slots
              let number = 1
              while (slots.some((slot) => slot.name === `属性${number}`)) number++
              saveSlots([...slots, { id: newId(), name: `属性${number}`, value: '' }])
            })
          }
        >
          添加属性
        </button>
      </div>
      {instance.slots.map((slot, index) => (
        <details className="member-row" key={slot.id}>
          <summary>{slot.value ? `${slot.name} = ${slot.value}` : slot.name}</summary>
          <TextProperty
            label={`属性名称 ${index + 1}`}
            value={slot.name}
            engine={engine}
            apply={(name) => editSlot(slot.id, { name })}
          />
          <TextProperty
            label={`属性值 ${index + 1}`}
            value={slot.value}
            engine={engine}
            apply={(value) => editSlot(slot.id, { value })}
          />
          <button
            type="button"
            className="button danger"
            onClick={() => run(() => saveSlots(current().slots.filter((item) => item.id !== slot.id)))}
          >
            删除属性
          </button>
        </details>
      ))}
    </section>
  )
}
function StereotypeProperties({ node, engine, run }: { node: DiagramNode; engine: EditorEngine; run: Run }) {
  const stereotype = node.stereotype!
  const current = () => engine.getSnapshot().document.nodes.find((entry) => entry.id === node.id)!.stereotype!
  const save = (patch: Partial<ProfileStereotype>) =>
    engine.updateNode(node.id, { stereotype: { ...current(), ...patch } }, '修改构造型')
  const editAttribute = (id: string, patch: Partial<ProfileStereotype['attributes'][number]>) =>
    save({
      attributes: current().attributes.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)),
    })
  return (
    <>
      <section className="property-section">
        <div className="section-title">
          <h4>属性</h4>
          <button
            type="button"
            className="button compact"
            disabled={stereotype.attributes.length >= profileMemberLimit}
            onClick={() =>
              run(() => {
                const { attributes } = current()
                let number = 1
                while (attributes.some((entry) => entry.name === `属性${number}`)) number++
                save({
                  attributes: [
                    ...attributes,
                    { id: newId(), name: `属性${number}`, type: 'String', defaultValue: '' },
                  ],
                })
              })
            }
          >
            添加属性
          </button>
        </div>
        {stereotype.attributes.map((attribute) => (
          <details className="member-row" key={attribute.id}>
            <summary>{profileAttributeText(attribute)}</summary>
            <TextProperty
              label="属性名称"
              engine={engine}
              value={attribute.name}
              apply={(name) => editAttribute(attribute.id, { name })}
            />
            <TextProperty
              label="属性类型"
              engine={engine}
              value={attribute.type}
              apply={(type) => editAttribute(attribute.id, { type })}
            />
            <TextProperty
              label="默认值"
              engine={engine}
              value={attribute.defaultValue}
              apply={(defaultValue) => editAttribute(attribute.id, { defaultValue })}
            />
            <button
              type="button"
              className="button danger"
              onClick={() =>
                run(() => save({ attributes: current().attributes.filter(({ id }) => id !== attribute.id) }))
              }
            >
              删除属性
            </button>
          </details>
        ))}
      </section>
      <section className="property-section">
        <div className="section-title">
          <h4>约束</h4>
          <button
            type="button"
            className="button compact"
            disabled={stereotype.constraints.length >= profileMemberLimit}
            onClick={() =>
              run(() => save({ constraints: [...current().constraints, { id: newId(), text: '约束条件' }] }))
            }
          >
            添加约束
          </button>
        </div>
        {stereotype.constraints.map((constraint) => (
          <details className="member-row" key={constraint.id}>
            <summary>{profileConstraintLabel(constraint.text)}</summary>
            <TextProperty
              label="约束内容"
              engine={engine}
              value={constraint.text}
              apply={(text) =>
                save({
                  constraints: current().constraints.map((entry) =>
                    entry.id === constraint.id ? { ...entry, text } : entry,
                  ),
                })
              }
            />
            <button
              type="button"
              className="button danger"
              onClick={() =>
                run(() =>
                  save({ constraints: current().constraints.filter(({ id }) => id !== constraint.id) }),
                )
              }
            >
              删除约束
            </button>
          </details>
        ))}
      </section>
    </>
  )
}

export function UmlNodeProperties({
  node,
  engine,
  run,
}: {
  node: DiagramNode
  engine: EditorEngine
  run: Run
}) {
  const patch = (value: Partial<DiagramNode>) => engine.updateNode(node.id, value)
  const text = (label: string, value: string, apply: (v: string) => void) => (
    <TextProperty key={label} label={label} value={value} engine={engine} apply={apply} />
  )
  return (
    <>
      {(node.kind === 'dfdProcess' || node.kind === 'dfdStore') && (
        <section className="property-section">
          {text('编号', node.dfdNumber ?? '', (dfdNumber) => patch({ dfdNumber }))}
        </section>
      )}
      {(node.kind === 'erEntity' || node.kind === 'erTable') && (
        <section className="property-section">
          {text('业务模块', node.erModule ?? '', (erModule) => patch({ erModule }))}
        </section>
      )}
      {node.kind === 'erAttribute' && (
        <section className="property-section">
          <ErKeyField label="属性键" value={node.erKey} onChange={(erKey) => run(() => patch({ erKey }))} />
        </section>
      )}
      {node.erColumns && <ErColumns node={node} engine={engine} run={run} />}
      {node.instance && <InstanceProperties node={node} engine={engine} run={run} />}
      {node.stereotype && <StereotypeProperties node={node} engine={engine} run={run} />}
      {node.kind === 'compositePart' && (
        <section className="property-section">
          {text('部件类型', node.partType ?? '', (partType) => patch({ partType }))}
        </section>
      )}
      {node.classifier && (
        <>
          <section className="property-section">
            <label className="check-label">
              <input
                type="checkbox"
                checked={node.classifier.abstract}
                onChange={(e) =>
                  run(() => patch({ classifier: { ...node.classifier!, abstract: e.target.checked } }))
                }
              />
              抽象类型
            </label>
          </section>
          <section className="property-section">
            <ClassMemberInput key={node.id} nodeId={node.id} engine={engine} />
          </section>
          {(['attributes', 'operations'] as const).map((key) => {
            const c = node.classifier!,
              rows = c[key]
            const update = (id: string, value: Partial<ClassMember>) =>
              patch({ classifier: { ...c, [key]: rows.map((m) => (m.id === id ? { ...m, ...value } : m)) } })
            return (
              <section className="property-section" key={key}>
                <div className="section-title">
                  <h4>{key === 'attributes' ? '属性' : '操作'}</h4>
                  <button
                    className="button compact"
                    aria-label={key === 'attributes' ? '添加属性' : '添加操作'}
                    onClick={() =>
                      run(() =>
                        patch({
                          classifier: {
                            ...c,
                            [key]: [
                              ...rows,
                              {
                                id: newId(),
                                name: key === 'attributes' ? 'attribute' : 'operation',
                                type: key === 'attributes' ? 'String' : 'void',
                                visibility: key === 'attributes' ? '-' : '+',
                                ...(key === 'operations' ? { parameters: '' } : {}),
                              },
                            ],
                          },
                        }),
                      )
                    }
                  >
                    ＋
                  </button>
                </div>
                {rows.map((m, i) => (
                  <details className="member-row" key={m.id}>
                    <summary>{memberText(m, key === 'operations')}</summary>
                    {text('成员名称', m.name, (v) => update(m.id, { name: v.trim() }))}
                    {text(key === 'operations' ? '返回类型' : '属性类型', m.type, (v) =>
                      update(m.id, { type: v }),
                    )}
                    {key === 'operations' &&
                      text('参数', m.parameters ?? '', (v) => update(m.id, { parameters: v }))}
                    <label className="select-label">
                      可见性
                      <select
                        aria-label="成员可见性"
                        value={m.visibility}
                        onChange={(e) =>
                          run(() => update(m.id, { visibility: e.target.value as ClassMember['visibility'] }))
                        }
                      >
                        {['+', '-', '#', '~'].map((v) => (
                          <option key={v}>{v}</option>
                        ))}
                      </select>
                    </label>
                    <div className="member-actions">
                      <label>
                        <input
                          type="checkbox"
                          checked={m.static ?? false}
                          onChange={(e) => run(() => update(m.id, { static: e.target.checked }))}
                        />
                        静态
                      </label>
                      {key === 'operations' && (
                        <label>
                          <input
                            type="checkbox"
                            checked={m.abstract ?? false}
                            onChange={(e) => run(() => update(m.id, { abstract: e.target.checked }))}
                          />
                          抽象
                        </label>
                      )}
                    </div>
                    <div className="member-actions">
                      <button
                        className="button"
                        disabled={!i}
                        onClick={() =>
                          run(() => {
                            const next = [...rows]
                            ;[next[i - 1], next[i]] = [next[i], next[i - 1]]
                            patch({ classifier: { ...c, [key]: next } })
                          })
                        }
                      >
                        上移
                      </button>
                      <button
                        className="button"
                        disabled={i === rows.length - 1}
                        onClick={() =>
                          run(() => {
                            const next = [...rows]
                            ;[next[i + 1], next[i]] = [next[i], next[i + 1]]
                            patch({ classifier: { ...c, [key]: next } })
                          })
                        }
                      >
                        下移
                      </button>
                      <button
                        className="button danger"
                        onClick={() =>
                          run(() => patch({ classifier: { ...c, [key]: rows.filter((r) => r.id !== m.id) } }))
                        }
                      >
                        删除
                      </button>
                    </div>
                  </details>
                ))}
              </section>
            )
          })}
          <section className="property-section">
            <button
              className="button full"
              disabled={node.locked}
              onClick={() => run(() => patch(contentSize(node)))}
            >
              适配内容高度
            </button>
          </section>
        </>
      )}
      {node.behavior && (
        <section className="property-section">
          <h4>行为</h4>
          {(['entry', 'do', 'exit'] as const).map((k) =>
            text({ entry: '进入', do: '执行', exit: '退出' }[k], node.behavior![k], (v) =>
              patch({ behavior: { ...node.behavior!, [k]: v } }),
            ),
          )}
        </section>
      )}
      {node.activations && (
        <section className="property-section">
          <div className="section-title">
            <h4>激活区</h4>
            <button
              className="button"
              aria-label="添加激活区"
              disabled={node.locked}
              onClick={() => run(() => engine.addActivation(node.id))}
            >
              ＋
            </button>
          </div>
          {node.activations.map((a, i) => (
            <div className="activation-row" key={a.id}>
              <strong>激活 {i + 1}</strong>
              <div className="field-grid">
                <NumberField
                  engine={engine}
                  label="开始"
                  disabled={node.locked}
                  min={60}
                  max={Math.min(a.end - Math.min(0.001, a.end - a.start), activationRange(node).maximumStart)}
                  value={a.start}
                  onChange={(start) =>
                    patch({
                      activations: node.activations!.map((v) => (v.id === a.id ? { ...v, start } : v)),
                    })
                  }
                />
                <NumberField
                  engine={engine}
                  label="结束"
                  disabled={node.locked}
                  min={Math.max(a.start + Math.min(0.001, a.end - a.start), activationRange(node).minimumEnd)}
                  max={activationRange(node).max}
                  value={a.end}
                  onChange={(end) =>
                    patch({ activations: node.activations!.map((v) => (v.id === a.id ? { ...v, end } : v)) })
                  }
                />
              </div>
              <button
                className="button danger"
                disabled={node.locked}
                onClick={() =>
                  run(() => patch({ activations: node.activations!.filter((v) => v.id !== a.id) }))
                }
              >
                删除激活区
              </button>
            </div>
          ))}
        </section>
      )}
      {node.fragment && (
        <section className="property-section">
          <h4>组合片段</h4>
          <select
            aria-label="片段类型"
            value={node.fragment.operator}
            onChange={(e) =>
              run(() =>
                patch({
                  fragment: { ...node.fragment!, operator: e.target.value as 'alt' | 'opt' | 'loop' | 'par' },
                }),
              )
            }
          >
            {['alt', 'opt', 'loop', 'par'].map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
          {text('条件', node.fragment.guard, (v) => patch({ fragment: { ...node.fragment!, guard: v } }))}
          {['alt', 'par'].includes(node.fragment.operator) && (
            <>
              {text('第二分支条件', node.fragment.elseGuard, (v) =>
                patch({ fragment: { ...node.fragment!, elseGuard: v } }),
              )}
              <NumberField
                engine={engine}
                label="分隔线位置"
                value={node.fragment.divider}
                min={60}
                max={dividerRange(node).max}
                onChange={(divider) => patch({ fragment: { ...node.fragment!, divider } })}
              />
            </>
          )}
        </section>
      )}
    </>
  )
}

type ErColumn = NonNullable<DiagramNode['erColumns']>[number]
function ErKeyField({ label, value, onChange }: { label: string; value?: ErColumn['key']; onChange: (key: NonNullable<ErColumn['key']>) => void }) {
  return (
    <label className="select-label">
      {label}
      <select aria-label={label} value={value ?? 'none'} onChange={(event) => onChange(event.target.value as NonNullable<ErColumn['key']>)}>
        {erKeys.map((key) => <option value={key} key={key}>{erKeyNames[key] || '无'}</option>)}
      </select>
    </label>
  )
}

function ErColumns({ node, engine, run }: { node: DiagramNode; engine: EditorEngine; run: Run }) {
  const columns = node.erColumns!
  const save = (erColumns: ErColumn[]) => engine.updateNode(node.id, { erColumns }, '编辑 E-R 数据表字段')
  const update = (id: string, fields: Partial<ErColumn>) => save(columns.map((column) =>
    column.id === id ? { ...column, ...fields } : column))
  return (
    <section className="property-section">
      <div className="section-title">
        <h4>数据表字段</h4>
        <button type="button" className="button compact" disabled={columns.length >= 40} onClick={() => run(() => {
          let name = '新字段'
          for (let index = 2; columns.some((column) => column.name === name); index++) name = '新字段' + index
          save([...columns, { id: newId(), name }])
        })}>添加字段</button>
      </div>
      {columns.map((column) => (
        <details key={column.id} className="member-row">
          <summary>{column.name}</summary>
          <TextProperty label="字段名称" value={column.name} engine={engine} apply={(name) => update(column.id, { name })} />
          <TextProperty label="字段类型" value={column.dataType ?? ''} engine={engine} apply={(dataType) => update(column.id, { dataType })} />
          <ErKeyField label="字段键" value={column.key} onChange={(key) => run(() => update(column.id, { key }))} />
          <button type="button" className="button compact" onClick={() => run(() => save(columns.filter(({ id }) => id !== column.id)))}>删除字段</button>
        </details>
      ))}
    </section>
  )
}
function CommunicationMessages({
  edge,
  doc,
  engine,
  run,
}: {
  edge: DiagramEdge
  doc: Diagram
  engine: EditorEngine
  run: Run
}) {
  const current = () => engine.getSnapshot().document.edges.find((item) => item.id === edge.id)!.messages!
  const save = (messages: CommunicationMessage[]) => engine.updateEdge(edge.id, { messages }, '修改通信消息')
  const edit = (id: string, patch: Partial<CommunicationMessage>) =>
    save(current().map((message) => (message.id === id ? { ...message, ...patch } : message)))
  const source = doc.nodes.find((node) => node.id === edge.source)?.label ?? '起点'
  const target = doc.nodes.find((node) => node.id === edge.target)?.label ?? '终点'
  const messages = (edge.messages ?? []).toSorted((a, b) => compareMessageNumbers(a.number, b.number))
  return (
    <section className="property-section">
      <div className="section-title">
        <h4>消息</h4>
        <button
          type="button"
          className="button compact"
          disabled={messages.length >= 24}
          onClick={() => run(() => engine.addCommunicationMessage(edge.id))}
        >
          添加消息
        </button>
      </div>
      {messages.map((message) => (
        <details className="member-row" key={message.id}>
          <summary>
            {message.number}: {message.label}
          </summary>
          <TextProperty
            label={`消息序号 ${message.number}`}
            value={message.number}
            engine={engine}
            apply={(number) => edit(message.id, { number: number.trim() })}
          />
          <TextProperty
            label={`消息名称 ${message.number}`}
            value={message.label}
            engine={engine}
            apply={(label) => edit(message.id, { label })}
          />
          <label className="select-label">
            方向
            <select
              value={message.direction}
              aria-label={`消息方向 ${message.number}`}
              onChange={(e) =>
                run(() =>
                  edit(message.id, { direction: e.target.value === 'reverse' ? 'reverse' : 'forward' }),
                )
              }
            >
              <option value="forward">
                {source} → {target}
              </option>
              <option value="reverse">
                {target} → {source}
              </option>
            </select>
          </label>
          <label className="select-label">
            类型
            <select
              value={message.kind}
              aria-label={`消息类型 ${message.number}`}
              onChange={(e) => {
                const kind = e.target.value as CommunicationMessage['kind']
                run(() => edit(message.id, { kind }))
              }}
            >
              <option value="sync">同步</option>
              <option value="async">异步</option>
              <option value="reply">返回</option>
            </select>
          </label>
          <div className="member-actions">
            <button
              type="button"
              className="button"
              disabled={messages.length >= 24}
              onClick={() => run(() => engine.addCommunicationMessage(edge.id, message.number))}
            >
              在此后插入
            </button>
            <button
              type="button"
              className="button danger"
              onClick={() => run(() => save(current().filter((item) => item.id !== message.id)))}
            >
              删除消息
            </button>
          </div>
        </details>
      ))}
    </section>
  )
}

export function UmlEdgeProperties({
  edge,
  doc,
  engine,
  run,
  tab,
}: {
  edge: DiagramEdge
  doc: Diagram
  engine: EditorEngine
  run: Run
  tab: PropertyTab
}) {
  const type = edgeDiagramType(doc, edge)
  const source = doc.nodes.find((n) => n.id === edge.source)
  const target = doc.nodes.find((n) => n.id === edge.target)
  const update = (patch: Partial<DiagramEdge>) => engine.updateEdge(edge.id, patch)
  const field = (
    label: string,
    key:
      | 'label'
      | 'sourceRole'
      | 'targetRole'
      | 'sourceMultiplicity'
      | 'targetMultiplicity'
      | 'trigger'
      | 'guard'
      | 'effect',
  ) => (
    <TextProperty
      key={key}
      label={label}
      value={edge[key] ?? ''}
      engine={engine}
      apply={(v) => update({ [key]: v })}
    />
  )
  return (
    <>
      {tab === 'style' && (
        <>
          <EdgeAppearance edge={edge} engine={engine} run={run} />
          <section className="property-section">
            <h4>{type === 'sequence' ? '消息' : '关系'}</h4>
            <select
              aria-label="关系类型"
              value={edge.kind}
              onChange={(e) => run(() => update({ kind: e.target.value as RelationKind }))}
            >
              {(type === 'free' ? (['association'] as const) : diagramDefinitions[type].relations)
                .filter(
                  (kind) =>
                    !['component', 'deployment', 'package', 'er'].includes(type) ||
                    !source ||
                    !target ||
                    canConnect(type, source.kind, target.kind, kind, source === target),
                )
                .map((k) => (
                  <option key={k} value={k}>
                    {relationNames[k]}
                  </option>
                ))}
            </select>
          </section>
        </>
      )}
      {tab === 'text' && (
        <>
          {edge.kind === 'communicationLink' ? (
            <CommunicationMessages edge={edge} doc={doc} engine={engine} run={run} />
          ) : (
            <section className="property-section">
              <h4>{type === 'sequence' ? '消息内容' : '关系文字'}</h4>
              {type === 'state' ? (
                <>
                  {field('触发', 'trigger')}
                  {field('条件', 'guard')}
                  {field('效果', 'effect')}
                </>
              ) : (
                <>
                  {field(type === 'sequence' ? '消息名称' : '名称', 'label')}
                  {type === 'activity' && field('条件', 'guard')}
                </>
              )}
            </section>
          )}
          <EdgeTypography edge={edge} engine={engine} run={run} />
          <EdgeLabelPosition edge={edge} engine={engine} />
          {type === 'class' && (
            <section className="property-section">
              <h4>关系两端</h4>
              {field('起点角色', 'sourceRole')}
              {field('起点多重性', 'sourceMultiplicity')}
              {field('终点角色', 'targetRole')}
              {field('终点多重性', 'targetMultiplicity')}
              {edge.kind === 'association' && (
                <label className="select-label">
                  可导航端
                  <select
                    value={edge.navigability ?? ''}
                    onChange={(event) => run(() => update({
                      navigability: (event.target.value || undefined) as DiagramEdge['navigability'],
                    }))}
                  >
                    <option value="">未标明</option>
                    <option value="source">起点</option>
                    <option value="target">终点</option>
                    <option value="both">两端</option>
                  </select>
                </label>
              )}
              {['aggregation', 'composition'].includes(edge.kind) && (
                <label className="select-label">
                  整体端
                  <select
                    aria-label="整体端"
                    value={edge.wholeEnd ?? 'source'}
                    onChange={(e) => run(() => update({ wholeEnd: e.target.value as 'source' | 'target' }))}
                  >
                    <option value="source">起点（菱形端）</option>
                    <option value="target">终点（菱形端）</option>
                  </select>
                </label>
              )}
            </section>
          )}
          {type === 'er' && edge.kind !== 'erAttributeLink' && (
            <section className="property-section">
              <h4>参与端</h4>
              {(['source', 'target'] as const).map((end) => {
                const node = end === 'source' ? source : target
                if (!node || !hasErCardinality(edge, node.kind)) return null
                const label = end === 'source' ? '起点' : '终点'
                const key = `${end}Multiplicity` as const
                const presets: readonly string[] = edge.kind === 'erParticipation' ? chenCardinalities : erCardinalities
                const current = edge[key]
                return (
                  <div key={end}>
                    <label className="select-label">
                      {label}基数 · {node.label}
                      <select aria-label={label + '基数'} value={edge[key] ?? ''} onChange={(event) => run(() => update({ [key]: event.target.value || undefined }))}>
                        <option value="">待确认</option>
                        {current && !presets.includes(current) && <option>{current}</option>}
                        {presets.map((value) => <option key={value}>{value}</option>)}
                      </select>
                    </label>
                    {field(label + '角色', `${end}Role`)}
                  </div>
                )
              })}
            </section>
          )}
        </>
      )}
      {tab === 'arrange' && (
        <>
          {type === 'sequence' && (
            <section className="property-section">
              <h4>时间位置</h4>
              <NumberField
                engine={engine}
                label="消息位置 Y"
                min={messageRange(doc, edge).min}
                max={messageRange(doc, edge).max}
                value={edge.messageY!}
                onChange={(messageY) => update({ messageY })}
              />
              <div className="member-actions">
                <button className="button" onClick={() => run(() => engine.shiftMessage(edge.id, -1))}>
                  上移
                </button>
                <button className="button" onClick={() => run(() => engine.shiftMessage(edge.id, 1))}>
                  下移
                </button>
              </div>
              <button className="button full" onClick={() => run(() => engine.insertMessageGap(edge.id))}>
                在此后留出一行
              </button>
            </section>
          )}
          <section className="property-section">
            {type === 'sequence' && (
              <div className="field-grid">
                {(['source', 'target'] as const).map((key) => (
                  <label className="select-label" key={key}>
                    {key === 'source' ? '发送者' : '接收者'}
                    <select
                      aria-label={key === 'source' ? '消息发送者' : '消息接收者'}
                      value={edge[key]}
                      onChange={(e) => run(() => update({ [key]: e.target.value }))}
                    >
                      {doc.nodes
                        .filter((n) => n.kind === 'lifeline')
                        .map((n) => (
                          <option key={n.id} value={n.id}>
                            {n.label}
                          </option>
                        ))}
                    </select>
                  </label>
                ))}
              </div>
            )}
            <div className="edge-endpoints">
              <span>{doc.nodes.find((n) => n.id === edge.source)?.label}</span>
              <span>
                {isCompositeConnector(edge.kind) ||
                ['communicationPath', 'objectLink', 'communicationLink'].includes(edge.kind)
                  ? '—'
                  : '→'}
              </span>
              <span>{doc.nodes.find((n) => n.id === edge.target)?.label}</span>
            </div>
            {(type !== 'component' || edge.kind === 'dependency') && edge.kind !== 'deploy' && (
              <button className="button full" onClick={() => run(() => engine.reverseEdge(edge.id))}>
                交换两端
              </button>
            )}
          </section>
          {type !== 'sequence' && (
            <section className="property-section">
              <h4>路径</h4>
              <select
                aria-label="路径类型"
                value={edge.routing}
                onChange={(e) =>
                  run(() => engine.updateEdge(edge.id, { routing: e.target.value as DiagramEdge['routing'] }))
                }
              >
                <option value="straight">直线</option>
                <option value="orthogonal">自动折线</option>
                <option value="manual">手动折线</option>
              </select>
              <button className="button full" onClick={() => run(() => engine.resetEdgePath(edge.id))}>
                重置路径
              </button>
            </section>
          )}
          <section className="property-section">
            <button className="button danger full" onClick={() => run(() => engine.removeSelection())}>
              删除关系
            </button>
          </section>
        </>
      )}
    </>
  )
}
export function MessageComposer({
  doc,
  engine,
  run,
  kind,
  selectedMessage,
}: {
  doc: Diagram
  engine: EditorEngine
  run: Run
  kind: RelationKind
  selectedMessage?: DiagramEdge
}) {
  const [source, setSource] = useState(''),
    [target, setTarget] = useState(''),
    [name, setName] = useState('')
  const composing = useRef(false)
  const lifelines = doc.nodes.filter((n) => n.kind === 'lifeline'),
    a = lifelines.some((n) => n.id === source) ? source : lifelines[0]?.id,
    b = lifelines.some((n) => n.id === target) ? target : (lifelines[1]?.id ?? a)
  const submit = (after?: string) =>
    run(() => {
      if (composing.current) throw Error('请先完成输入法组词')
      if (!a || !b || !name.trim()) return
      engine.connect(a, b, kind, { label: name.trim() }, after)
      setName('')
    })
  return (
    <div className="message-composer">
      <h4>添加消息</h4>
      <label>
        发送者
        <select aria-label="发送者" value={a ?? ''} onChange={(e) => setSource(e.target.value)}>
          {lifelines.map((n) => (
            <option key={n.id} value={n.id}>
              {n.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        接收者
        <select aria-label="接收者" value={b ?? ''} onChange={(e) => setTarget(e.target.value)}>
          {lifelines.map((n) => (
            <option key={n.id} value={n.id}>
              {n.label}
            </option>
          ))}
        </select>
      </label>
      <input
        aria-label="新消息名称"
        placeholder="消息名称"
        value={name}
        maxLength={300}
        onChange={(e) => setName(e.target.value)}
        onCompositionStart={() => {
          composing.current = true
        }}
        onCompositionEnd={() => {
          composing.current = false
        }}
      />
      <button className="button primary full" disabled={!a || !b || !name.trim()} onClick={() => submit()}>
        添加消息
      </button>
      {selectedMessage && (
        <button
          className="button full message-insert"
          disabled={!a || !b || !name.trim()}
          onClick={() => submit(selectedMessage.id)}
        >
          插到选中消息之后
        </button>
      )}
    </div>
  )
}
