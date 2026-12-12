import { actorGeometry, connectionPortIds, portPoint } from '../core/contours'
import { isGroupingFrame } from '../core/common-shapes'
import { rerouteMovedNestedLinks } from '../core/nested-routing'
import {
  containerInsets,
  dropNestedNode,
  hasAncestor,
  isNestedKind,
  isNestedContainer,
} from '../core/containment'
import { SwimlaneTools } from './swimlane-tools'
import { isContainer, resolveLaneDrop, laneBounds } from '../core/swimlanes'
import { edgeAnnotations, edgePathLengths } from '../core/annotations'
import { communicationDirection } from '../core/communication'
import { canConnectComposite, isCompositeConnector, syncCompositePorts } from '../core/composite'
import { ActivationTools } from './activation-tools'
import { sequenceFrameReveal } from './sequence-viewport'
import { FreehandInput } from './freehand-input'
import { bendPath, effectTree } from '../core/vector-effects'
import { centerline, inkNodePoints, makeInkNode, type InkStyle } from '../core/freehand'
import { messageRange, clamp } from '../core/constraints'
import {
  canAttachRelation,
  relationTools,
  resolveDrawnRelation,
  isTextAnnotation,
  canConnect,
  edgeDiagramType,
  isSequenceRelation,
  nodeDiagramType,
  specialRoute,
  relationVisual,
} from '../core/uml'
import { nodeParts, partsSvg, type Part } from '../core/notation'
import { freeLinePoints, freeLinePresets, type FreeLineStyle, type PaletteLine } from '../core/free-lines'
import { endpointShapes, lineDash } from '../core/stroke'
import { erCrowMarker, erCrowMarkers, hasErCardinality, inferErRelation, isErRelation } from '../core/er'
import { dfdNotationIn } from '../core/dfd'
import { Graph, Selection, Transform, Snapline, type Cell, type Node, type Edge } from '@antv/x6'
import { EditorEngine } from '../core/editor'
import {
  DiagramNodeView,
  DiagramEdgeView,
  terminal,
  asAnchor,
  segmentAnchor,
  clearConnectionHighlights,
  clearConnectionFeedback,
} from './connections'
import { labelWidth, wrapLabel } from '../core/text'
import {
  defaultStyle,
  minimumSize,
  minimumResizeSize,
  projectAttachment,
  renderOrder,
  round,
  pathPoints,
} from '../core/geometry'
import {
  clone,
  makeEdge,
  makeNode,
  translateInternalPaths,
  worldPosition,
  type Diagram,
  type DiagramEdge,
  type DiagramNode,
  type DiagramType,
  type NodeKind,
  type NodePreset,
  type Point,
  type RelationKind,
  type RelationTool,
} from '../core/model'

const GRID_STEP = 10
const MAJOR_GRID_INTERVAL = 5
const MIN_CANVAS_ZOOM = 0.2

Graph.registerNode(
  'aidraw-actor',
  {
    markup: [
      { tagName: 'rect', selector: 'hit' },
      { tagName: 'circle', selector: 'head' },
      { tagName: 'path', selector: 'body' },
      { tagName: 'text', selector: 'label' },
    ],
    attrs: { hit: { refWidth: '100%', refHeight: '100%', fill: 'transparent', stroke: 'none' } },
  },
  true,
)
Graph.registerNode('aidraw-usecase', { inherit: 'ellipse' }, true)
Graph.registerNode('aidraw-boundary', { inherit: 'rect' }, true)
Graph.registerNode('aidraw-swimlaneGroup', { inherit: 'rect' }, true)
Graph.registerNode('aidraw-freehand', { inherit: 'rect' }, true)
Graph.registerNode('aidraw-vectorPath', {
  inherit: 'rect',
  markup: [{ tagName: 'path', selector: 'vector' }],
}, true)

const connectionGroups = {
  point: {
    position: 'absolute',
    attrs: {
      circle: {
        r: 4,
        magnet: true,
        stroke: '#376bbb',
        strokeWidth: 1.2,
        fill: '#ffffff',
        class: 'connection-port',
      },
    },
  },
  launch: {
    position: 'absolute',
    markup: [{ tagName: 'path', selector: 'arrow' }],
    attrs: {
      arrow: {
        d: 'M3 -4 H11 V-8 L21 0 L11 8 V4 H3 Z',
        magnet: true,
        class: 'connection-launch',
      },
    },
  },
}

const storedStyle = defaultStyle()
let paintId = 0
const canvasLine = 'var(--wb-drawing-line, #454754)'
const canvasBackground = 'var(--wb-paper, #ffffff)'

function paletteOutline(node: DiagramNode): Part[] {
  const { width, height, kind } = node
  switch (kind) {
    case 'actor': {
      const { x, headY, radius, path } = actorGeometry(node)
      return [
        { tag: 'circle', attrs: { cx: x, cy: headY, r: radius } },
        { tag: 'path', attrs: { d: path, strokeLinecap: 'round' } },
      ]
    }
    case 'usecase':
      return [{ tag: 'ellipse', attrs: { cx: width / 2, cy: height / 2, rx: width / 2, ry: height / 2 } }]
    case 'boundary':
      return [{ tag: 'rect', attrs: { width, height } }]
    case 'text':
    case 'textbox':
      return nodeParts({ ...node, style: { ...node.style, stroke: 'currentColor', fill: 'none' } }).map(
        (part) => (part.tag === 'text' ? { ...part, attrs: { ...part.attrs, stroke: 'none' } } : part),
      )
    default:
      return nodeParts(node)
        .filter((part) => part.tag !== 'text')
        .map(({ tag, attrs }) => ({
          tag,
          attrs: {
            ...attrs,
            stroke: attrs.stroke === 'none' ? 'none' : 'currentColor',
            fill: attrs.fill === node.style.stroke ? 'currentColor' : 'none',
          },
        }))
  }
}

function nodeAttrs(node: DiagramNode, textColor = '#252630') {
  const { opacity = 1, strokeWidth, bold, italic, fillVisible, borderVisible, borderPattern } = node.style
  const fill = fillVisible === false ? 'none' : node.style.fill
  const stroke = borderVisible === false ? 'none' : node.style.stroke
  const strokeDasharray = lineDash(borderPattern) ?? 'none'
  const label = {
    text: wrapLabel(node.label, labelWidth(node), node.style.fontSize).join('\n'),
    fill: node.style.textColor ?? textColor,
    opacity,
    fontStyle: italic ? 'italic' : 'normal',
    fontWeight: bold ? 700 : node.kind === 'boundary' ? 600 : 400,
    fontSize: node.style.fontSize,
    lineHeight: node.style.fontSize * 1.35,
    fontFamily: '"Microsoft YaHei", "PingFang SC", sans-serif',
  }
  if (node.kind === 'actor') {
    const { x, headY, radius, path } = actorGeometry(node)
    return {
      head: {
        cx: x,
        cy: headY,
        r: radius,
        stroke,
        strokeDasharray,
        strokeWidth: strokeWidth ?? 1.5,
        opacity,
        fill,
      },
      body: {
        d: path,
        fill: 'none',
        stroke,
        strokeDasharray,
        strokeWidth: strokeWidth ?? 1.5,
        opacity,
        strokeLinecap: 'round',
      },
      label: {
        ...label,
        refX: '50%',
        refY: '100%',
        y: -12,
        textAnchor: 'middle',
        textVerticalAnchor: 'middle',
      },
    }
  }
  return {
    body: {
      fill,
      stroke,
      strokeDasharray,
      pointerEvents: 'all',
      strokeWidth: strokeWidth ?? (node.kind === 'boundary' ? 1.2 : 1.5),
      opacity,
    },
    label: {
      ...label,
      refX: '50%',
      refY: node.kind === 'boundary' ? 24 : '50%',
      textAnchor: 'middle',
      textVerticalAnchor: 'middle',
    },
  }
}
function edgeAttrs(kind: RelationKind, data?: DiagramEdge, themed = false) {
  const e = data ?? ({ kind } as DiagramEdge),
    v = relationVisual(e),
    stroke = data?.appearance?.stroke ?? (themed ? canvasLine : '#454754')
  const { opacity = 1, strokeWidth } = data?.appearance ?? {}
  const background = themed ? canvasBackground : '#ffffff'
  if (kind === 'freeLine' && !e.pendingRelation) {
    const style = data?.lineStyle ?? freeLinePresets[0].style
    const marker = (name: FreeLineStyle['start']) => {
      if (name === 'none') return null
      const shape = endpointShapes[name]
      return {
        tagName: 'path',
        d: shape.path,
        fill: shape.fill === 'stroke' ? stroke : shape.fill === 'background' ? background : 'none',
        stroke,
        strokeWidth: 1.2,
      }
    }
    return {
      line: {
        class: 'aidraw-edge-ink',
        stroke,
        strokeWidth: strokeWidth ?? 1.5,
        opacity,
        strokeLinecap: 'round',
        strokeDasharray: lineDash(style.pattern) ?? null,
        markerStart: 'none',
        markerEnd: 'none',
        sourceMarker: marker(style.start),
        targetMarker: marker(style.end),
      },
    }
  }
  const diamond = { name: 'diamond', width: 14, height: 10, fill: v.filled ? stroke : background, stroke }
  const arrow = v.triangle
    ? { name: 'block', width: 12, height: 10, fill: v.filled ? stroke : background, strokeWidth: 1.3 }
    : v.filled
      ? { name: 'block', width: 8, height: 7, fill: stroke }
      : { name: 'block', open: true, width: 8, height: 7, fill: 'none' }
  const crow = (value?: string) => {
    const marker = e.kind === 'erForeignKey' && erCrowMarker(value)
    return marker ? { tagName: 'path', d: erCrowMarkers[marker], fill: 'none', stroke, strokeWidth: 1.2 } : null
  }
  return {
    line: {
      class: 'aidraw-edge-ink',
      stroke,
      strokeWidth: strokeWidth ?? 1.3,
      opacity,
      strokeDasharray: v.dashed ? '5 4' : null,
      markerStart: 'none',
      markerEnd: 'none',
      sourceMarker: v.diamond && v.whole === 'source' ? diamond : v.navigableSource ? arrow : crow(e.sourceMultiplicity),
      targetMarker: v.diamond ? (v.whole === 'target' ? diamond : null) : v.none && !v.navigableTarget ? crow(e.targetMultiplicity) : arrow,
    },
  }
}
function relationLabels(
  edge: DiagramEdge,
  length: number,
  ends?: ReturnType<typeof edgePathLengths>,
  themed = false,
  vector?: Point,
) {
  const { fontSize = 12, textColor, bold, italic } = edge.appearance ?? {}
  return edgeAnnotations(edge, length, ends, vector).map((a) => ({
    attrs: {
      label: {
        ...('field' in a && { 'data-end-field': a.field }),
        text: wrapLabel(a.text, a.width, fontSize).join('\n'),
        fontSize,
        fontWeight: bold ? 700 : 400,
        fontStyle: italic ? 'italic' : 'normal',
        fill: textColor ?? (themed ? canvasLine : '#454754'),
        fontFamily: 'Microsoft YaHei, sans-serif',
      },
      body: { fill: themed ? canvasBackground : '#ffffff', stroke: 'none', ...('field' in a && { 'data-end-field': a.field }) },
    },
    position: { distance: a.distance, offset: a.offset },
  }))
}

