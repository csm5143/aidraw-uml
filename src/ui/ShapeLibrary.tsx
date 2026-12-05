import { commonShapeKinds } from '../core/common-shapes'
import { useId, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, FileText, Link2, List, ListOrdered, Plus, Search, Type } from 'lucide-react'
import {
  makeNode,
  nodeNames,
  relationToolName,
  type RelationTool,
  type DiagramType,
  type NodeKind,
  type NodePreset,
  type UmlDiagramType,
} from '../core/model'
import { isStandardLibrary, libraryIds, standardLibraries, type LibraryId } from '../core/palette-libraries'
import { ShapeLibraryDialog } from './ShapeLibraryDialog'
import { nodeParts } from '../core/notation'
import { FreeLinePaletteItems, startLineDrag } from './FreeLines'
import { PaletteItem, PalettePreviews } from './PaletteItem'
import { DiagramTypePicker, matchingDiagramTypes } from './DiagramTypePicker'
import { freeLinePresets, type PaletteLine } from '../core/free-lines'
import type { DfdNotation } from '../core/dfd'
import { diagramPaletteLines, diagramPaletteShapes, type PaletteShape } from './diagram-palette'
import {
  annotationKinds,
  diagramDefinitions,
  relationTools,
  relationVisual,
  umlDiagramTypes,
} from '../core/uml'

export const paletteDragType = 'application/aidraw-node'

const searchLabel = '搜索图形、连线或图种'

export function ShapeIcon({ kind, preset, mark, notation }: PaletteShape & { notation?: DfdNotation }) {
  if (kind === 'text') return <Type size={19} aria-hidden="true" />
  if (kind === 'textbox') return <FileText size={19} aria-hidden="true" />
  if (kind === 'hyperlink') return <Link2 size={19} aria-hidden="true" />
  if (kind === 'bulletList') return <List size={19} aria-hidden="true" />
  if (!['actor', 'usecase', 'boundary'].includes(kind)) {
    const n = makeNode(kind, { x: 0, y: 0 }, notation, preset)
    n.style.fill = 'var(--palette-fill, var(--wb-control, white))'
    n.style.stroke = 'currentColor'
    if (n.kind === 'lifeline') {
      n.width = 70
      n.height = 100
    } else if (n.kind === 'fragment') {
      n.width = 100
      n.height = 70
      n.fragment!.divider = 40
    } else if (n.classifier) {
      n.width = 110
      n.height = 100
    } else if (n.instance) {
      n.width = 132
      n.height = 86
      n.label = '实例'
      n.instance.slots = [{ id: 'preview', name: '属性', value: '值' }]
    } else if (n.stereotype) {
      n.width = 144
      n.height = 86
      n.stereotype.attributes = [{ id: 'preview', name: '属性', type: 'String', defaultValue: '' }]
    }
    return (
      <svg viewBox={`-8 -8 ${n.width + 16} ${n.height + 16}`} aria-hidden="true">
        {nodeParts(n)
          .filter((p) => p.tag !== 'text')
          .map((p, i) => {
            const Tag = p.tag
            return (
              <Tag
                key={i}
                {...p.attrs}
                strokeWidth={1.25}
                vectorEffect="non-scaling-stroke"
                fill={p.attrs.fill === '#f7f6fc' ? 'var(--wb-lane-fill, #f7f6fc)' : String(p.attrs.fill)}
              />
            )
          })}
        {mark && (
          <text
            x={n.width / 2}
            y={n.kind === 'fragment' ? 20 : n.height / 2}
            textAnchor="middle"
            dominantBaseline="central"
            fill="currentColor"
            fontSize={n.kind === 'fragment' ? 18 : Math.min(n.height / 2, n.width / 4)}
          >
            {mark}
          </text>
        )}
      </svg>
    )
  }
  return (
    <svg viewBox="0 0 80 52" aria-hidden="true">
      {kind === 'actor' ? (
        <g fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
          <circle cx="40" cy="10" r="6" />
          <path d="M40 16v18 M25 25h30 M40 34L28 47 M40 34l12 13" />
        </g>
      ) : kind === 'usecase' ? (
        <ellipse
          cx="40"
          cy="26"
          rx="32"
          ry="17"
          fill="var(--palette-fill, var(--wb-control, white))"
          stroke="currentColor"
          strokeWidth="1.5"
        />
      ) : (
        <g fill="none" stroke="currentColor" strokeWidth="1.5">
          <rect x="12" y="6" width="56" height="40" />
          <path d="M33 13h14" />
        </g>
      )}
    </svg>
  )
}

