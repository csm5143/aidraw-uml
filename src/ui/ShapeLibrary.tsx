import { commonShapeKinds, isCommonShape } from '../core/common-shapes'
import { useId, useState } from 'react'
import { ChevronDown, FileText, Search, Type } from 'lucide-react'
import {
  makeNode,
  nodeNames,
  relationNames,
  type DiagramType,
  type NodeKind,
  type RelationKind,
} from '../core/model'
import { nodeParts } from '../core/notation'
import { FreeLinePalette, startLineDrag } from './FreeLines'
import { PaletteItem, PalettePreviews } from './PaletteItem'
import { freeLinePresets, type PaletteLine } from '../core/free-lines'
import {
  annotationKinds,
  diagramDefinitions,
  isTextAnnotation,
  relationVisual,
  umlDiagramTypes,
} from '../core/uml'

export const paletteDragType = 'application/aidraw-node'
export const paletteGroupDragType = 'application/aidraw-node-group'

type PaletteGroup = DiagramType | 'common'
const diagramTypes: PaletteGroup[] = ['free', 'common', ...umlDiagramTypes]
const commonGroup = { name: '常用图形', nodes: commonShapeKinds, relations: [] as RelationKind[] }
const textGroup = { name: '文本', nodes: annotationKinds, relations: [] as RelationKind[] }

export function paletteDiagramType(kind: NodeKind) {
  return isTextAnnotation(kind) || isCommonShape(kind)
    ? 'free'
    : umlDiagramTypes.find((type) => diagramDefinitions[type].nodes.includes(kind))
}

export function ShapeIcon({ kind }: { kind: NodeKind }) {
  if (kind === 'text') return <Type size={19} aria-hidden="true" />
  if (kind === 'textbox') return <FileText size={19} aria-hidden="true" />
  if (!['actor', 'usecase', 'boundary'].includes(kind)) {
    const n = makeNode(kind, { x: 0, y: 0 })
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

export function RelationIcon({ kind }: { kind: RelationKind }) {
  const { dashed, triangle, diamond, filled, none } = relationVisual({ kind })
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
    </svg>
  )
}

export function ShapeLibrary({
  type,
  onNode,
  onDragKind,
  onAddLine,
  onDragLine,
  canAddActivation,
  onAddActivation,
}: {
  type: DiagramType
  onNode: (kind: NodeKind, type: DiagramType) => void
  onDragKind: (kind: NodeKind | null) => void
  onAddLine: (line: PaletteLine) => void
  onDragLine: (line: PaletteLine | null) => void
  canAddActivation: boolean
  onAddActivation: () => void
}) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<Partial<Record<PaletteGroup, boolean>>>({})
  const prefix = useId()
  const search = query.trim().toLowerCase()
  const groups = diagramTypes.flatMap((diagramType) => {
    const group =
      diagramType === 'free'
        ? textGroup
        : diagramType === 'common'
          ? commonGroup
          : diagramDefinitions[diagramType]
    const matches = (label: string, key: string) =>
      !search || `${group.name} ${label} ${key}`.toLowerCase().includes(search)
    const nodes = group.nodes.filter((kind) => matches(nodeNames[kind], kind))
    const relations = group.relations.filter((kind) => matches(`连线 ${relationNames[kind]}`, kind))
    const activation = diagramType === 'sequence' && matches('激活区 激活条', 'activation')
    return nodes.length || relations.length || activation
      ? [{ diagramType, group, nodes, relations, activation }]
      : []
  })
  return (
    <PalettePreviews>
      <section className="shape-library" aria-label="UML 图形库">
        <label className="palette-search">
          <Search size={14} aria-hidden="true" />
          <input
            type="search"
            aria-label="搜索图形和连线"
            placeholder="搜索图形和连线"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <FreeLinePalette search={search} onAdd={onAddLine} onDrag={onDragLine} />
        {groups.map(({ diagramType, group, nodes, relations, activation }) => {
          const current = diagramType === type
          const expanded =
            !!search ||
            (open[diagramType] ??
              (diagramType === 'free' || current || (type === 'free' && diagramType === 'usecase')))
          const availableRelations = diagramDefinitions[type].relations
          const groupId = `${prefix}-${diagramType}`
          return (
            <div className="palette-group" key={diagramType}>
              <button
                type="button"
                className="palette-group-toggle"
                aria-expanded={expanded}
                aria-controls={groupId}
                aria-disabled={!!search || undefined}
                onClick={() => {
                  if (!search) setOpen((value) => ({ ...value, [diagramType]: !expanded }))
                }}
              >
                <ChevronDown size={14} aria-hidden="true" />
                {group.name}
              </button>
              <div id={groupId} className="palette-group-content" hidden={!expanded}>
                {(nodes.length > 0 || activation) && (
                  <div className="palette-grid">
                    {nodes.map((kind) => (
                      <PaletteItem
                        key={kind}
                        name={nodeNames[kind]}
                        draggable
                        onDragStart={(event) => {
                          event.dataTransfer.setData(paletteDragType, kind)
                          event.dataTransfer.setData(
                            paletteGroupDragType,
                            diagramType === 'common' ? 'free' : diagramType,
                          )
                          event.dataTransfer.effectAllowed = 'copy'
                          const transparent = document.createElement('canvas')
                          transparent.width = transparent.height = 1
                          event.dataTransfer.setDragImage(transparent, 0, 0)
                          onDragKind(kind)
                        }}
                        onDragEnd={() => onDragKind(null)}
                        onClick={() => {
                          onNode(kind, diagramType === 'common' ? 'free' : diagramType)
                        }}
                      >
                        <ShapeIcon kind={kind} />
                      </PaletteItem>
                    ))}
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
                  </div>
                )}
                {relations.length > 0 && (
                  <>
                    <div className="palette-relation-label">连线</div>
                    <div className="palette-grid">
                      {relations.map((kind) => {
                        const available = kind !== 'freeLine' && availableRelations.includes(kind)
                        return (
                          <PaletteItem
                            key={kind}
                            name={relationNames[kind]}
                            className="palette-relation"
                            aria-disabled={!available || undefined}
                            draggable={available}
                            note={available ? '点击或拖入画布' : `适用于${group.name}`}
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
                    </div>
                  </>
                )}
              </div>
            </div>
          )
        })}
        {!groups.length && !freeLinePresets.some((preset) => `自由线条 ${preset.name}`.includes(search)) && (
          <p className="palette-note" role="status">
            没有匹配的图形或连线
          </p>
        )}
      </section>
    </PalettePreviews>
  )
}