export type EdgeEndEdit = {
  id: string
  field: `${'source' | 'target'}${'Role' | 'Multiplicity'}`
  point: Point
}

export class CanvasAdapter {
  private readonly paintIds = new WeakMap<Node, string>()
  readonly graph: Graph
  private swimlaneTools?: SwimlaneTools
  private activationTools?: ActivationTools
  private freehand?: FreehandInput
  private syncing = false
  private gesture: Diagram | null = null
  private pending = false
  private cancelled = false
  private raf = 0
  private endTimer: ReturnType<typeof setTimeout> | undefined
  private selectedKey = ''
  private messageDrag: { id: string; start: number; original: number; current: number } | null = null
  private currentDocument: Diagram | null = null
  private relation: RelationTool = 'association'
  private unsubscribe: () => void
  private destroyed = false
  private transform: Transform
  private pathEdited = new Set<string>()
  private resized = new Set<string>()
  private gestureBatches = new Map<Parameters<Graph['startBatch']>[0], number>()
  private activity = false
  private busy = false
  private lastClient: { x: number; y: number } | null = null
  private pointerPan: { x: number; y: number; button: number; mask: number } | null = null
  private panTool = false
  private palettePreview?: { node: DiagramNode; preset?: NodePreset; svg: SVGSVGElement; point: Point }
  private linePalettePreview?: { line: PaletteLine; svg: SVGSVGElement; point: Point }
  private gestureOrigin: { x: number; y: number } | null = null
  private pointerMoved = false
  private pathEditEdgeId: string | null = null
  private endpointEdit: { edgeId: string; type: 'source' | 'target' } | null = null
  onActivity: (active: boolean) => void = () => {}

  constructor(
    private container: HTMLElement,
    private engine: EditorEngine,
    private onError: (message: string) => void,
    private onEdit: (id: string, laneId?: string) => void,
    onZoom: (zoom: number) => void,
    private readOnly = false,
    private themed = false,
    onEditEdgeEnd?: (edit: EdgeEndEdit) => void,
  ) {
    this.relation = relationTools(engine.getSnapshot().document.diagramType)[0]
    this.busy = readOnly
    this.graph = new Graph({
      container,
      autoResize: true,
      async: false,
      createCellView: (cell) => (cell.isNode() ? DiagramNodeView : DiagramEdgeView),
      background: { color: themed ? 'transparent' : '#fbfbfd' },
      grid: {
        visible: !themed,
        size: GRID_STEP,
        type: 'dot',
        args: { color: '#dce0e9', thickness: 1 },
      },
      panning: {
        enabled: true,
        modifiers: readOnly ? [] : ['space'],
        eventTypes: ['leftMouseDown'],
      },
      mousewheel: {
        enabled: true,
        zoomAtMousePosition: true,
        guard: (event) =>
          event.deltaY !== 0 &&
          !this.pointerPan &&
          !this.gesture &&
          !this.freehand?.active &&
          (this.readOnly || !this.busy),
        ...this.zoomLimits,
      },
      highlighting: {
        magnetAdsorbed: { name: 'className', args: { className: 'aidraw-snap-target' } },
      },
      interacting: (view) => ({
        nodeMovable:
          !this.busy &&
          !this.cancelled &&
          !view.cell.getData()?.locked &&
          !this.engine
            .getSnapshot()
            .document.nodes.some(
              (n) =>
                n.locked &&
                this.engine.getSnapshot().selection.includes(n.id) &&
                !(n.laneId && this.engine.getSnapshot().selection.includes(n.parentId ?? '')),
            ),
        edgeMovable: false,
        arrowheadMovable: !this.busy && !this.cancelled,
        magnetConnectable: !this.busy && !this.cancelled,
        vertexMovable: !this.busy && !this.cancelled,
        edgeLabelMovable: !this.busy && !this.cancelled,
      }),
      connecting: {
        snap: true,
        allowBlank: ({ edge }) => edge?.getData()?.kind === 'freeLine',
        allowLoop: true,
        allowEdge: false,
        allowNode: true,
        allowPort: true,
        connectionPoint: 'boundary',
        anchor: 'center',
        validateMagnet: ({ cell }) => !this.graph.isSelected(cell) && !this.panTool,
        createEdge: () =>
          this.graph.createEdge({
            attrs: edgeAttrs(this.relation === 'erAuto' ? 'erAttributeLink' : this.relation, undefined, this.themed),
            data: { kind: this.relation },
            zIndex: this.engine.getSnapshot().document.nodes.filter(isContainer).length,
          }),
        validateConnection: ({ sourceCell, targetCell, edge }) => {
          if (['freehand', 'vectorPath'].includes(sourceCell?.getData()?.kind) ||
            ['freehand', 'vectorPath'].includes(targetCell?.getData()?.kind))
            return false
          const pending = edge?.getData()?.pendingRelation
          const kind: RelationTool = pending ?? edge?.getData()?.kind ?? this.relation
          if (kind === 'erAuto' || (!pending && isErRelation(kind))) {
            return canAttachRelation(this.engine.getSnapshot().document.diagramType, 'erAuto',
              sourceCell?.getData()?.kind, targetCell?.getData()?.kind, !!sourceCell && sourceCell.id === targetCell?.id)
          }
          if (
            sourceCell &&
            targetCell &&
            isCompositeConnector(kind) &&
            !canConnectComposite(this.engine.getSnapshot().document, {
              kind,
              source: sourceCell.id,
              target: targetCell.id,
            })
          )
            return false
          if (pending)
            return canAttachRelation(
              this.engine.getSnapshot().document.diagramType,
              pending,
              sourceCell?.getData()?.kind,
              targetCell?.getData()?.kind,
              !!sourceCell && sourceCell.id === targetCell?.id,
            )
          if (edge?.getData()?.kind === 'freeLine')
            return !sourceCell || !targetCell || sourceCell.id !== targetCell.id
          if (!sourceCell || !targetCell) return false
          const type = this.engine.getSnapshot().document.diagramType
          const source = sourceCell.getData()?.kind
          const target = targetCell.getData()?.kind
          const self = sourceCell.id === targetCell.id
          const resolved = resolveDrawnRelation(type, kind, source, target, self)
          return !!resolved && canConnect(type, source, target, resolved, self)
        },
      },
    })
    this.graph.use(
      new Selection({
        enabled: !readOnly,
        rubberband: true,
        multiple: true,
        multipleSelectionModifiers: ['shift', 'ctrl', 'meta'],
        showNodeSelectionBox: true,
        showEdgeSelectionBox: false,
        pointerEvents: 'none',
        movable: true,
      }),
    )
    this.transform = new Transform({
      resizing: {
        enabled: (node) =>
          !readOnly &&
          !node.getData()?.locked &&
          !['swimlaneGroup', 'compositePort'].includes(node.getData()?.kind),
        orthogonal: true,
        minWidth: (node) => {
          const doc = this.engine.getSnapshot().document
          const model = doc.nodes.find((n) => n.id === node.id)
          return model && isNestedContainer(model.kind)
            ? minimumResizeSize(model, doc.nodes).width
            : minimumSize(node.getData().kind).width
        },
        minHeight: (node) => {
          const doc = this.engine.getSnapshot().document
          const model = doc.nodes.find((n) => n.id === node.id)
          return model && isNestedKind(model.kind, engine.getSnapshot().document.diagramType)
            ? minimumResizeSize(model, doc.nodes).height
            : minimumSize(node.getData().kind).height
        },
        maxWidth: 12000,
        maxHeight: 12000,
      },
      rotating: { enabled: false },
    })
    this.graph.use(this.transform)
    this.graph.use(new Snapline({ enabled: true, sharp: true }))

    this.graph.on('selection:changed', ({ selected }: { selected: Cell[] }) => {
      if (this.syncing || readOnly) return
      try {
        this.engine.setSelection(selected.map((cell) => cell.id))
      } catch (e) {
        this.onError(e instanceof Error ? e.message : '当前输入未完成')
        this.render()
      }
    })
    this.graph.on('node:dblclick', ({ node }: { node: Node }) => {
      if (!readOnly && !['freehand', 'vectorPath'].includes(node.getData()?.kind)) onEdit(node.id)
    })
    this.graph.on('edge:dblclick', ({ edge, view, e }) => {
      if (this.readOnly || this.busy || !onEditEdgeEnd) return
      const doc = engine.getSnapshot().document
      const model = doc.edges.find(({ id }) => id === edge.id)
      if (!model || !isErRelation(model.kind)) return
      const point = this.graph.clientToLocal(e.clientX, e.clientY)
      const side = view.getClosestPointRatio(point) <= 0.5 ? 'source' : 'target'
      const node = doc.nodes.find(({ id }) => id === model[side])
      if (!node) return
      const hit = (e.target as Element)?.closest('[data-end-field]')?.getAttribute('data-end-field')
      const field = hit === 'sourceRole' || hit === 'targetRole' || hit === 'sourceMultiplicity' || hit === 'targetMultiplicity'
        ? hit : hasErCardinality(model, node.kind) ? `${side}Multiplicity` as const : `${side}Role` as const
      try {
        engine.flushEdit()
        engine.setSelection([model.id])
        onEditEdgeEnd({ id: model.id, field, point: { x: point.x, y: point.y } })
      } catch (error) {
        this.onError(error instanceof Error ? error.message : '请先完成当前输入')
      }
    })
    this.graph.on('blank:click', () => {
      if (!this.syncing && !readOnly && !this.panTool) {
        try {
          this.engine.setSelection([])
        } catch (e) {
          this.onError(e instanceof Error ? e.message : '当前输入未完成')
          this.render()
        }
      }
    })
    this.graph.on('scale', ({ sx }: { sx: number }) => onZoom(sx))
    this.graph.on('scale', this.positionPalettePreview)
    this.graph.on('translate', this.positionPalettePreview)
    if (themed) {
      this.graph.on('scale', this.updateWorkspaceGrid)
      this.graph.on('translate', this.updateWorkspaceGrid)
      this.updateWorkspaceGrid()
    }
    this.graph.on('batch:start', ({ name }: { name: Parameters<Graph['startBatch']>[0] }) => {
      if (this.gesture && !this.syncing)
        this.gestureBatches.set(name, (this.gestureBatches.get(name) ?? 0) + 1)
    })
    this.graph.on('batch:stop', ({ name }: { name: Parameters<Graph['startBatch']>[0] }) => {
      if (this.syncing) return
      const count = this.gestureBatches.get(name) ?? 0
      if (count > 1) this.gestureBatches.set(name, count - 1)
      else this.gestureBatches.delete(name)
    })
    this.graph.on('node:resize', ({ node }: { node: Node }) => this.resized.add(node.id))
    this.graph.on(
      'edge:change:vertices',
      ({
        edge,
        options,
      }: {
        edge: Edge
        options: { ui?: boolean; selection?: string; translateBy?: string }
      }) => {
        if (!this.syncing && options?.ui && !options.selection && !options.translateBy)
          this.pathEdited.add(edge.id)
      },
    )
    for (const event of ['edge:change:source', 'edge:change:target']) {
      this.graph.on(event, ({ edge, options }: { edge: Edge; options: { ui?: boolean } }) => {
        if (!this.syncing && options?.ui && this.pathEditEdgeId === edge.id) this.pathEdited.add(edge.id)
      })
    }
    for (const name of [
      'node:change:position',
      'node:change:size',
      'edge:change:vertices',
      'edge:change:labels',
      'edge:change:source',
      'edge:change:target',
      'edge:connected',
    ]) {
      this.graph.on(name, () => this.markChanged())
    }
    this.graph.on('node:change:size', ({ node }: { node: Node }) => {
      if (!this.syncing && this.gesture) {
        const original = this.gesture.nodes.find((n) => n.id === node.id)
        if (original) this.updateNodeAppearance(node, { ...original, ...node.size() })
        this.previewSequenceGeometry()
      }
    })
    this.graph.on('node:change:position', () => {
      if (!this.syncing) this.previewSequenceGeometry()
    })
    if (!readOnly)
      this.swimlaneTools = new SwimlaneTools(
        container,
        this.graph,
        engine,
        (doc) => {
          this.currentDocument = null
          this.render(doc)
        },
        onError,
      )
    if (!readOnly)
      this.activationTools = new ActivationTools(
        container,
        this.graph,
        engine,
        (doc) => this.previewActivations(doc),
        () => {
          this.currentDocument = null
          this.render()
        },
        (active) => this.onActivity(active),
        onError,
      )
    container.addEventListener('pointerdown', this.blockToolsInPanMode, true)
    container.addEventListener('mousedown', this.startPointerPan, true)
    container.addEventListener('auxclick', this.preventMiddleClick, true)
    if (!readOnly) {
      this.freehand = new FreehandInput(
        container,
        this.graph,
        () => !this.busy && !this.active && !this.pointerPan && !this.gesture,
        (points, style) => {
          try {
            const node = makeInkNode(points, style)
            this.engine.commit('自由绘图', (draft) => {
              draft.nodes.push(node)
            })
          } catch (error) {
            this.onError(error instanceof Error ? error.message : '无法保存这笔绘图')
          }
        },
      )
      window.addEventListener('pointerdown', this.beginGesture, true)
      // Blank-area selection can consume the bubbling release. Schedule the fallback before X6 handles it.
      window.addEventListener('pointerup', this.endGesture, true)
      window.addEventListener('mouseup', this.endGesture)
      window.addEventListener('pointermove', this.trackPointer, true)
      window.addEventListener('pointercancel', this.cancelGesture)
      window.addEventListener('blur', this.cancelGesture)
      window.addEventListener('keydown', this.handleEscape, true)
    }
    this.unsubscribe = engine.subscribe(() => this.render())
    this.render()
  }