export function RelationIcon({ kind }: { kind: RelationTool }) {
  const { dashed, triangle, diamond, filled, none } = relationVisual({
    kind: kind === 'erAuto' ? 'erAttributeLink' : kind,
  })
  const background = 'var(--palette-fill, var(--wb-surface, white))'
  return (
    <svg viewBox="0 0 48 28" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <path d={diamond ? 'M16 14H43' : 'M5 14H43'} strokeDasharray={dashed ? '4 3' : undefined} />
      {diamond ? (
        <path d="M5 14l6-4 6 4-6 4Z" fill={filled ? 'currentColor' : background} />
      ) : triangle || filled ? (
        <path d="M43 14l-9-5v10Z" fill={filled ? 'currentColor' : background} />
      ) : none || kind === 'freeLine' ? null : (
        <path d="m36 9 7 5-7 5" />
      )}
      {kind === 'objectFlow' && (
        <text x="24" y="25" textAnchor="middle" fontSize="8" fill="currentColor" stroke="none">
          O
        </text>
      )}
    </svg>
  )
}

function PaletteGroup({
  name,
  children,
  collapse,
  action,
}: {
  name: string
  children: ReactNode
  collapse?: { expanded: boolean; toggle: () => void }
  action?: ReactNode
}) {
  const id = useId()
  return (
    <section className="shape-library-group" aria-labelledby={id}>
      <div className="palette-group-heading">
        <h3 id={id}>
          {collapse ? (
            <button
              type="button"
              className="palette-group-trigger"
              aria-expanded={collapse.expanded}
              aria-controls={id + '-grid'}
              title={name}
              onClick={collapse.toggle}
            >
              <ChevronDown size={14} aria-hidden="true" />
              <span>{name}</span>
            </button>
          ) : (
            name
          )}
        </h3>
        {action}
      </div>
      <div id={id + '-grid'} className="palette-grid" hidden={collapse?.expanded === false}>
        {children}
      </div>
    </section>
  )
}

