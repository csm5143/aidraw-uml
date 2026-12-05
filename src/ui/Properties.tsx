import { SwimlaneProperties } from './SwimlaneProperties'
import { symbolKinds } from '../core/uml'
import { UmlNodeProperties } from './UmlProperties'
import { GridTableProperties, LinkProperties } from './CommonShapeProperties'
import { type RefObject } from 'react'
import { NameField, NumberField } from './Fields'
import {
  EdgeAppearance,
  EdgeLabelPosition,
  EdgeTypography,
  NodeAppearance,
  TypographyFields,
  type PropertyTab,
} from './PropertyAppearance'
import { ShapeIcon } from './ShapeLibrary'
import { ArrowLeftRight, Copy, LockKeyhole, Trash2 } from 'lucide-react'
import { EditorEngine } from '../core/editor'
import {
  relationNames,
  nodeNames,
  worldPosition,
  type Diagram,
  type DiagramEdge,
  type DiagramNode,
  type RelationKind,
} from '../core/model'
import { labelOverflows } from '../core/text'
import { anchorPreset, minimumResizeSize, presetAnchor } from '../core/geometry'
import { canAssignContainer, containmentLabel, isNestedContainer } from '../core/containment'
import { compositeSides } from '../core/composite'

type Run = (fn: () => unknown) => void
const paletteTextLabels: Partial<Record<DiagramNode['kind'], string>> = {
  textbox: '标题与正文',
  text: '文本内容',
  stickyNote: '备注内容',
  bulletList: '列表项目',
  hyperlink: '链接文字',
}
export function NodeProperties({
  node,
  doc,
  engine,
  run,
  nameRef,
  tab,
}: {
  node: DiagramNode
  doc: Diagram
  engine: EditorEngine
  run: Run
  nameRef: RefObject<HTMLTextAreaElement | null>
  tab: PropertyTab
}) {
  const update = (patch: Partial<DiagramNode>) => run(() => engine.updateNode(node.id, patch))
  const position = worldPosition(node, doc.nodes),
    sizeLimit = minimumResizeSize(node, doc.nodes)
  const hasLabel = node.kind !== 'gridTable' && (!symbolKinds.has(node.kind) || ['decision', 'choice', 'merge'].includes(node.kind))
  const hasText = hasLabel || !!node.fragment || !!node.lanes || !!node.tableCells
  const textLabel = paletteTextLabels[node.kind]
  const containers = tab === 'arrange' ? doc.nodes.filter((n) => canAssignContainer(doc, node, n)) : []
  const containerLabel = containmentLabel(node.kind)
  return (
    <>
      <div className="studio-node-title">
        <span>
          <ShapeIcon kind={node.kind} />
        </span>
        {nodeNames[node.kind]}
      </div>
      {tab === 'style' && <NodeAppearance node={node} engine={engine} run={run} />}
      {tab === 'text' && hasText && (
        <>
          {hasLabel && (
            <section className="property-section">
              <h4>{textLabel ?? (node.instance ? '实例名称' : '名称')}</h4>
              <NameField
                engine={engine}
                nameRef={nameRef}
                label={textLabel ?? (node.instance ? '实例名称' : '图形名称')}
                value={node.label}
                apply={(label) =>
                  engine.updateNode(node.id, { label: label.replace(/\r\n?/g, '\n') }, '修改名称')
                }
              />
              {node.kind === 'textbox' && <p className="subtle">首行为标题，Shift + Enter 换行写正文。</p>}
              {node.kind === 'bulletList' && <p className="subtle">每行一项，Shift + Enter 换行。</p>}

              {labelOverflows(node) && (
                <p className="field-warning">名称超出图形，请增大图形或减小字号。文字已完整保留。</p>
              )}
            </section>
          )}
          {node.kind === 'hyperlink' && <LinkProperties node={node} engine={engine} />}
          {node.tableCells && <GridTableProperties node={node} engine={engine} run={run} firstCell={nameRef} />}
          <TypographyFields
            style={node.style}
            engine={engine}
            maxSize={node.lanes ? 24 : undefined}
            defaultColor={
              node.kind === 'hyperlink' ? '#235ca6' : ['actor', 'usecase', 'boundary'].includes(node.kind) ? '#252630' : node.style.stroke
            }
            update={(patch) => update({ style: { ...node.style, ...patch } })}
          />
          <UmlNodeProperties node={node} engine={engine} run={run} />
        </>
      )}
      {tab === 'text' && !hasText && <p className="inspector-empty">此符号没有文字。</p>}
      {tab === 'arrange' && (
        <>
          {node.port ? (
            <section className="property-section">
              <div className="section-title">
                <h4>端口位置</h4>
                <button
                  className={`lock-button ${node.locked ? 'locked' : ''}`}
                  type="button"
                  onClick={() => update({ locked: !node.locked })}
                >
                  <LockKeyhole size={13} /> {node.locked ? '已锁定' : '锁定'}
                </button>
              </div>
              <label className="select-label">
                边框侧
                <select
                  aria-label="边框侧"
                  value={node.port.side}
                  disabled={node.locked}
                  onChange={(event) => {
                    const side = event.target.value as NonNullable<DiagramNode['port']>['side']
                    update({ port: { ...node.port!, side } })
                  }}
                >
                  {compositeSides.map((side) => (
                    <option key={side} value={side}>
                      {{ left: '左', right: '右', top: '上', bottom: '下' }[side]}
                    </option>
                  ))}
                </select>
              </label>
              <NumberField
                engine={engine}
                label="沿边位置 %"
                min={10}
                max={90}
                value={Math.round(node.port.offset * 100)}
                disabled={node.locked}
                onChange={(value) =>
                  engine.updateNode(node.id, { port: { ...node.port!, offset: value / 100 } })
                }
              />
            </section>
          ) : (
            <details className="property-section" open>
              <summary>位置与尺寸</summary>
              <div className="section-title">
                <button
                  className={`lock-button ${node.locked ? 'locked' : ''}`}
                  title="锁定位置和尺寸"
                  onClick={() => update({ locked: !node.locked })}
                >
                  <LockKeyhole size={13} />
                  {node.locked ? '已锁定' : '锁定'}
                </button>
              </div>
              <div className="field-grid">
                <NumberField
                  engine={engine}
                  label="X"
                  value={position.x}
                  disabled={node.locked}
                  onChange={(x) => engine.updateNode(node.id, { x: node.x + x - position.x })}
                />
                <NumberField
                  engine={engine}
                  label="Y"
                  value={position.y}
                  disabled={node.locked}
                  onChange={(y) => engine.updateNode(node.id, { y: node.y + y - position.y })}
                />
                <NumberField
                  engine={engine}
                  label="宽度"
                  value={node.width}
                  min={sizeLimit.width}
                  max={12000}
                  disabled={node.locked || !!node.lanes}
                  onChange={(width) => engine.updateNode(node.id, { width })}
                />
                <NumberField
                  engine={engine}
                  label="高度"
                  value={node.height}
                  min={sizeLimit.height}
                  max={12000}
                  disabled={node.locked}
                  onChange={(height) => engine.updateNode(node.id, { height })}
                />
              </div>
            </details>
          )}
          {node.kind === 'usecase' && (
            <section className="property-section">
              <h4>所属系统</h4>
              <select
                aria-label="所属系统"
                value={node.parentId ?? ''}
                onChange={(event) => run(() => engine.reparentNode(node.id, event.target.value || undefined))}
              >
                <option value="">未归属系统</option>
                {doc.nodes
                  .filter((n) => n.kind === 'boundary')
                  .map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.label || '未命名系统'}
                    </option>
                  ))}
              </select>
            </section>
          )}

          {containers.length > 0 && (
            <section className="property-section">
              <h4>{containerLabel}</h4>
              <select
                aria-label={containerLabel}
                disabled={node.locked}
                value={node.parentId ?? ''}
                onChange={(event) => run(() => engine.reparentNode(node.id, event.target.value || undefined))}
              >
                {!node.port && <option value="">{node.kind === 'package' ? '顶层包' : '独立图形'}</option>}
                {containers.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.label || nodeNames[n.kind]}
                  </option>
                ))}
              </select>
            </section>
          )}
          <SwimlaneProperties node={node} doc={doc} engine={engine} run={run} />
          <details className="property-section">
            <summary>图形操作</summary>
            <button
              className="button full"
              onClick={() =>
                run(() => {
                  engine.copySelection()
                  engine.paste()
                })
              }
            >
              <Copy size={14} />
              复制图形
            </button>
            <button className="button danger full" onClick={() => run(() => engine.removeSelection())}>
              <Trash2 size={14} />
              删除
              {node.lanes
                ? '泳道组，保留内容'
                : node.kind === 'boundary'
                  ? '边界（保留内部用例）'
                  : isNestedContainer(node.kind)
                    ? node.kind === 'package'
                      ? '包（保留子包）'
                      : node.kind === 'groupFrame'
                        ? '分组框（保留内部图形）'
                        : '节点（保留内部图形）'
                    : '图形'}
            </button>
          </details>
        </>
      )}
    </>
  )
}
const anchorNames: Record<string, string> = {
  auto: '自动',
  left: '左侧',
  right: '右侧',
  top: '顶部',
  bottom: '底部',
  custom: '自定义边缘位置',
}
export function EdgeProperties({
  edge,
  doc,
  engine,
  run,
  setRouting,
  tab,
}: {
  edge: DiagramEdge
  doc: Diagram
  engine: EditorEngine
  run: Run
  tab: PropertyTab
  setRouting: (id: string, routing: DiagramEdge['routing']) => void
}) {
  const update = (patch: Partial<DiagramEdge>) => run(() => engine.updateEdge(edge.id, patch))
  if (tab === 'text')
    return (
      <>
        {!['include', 'extend'].includes(edge.kind) && (
          <section className="property-section">
            <h4>关系文字</h4>
            <NameField
              engine={engine}
              label="关系名称"
              value={edge.label ?? ''}
              apply={(label) => engine.updateEdge(edge.id, { label })}
            />
          </section>
        )}
        <EdgeTypography edge={edge} engine={engine} run={run} />
        <EdgeLabelPosition edge={edge} engine={engine} />
      </>
    )
  return (
    <>
      {tab === 'style' && (
        <>
          <EdgeAppearance edge={edge} engine={engine} run={run} />
          <section className="property-section">
            <h4>关系类型</h4>
            <select
              aria-label="关系类型"
              value={edge.kind}
              onChange={(event) => update({ kind: event.target.value as RelationKind })}
            >
              {Object.entries(relationNames)
                .filter(([value]) => ['association', 'include', 'extend', 'generalization'].includes(value))
                .map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
            </select>
            <p className="subtle">
              {edge.kind === 'include'
                ? '从基础用例指向被包含的用例。'
                : edge.kind === 'extend'
                  ? '从扩展用例指向被扩展的基础用例。'
                  : edge.kind === 'generalization'
                    ? '从具体角色或用例，指向更一般的角色或用例。'
                    : '关联使用实线，无箭头。'}
            </p>
          </section>
        </>
      )}
      {tab === 'arrange' && (
        <>
          <section className="property-section">
            <h4>连接方向</h4>
            <div className="edge-endpoints">
              <span>{doc.nodes.find((n) => n.id === edge.source)?.label}</span>
              <ArrowLeftRight size={15} />
              <span>{doc.nodes.find((n) => n.id === edge.target)?.label}</span>
            </div>
            <button className="button full" onClick={() => run(() => engine.reverseEdge(edge.id))}>
              <ArrowLeftRight size={14} />
              交换起点与终点
            </button>
          </section>
          <section className="property-section">
            <h4>路径</h4>
            <select
              aria-label="路径类型"
              value={edge.routing}
              onChange={(event) =>
                run(() => setRouting(edge.id, event.target.value as DiagramEdge['routing']))
              }
            >
              <option value="straight">直线</option>
              <option value="orthogonal">自动折线</option>
              <option value="manual">手动折线</option>
            </select>
            <div className="field-grid spaced">
              {(['sourceAnchor', 'targetAnchor'] as const).map((key) => (
                <label className="select-label" key={key}>
                  {key === 'sourceAnchor' ? '起点位置' : '终点位置'}
                  <select
                    aria-label={key === 'sourceAnchor' ? '起点位置' : '终点位置'}
                    value={anchorPreset(edge[key])}
                    onChange={(event) => update({ [key]: presetAnchor(event.target.value) })}
                  >
                    {Object.entries(anchorNames).map(([value, name]) => (
                      <option key={value} value={value} disabled={value === 'custom'}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            <button className="button full" onClick={() => run(() => engine.resetEdgePath(edge.id))}>
              重置路径
            </button>
            <p className="subtle">
              Alt +
              拖动路径可添加折点；直接拖动已有折点，双击删除。拖端点可沿图形边缘调整或重连。手动路径允许斜段。
            </p>
          </section>
          <section className="property-section">
            <button className="button danger full" onClick={() => run(() => engine.removeSelection())}>
              <Trash2 size={14} />
              删除关系
            </button>
          </section>
        </>
      )}
    </>
  )
}