  private updateWorkspaceGrid = () => {
    const { a, e, f } = this.graph.matrix()
    const minorUnit = GRID_STEP * a
    const minorStrength = clamp((minorUnit - 3) / 2, 0, 1)
    this.container.style.setProperty('--wb-grid-unit', `${minorUnit}px`)
    this.container.style.setProperty('--wb-grid-major-unit', `${minorUnit * MAJOR_GRID_INTERVAL}px`)
    this.container.style.setProperty('--wb-grid-minor-strength', `${minorStrength * 100}%`)
    this.container.style.setProperty('--wb-grid-origin', `${e}px ${f}px`)
  }

  private blockToolsInPanMode = (event: PointerEvent) => {
    if (this.panTool && event.button === 0) event.stopPropagation()
  }

  private startPointerPan = (event: MouseEvent) => {
    const wantsPan = event.button === 1 || (this.panTool && event.button === 0)
    if (!wantsPan && !this.pointerPan) return
    event.preventDefault()
    event.stopPropagation()
    if (!wantsPan || this.pointerPan || this.active || (this.busy && !this.readOnly)) return
    if (this.endTimer) this.finishGesture()
    if (this.gesture) return
    this.pointerPan = {
      x: event.clientX,
      y: event.clientY,
      button: event.button,
      mask: event.button === 1 ? 4 : 1,
    }
    this.container.classList.add('canvas-middle-panning')
    window.addEventListener('mousemove', this.movePointerPan, true)
    window.addEventListener('mouseup', this.releasePointerPan, true)
    window.addEventListener('blur', this.stopPointerPan)
  }

  private movePointerPan = (event: MouseEvent) => {
    const pan = this.pointerPan
    if (!pan) return
    if (!(event.buttons & pan.mask)) {
      this.stopPointerPan()
      return
    }
    event.preventDefault()
    event.stopPropagation()
    const { tx, ty } = this.graph.translate()
    this.graph.translate(tx + event.clientX - pan.x, ty + event.clientY - pan.y)
    pan.x = event.clientX
    pan.y = event.clientY
  }

  private releasePointerPan = (event: MouseEvent) => {
    if (event.button !== this.pointerPan?.button) return
    event.preventDefault()
    event.stopPropagation()
    this.stopPointerPan()
  }

  private preventMiddleClick = (event: MouseEvent) => {
    if (event.button === 1) event.preventDefault()
  }

  private stopPointerPan = () => {
    this.pointerPan = null
    this.container.classList.remove('canvas-middle-panning')
    window.removeEventListener('mousemove', this.movePointerPan, true)
    window.removeEventListener('mouseup', this.releasePointerPan, true)
    window.removeEventListener('blur', this.stopPointerPan)
  }

  private displayNode(n: DiagramNode): DiagramNode {
    if (n.vectorPath) return n
    if (n.ink) return this.themed && n.ink.autoColor ? { ...n, style: { ...n.style, stroke: canvasLine } } : n
    if (!this.themed || n.style.fill !== storedStyle.fill || n.style.stroke !== storedStyle.stroke) return n
    return {
      ...n,
      style: {
        ...n.style,
        fill: 'var(--wb-node-fill)',
        stroke: canvasLine,
      },
    }
  }

  private displayParts(n: DiagramNode, containsItems = false) {
    const portInward =
      !!n.port &&
      this.engine
        .getSnapshot()
        .document.nodes.some((parent) => parent.id === n.parentId && parent.kind === 'compositePart')
    const parts = nodeParts(this.displayNode(n), containsItems, portInward)
    if (!this.themed) return parts
    if (n.lanes && n.style.fillVisible !== false && n.style.fill === storedStyle.fill)
      parts[1].attrs.fill = 'var(--wb-lane-fill)'
    if (n.kind === 'lifeline') {
      for (const part of parts) {
        if (part.attrs.fill === '#ffffff') part.attrs.fill = 'var(--wb-node-fill)'
      }
    }
    if (n.kind === 'hyperlink' && !n.style.textColor)
      for (const part of parts) if (part.tag === 'text') part.attrs.fill = 'var(--wb-link)'
    return parts
  }