export function ShapeLibrary({
  type,
  selection,
  onApply,
  children,
  blank,
  dfdNotation,
  onNode,
  onDragShape,
  onAddLine,
  onDragLine,
  canAddActivation,
  onAddActivation,
  canAddNumberedMessage,
  onAddNumberedMessage,
}: {
  type: DiagramType
  selection: LibraryId[]
  onApply: (selection: LibraryId[]) => void
  children?: ReactNode
  blank: boolean
  dfdNotation: DfdNotation
  onNode: (kind: NodeKind, type: DiagramType, preset?: NodePreset) => void
  onDragShape: (shape: { kind: NodeKind; type: DiagramType; preset?: NodePreset } | null) => void
  onAddLine: (line: PaletteLine) => void
  onDragLine: (line: PaletteLine | null) => void
  canAddActivation: boolean
  onAddActivation: () => void
  canAddNumberedMessage: boolean
  onAddNumberedMessage: () => void
}) {
  const [browsing, setBrowsing] = useState<{ canvas: DiagramType; group: UmlDiagramType }>()
  const [shapeSearch, setShapeSearch] = useState('')
  const [managerOpen, setManagerOpen] = useState(false)
  const [collapsed, setCollapsed] = useState<LibraryId[]>([])
  const searchField = useRef<HTMLInputElement>(null)
  const typeResults = useRef<HTMLDivElement>(null)
  const groupType = browsing?.canvas === type ? browsing.group : type === 'free' ? 'usecase' : type
  const query = shapeSearch.trim().toLowerCase()
  const diagramMatches = matchingDiagramTypes(query)
  const availableRelations = relationTools(type)
  const matches = (...labels: string[]) => labels.join(' ').toLowerCase().includes(query)
  const commonMatches = query
    ? [...commonShapeKinds, ...annotationKinds].filter((kind) =>
        matches('通用 常用图形', nodeNames[kind], kind),
      )
    : []
  const lineMatches = query
    ? freeLinePresets.filter(({ name }) => matches('通用 常用图形 自由线条 连线', name))
    : []
  function diagramItems(kind: UmlDiagramType, filtering = false) {
    const group = diagramDefinitions[kind]
    const matchesItem = (...labels: string[]) =>
      !filtering ||
      matches(...labels) ||
      query === group.name.toLowerCase() ||
      (!diagramMatches.includes(kind) && matches(group.name, ...labels))
    const nodes = diagramPaletteShapes(kind, !filtering).filter((node) =>
      matchesItem(node.name ?? '', nodeNames[node.kind], node.kind),
    )
    const relations = relationTools(kind).filter(
      (relation): relation is Exclude<RelationTool, 'freeLine'> =>
        relation !== 'freeLine' &&
        matchesItem(
          '连线',
          relationToolName(relation),
          relation,
          relation === 'erAuto' ? 'ER 连线 属性归属 联系参与 乌鸦脚关系' : '',
        ),
    )
    const activation = kind === 'sequence' && matchesItem('激活区 激活条 activation')
    const numberedMessage = kind === 'communication' && matchesItem('编号消息 通信消息 message')
    const freeLines = filtering ? [] : (diagramPaletteLines[kind] ?? [])
    return { kind, name: group.name, nodes, relations, activation, numberedMessage, freeLines }
  }
  const searchGroups = query
    ? umlDiagramTypes
        .map((kind) => diagramItems(kind, true))
        .filter((g) => g.nodes.length || g.relations.length || g.activation || g.numberedMessage)
    : []
  const visibleIds = libraryIds.filter(
    (id) => selection.includes(id) && !(id === groupType && selection.includes('current')),
  )
  const collapse = (id: LibraryId) => ({
    expanded: !collapsed.includes(id),
    toggle: () =>
      setCollapsed((old) => (old.includes(id) ? old.filter((item) => item !== id) : [...old, id])),
  })

  function chooseDiagram(group: UmlDiagramType) {
    setBrowsing({ canvas: type, group })
    setCollapsed((old) => old.filter((id) => id !== 'current' && id !== group))
    setShapeSearch(
      selection.includes('current') || selection.includes(group) ? '' : diagramDefinitions[group].name,
    )
  }

  function shape({ kind, name = nodeNames[kind], mark, preset }: PaletteShape, diagramType: DiagramType) {
    return (
      <PaletteItem
        key={name}
        name={name}
        draggable
        onDragStart={(event) => {
          event.dataTransfer.setData(paletteDragType, kind)
          event.dataTransfer.effectAllowed = 'copy'
          const transparent = document.createElement('canvas')
          transparent.width = transparent.height = 1
          event.dataTransfer.setDragImage(transparent, 0, 0)
          onDragShape({ kind, type: diagramType, preset })
        }}
        onDragEnd={() => onDragShape(null)}
        onClick={() => onNode(kind, diagramType, preset)}
      >
        <ShapeIcon kind={kind} mark={mark} preset={preset} notation={dfdNotation} />
      </PaletteItem>
    )
  }

  function diagramTools({
    kind: groupKind,
    name,
    nodes,
    relations,
    activation,
    numberedMessage,
    freeLines,
  }: ReturnType<typeof diagramItems>) {
    return (
      <>
        {nodes.map((kind) => shape(kind, groupKind))}
        {activation && (
          <PaletteItem
            name="激活区"
            aria-disabled={!canAddActivation || undefined}
            note={canAddActivation ? undefined : '选中生命线后添加'}
            onClick={() => {
              if (canAddActivation) onAddActivation()
            }}
          >
            <svg viewBox="0 0 48 28" fill="none" stroke="currentColor" aria-hidden="true">
              <path d="M24 1v26" strokeDasharray="3 2" />
              <rect x="20" y="8" width="8" height="12" fill="var(--palette-fill, white)" />
            </svg>
          </PaletteItem>
        )}
        {relations.map((kind) => {
          const available = availableRelations.includes(kind) || (blank && kind === 'erAuto')
          return (
            <PaletteItem
              key={kind}
              name={relationToolName(kind)}
              className="palette-relation"
              aria-disabled={!available || undefined}
              draggable={available}
              note={
                available
                  ? kind === 'erAuto'
                    ? '连接后自动识别关系，双击线的两端可标注'
                    : '点击或拖入画布'
                  : `适用于${name}`
              }
              onDragStart={(event) => {
                if (!available) return
                startLineDrag(event, kind)
                onDragLine(kind)
              }}
              onDragEnd={() => onDragLine(null)}
              onClick={() => {
                if (available) onAddLine(kind)
              }}
            >
              <RelationIcon kind={kind} />
            </PaletteItem>
          )
        })}
        {numberedMessage && (
          <PaletteItem
            name="编号消息"
            aria-disabled={!canAddNumberedMessage || undefined}
            note={canAddNumberedMessage ? '添加到选中的通信连接' : '选中通信连接后添加'}
            onClick={() => {
              if (canAddNumberedMessage) onAddNumberedMessage()
            }}
          >
            <ListOrdered size={20} aria-hidden="true" />
          </PaletteItem>
        )}
        <FreeLinePaletteItems
          presets={freeLines}
          onAdd={onAddLine}
          onDrag={onDragLine}
          disabledNote={availableRelations.includes('freeLine') ? undefined : `适用于${name}`}
        />
      </>
    )
  }

  function libraryTools(id: LibraryId) {
    if (!isStandardLibrary(id)) return diagramTools(diagramItems(id === 'current' ? groupType : id))
    const { nodes, lines } = standardLibraries[id]
    const presets =
      lines === 'all'
        ? freeLinePresets
        : freeLinePresets.filter(({ name }) => lines.some((line) => line === name))
    return (
      <>
        {nodes.map((kind) => shape({ kind }, 'free'))}
        <FreeLinePaletteItems presets={presets} onAdd={onAddLine} onDrag={onDragLine} />
      </>
    )
  }

  return (
    <PalettePreviews>
      <div className="library-content">
        <div className="shape-library">
          <label className="palette-search">
            <Search size={15} aria-hidden="true" />
            <input
              ref={searchField}
              type="search"
              aria-label={searchLabel}
              placeholder={searchLabel}
              value={shapeSearch}
              onChange={(event) => setShapeSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return
                if (event.key === 'Escape' && shapeSearch) {
                  event.preventDefault()
                  event.stopPropagation()
                  setShapeSearch('')
                } else if (event.key === 'Enter' && diagramMatches.length === 1) {
                  event.preventDefault()
                  chooseDiagram(diagramMatches[0])
                } else if (event.key === 'ArrowDown' && diagramMatches.length) {
                  event.preventDefault()
                  typeResults.current?.querySelector('button')?.focus()
                }
              }}
            />
          </label>
          {diagramMatches.length > 0 && (
            <section className="shape-library-group" aria-label="匹配的图种">
              <div className="palette-type-results" ref={typeResults}>
                {diagramMatches.map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => {
                      chooseDiagram(kind)
                      searchField.current?.focus({ preventScroll: true })
                    }}
                  >
                    {diagramDefinitions[kind].name}
                  </button>
                ))}
              </div>
            </section>
          )}
          {query
            ? searchGroups.map((group) => (
                <PaletteGroup key={group.kind} name={group.name}>
                  {diagramTools(group)}
                </PaletteGroup>
              ))
            : visibleIds.map((id) => (
                <PaletteGroup
                  key={id}
                  name={
                    isStandardLibrary(id)
                      ? standardLibraries[id].name
                      : diagramDefinitions[id === 'current' ? groupType : id].name
                  }
                  collapse={collapse(id)}
                  action={
                    id === 'current' && <DiagramTypePicker value={groupType} onChange={chooseDiagram} />
                  }
                >
                  {libraryTools(id)}
                </PaletteGroup>
              ))}
          {(commonMatches.length > 0 || lineMatches.length > 0) && (
            <PaletteGroup name="通用">
              {commonMatches.map((kind) => shape({ kind }, 'free'))}
              <FreeLinePaletteItems presets={lineMatches} onAdd={onAddLine} onDrag={onDragLine} />
            </PaletteGroup>
          )}
          {query &&
            !diagramMatches.length &&
            !searchGroups.length &&
            !commonMatches.length &&
            !lineMatches.length && (
              <p className="palette-note" role="status">
                没有匹配的图形、连线或图种
              </p>
            )}
          {!query && !selection.length && <p className="palette-note">从「更多图形」选择要显示的图形库。</p>}
        </div>
        {children}
      </div>
      <div className="palette-manager-bar">
        <button type="button" aria-haspopup="dialog" onClick={() => setManagerOpen(true)}>
          <Plus size={16} aria-hidden="true" />
          更多图形
        </button>
      </div>
      {managerOpen && (
        <ShapeLibraryDialog
          selection={selection}
          current={groupType}
          preview={libraryTools}
          onApply={(ids) => {
            onApply(ids)
            setShapeSearch('')
            setManagerOpen(false)
          }}
          onClose={() => setManagerOpen(false)}
        />
      )}
    </PalettePreviews>
  )
}