  private updateNodeAppearance(node: Node, n: DiagramNode) {
    for (const port of node.getPorts()) {
      const p = portPoint(n, port.id!)
      if (port.args?.x !== p.x || port.args?.y !== p.y) node.setPortProp(port.id!, 'args', p)
    }
    if (!['actor', 'usecase', 'boundary'].includes(n.kind)) {
      const parts = this.displayParts(n, node.getData()?.containsItems === true)
      const effects = n.vectorPath?.effects ?? n.ink?.effects
      if (effects) {
        let id = this.paintIds.get(node)
        if (!id) {
          id = 'aidraw-paint-' + ++paintId
          this.paintIds.set(node, id)
        }
        const tree = effectTree(parts[0].attrs, effects, id)
        if (n.ink) {
          const outline = n.ink.nib || n.ink.brush
          tree.children?.unshift({
            tagName: 'path',
            attrs: {
              d: bendPath(outline ? String(parts[0].attrs.d) : centerline(inkNodePoints(n)), effects.bend),
              fill: outline ? 'transparent' : 'none',
              stroke: 'transparent',
              strokeWidth: outline ? 10 : Math.max(14, (n.style.strokeWidth ?? 3) * 1.6 + 6),
              pointerEvents: outline ? 'all' : 'stroke',
            },
          })
        }
        node.setMarkup([tree])
        node.setAttrs({}, { overwrite: true })
        return
      }
      if (n.vectorPath) {
        if (this.paintIds.delete(node)) node.setMarkup([{ tagName: 'path', selector: 'vector' }])
        node.setAttrs({ vector: { ...parts[0].attrs, pointerEvents: 'visiblePainted' } }, { overwrite: true })
        return
      }
      node.setMarkup([
        { tagName: n.ink ? 'path' : 'rect', selector: 'hit' },
        ...(n.lanes || isGroupingFrame(n.kind) ? [{ tagName: 'rect', selector: 'headerHit' }] : []),
        ...parts.map((p, i) => ({ tagName: p.tag, selector: `p${i}` })),
      ])
      node.setAttrs(
        {
          hit: n.ink
            ? {
                d: n.ink.nib ? parts[0].attrs.d : centerline(inkNodePoints(n)),
                fill: n.ink.nib ? 'transparent' : 'none',
                stroke: 'transparent',
                strokeWidth: n.ink.nib ? 10 : Math.max(14, (n.style.strokeWidth ?? 3) * 1.6 + 6),
                strokeLinecap: 'round',
                strokeLinejoin: 'round',
                pointerEvents: n.ink.nib ? 'all' : 'stroke',
              }
            : n.lanes || isGroupingFrame(n.kind)
              ? {
                  x: 0,
                  y: 0,
                  width: n.width,
                  height: n.height,
                  fill: 'none',
                  stroke: 'transparent',
                  strokeWidth: 8,
                  pointerEvents: 'stroke',
                }
              : { x: 0, y: 0, width: n.width, height: n.height, fill: 'transparent', stroke: 'none' },
          ...(n.lanes || isGroupingFrame(n.kind)
            ? {
                headerHit: {
                  x: 0,
                  y: 0,
                  width: n.width,
                  height: n.lanes ? 80 : 32,
                  fill: 'transparent',
                  stroke: 'none',
                  pointerEvents: 'all',
                },
              }
            : {}),
          ...Object.fromEntries(
            parts.map((p, i) => [
              `p${i}`,
              {
                ...p.attrs,
                ...(p.text !== undefined ? { text: p.text, refX: 0, refY: 0 } : {}),
                pointerEvents: 'none',
              },
            ]),
          ),
        },
        { overwrite: true },
      )
      return
    }
    const display = this.displayNode(n)
    const textColor = this.themed && (n.kind === 'actor' || display !== n) ? 'var(--wb-ink)' : undefined
    const attrs = nodeAttrs(display, textColor)
    Object.entries(attrs).forEach(([selector, value]) => {
      if (value) node.attr(selector, value)
    })
  }

  private previewSequenceGeometry() {
    if (!this.gesture?.nodes.some((n) => n.kind === 'lifeline')) return
    const draft = clone(this.gesture)
    for (const n of draft.nodes) {
      const cell = this.graph.getCellById(n.id)
      if (cell?.isNode()) Object.assign(n, cell.position(), cell.size())
    }
    this.previewActivations(draft)
  }

  private beginGesture = (event: PointerEvent) => {
    if (!this.container.contains(event.target as globalThis.Node)) return
    // A new button press can arrive before the previous pointerup fallback runs.
    if (this.endTimer && this.gesture) this.finishGesture()
    if (
      event.button === 0 &&
      !this.panTool &&
      !this.freehand?.enabled &&
      !this.pointerPan
    ) {
      if (this.busy) return
      if (this.cancelled) {
        this.cancelled = false
        this.currentDocument = null
        this.render()
      }
      try {
        this.engine.flushEdit()
      } catch (e) {
        this.cancelled = true
        this.onError(e instanceof Error ? e.message : '当前输入未完成')
        return
      }
      this.gesture = clone(this.engine.getSnapshot().document)
      this.messageDrag = null
      {
        const id = (event.target as Element).closest('[data-cell-id]')?.getAttribute('data-cell-id')
        const edge = this.gesture.edges.find((e) => e.id === id && e.messageY !== undefined)
        if (edge)
          this.messageDrag = {
            id: edge.id,
            start: this.graph.clientToLocal({ x: event.clientX, y: event.clientY }).y,
            original: edge.messageY!,
            current: edge.messageY!,
          }
      }
      this.pathEdited.clear()
      this.resized.clear()
      this.gestureBatches.clear()
      this.lastClient = { x: event.clientX, y: event.clientY }
      this.gestureOrigin = this.lastClient
      this.pointerMoved = false
      const element = event.target as Element
      this.container.classList.toggle(
        'canvas-node-gesture',
        !!element.closest('.x6-node, .x6-widget-transform') &&
          !element.closest('.connection-port, .connection-launch'),
      )
      const arrowhead = element.closest('.x6-edge-tool-source-arrowhead,.x6-edge-tool-target-arrowhead')
      const toolEdgeId =
        arrowhead?.closest('[data-cell-id]')?.getAttribute('data-cell-id') ??
        (arrowhead ? this.graph.findViewByElem(arrowhead)?.cell.id : undefined)
      this.endpointEdit =
        arrowhead && toolEdgeId
          ? {
              edgeId: toolEdgeId,
              type: arrowhead.classList.contains('x6-edge-tool-source-arrowhead') ? 'source' : 'target',
            }
          : null
      const pathTool = (event.target as Element).closest('.x6-edge-tool-vertices,.x6-edge-tool-segments')
      this.pathEditEdgeId =
        pathTool?.closest('[data-cell-id]')?.getAttribute('data-cell-id') ??
        (pathTool ? this.graph.findViewByElem(pathTool)?.cell.id : undefined) ??
        null
      this.activity = true
      this.onActivity(true)
      const edgeElement = (event.target as Element).closest('[data-cell-id]')
      const id = edgeElement?.getAttribute('data-cell-id')
      if (id && this.graph.isSelected(id)) {
        const e = this.graph.getCellById(id)
        if (
          e?.isEdge() &&
          e.getData()?.kind &&
          this.gesture.edges.find((edge) => edge.id === id)?.routing === 'orthogonal'
        ) {
          const target = event.target as Element
          if (
            target.closest('.x6-edge-tools') &&
            !target.closest('.x6-edge-tool-source-arrowhead,.x6-edge-tool-target-arrowhead')
          )
            this.prepareManual(id)
        }
      }
      this.cancelled = false
      this.pending = false
    }
  }
  private finishGesture = () => {
    clearTimeout(this.endTimer)
    this.endTimer = undefined
    if (this.destroyed) return
    this.container.classList.remove('canvas-node-gesture')
    clearConnectionFeedback(this.graph)
    if (this.cancelled) {
      this.cancelled = false
      this.currentDocument = null
      this.render()
    }
    if (this.pending) this.capture()
    this.swimlaneTools?.showDrop()
    this.messageDrag = null
    this.gesture = null
    this.endpointEdit = null
    this.pathEditEdgeId = null
    this.gestureBatches.clear()
    this.activity = false
    this.onActivity(false)
  }
  private endGesture = (event: Event) => {
    if (this.destroyed || (event instanceof MouseEvent && event.button !== 0)) return
    clearTimeout(this.endTimer)
    const gesture = this.gesture
    if (
      gesture &&
      !this.pointerMoved &&
      event.type === 'pointerup' &&
      event instanceof MouseEvent &&
      event.button === 0 &&
      !event.shiftKey
    ) {
      const p = this.graph.clientToLocal({ x: event.clientX, y: event.clientY })
      const group = gesture.nodes.find(
        (n) => n.lanes && p.x >= n.x && p.x < n.x + n.width && p.y >= n.y && p.y < n.y + 80,
      )
      const lane = group?.lanes!.find((l) => {
        const b = laneBounds(group, l.id)
        return p.x >= group.x + b.x && p.x < group.x + b.x + b.width
      })
      if (group && lane) this.onEdit(group.id, lane.id)
    }
    if (event.type === 'mouseup') {
      // X6 finalizes vertices and removes redundant bends during mouseup.
      queueMicrotask(() => {
        if (this.gesture === gesture) this.finishGesture()
      })
    } else {
      // Pointerup precedes its compatibility mouseup; touch has no mouseup.
      this.endTimer = setTimeout(() => {
        this.endTimer = undefined
        if (this.gesture === gesture) this.finishGesture()
      })
    }
  }
  private trackPointer = (event: PointerEvent) => {
    if (this.gesture) {
      this.lastClient = { x: event.clientX, y: event.clientY }
      if (
        this.gestureOrigin &&
        Math.hypot(event.clientX - this.gestureOrigin.x, event.clientY - this.gestureOrigin.y) > 1
      )
        this.pointerMoved = true
      if (this.gesture.nodes.some((node) => node.lanes) && this.pointerMoved) {
        const id = this.engine
            .getSnapshot()
            .selection.find((id) =>
              this.gesture!.nodes.some(
                (n) => n.id === id && !n.lanes && nodeDiagramType(n.kind) === 'activity',
              ),
            ),
          cell = id && this.graph.getCellById(id)
        if (cell && cell.isNode()) {
          const p = cell.position(),
            sz = cell.size(),
            x = p.x + sz.width / 2,
            y = p.y + sz.height / 2
          const group = this.gesture.nodes.find(
            (g) => g.lanes && x >= g.x && x <= g.x + g.width && y >= g.y + 80 && y <= g.y + g.height,
          )
          const lane = group?.lanes!.find((l) => {
            const b = laneBounds(group, l.id)
            return x >= group.x + b.x && x < group.x + b.x + b.width
          })
          this.swimlaneTools?.showDrop(group, lane?.id)
        }
      }
      if (this.endpointEdit && this.pointerMoved) this.pending = true
      if (this.messageDrag && this.pointerMoved && !this.cancelled) {
        const d = this.gesture,
          edge = d.edges.find((e) => e.id === this.messageDrag!.id)!,
          range = messageRange(d, edge)
        const local = this.graph.clientToLocal({ x: event.clientX, y: event.clientY })
        const y = clamp(
          Math.round(this.messageDrag.original + local.y - this.messageDrag.start),
          range.min,
          range.max,
        )
        this.messageDrag.current = y
        const route = specialRoute(d, { ...edge, messageY: y })!,
          cell = this.graph.getCellById(edge.id) as Edge
        this.syncing = true
        try {
          cell.setSource(route[0])
          cell.setTarget(route.at(-1)!)
          cell.setVertices(route.slice(1, -1))
        } finally {
          this.syncing = false
        }
        this.pending = true
      }
    }
  }
  cancelGesture = () => {
    this.freehand?.cancel()
    this.container.classList.remove('canvas-node-gesture')
    this.swimlaneTools?.showDrop()
    clearConnectionFeedback(this.graph)
    if (!this.gesture && !this.activity) return
    this.pending = false
    this.cancelled = true
    this.gesture = null
    this.messageDrag = null
    this.graph.view.undelegateDocumentEvents()
    this.currentDocument = null
    this.render()
    // Removed tools no longer receive mouseup. Finish only batches opened by
    // this gesture, and restore the root handlers disabled by X6's tools.
    const batches = [...this.gestureBatches]
    this.gestureBatches.clear()
    for (const [name, count] of batches) {
      for (
        let i = 0;
        i < count && this.graph.model.hasActiveBatch(name as Parameters<Graph['model']['hasActiveBatch']>[0]);
        i++
      )
        this.graph.stopBatch(name)
    }
    clearConnectionHighlights(this.graph)
    this.graph.view.delegateEvents()
    this.activity = false
    this.onActivity(false)
  }
  private handleEscape = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !this.gesture) return
    this.cancelGesture()
  }
  private markChanged() {
    if (this.syncing || this.cancelled) return
    this.pending = true
    if (!this.gesture) {
      cancelAnimationFrame(this.raf)
      this.raf = requestAnimationFrame(() => {
        if (this.pending) this.capture()
      })
    }
  }

  private capture() {
    this.pending = false
    if (this.syncing) return
    const doc = clone(this.engine.getSnapshot().document)
    const original = clone(doc)
    if (this.gesture && (original.id !== this.gesture.id || original.revision !== this.gesture.revision)) {
      this.currentDocument = null
      this.render()
      return
    }
    const positions = new Map(this.graph.getNodes().map((node) => [node.id, node.position()]))
    for (const node of doc.nodes) {
      const cell = this.graph.getCellById(node.id)
      if (!cell?.isNode()) continue
      const p = cell.position(),
        parent = node.parentId ? positions.get(node.parentId) : undefined
      node.x = round(p.x - (parent?.x ?? 0))
      node.y = round(p.y - (parent?.y ?? 0))
      Object.assign(node, cell.size())
      if (node.parentId && node.kind === 'usecase') {
        const parentNode = doc.nodes.find((n) => n.id === node.parentId)!
        node.x = Math.max(16, Math.min(node.x, parentNode.width - node.width - 16))
        node.y = Math.max(48, Math.min(node.y, parentNode.height - node.height - 16))
      }
      if (node.locked) {
        const old = original.nodes.find((n) => n.id === node.id)!
        Object.assign(node, { x: old.x, y: old.y, width: old.width, height: old.height })
      }
    }
    let invalidConnection = false
    const completedLines = new Set<string>()
    doc.edges = this.graph.getEdges().flatMap((cell) => {
      const persisted = original.edges.find((e) => e.id === cell.id)
      if (persisted?.messageY !== undefined)
        return [
          {
            ...clone(persisted),
            messageY: this.messageDrag?.id === persisted.id ? this.messageDrag.current : persisted.messageY,
          },
        ]
      const source = cell.getSourceCellId(),
        target = cell.getTargetCellId()
      const tool: RelationTool = persisted?.kind ?? cell.getData()?.kind ?? this.relation
      const from = doc.nodes.find((node) => node.id === source)
      const to = doc.nodes.find((node) => node.id === target)
      const reconnectEr = isErRelation(tool) && persisted && (persisted.source !== source || persisted.target !== target)
      const kind = resolveDrawnRelation(doc.diagramType, reconnectEr ? 'erAuto' : tool, from?.kind, to?.kind, source === target)
      if (!kind) {
        if ((source && target) || persisted) invalidConnection = true
        return []
      }
      const free = kind === 'freeLine'
      if ((!source || !target) && !free) {
        if (original.edges.some((e) => e.id === cell.id)) invalidConnection = true
        return []
      }
      const existing = persisted
      const edge = existing ? clone(existing) : { ...makeEdge(source ?? '', target ?? '', kind), id: cell.id }
      if ((reconnectEr || edge.kind !== kind) && from && to) {
        edge.kind = kind
        if (!hasErCardinality(edge, from.kind)) delete edge.sourceMultiplicity
        if (!hasErCardinality(edge, to.kind)) delete edge.targetMultiplicity
      }
      if (existing?.kind === 'freeLine' && (!existing.source || !existing.target) && source && target)
        completedLines.add(edge.id)
      const vertices = cell.getVertices().map((v) => ({ x: v.x, y: v.y }))
      const movedVertices = JSON.stringify(vertices) !== JSON.stringify(edge.vertices)
      const sourceTerm = cell.getSource(),
        targetTerm = cell.getTarget()
      Object.assign(edge, {
        source: source ?? '',
        target: target ?? '',
        vertices,
        sourceAnchor: asAnchor(sourceTerm),
        targetAnchor: asAnchor(targetTerm),
      })
      if (free) {
        if (!edge.pendingRelation) edge.lineStyle ??= freeLinePresets[0].style
        for (const side of ['source', 'target'] as const) {
          const key = `${side}Point` as const
          if (edge[side]) delete edge[key]
          else {
            const p = side === 'source' ? cell.getSourcePoint() : cell.getTargetPoint()
            edge[key] = { x: round(p.x), y: round(p.y) }
            edge[`${side}Anchor`] = { mode: 'auto' }
          }
        }
      }
      if (existing && !this.pathEdited.has(cell.id) && this.endpointEdit?.edgeId !== cell.id) {
        if (existing.sourceAnchor.mode === 'auto') edge.sourceAnchor = existing.sourceAnchor
        if (existing.targetAnchor.mode === 'auto') edge.targetAnchor = existing.targetAnchor
      }
      const movedAnchor =
        existing &&
        (JSON.stringify(edge.sourceAnchor) !== JSON.stringify(existing.sourceAnchor) ||
          JSON.stringify(edge.targetAnchor) !== JSON.stringify(existing.targetAnchor))
      if ((movedVertices || movedAnchor) && this.pathEdited.has(cell.id) && edge.routing !== 'curve')
        edge.routing = 'manual'
      if (existing && !this.pathEdited.has(cell.id)) edge.vertices = clone(existing.vertices)
      // Reconnecting to the same magnet may be cached by X6's snap algorithm.
      // Recompute the final drop position instead of keeping its first hover point.
      for (const type of ['source', 'target'] as const) {
        const old = existing?.[type],
          next = type === 'source' ? source : target
        if (free && !next) continue
        const endpointMoved =
          this.endpointEdit?.edgeId === cell.id && this.endpointEdit.type === type && this.pointerMoved
        if ((!existing || endpointMoved) && this.lastClient && this.gesture) {
          const local = this.graph.clientToLocal(this.lastClient),
            node = doc.nodes.find((n) => n.id === next)!
          if (!node) {
            invalidConnection = true
            continue
          }
          const pos = worldPosition(node, doc.nodes)
          // Source of a newly drawn edge must remain at its original start point.
          if (existing || type === 'target') {
            const oldAnchor = existing?.[`${type}Anchor`]
            const otherId = type === 'source' ? target : source
            const other = doc.nodes.find((n) => n.id === otherId)
            const otherPosition = other
              ? worldPosition(other, doc.nodes)
              : type === 'source'
                ? edge.targetPoint!
                : edge.sourcePoint!
            const fallback =
              old === next && oldAnchor?.mode === 'fixed'
                ? oldAnchor
                : {
                    x: (otherPosition.x + (other?.width ?? 0) / 2 - pos.x) / node.width,
                    y: (otherPosition.y + (other?.height ?? 0) / 2 - pos.y) / node.height,
                  }
            edge[`${type}Anchor`] = projectAttachment(
              node,
              { x: local.x - pos.x, y: local.y - pos.y },
              fallback,
            )
          }
        }
      }
      const pending = edge.pendingRelation
      if (pending && source && target) {
        const resolved = pending === 'erAuto' ? inferErRelation(from?.kind, to?.kind, source === target) : pending
        if (!resolved || !from || !to || !canConnect(doc.diagramType, from.kind, to.kind, resolved, source === target)) {
          invalidConnection = true
          return []
        }
        edge.kind = resolved
        if (resolved === 'communicationLink') edge.messages = []
        delete edge.pendingRelation
        if (source === target && !isSequenceRelation(resolved)) {
          const loop = specialRoute(doc, edge)
          if (loop) {
            edge.sourceAnchor = { mode: 'fixed', x: 1, y: 0.3 }
            edge.targetAnchor = { mode: 'fixed', x: 1, y: 0.75 }
            edge.vertices = loop.slice(1, -1)
            edge.routing = 'manual'
          }
        }
      }
      if (isSequenceRelation(edge.kind)) {
        const range = messageRange(doc, edge),
          p = pending && this.lastClient ? this.graph.clientToLocal(this.lastClient) : cell.getTargetPoint()
        edge.messageY = clamp(p.y, range.min, range.max)
        edge.vertices = []
        edge.routing = 'straight'
        edge.sourceAnchor = { mode: 'auto' }
        edge.targetAnchor = { mode: 'auto' }
      }
      const position = cell.getLabelAt(0)?.position
      if (typeof position === 'object' && (!isErRelation(edge.kind) || edge.label)) {
        if (typeof position.distance === 'number')
          edge.labelPosition.distance = Math.max(0, Math.min(1, position.distance))
        if (typeof position.offset === 'number') edge.labelPosition.offset = position.offset
      }
      return [edge]
    })
    if (invalidConnection) {
      this.onError('连线端点无效，已恢复原连线')
      this.currentDocument = null
      this.render()
      return
    }
    for (const id of this.resized) {
      const old = original.nodes.find((n) => n.id === id)!,
        next = doc.nodes.find((n) => n.id === id)!
      const nested = isNestedContainer(old.kind)
      if (old.kind !== 'boundary' && !nested) continue
      const a = worldPosition(old, original.nodes)
      let b = worldPosition(next, doc.nodes)
      const children = original.nodes.filter((n) => n.parentId === id && !n.port)
      if (children.length) {
        const bounds = children.map((n) => ({
          ...worldPosition(n, original.nodes),
          width: n.width,
          height: n.height,
        }))
        const pad = nested ? containerInsets(next) : { left: 16, right: 16, bottom: 16, top: 48 }
        const x = Math.min(b.x, ...bounds.map((p) => p.x - pad.left))
        const y = Math.min(b.y, ...bounds.map((p) => p.y - pad.top))
        const right = Math.max(b.x + next.width, ...bounds.map((p) => p.x + p.width + pad.right))
        const bottom = Math.max(b.y + next.height, ...bounds.map((p) => p.y + p.height + pad.bottom))
        next.x += x - b.x
        next.y += y - b.y
        next.width = right - x
        next.height = bottom - y
        b = { x, y }
      }
      for (const child of doc.nodes.filter((n) => n.parentId === id)) {
        if (child.port) continue
        const was = original.nodes.find((n) => n.id === child.id)!
        if (child.locked && (a.x !== b.x || a.y !== b.y)) {
          this.onError('内部有锁定图形，请先解锁再从左侧或顶部调整边界')
          this.currentDocument = null
          this.render()
          return
        }
        child.x = was.x + a.x - b.x
        child.y = was.y + a.y - b.y
      }
    }
    try {
      if (!this.resized.size) {
        const moved = doc.nodes.filter((n) => {
          if (!isNestedKind(n.kind, doc.diagramType)) return false
          const was = original.nodes.find((old) => old.id === n.id)!
          return Math.abs(n.x - was.x) > 0.001 || Math.abs(n.y - was.y) > 0.001
        })
        for (const node of moved)
          if (!moved.some((other) => hasAncestor(doc, other.id, node))) dropNestedNode(doc, node)
      }
      if (doc.nodes.some((n) => n.lanes) && !this.resized.size) {
        const moved = doc.nodes
          .filter((n) => {
            const old = original.nodes.find((a) => a.id === n.id)!
            const p = worldPosition(n, doc.nodes),
              q = worldPosition(old, original.nodes)
            return Math.abs(p.x - q.x) > 0.001 || Math.abs(p.y - q.y) > 0.001
          })
          .map((n) => n.id)
        resolveLaneDrop(original, doc, moved)
      }
      syncCompositePorts(doc)
      translateInternalPaths(original, doc)
      if (!this.pathEdited.size) rerouteMovedNestedLinks(original, doc)
      const changed = this.engine.commit(
        this.pathEdited.size ? '调整连线路径' : this.resized.size ? '调整尺寸' : '调整图形或连线',
        (draft) => Object.assign(draft, doc),
      )
      if (!changed) {
        this.currentDocument = null
        this.render()
      } else if (completedLines.size) {
        // Finished lines relinquish their endpoint handles so the ports beneath them can start another line.
        this.engine.setSelection(this.engine.getSnapshot().selection.filter((id) => !completedLines.has(id)))
      }
    } catch (error) {
      this.onError(error instanceof Error ? error.message : '此次调整无法保存')
      this.currentDocument = null
      this.render()
    }
  }

  /** Refresh the contents of a read-only comparison without resetting its viewport. */
  showPreviewDocument(document: Diagram) {
    if (this.readOnly) this.render(document)
  }

  private render(preview?: Diagram) {
    if (this.destroyed) return
    const snapshot = this.engine.getSnapshot(),
      doc = preview ?? snapshot.document
    const relations = relationTools(snapshot.document.diagramType)
    if (!relations.includes(this.relation)) this.relation = relations[0]
    this.syncing = true
    try {
      if (doc !== this.currentDocument) {
        const orderedNodes = renderOrder(doc.nodes)
        const boundaryCount = orderedNodes.filter(isContainer).length
        const ids = new Set([...doc.nodes, ...doc.edges].map((cell) => cell.id))
        const kinds = new Map(doc.nodes.map((node) => [node.id, node.kind]))
        // Detach retained cells before deleting their old parents. unembed is non-destructive.
        for (const node of this.graph.getNodes()) {
          const target = doc.nodes.find((n) => n.id === node.id)
          if (node.getParentId() && node.getParentId() !== target?.parentId) node.getParent()?.unembed(node)
        }
        this.graph
          .getCells()
          .filter(
            (cell) =>
              !ids.has(cell.id) ||
              (kinds.has(cell.id)
                ? !cell.isNode() || cell.getData()?.kind !== kinds.get(cell.id)
                : !cell.isEdge()),
          )
          .forEach((cell) => cell.remove())
        let containerLayer = 0
        let vectorLayer = boundaryCount + 2
        const inkLayer = vectorLayer + orderedNodes.filter((n) => n.kind === 'vectorPath').length
        for (const n of orderedNodes) {
          const p = worldPosition(n, doc.nodes)
          let node = this.graph.getCellById(n.id) as Node | null
          if (!node)
            node = this.graph.addNode({
              id: n.id,
              shape: ['actor', 'usecase', 'boundary', 'swimlaneGroup', 'freehand', 'vectorPath'].includes(n.kind)
                ? `aidraw-${n.kind}`
                : 'rect',
              zIndex: n.kind === 'boundary' ? 0 : 2,
              ...((!isContainer(n) || isNestedContainer(n.kind)) &&
              n.kind !== 'fragment' &&
              n.kind !== 'freehand' &&
              n.kind !== 'vectorPath' &&
              !isTextAnnotation(n.kind) &&
              !this.readOnly
                ? {
                    ports: {
                      groups: clone(connectionGroups),
                      items: [
                        ...connectionPortIds(n.kind).map((id) => ({ id, group: 'point' })),
                        ...(n.kind === 'lifeline' ? [] : [{ id: 'launch', group: 'launch' }]),
                      ],
                    },
                  }
                : {}),
            })
          node.setZIndex(
            n.kind === 'swimlaneGroup' || isGroupingFrame(n.kind)
              ? -3
              : n.kind === 'fragment'
                ? -2
                : n.kind === 'lifeline'
                  ? -1
                  : n.kind === 'boundary' || isNestedContainer(n.kind)
                    ? containerLayer++
                    : n.kind === 'vectorPath'
                      ? vectorLayer++
                      : n.kind === 'freehand' ? inkLayer : boundaryCount + 1,
          )
          node.position(p.x, p.y)
          node.resize(n.width, n.height)
          node.setData({
            kind: n.kind,
            locked: n.locked,
            dfdNotation: n.dfdNotation,
            ...(n.kind === 'package' && {
              label: n.label,
              style: { fontSize: n.style.fontSize },
              containsItems: doc.nodes.some((child) => child.parentId === n.id),
            }),
          })
          this.updateNodeAppearance(node, n)
        }
        for (const n of doc.nodes) {
          const node = this.graph.getCellById(n.id)!
          if (node.getParentId() !== n.parentId) {
            node.getParent()?.unembed(node)
            if (n.parentId) this.graph.getCellById(n.parentId)!.addChild(node)
          }
        }
        for (const e of doc.edges) {
          let edge = this.graph.getCellById(e.id) as Edge | null
          if (!edge) edge = this.graph.addEdge({ id: e.id, zIndex: 1 })
          edge.setZIndex(boundaryCount)
          edge.setData({ kind: e.kind, pendingRelation: e.pendingRelation }, { overwrite: true })
          const route = specialRoute(doc, e)
          let lengths: ReturnType<typeof edgePathLengths> | undefined
          let messageDirection: Point | undefined
          if (e.messageY !== undefined && route) {
            edge.setSource({ x: route[0].x, y: route[0].y })
            edge.setTarget({ x: route.at(-1)!.x, y: route.at(-1)!.y })
          } else {
            const points =
              e.kind === 'freeLine'
                ? freeLinePoints(doc, e)
                : (route ?? pathPoints(doc, e.source, e.target, e.sourceAnchor, e.targetAnchor, e.vertices))
            messageDirection = communicationDirection(doc, e, points)
            if (['class', 'er'].includes(edgeDiagramType(doc, e)) && e.routing !== 'orthogonal')
              lengths = edgePathLengths(points)
            const endpoint = (key: 'source' | 'target') => {
              const point = e[`${key}Point`]
              if (point) return point
              const n = doc.nodes.find((n) => n.id === e[key])!,
                anchor = e[`${key}Anchor`]
              if (anchor.mode === 'auto') {
                if (e.kind === 'freeLine') {
                  const p = key === 'source' ? points[0] : points.at(-1)!
                  const position = worldPosition(n, doc.nodes)
                  return terminal(n.id, projectAttachment(n, { x: p.x - position.x, y: p.y - position.y }))
                }
                const other = doc.nodes.find((a) => a.id === e[key === 'source' ? 'target' : 'source'])!,
                  otherPosition = worldPosition(other, doc.nodes),
                  pos = worldPosition(n, doc.nodes),
                  toward = route
                    ? key === 'source'
                      ? points[0]
                      : points.at(-1)!
                    : ((key === 'source' ? e.vertices[0] : e.vertices.at(-1)) ?? {
                        x: otherPosition.x + other.width / 2,
                        y: otherPosition.y + other.height / 2,
                      })
                return terminal(n.id, projectAttachment(n, { x: toward.x - pos.x, y: toward.y - pos.y }))
              }
              return terminal(n.id, anchor)
            }
            edge.setSource(endpoint('source'))
            edge.setTarget(endpoint('target'))
          }
          edge.setVertices(route ? route.slice(1, -1) : e.vertices)
          if (e.routing === 'orthogonal')
            edge.setRouter({
              name: 'manhattan',
              args: {
                padding: 18,
                excludeShapes: ['aidraw-boundary', 'aidraw-swimlaneGroup', 'aidraw-freehand', 'aidraw-vectorPath'],
                step: 10,
              },
            })
          else edge.setRouter({ name: 'normal' })
          edge.setConnector({ name: e.routing === 'curve' ? 'smooth' : 'normal' })
          edge.setAttrs(edgeAttrs(e.kind, e, this.themed))
          const view = this.graph.findViewByCell(edge)
          edge.setLabels(
            relationLabels(
              e,
              lengths?.length ?? (view?.isEdgeView() ? view.getConnectionLength() : 0),
              lengths,
              this.themed,
              messageDirection,
            ),
          )
        }
        this.currentDocument = doc
      }
      const selection = snapshot.selection
        .map((id) => this.graph.getCellById(id))
        .filter((cell): cell is Cell => !!cell)
      const newKey = snapshot.selection.join('|')
      const actualKey = this.graph
        .getSelectedCells()
        .map((cell) => cell.id)
        .join('|')
      if (newKey !== actualKey) this.graph.resetSelection(selection)
      if (
        selection.some(
          (cell) =>
            cell.isNode() &&
            cell.getData()?.locked &&
            !(
              doc.nodes.some((node) => node.id === cell.id && node.laneId) &&
              snapshot.selection.includes(cell.getParentId() ?? '')
            ),
        )
      )
        this.graph.disableSelectionMovable()
      else this.graph.enableSelectionMovable()
      this.transform.clearWidgets()
      if (
        !this.busy &&
        !this.cancelled &&
        selection.length === 1 &&
        selection[0].isNode() &&
        !selection[0].getData()?.locked &&
        selection[0].getData()?.kind !== 'swimlaneGroup'
      )
        this.transform.createWidget(selection[0])
      if (newKey !== this.selectedKey || this.currentDocument === doc) {
        this.graph.getEdges().forEach((edge) => {
          if (
            !isSequenceRelation(edge.getData()?.kind) &&
            !this.busy &&
            !this.cancelled &&
            snapshot.selection.includes(edge.id)
          ) {
            if (
              doc.edges.find((e) => e.id === edge.id)?.routing === 'orthogonal' &&
              !this.pathEdited.has(edge.id)
            )
              this.prepareManual(edge.id)
            if (!edge.hasTools())
              edge.addTools([
                {
                  name: 'vertices',
                  args: {
                    attrs: {
                      fill: canvasBackground,
                      stroke: 'var(--wb-canvas-selection, #3f70b5)',
                      'stroke-width': 1.4,
                      'vector-effect': 'non-scaling-stroke',
                      r: 4,
                    },
                    snapRadius: 10,
                    modifiers: 'alt',
                  },
                },
                {
                  name: 'segments',
                  args: {
                    anchor: segmentAnchor,
                    attrs: {
                      fill: canvasBackground,
                      stroke: 'var(--wb-canvas-selection, #3f70b5)',
                      'stroke-width': 1.3,
                      'vector-effect': 'non-scaling-stroke',
                      width: 12,
                      height: 6,
                      rx: 2,
                    },
                  },
                },
                ...(['source-arrowhead', 'target-arrowhead'] as const).map((name) => ({
                  name,
                  args: {
                    attrs: {
                      d: 'M-6 0a6 6 0 1 0 12 0a6 6 0 1 0 -12 0',
                      fill: canvasBackground,
                      stroke: 'var(--wb-canvas-selection, #3f70b5)',
                      'stroke-width': 1.5,
                      'vector-effect': 'non-scaling-stroke',
                    },
                  },
                })),
              ])
          } else edge.removeTools()
        })
        this.selectedKey = newKey
      }
    } finally {
      this.syncing = false
    }
  }

  private previewActivations(doc: Diagram) {
    this.syncing = true
    try {
      for (const n of doc.nodes.filter((n) => n.kind === 'lifeline')) {
        const node = this.graph.getCellById(n.id) as Node
        for (const [i, p] of this.displayParts(n).entries())
          node.attr(`p${i}`, {
            ...p.attrs,
            ...(p.text !== undefined ? { text: p.text, refX: 0, refY: 0 } : {}),
            pointerEvents: 'none',
          })
      }
      for (const e of doc.edges.filter((edge) => edge.messageY !== undefined)) {
        const points = specialRoute(doc, e)!,
          cell = this.graph.getCellById(e.id) as Edge
        cell.setSource(points[0])
        cell.setTarget(points.at(-1)!)
        cell.setVertices(points.slice(1, -1))
      }
    } finally {
      this.syncing = false
    }
  }

  setRelation(kind: RelationTool) {
    this.relation = kind
  }
  setPanTool(enabled: boolean) {
    this.stopPointerPan()
    this.panTool = enabled
    this.container.classList.toggle('canvas-pan-tool', enabled)
  }
  setFreehand(style?: InkStyle) {
    this.freehand?.configure(style)
  }
  get active() {
    return (
      this.activity ||
      !!this.activationTools?.active ||
      !!this.swimlaneTools?.active ||
      !!this.freehand?.active
    )
  }
  setBusy(busy: boolean) {
    this.busy = busy || this.readOnly
    this.container.classList.toggle('canvas-controls-disabled', this.busy)
    this.activationTools?.setBusy(this.busy)
    this.swimlaneTools?.setBusy(this.busy)
    if (busy) {
      this.clearPalettePreview()
      this.stopPointerPan()
      this.cancelGesture()
    }
    this.render()
  }
  private prepareManual(id: string) {
    const edge = this.graph.getCellById(id)
    const view = edge && this.graph.findViewByCell(edge)
    if (!edge?.isEdge() || !view?.isEdgeView()) return []
    const points = view.routePoints.map((p) => ({ x: p.x, y: p.y }))
    const wasSyncing = this.syncing
    this.syncing = true
    edge.setRouter('normal')
    edge.setVertices(points)
    this.syncing = wasSyncing
    return points
  }
  setRouting(id: string, routing: DiagramEdge['routing']) {
    if (this.active) throw new Error('请先结束画布操作')
    this.engine.flushEdit()
    this.pathEdited.delete(id)
    const cell = this.graph.getCellById(id) as Edge
    const sourceAnchor = asAnchor(cell.getSource())
    const targetAnchor = asAnchor(cell.getTarget())
    const vertices = routing === 'manual' ? this.prepareManual(id) : []
    this.engine.commit('切换路径模式', (draft) => {
      const e = draft.edges.find((edge) => edge.id === id)!
      e.routing = routing
      e.vertices = vertices
      // A manual route freezes the visible endpoints as well as its bends.
      // Recomputing an automatic anchor against the new first bend would jump.
      if (routing === 'manual') {
        if (e.sourceAnchor.mode === 'auto') e.sourceAnchor = sourceAnchor
        if (e.targetAnchor.mode === 'auto') e.targetAnchor = targetAnchor
      }
    })
  }
  setGrid(enabled: boolean) {
    if (this.themed) {
      this.container.classList.toggle('studio-grid-hidden', !enabled)
      return
    }
    if (enabled) this.graph.showGrid()
    else this.graph.hideGrid()
  }
  setSnap(enabled: boolean) {
    this.graph.setGridSize(enabled ? GRID_STEP : 1)
    if (enabled) this.graph.enableSnapline()
    else this.graph.disableSnapline()
    this.positionPalettePreview()
  }
  private get zoomLimits() {
    return { minScale: this.readOnly ? 0.05 : MIN_CANVAS_ZOOM, maxScale: 2.5 }
  }
  zoom(delta: number) {
    this.graph.zoom(delta, this.zoomLimits)
  }
  zoomTo(scale: number) {
    this.graph.zoomTo(scale, this.zoomLimits)
  }
  focus(ids: string[], padding?: number) {
    const cells = ids.map((id) => this.graph.getCellById(id)).filter((c): c is Cell => !!c)
    if (!cells.length) return
    const box = this.graph.getCellsBBox(cells)
    if (!box) return
    const { x, y } = box.center
    if (padding !== undefined) {
      const width = Math.max(32, box.width),
        height = Math.max(32, box.height)
      this.graph.zoomToRect(
        { x: x - width / 2, y: y - height / 2, width, height },
        { padding, minScale: this.readOnly ? 0.05 : MIN_CANVAS_ZOOM, maxScale: 1 },
      )
    }
    this.graph.centerPoint(x, y)
  }
  fit(padding = this.themed ? 24 : 60) {
    this.graph.zoomToFit({ padding, maxScale: 1, minScale: this.readOnly ? 0.05 : MIN_CANVAS_ZOOM })
    this.graph.centerContent()
  }
  revealSequenceFrames(before: Diagram, after: Diagram) {
    const { clientWidth, clientHeight } = this.container
    if (!clientWidth || !clientHeight || this.active || this.pointerPan) return
    const zoom = this.graph.zoom()
    const viewport = this.graph.graphToLocal(0, 0, clientWidth, clientHeight)
    const view = sequenceFrameReveal(before, after, viewport, zoom, MIN_CANVAS_ZOOM)
    if (!view) return
    if (view.zoom !== zoom) this.graph.zoomTo(view.zoom)
    this.graph.centerPoint(view.x, view.y)
  }
  private palettePosition(size: Pick<DiagramNode, 'width' | 'height'>, clientPoint?: Point): Point {
    const rect = this.container.getBoundingClientRect()
    const p = this.graph.clientToLocal(
      clientPoint ?? { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 },
    )
    const grid = this.graph.getGridSize()
    return {
      x: Math.round((p.x - size.width / 2) / grid) * grid,
      y: Math.round((p.y - size.height / 2) / grid) * grid,
    }
  }
  private positionPalettePreview = () => {
    if (this.linePalettePreview) {
      const { svg, point } = this.linePalettePreview
      const center = this.palettePosition({ width: 0, height: 0 }, point)
      const origin = this.graph.localToClient({ x: center.x - 80, y: center.y - 32 })
      const rect = this.container.getBoundingClientRect()
      svg.style.translate = `${origin.x - rect.left}px ${origin.y - rect.top}px`
      svg.style.scale = String(this.graph.zoom())
    }
    const preview = this.palettePreview
    if (!preview) return
    const { node, svg, point } = preview
    const origin = this.graph.localToClient(this.palettePosition(node, point))
    const rect = this.container.getBoundingClientRect()
    const scale = this.graph.zoom()
    svg.style.translate = `${origin.x - rect.left}px ${origin.y - rect.top}px`
    svg.style.scale = String(scale)
  }
  showPalettePreview(kind: NodeKind, point: Point, preset?: NodePreset) {
    if (this.busy || this.active) return
    if (this.palettePreview?.node.kind !== kind || this.palettePreview.preset !== preset) {
      this.clearPalettePreview()
      const node = makeNode(kind, { x: 0, y: 0 }, dfdNotationIn(this.engine.getSnapshot().document), preset)
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      svg.setAttribute('class', 'canvas-drop-preview')
      svg.setAttribute('aria-hidden', 'true')
      svg.setAttribute('width', String(node.width))
      svg.setAttribute('height', String(node.height))
      svg.innerHTML = partsSvg(paletteOutline(node))
      this.container.append(svg)
      this.palettePreview = { node, preset, svg, point }
    }
    this.palettePreview.point = point
    this.positionPalettePreview()
  }
  clearPalettePreview() {
    this.palettePreview?.svg.remove()
    this.palettePreview = undefined
    this.linePalettePreview?.svg.remove()
    this.linePalettePreview = undefined
  }
  showLinePalettePreview(line: PaletteLine, point: Point) {
    if (this.busy || this.active) return
    if (this.linePalettePreview?.line !== line) {
      this.clearPalettePreview()
      const routing = typeof line === 'string' ? 'straight' : line.routing
      let style: FreeLineStyle
      if (typeof line === 'string') {
        const visual = relationVisual({ kind: line === 'erAuto' ? 'erAttributeLink' : line })
        style = {
          pattern: visual.dashed ? 'dashed' : 'solid',
          start: visual.diamond ? (visual.filled ? 'filledDiamond' : 'diamond') : 'none',
          end: visual.none ? 'none' : visual.filled ? 'solid' : visual.triangle ? 'hollowTriangle' : 'open',
        }
      } else style = line.style
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      svg.setAttribute('class', 'canvas-drop-preview')
      svg.setAttribute('aria-hidden', 'true')
      svg.setAttribute('width', '160')
      svg.setAttribute('height', '64')
      const path = document.createElementNS(svg.namespaceURI, 'path')
      path.setAttribute(
        'd',
        routing === 'orthogonal'
          ? 'M0 0h80v64h80'
          : routing === 'curve'
            ? 'M0 0C80 0 80 64 160 64'
            : 'M0 32h160',
      )
      const dash = lineDash(style.pattern)
      if (dash) path.setAttribute('stroke-dasharray', dash)
      svg.append(path)
      for (const [side, x, y, sign] of [
        ['start', 0, routing === 'straight' ? 32 : 0, 1],
        ['end', 160, routing === 'straight' ? 32 : 64, -1],
      ] as const) {
        const endpoint = style[side]
        if (endpoint === 'none') continue
        const shape = endpointShapes[endpoint]
        const head = document.createElementNS(svg.namespaceURI, 'path')
        head.setAttribute('d', shape.path)
        head.setAttribute('transform', `translate(${x} ${y}) scale(${sign} 1)`)
        if (shape.fill === 'stroke') head.setAttribute('fill', 'currentColor')
        if (shape.fill === 'background') head.setAttribute('fill', canvasBackground)
        svg.append(head)
      }
      if (line === 'include' || line === 'extend') {
        const label = document.createElementNS(svg.namespaceURI, 'text')
        label.textContent = `«${line}»`
        label.setAttribute('x', '80')
        label.setAttribute('y', '21')
        label.setAttribute('text-anchor', 'middle')
        label.setAttribute('font-size', '12')
        label.setAttribute('stroke', 'none')
        label.setAttribute('fill', 'currentColor')
        svg.append(label)
      }
      this.container.append(svg)
      this.linePalettePreview = { line, point, svg }
    }
    this.linePalettePreview.point = point
    this.positionPalettePreview()
  }
  addNode(kind: NodeKind, clientPoint?: Point, paletteType?: DiagramType, preset?: NodePreset) {
    const size =
      this.palettePreview?.node.kind === kind
        ? this.palettePreview.node
        : makeNode(kind, { x: 0, y: 0 }, dfdNotationIn(this.engine.getSnapshot().document), preset)
    this.engine.addNode(kind, this.palettePosition(size, clientPoint), paletteType, !clientPoint, preset)
  }
  addPaletteLine(line: PaletteLine, clientPoint?: Point) {
    const center = this.palettePosition({ width: 0, height: 0 }, clientPoint)
    const dy = typeof line === 'string' || line.routing === 'straight' ? 0 : 32
    const start = { x: center.x - 80, y: center.y - dy }
    const end = { x: center.x + 80, y: center.y + dy }
    if (typeof line === 'string') this.engine.addPendingRelation(start, end, line)
    else this.engine.addFreeLine(start, end, line)
  }
  edgePaths(): Record<string, string> {
    return Object.fromEntries(
      this.graph.getEdges().map((edge) => {
        const view = this.graph.findViewByCell(edge)
        return [edge.id, view?.isEdgeView() ? view.getConnectionPathData() : '']
      }),
    )
  }
  destroy() {
    this.destroyed = true
    clearConnectionFeedback(this.graph)
    this.clearPalettePreview()
    this.stopPointerPan()
    this.freehand?.destroy()
    this.container.classList.remove(
      'canvas-pan-tool',
      'canvas-controls-disabled',
      'canvas-node-gesture',
      'studio-grid-hidden',
    )
    this.container.removeEventListener('pointerdown', this.blockToolsInPanMode, true)
    this.container.removeEventListener('mousedown', this.startPointerPan, true)
    this.container.removeEventListener('auxclick', this.preventMiddleClick, true)
    cancelAnimationFrame(this.raf)
    clearTimeout(this.endTimer)
    this.unsubscribe()
    window.removeEventListener('pointerdown', this.beginGesture, true)
    window.removeEventListener('pointerup', this.endGesture, true)
    window.removeEventListener('mouseup', this.endGesture)
    window.removeEventListener('pointermove', this.trackPointer, true)
    window.removeEventListener('pointercancel', this.cancelGesture)
    window.removeEventListener('blur', this.cancelGesture)
    window.removeEventListener('keydown', this.handleEscape, true)
    this.swimlaneTools?.destroy()
    this.activationTools?.destroy()
    this.graph.dispose()
  }
}
