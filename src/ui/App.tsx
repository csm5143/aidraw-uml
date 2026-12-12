import { StructureEditDialog } from './StructureEditDialog'
import { readExisting, type ExistingEdit } from '../generation/existing-draft'
import { applyExisting, type IncrementalCandidate } from '../generation/reconcile'
import { ImportDialog } from './ImportDialog'
import { ColorPickerLayer } from './ColorField'
import { readImportFile, vectorImageAccept, type ImportPlan } from '../persistence/import'
import { diagramDefinitions, edgeDiagramType, isSequenceRelation, relationTools } from '../core/uml'
import { RelationIcon, ShapeLibrary, paletteDragType } from './ShapeLibrary'
import { FreeLineProperties, lineDragType } from './FreeLines'
import type { PaletteLine } from '../core/free-lines'
import { UmlEdgeProperties, MessageComposer } from './UmlProperties'
import { ReferenceDialog } from './ReferenceDialog'
import { NodeProperties, EdgeProperties } from './Properties'
import type { PropertyTab } from './PropertyAppearance'
import { revealChange, useSuccessFeedback } from './change-feedback'
import { useDisplayedMenu } from './useDisplayedMenu'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import {
  ArrowDownToLine,
  ChevronDown,
  FilePlus2,
  ExternalLink,
  FolderOpen,
  Frame,
  Grid2X2,
  Hand,
  Link2,
  Maximize,
  Minus,
  MoreHorizontal,
  MousePointer2,
  PenLine,
  Plus,
  Redo2,
  Save,
  PanelRight,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react'
import { CanvasAdapter, type EdgeEndEdit } from '../canvas/adapter'
import { EdgeEndLabelEditor } from './EdgeEndLabelEditor'
import { CanvasLabelEditor, canEditCanvasLabel } from './CanvasLabelEditor'
import { webLink } from '../core/common-content'
import { EditorEngine } from '../core/editor'
import { emptyDiagram, relationToolName, type DiagramType, type NodeKind, type NodePreset, type RelationTool } from '../core/model'
import { dfdNotationIn } from '../core/dfd'
import { downloadSource, type Startup } from '../persistence/storage'
import { Autosave, type WriteLease } from '../persistence/autosave'
import { RecoveryDialog } from './RecoveryDialog'
import { TitleField } from './Fields'
import { exportPng, exportSvg } from '../export/export'
import { GenerationDialog } from './GenerationDialog'
import { emptySpec } from '../generation/spec'
import type { StructuredDraftKind } from '../generation/structured-draft'
import { applyCandidate } from '../generation/session'
import type { DiagramSession } from '../workspace/session'
import { clone, type Diagram } from '../core/model'
import type { Candidate } from '../generation/compile'
import { extractSpec } from '../generation/extract'
import { ExportDialog } from './ExportDialog'
import { defaultPreferences, type Preferences } from '../persistence/preferences'
import { VisualStylePicker } from './VisualStylePicker'
import { BatchStyle } from './BatchStyle'
import { separateAiLines } from '../generation/ai-local-routing'
import { applyRouteOptimization, buildRouteOptimization, routeOptimizationUnavailable, type RouteOptimization } from '../generation/route-optimization'
import { RouteOptimizationDialog } from './RouteOptimizationDialog'
import { SidebarResizeHandle, useSidebarWidths } from './SidebarResize'
import { FreehandProperties, FreehandTools } from './FreehandTools'
import { VectorPathProperties } from './VectorPathProperties'
import type { InkStyle } from '../core/freehand'

const iconsize = 16
function Tool({
  title,
  children,
  active,
  ...rest
}: { title: string; children: ReactNode; active?: boolean } & React.ComponentPropsWithRef<'button'>) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      className={`tool ${active ? 'active' : ''}`}
      {...rest}
    >
      {children}
    </button>
  )
}
const editableTarget = (target: EventTarget | null) =>
  target instanceof HTMLElement && !!target.closest('input,textarea,select,[contenteditable="true"]')

function ZoomPercentage({ zoom, onApply }: { zoom: number; onApply: (scale: number) => void }) {
  const [draft, setDraft] = useState<{ initial: string; value: string } | null>(null)
  const percent = Number((zoom * 100).toFixed(2)) + '%'
  const start = (field: HTMLInputElement) => {
    setDraft({ initial: percent, value: percent })
    field.select()
  }
  const apply = () => {
    if (draft === null) return
    const match = /^(\d+(?:\.\d*)?|\.\d+)\s*%?$/.exec(draft.value.normalize('NFKC').trim())
    if (draft.value !== draft.initial && match) {
      const value = Number(match[1])
      if (Number.isFinite(value)) onApply(value / 100)
    }
    setDraft(null)
  }
  return (
    <input
      className="zoom-percentage"
      type="text"
      inputMode="decimal"
      aria-label="画布缩放百分比"
      title="双击或按 Enter 输入缩放百分比"
      readOnly={draft === null}
      value={draft?.value ?? percent}
      onDoubleClick={(event) => {
        if (draft === null) start(event.currentTarget)
      }}
      onChange={(event) => {
        if (draft) setDraft({ ...draft, value: event.target.value })
      }}
      onBlur={apply}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Enter') {
          event.preventDefault()
          if (draft === null) start(event.currentTarget)
          else apply()
        } else if (event.key === 'Escape' && draft !== null) {
          event.preventDefault()
          event.stopPropagation()
          setDraft(null)
        }
      }}
    />
  )
}

export type CanvasFocus =
  | { diagramId: string; cells: string[] }
  | { diagramId: string; before: Diagram; revision: number }

export function App(props: React.ComponentProps<typeof EditorWorkspace>) {
  return (
    <ColorPickerLayer>
      <EditorWorkspace {...props} />
    </ColorPickerLayer>
  )
}

function EditorWorkspace({
  engine,
  initialWarning,
  autosave,
  lease,
  startup,
  managedSession,
  externalBusy = false,
  onRequestImport,
  onCreateCandidate,
  onCreateExisting,
  onOpenCreated,
  onActivityDraft,
  onStructuredDraft,
  headerStart,
  footerStart,
  aiDocked = false,
  aiFloating = false,
  aiDockRef,
  aiActionsRef,
  onShowAi,
  onShowProperties,
  onFloatAi,
  settingsAction,
  preferences: sharedPreferences,
  onPreferencesChange,
  onSaveDrawing,
  onSaveTemplate,
  canvasFocus,
  onCanvasRevealHandled,
}: {
  engine: EditorEngine
  initialWarning: string
  autosave: Autosave
  lease: WriteLease
  startup: Startup
  managedSession?: DiagramSession
  externalBusy?: boolean
  onRequestImport?: (plan: ImportPlan) => void
  onCreateCandidate?: (candidate: Candidate) => Promise<void>
  onCreateExisting?: (candidate: IncrementalCandidate, edit: ExistingEdit) => Promise<void>
  onOpenCreated?: (id: string) => Promise<void>
  onActivityDraft?: () => void
  onStructuredDraft?: (kind: StructuredDraftKind) => void
  headerStart?: ReactNode
  footerStart?: ReactNode
  aiDocked?: boolean
  aiFloating?: boolean
  aiDockRef?: (node: HTMLDivElement | null) => void
  aiActionsRef?: (node: HTMLDivElement | null) => void
  onShowAi?: () => void
  onShowProperties?: () => void
  onFloatAi?: () => void
  settingsAction?: ReactNode
  preferences?: Preferences
  onPreferencesChange?: (patch: Partial<Preferences>) => void
  onSaveDrawing?: () => void
  onSaveTemplate?: () => void
  canvasFocus?: CanvasFocus
  onCanvasRevealHandled?: (request: CanvasFocus) => void
}) {
  const state = useSyncExternalStore(engine.subscribe, engine.getSnapshot),
    doc = state.document
  const definition = diagramDefinitions[doc.diagramType]
  const host = useRef<HTMLDivElement>(null),
    adapter = useRef<CanvasAdapter | null>(null),
    file = useRef<HTMLInputElement>(null),
    vectorFile = useRef<HTMLInputElement>(null)
  const nameInput = useRef<HTMLTextAreaElement>(null)
  const [inlineLabelId, setInlineLabelId] = useState<string>()
  const [edgeEndEdit, setEdgeEndEdit] = useState<EdgeEndEdit>()
  useEffect(() => {
    if (canvasFocus?.diagramId !== doc.id) return
    // The adapter restores the active sheet's view on its first frame.
    let focusFrame = 0
    const restoreFrame = requestAnimationFrame(() => {
      focusFrame = requestAnimationFrame(() => {
        const document = engine.getSnapshot().document
        if ('before' in canvasFocus) {
          if (document.revision === canvasFocus.revision)
            adapter.current?.revealSequenceFrames(canvasFocus.before, document)
          onCanvasRevealHandled?.(canvasFocus)
          return
        }
        const ids = canvasFocus.cells.filter(
          (id) => document.nodes.some((node) => node.id === id) || document.edges.some((edge) => edge.id === id),
        )
        if (!ids.length) return
        engine.setSelection(ids)
        adapter.current?.focus(ids)
      })
    })
    return () => {
      cancelAnimationFrame(restoreFrame)
      cancelAnimationFrame(focusFrame)
    }
  }, [canvasFocus, doc.id, engine, onCanvasRevealHandled])
  const aiPanelState = useRef({ aiDocked, onShowProperties })
  aiPanelState.current = { aiDocked, onShowProperties }
  const draggedShape = useRef<{ kind: NodeKind; type: DiagramType; preset?: NodePreset } | null>(null)
  const draggedLine = useRef<PaletteLine | null>(null)
  const [importPlan, setImportPlan] = useState<ImportPlan | null>(null)
  const [zoom, setZoom] = useState(1)
  const [localPreferences, setLocalPreferences] = useState(defaultPreferences)
  const preferences = sharedPreferences ?? localPreferences
  const changePreferences =
    onPreferencesChange ?? ((patch) => setLocalPreferences((old) => ({ ...old, ...patch })))
  const { grid, snap } = preferences
  const availableTools = relationTools(doc.diagramType)
  const [preferredRelation, setRelation] = useState<RelationTool>(availableTools[0])
  const relation = availableTools.includes(preferredRelation)
    ? preferredRelation
    : availableTools[0]
  const chooseRelation = (kind: RelationTool) => {
    setRelation(kind)
    adapter.current?.setRelation(kind)
  }
  const addPaletteLine = (line: PaletteLine, point?: { x: number; y: number }) => {
    adapter.current?.addPaletteLine(line, point)
    if (line === 'erAuto') chooseRelation(line)
  }
  const showProperties = () => {
    if (aiDocked) onShowProperties?.()
    setInspector(true)
  }
  const [inspector, setInspector] = useState(() => window.matchMedia('(min-width: 1101px)').matches)
  const [propertyTab, setPropertyTab] = useState<PropertyTab>('style')
  const [reopenAi, setReopenAi] = useState(false)
  const sidebarOpen = inspector || aiDocked
  const workspaceBody = useRef<HTMLDivElement>(null)
  const inspectorPage = aiDocked ? 'ai' : propertyTab
  const previousPage = useRef(inspectorPage)
  useLayoutEffect(() => {
    if (previousPage.current !== inspectorPage) {
      previousPage.current = inspectorPage
      revealChange(workspaceBody.current?.querySelector(inspectorPage === 'ai' ? '.ai-dock-slot' : '.properties-scroll'))
    }
  }, [inspectorPage])
  const sidebars = useSidebarWidths(workspaceBody)
  useEffect(() => {
    if (aiDocked) setInspector(true)
  }, [aiDocked])
  const reopenSidebar = useRef<HTMLButtonElement>(null)
  const propertiesTab = useRef<HTMLButtonElement>(null)
  const [panTool, setPanTool] = useState(false)
  const [inkTool, setInkTool] = useState(false)
  const [inkStyle, setInkStyle] = useState<InkStyle>({ width: 3, brush: true })
  const inkButton = useRef<HTMLDivElement>(null)
  const inkPanel = useRef<HTMLElement>(null)
  const showInkPanel = useDisplayedMenu(inkTool || undefined, inkPanel)
  const closeInk = useCallback((restoreFocus = false) => {
    adapter.current?.setFreehand()
    setInkTool(false)
    if (restoreFocus) inkButton.current?.querySelector('button')?.focus({ preventScroll: true })
  }, [])
  const [moreOpen, setMoreOpen] = useState(false)
  const saveStatus = useSyncExternalStore(autosave.subscribe, autosave.getSnapshot)
  const savedAs = saveStatus === '已保存到本机' ? (managedSession?.isDraft ? 'draft' : 'drawing') : undefined
  const previousSave = useRef(savedAs)
  const saveIndicator = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    if (savedAs && savedAs !== previousSave.current) revealChange(saveIndicator.current)
    previousSave.current = savedAs
  }, [savedAs])
  const [toast, setToast] = useState<{ text: string; error: boolean } | null>(() =>
    initialWarning ? { text: initialWarning, error: true } : null,
  )
  const toastRef = useSuccessFeedback<HTMLDivElement>(toast)
  const [storageOpen, setStorageOpen] = useState(startup.status === 'protected'),
    [busyMessage, setBusy] = useState('')
  const busy = !!busyMessage
  const [protection, setProtection] = useState(initialWarning)
  const [generationDraft, setGenerationDraft] = useState(() => managedSession?.draft ?? emptySpec())
  const [structureEdit, setStructureEdit] = useState<ExistingEdit | null>(
    () => managedSession?.structureEdit ?? null,
  )
  const [exportSnapshot, setExportSnapshot] = useState<{
    document: Diagram
    paths: Record<string, string>
    selection: string[]
  } | null>(null)
  const exportTrigger = useRef<HTMLButtonElement>(null)
  const storageTrigger = useRef<HTMLButtonElement | null>(null)
  const [context, setContext] = useState<{
    x: number
    y: number
    point: { x: number; y: number }
    cell: boolean
  } | null>(null)
  const [modal, setModal] = useState<
      'samples' | 'help' | 'generation' | 'structure' | 'export' | 'import' | 'routing' | null
    >(null),
    [exportMenu, setExportMenu] = useState(false)
  const [routePreview, setRoutePreview] = useState<RouteOptimization>()
  const contextPopup = useRef<HTMLDivElement>(null)
  const displayedContext = useDisplayedMenu(context ?? undefined, contextPopup)
  useEffect(() => {
    if (!context) return
    const dismissOutside = (event: PointerEvent) => {
      if (!event.composedPath().includes(contextPopup.current!)) setContext(null)
    }
    document.addEventListener('pointerdown', dismissOutside, true)
    return () => document.removeEventListener('pointerdown', dismissOutside, true)
  }, [context])
  const exportPopup = useRef<HTMLDivElement>(null)
  const morePopup = useRef<HTMLDivElement>(null)
  const showExportMenu = useDisplayedMenu(exportMenu || undefined, exportPopup)
  const showMoreMenu = useDisplayedMenu(moreOpen || undefined, morePopup)
  const moreTrigger = useRef<HTMLButtonElement>(null)
  const returnDialogFocus = useRef(false)
  useLayoutEffect(() => {
    if (storageOpen || modal || !returnDialogFocus.current) return
    returnDialogFocus.current = false
    const trigger = storageTrigger.current
    storageTrigger.current = null
    const button = trigger?.isConnected ? trigger : moreTrigger.current
    button?.focus({ preventScroll: true })
  }, [storageOpen, modal])
  const closeRoutePreview = () => {
    returnDialogFocus.current = true
    setModal(null)
    setRoutePreview(undefined)
  }
  const closeExport = useCallback(() => {
    setModal(null)
    setExportSnapshot(null)
  }, [])
  const notify = useCallback((text: string, kind: 'error' | 'success' = 'error') => {
    setToast({ text, error: kind === 'error' })
  }, [])
  const run = useCallback(
    (fn: () => unknown) => {
      try {
        if (busy || externalBusy || adapter.current?.active) throw new Error('请先完成当前画布操作')
        engine.flushEdit()
        fn()
      } catch (error) {
        notify(error instanceof Error ? error.message : '操作失败')
      }
    },
    [notify, busy, externalBusy, engine],
  )
  const openStorage = (trigger: HTMLButtonElement | null) =>
    run(() => {
      storageTrigger.current = trigger
      setStorageOpen(true)
    })
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), 5500)
    return () => clearTimeout(timer)
  }, [toast])
  useEffect(() => {
    if (!host.current) return
    const canvas = new CanvasAdapter(
      host.current,
      engine,
      notify,
      (id, laneId) => {
        engine.setSelection([id])
        const node = engine.getSnapshot().document.nodes.find((item) => item.id === id)
        if (!laneId && node && canEditCanvasLabel(node)) {
          setInlineLabelId(id)
          return
        }
        setInlineLabelId(undefined)
        if (aiPanelState.current.aiDocked) aiPanelState.current.onShowProperties?.()
        setInspector(true)
        setPropertyTab(laneId ? 'arrange' : 'text')
        setTimeout(() => {
          if (laneId)
            document.querySelector<HTMLElement>(`[data-lane-property="${laneId}"] textarea`)?.focus()
          else nameInput.current?.focus()
        }, 0)
      },
      setZoom,
      false,
      !!headerStart,
      setEdgeEndEdit,
    )
    adapter.current = canvas
    if (managedSession)
      managedSession.guard = () => {
        if (canvas.active || busy || modal || storageOpen) throw Error('请先结束画布操作或关闭当前对话框')
        engine.flushEdit()
      }
    const timer = requestAnimationFrame(() => {
      if (managedSession?.view) {
        canvas.graph.zoomTo(managedSession.view.zoom)
        canvas.graph.translate(managedSession.view.x, managedSession.view.y)
      } else canvas.fit()
    })
    return () => {
      cancelAnimationFrame(timer)
      if (managedSession) {
        const t = canvas.graph.translate()
        managedSession.view = { zoom: canvas.graph.zoom(), x: t.tx, y: t.ty }
        managedSession.guard = undefined
      }
      canvas.destroy()
      adapter.current = null
    }
  }, [engine, notify])
  useEffect(() => {
    adapter.current?.setRelation(relation)
  }, [engine, relation, doc.diagramType])
  useEffect(() => {
    adapter.current?.setGrid(grid)
    adapter.current?.setSnap(snap)
  }, [engine, grid, snap])
  useEffect(() => {
    if (managedSession)
      managedSession.guard = () => {
        if (adapter.current?.active || busy || modal || storageOpen)
          throw Error('请先结束画布操作或关闭当前对话框')
        engine.flushEdit()
      }
  }, [managedSession, engine, busy, modal, storageOpen])
  useEffect(() => {
    autosave.schedule(doc)
  }, [doc, autosave])
  useEffect(() => {
    const unload = (event: BeforeUnloadEvent) => {
      if (autosave.dirty || engine.hasDraft || adapter.current?.active) {
        event.preventDefault()
        event.returnValue = ''
      }
    }
    const hidden = () => {
      if (document.visibilityState === 'hidden') void autosave.flush()
    }
    window.addEventListener('beforeunload', unload)
    document.addEventListener('visibilitychange', hidden)
    return () => {
      window.removeEventListener('beforeunload', unload)
      document.removeEventListener('visibilitychange', hidden)
    }
  }, [autosave, engine])
  useEffect(
    () => () => {
      if (!managedSession) autosave.dispose()
    },
    [autosave, managedSession],
  )
  useEffect(() => {
    adapter.current?.setBusy(busy || storageOpen || !!modal || externalBusy)
  }, [busy, storageOpen, modal, externalBusy])
  useEffect(() => {
    adapter.current?.setFreehand(inkTool ? inkStyle : undefined)
  }, [engine, inkTool, inkStyle])
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (busy || storageOpen || externalBusy || event.defaultPrevented) return
      const target = event.target instanceof HTMLElement ? event.target : undefined
      if (target?.closest('.document-tab-menu, .document-rename-dialog')) return
      if ((moreOpen || exportMenu) && event.key === 'Escape' && !event.isComposing) {
        event.preventDefault()
        if (moreOpen) {
          setMoreOpen(false)
          moreTrigger.current?.focus({ preventScroll: true })
        } else {
          setExportMenu(false)
          exportTrigger.current?.focus({ preventScroll: true })
        }
        return
      }
      if (context && event.key === 'Escape') {
        setContext(null)
        event.preventDefault()
        return
      }
      if (modal) {
        if (modal !== 'routing' && modal !== 'import' && event.key === 'Escape' && !event.isComposing) {
          event.preventDefault()
          // Focus can fall back to the page. Let the open dialog run its own exit and close guards.
          workspaceBody.current
            ?.closest('.app-shell')
            ?.querySelector<HTMLButtonElement>(
              '[data-dialog-phase="open"] :is([data-close-draft], [data-close-reference], [data-close-export])',
            )
            ?.click()
        }
        return
      }
      if (inkTool && event.key === 'Escape' && !event.isComposing) {
        event.preventDefault()
        closeInk(true)
        return
      }
      if (
        onSaveDrawing &&
        !event.isComposing &&
        (event.ctrlKey || event.metaKey) &&
        event.key.toLowerCase() === 's'
      ) {
        event.preventDefault()
        onSaveDrawing()
        return
      }
      if (editableTarget(event.target) || event.isComposing || target?.closest('.document-switcher')) return
      if (adapter.current?.active) {
        if (event.key.toLowerCase() === 'z' && (event.ctrlKey || event.metaKey)) {
          adapter.current.cancelGesture()
          if (inkTool) {
            event.preventDefault()
            return
          }
        } else return
      }
      const mod = event.ctrlKey || event.metaKey,
        key = event.key.toLowerCase()
      const action = () => {
        if (mod && key === 'z') return event.shiftKey ? engine.redo() : engine.undo()
        if (mod && key === 'y') return engine.redo()
        if (key === 'x' && !mod && !event.altKey && !event.repeat && startup.status !== 'protected') {
          if (inkTool) closeInk()
          else {
            setPanTool(false)
            adapter.current?.setPanTool(false)
            engine.setSelection([])
            setInkTool(true)
          }
          return
        }
        if (mod && key === 'a')
          return engine.setSelection(
            [...engine.getSnapshot().document.nodes, ...engine.getSnapshot().document.edges].map((n) => n.id),
          )
        if (mod && key === 'c') return engine.copySelection()
        if (mod && key === 'v') return engine.paste()
        if (mod && key === 'd') {
          return engine.copySelection() ? engine.paste() : false
        }
        if (mod && key === 's') {
          const snapshot = engine.getSnapshot().document
          downloadSource(snapshot)
          if (managedSession) managedSession.downloadedRevision = snapshot.revision
          return
        }
        if (key === 'delete' || key === 'backspace') return engine.removeSelection()
        if (key === 'escape') return engine.setSelection([])
        if (['arrowleft', 'arrowright', 'arrowup', 'arrowdown'].includes(key)) {
          const step = event.shiftKey ? 10 : 1
          return engine.moveSelection(
            key === 'arrowleft' ? -step : key === 'arrowright' ? step : 0,
            key === 'arrowup' ? -step : key === 'arrowdown' ? step : 0,
          )
        }
        return 'unhandled'
      }
      try {
        if (action() !== 'unhandled') event.preventDefault()
      } catch (error) {
        event.preventDefault()
        notify(error instanceof Error ? error.message : '操作失败')
      }
    }
    window.addEventListener('keydown', keydown)
    return () => window.removeEventListener('keydown', keydown)
  }, [
    engine,
    modal,
    notify,
    busy,
    storageOpen,
    externalBusy,
    context,
    moreOpen,
    exportMenu,
    onSaveDrawing,
    managedSession,
    startup.status,
    inkTool,
    closeInk,
  ])
  const nodes = state.selection.map((id) => doc.nodes.find((n) => n.id === id)).filter((n) => !!n),
    edges = doc.edges.filter((e) => state.selection.includes(e.id))
  const selectedNode = state.selection.length === 1 ? nodes[0] : undefined,
    selectedEdge = state.selection.length === 1 ? edges[0] : undefined
  const inlineNode = selectedNode?.id === inlineLabelId ? selectedNode : undefined
  const selectedHref = selectedNode?.kind === 'hyperlink' && selectedNode.href ? webLink(selectedNode.href) : undefined
  const spreadable = edges.length > 0 &&
    edges.every((edge) => !edge.pendingRelation && edge.messageY === undefined && edge.routing !== 'curve')
  const spreadSelectedLines = () => {
    engine.flushEdit()
    engine.commit('拉开连线间距', (draft) => separateAiLines(draft, edges.map(({ id }) => id)))
  }
  const routingUnavailable = moreOpen ? routeOptimizationUnavailable(doc) : undefined
  const exportFile = async (format: 'source' | 'svg' | 'png') => {
    setExportMenu(false)
    try {
      if (busy || externalBusy || adapter.current?.active) throw new Error('请先结束画布操作')
      engine.flushEdit()
      const snapshot = engine.getSnapshot().document
      if (format === 'source') {
        downloadSource(snapshot)
        if (managedSession) managedSession.downloadedRevision = snapshot.revision
      } else if (format === 'svg') exportSvg(snapshot, adapter.current?.edgePaths() ?? {}, preferences.export)
      else await exportPng(snapshot, adapter.current?.edgePaths() ?? {}, preferences.export)
      notify('文件已生成，请查看浏览器下载列表', 'success')
    } catch (error) {
      notify(error instanceof Error ? error.message : '导出失败')
    }
  }
  const restore = async (candidate: import('../core/model').Diagram) => {
    if (!lease.writable) throw new Error('请先重新读取并接管保存权限')
    engine.flushEdit()
    adapter.current?.cancelGesture()
    setBusy('正在恢复，请稍候…')
    try {
      const prepared = engine.prepareReplacement(managedSession ? { ...candidate, id: doc.id } : candidate)
      await autosave.replace(
        prepared,
        startup.status === 'protected' && !doc.nodes.length ? undefined : engine.getSnapshot().document,
        () => {
          engine.replace(prepared, '恢复本机存档')
          return engine.getSnapshot().document
        },
      )
      setProtection('')
      if (managedSession)
        managedSession.startup = {
          ...startup,
          status: 'loaded',
          document: engine.getSnapshot().document,
          message: '',
        }
      requestAnimationFrame(() => adapter.current?.fit())
    } finally {
      setBusy('')
    }
  }
  return (
    <div className={`app-shell ${headerStart ? 'studio-shell' : ''}`}>
      <header
        className={`app-header ${headerStart ? 'studio-titlebar' : ''}`}
        inert={storageOpen || !!modal || busy}
      >
        {headerStart ?? (
          <>
            <div className="brand">
              <span className="brand-mark">
                <Frame size={23} />
              </span>
              <div>
                AIdraw <span className="brand-version">studio</span>
                <small>把想法，画清楚。</small>
              </div>
            </div>
            <div className="project-name">
              <span>我的画布</span>
              <span className="slash">/</span>
              <TitleField
                engine={engine}
                value={doc.title}
                label="项目名称"
                apply={(text) =>
                  engine.commit('修改项目名称', (draft) => {
                    draft.title = text.trim() || doc.title
                  })
                }
              />
              <ChevronDown size={13} />
            </div>
          </>
        )}
        <div className="header-actions">
          <span ref={saveIndicator} className={`save-state ${saveStatus.includes('失败') ? 'failed' : ''}`}>
            <span aria-hidden="true" />
            {managedSession?.isDraft && autosave.enabled
              ? saveStatus === '已保存到本机'
                ? '草稿已缓存'
                : saveStatus === '保存失败'
                  ? '缓存失败'
                  : '缓存中…'
              : headerStart && saveStatus === '已保存到本机'
                ? '已保存'
                : saveStatus}
          </span>
          {managedSession?.isDraft && onSaveDrawing && (
            <button
              className="button quiet studio-save"
              type="button"
              aria-label="保存"
              title="保存到图纸库（Ctrl/⌘+S）"
              onClick={onSaveDrawing}
              disabled={!autosave.enabled}
            >
              <Save size={16} aria-hidden="true" />
              <span className="studio-action-label">保存</span>
            </button>
          )}
          {!headerStart && (
            <>
              <button className="button quiet" onClick={() => run(() => file.current?.click())}>
                <FolderOpen size={15} />
                打开
              </button>
              <button className="button quiet storage-button" onClick={(event) => openStorage(event.currentTarget)}>
                本机存档
              </button>
            </>
          )}
          <div className="export-wrap">
            <button
              ref={exportTrigger}
              className={`button ${headerStart ? 'studio-export' : 'primary'}`}
              type="button"
              aria-label="导出"
              title="导出"
              aria-expanded={exportMenu}
              aria-controls={exportMenu ? 'studio-export-options' : undefined}
              onClick={() => setExportMenu(!exportMenu)}
            >
              <ArrowDownToLine size={16} aria-hidden="true" />
              <span className="studio-action-label">导出</span>
              <ChevronDown size={13} aria-hidden="true" />
            </button>
            {showExportMenu && (
              <>
                <button
                  className="menu-dismiss"
                  aria-label="关闭导出菜单"
                  hidden={!exportMenu}
                  tabIndex={-1}
                  onClick={() => setExportMenu(false)}
                />
                <div
                  id="studio-export-options"
                  className="dropdown export-dropdown"
                  ref={exportPopup}
                  data-menu-open={exportMenu}
                  inert={!exportMenu}
                  role="group"
                  aria-label="导出选项"
                >
                  {(
                    [
                      ['png', '图片', '.png'],
                      ['svg', '矢量图', '.svg'],
                      ['source', '可编辑源文件', '.aidraw.json'],
                    ] as const
                  ).map(([format, label, extension]) => (
                    <button key={format} type="button" onClick={() => void exportFile(format)}>
                      <span>{label}</span>
                      <span className="export-extension">{extension}</span>
                    </button>
                  ))}
                  <div className="export-dropdown-divider" role="separator" />
                  <button
                    type="button"
                    aria-label="导出设置与预览"
                    onClick={() =>
                      run(() => {
                        setExportSnapshot({
                          document: clone(doc),
                          paths: clone(adapter.current?.edgePaths() ?? {}),
                          selection: [...state.selection],
                        })
                        setExportMenu(false)
                        setModal('export')
                      })
                    }
                  >
                    导出设置与预览…
                  </button>
                </div>
              </>
            )}
          </div>
          {settingsAction}
        </div>
      </header>
      {(protection || saveStatus === '保存失败' || !autosave.enabled) && (
        <div className="storage-banner" role="status" inert={storageOpen || !!modal || busy}>
          <span>
            {saveStatus === '保存失败'
              ? '保存失败，当前修改仍保留在窗口中，请重试或下载源文件。'
              : protection || '此窗口自动保存已关闭，可继续编辑并下载源文件。'}
          </span>
          <button onClick={(event) => openStorage(event.currentTarget)}>本机存档</button>
          {autosave.enabled && <button onClick={() => void autosave.flush()}>重试保存</button>}
          {!lease.writable && (
            <button onClick={() => run(() => window.location.reload())}>重新读取并接管</button>
          )}
        </div>
      )}
      <div inert={storageOpen || !!modal || busy} className="studio-toolbar-wrap">
        <div className="canvas-toolbar">
          <div className="toolbar-group">
            <Tool
              title="选择工具"
              active={!panTool && !inkTool}
              aria-pressed={!panTool && !inkTool}
              onClick={() => {
                closeInk()
                setPanTool(false)
                adapter.current?.setPanTool(false)
              }}
            >
              <MousePointer2 size={iconsize} />
            </Tool>
            <Tool
              title="平移工具"
              active={panTool}
              aria-pressed={panTool}
              onClick={() => {
                closeInk()
                setPanTool(true)
                adapter.current?.setPanTool(true)
              }}
            >
              <Hand size={16} />
            </Tool>
            <div className="ink-tool" ref={inkButton}>
              <Tool
                title="自由绘图"
                active={inkTool}
                aria-pressed={inkTool}
                aria-expanded={inkTool}
                aria-controls={inkTool ? 'ink-toolbar-panel' : undefined}
                aria-keyshortcuts="X"
                disabled={startup.status === 'protected'}
                onClick={() => {
                  if (inkTool) closeInk()
                  else
                    run(() => {
                      setPanTool(false)
                      adapter.current?.setPanTool(false)
                      engine.setSelection([])
                      setInkTool(true)
                    })
                }}
              >
                <PenLine size={16} aria-hidden="true" />
              </Tool>
              {showInkPanel && (
                <FreehandTools
                  panelRef={inkPanel}
                  open={inkTool}
                  engine={engine}
                  style={inkStyle}
                  onChange={setInkStyle}
                  onClose={() => closeInk(true)}
                />
              )}
            </div>
          </div>
          <div className="toolbar-divider" />
          <div className="toolbar-group">
            <Tool title="撤销 Ctrl+Z" disabled={!state.canUndo} onClick={() => run(() => engine.undo())}>
              <Undo2 size={iconsize} />
            </Tool>
            <Tool
              title="重做 Ctrl+Shift+Z"
              disabled={!state.canRedo}
              onClick={() => run(() => engine.redo())}
            >
              <Redo2 size={iconsize} />
            </Tool>
          </div>
          <div className="toolbar-divider" />
          <VisualStylePicker
            variant="toolbar"
            label="新连线的关系类型"
            value={relation}
            options={availableTools.map((value) => ({ value, label: relationToolName(value) }))}
            onChange={chooseRelation}
            preview={(kind) => <RelationIcon kind={kind} />}
          />
          <div className="toolbar-spacer" />
          {!headerStart && (
            <Tool
              title="新建空白图（可撤销）"
              onClick={() => run(() => engine.replace(emptyDiagram('free'), '新建空白图'))}
            >
              <FilePlus2 size={iconsize} />
            </Tool>
          )}
          <div className="zoom-control" role="group" aria-label="画布缩放">
            <Tool title="缩小" onClick={() => adapter.current?.zoom(-0.1)}>
              <Minus size={14} />
            </Tool>
            <ZoomPercentage zoom={zoom} onApply={(scale) => adapter.current?.zoomTo(scale)} />
            <Tool title="放大" onClick={() => adapter.current?.zoom(0.1)}>
              <Plus size={14} />
            </Tool>
            <i aria-hidden="true" />
            <Tool title="适应画布" onClick={() => adapter.current?.fit()}>
              <Maximize size={15} />
            </Tool>
          </div>
          <div className="export-wrap studio-more">
            <Tool ref={moreTrigger} title="更多操作" aria-expanded={moreOpen} onClick={() => setMoreOpen(!moreOpen)}>
              <MoreHorizontal size={17} />
            </Tool>
            {showMoreMenu && (
              <>
                <button
                  className="menu-dismiss"
                  aria-label="关闭更多操作"
                  hidden={!moreOpen}
                  tabIndex={-1}
                  onClick={() => setMoreOpen(false)}
                />
                <div ref={morePopup} className="dropdown" data-menu-open={moreOpen} inert={!moreOpen}>
                  <button
                    onClick={() => {
                      setMoreOpen(false)
                      run(() => file.current?.click())
                    }}
                  >
                    打开文件
                  </button>
                  <button
                    disabled={!lease.writable}
                    onClick={() => {
                      setMoreOpen(false)
                      run(() => vectorFile.current?.click())
                    }}
                  >
                    导入图片为矢量
                  </button>
                  <button
                    onClick={() => {
                      setMoreOpen(false)
                      openStorage(moreTrigger.current)
                    }}
                  >
                    本机存档
                  </button>
                  <button
                    onClick={() => {
                      setMoreOpen(false)
                      run(() => setModal('samples'))
                    }}
                  >
                    从模板开始
                  </button>
                  {onSaveTemplate && (
                    <button
                      onClick={() => {
                        setMoreOpen(false)
                        run(onSaveTemplate)
                      }}
                    >
                      保存为模板
                    </button>
                  )}
                  <button
                    disabled={!!routingUnavailable}
                    title={routingUnavailable}
                    onClick={() => run(() => {
                      setRoutePreview(buildRouteOptimization(engine.getSnapshot().document))
                      setMoreOpen(false)
                      setModal('routing')
                    })}
                  >
                    整图走线优化
                  </button>
                  {doc.diagramType === 'usecase' && (
                    <>
                      <button
                        onClick={() => {
                          setMoreOpen(false)
                          run(() => setModal('generation'))
                        }}
                      >
                        结构排版
                      </button>
                      <button
                        onClick={() => {
                          setMoreOpen(false)
                          run(() => {
                            if (!structureEdit) {
                              const edit = readExisting(engine.getSnapshot().document)
                              setStructureEdit(edit)
                              if (managedSession) managedSession.structureEdit = edit
                            }
                            setModal('structure')
                          })
                        }}
                      >
                        修改当前图结构
                      </button>
                    </>
                  )}
                  {doc.diagramType === 'activity' && onActivityDraft && (
                    <button
                      onClick={() => {
                        setMoreOpen(false)
                        run(onActivityDraft)
                      }}
                    >
                      从流程起稿
                    </button>
                  )}
                  {(doc.diagramType === 'class' ||
                    doc.diagramType === 'sequence' ||
                    doc.diagramType === 'state') &&
                    onStructuredDraft && (
                      <button
                        onClick={() => {
                          setMoreOpen(false)
                          run(() => onStructuredDraft(doc.diagramType as StructuredDraftKind))
                        }}
                      >
                        {definition.name}起稿
                      </button>
                    )}
                  <button
                    onClick={() => {
                      setMoreOpen(false)
                      run(() => setModal('help'))
                    }}
                  >
                    操作指南
                  </button>
                </div>
              </>
            )}
          </div>
          {!sidebarOpen && (
            <button
              ref={reopenSidebar}
              className="tool studio-inspector-toggle"
              aria-label="打开侧栏"
              title="打开侧栏"
              aria-expanded={false}
              aria-controls="studio-inspector"
              data-sidebar-reopen
              onClick={() => {
                setInspector(true)
                if (reopenAi && !aiFloating) onShowAi?.()
                else requestAnimationFrame(() => propertiesTab.current?.focus())
              }}
            >
              <PanelRight size={15} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
      <div
        className="workspace"
        ref={workspaceBody}
        style={headerStart ? sidebars.style : undefined}
        inert={storageOpen || !!modal || busy}
      >
        <aside className="left-panel" id="studio-library" aria-label="图形库">
          <ShapeLibrary
            type={doc.diagramType}
            selection={preferences.shapeLibraries}
            onApply={(shapeLibraries) => changePreferences({ shapeLibraries })}
            blank={!doc.nodes.length && !doc.edges.length && !doc.dfdContext && !doc.dfdLevel}
            dfdNotation={dfdNotationIn(doc)}
            onNode={(kind, type, preset) => run(() => adapter.current?.addNode(kind, undefined, type, preset))}
            onDragShape={(shape) => {
              draggedShape.current = shape
              if (!shape) adapter.current?.clearPalettePreview()
            }}
            onAddLine={(line) => run(() => addPaletteLine(line))}
            onDragLine={(line) => {
              draggedLine.current = line
              if (!line) adapter.current?.clearPalettePreview()
            }}
            canAddActivation={selectedNode?.kind === 'lifeline' && !selectedNode.locked}
            onAddActivation={() => {
              if (selectedNode?.kind === 'lifeline') run(() => engine.addActivation(selectedNode.id))
            }}
            canAddNumberedMessage={selectedEdge?.kind === 'communicationLink' && (selectedEdge.messages?.length ?? 0) < 24}
            onAddNumberedMessage={() => {
              if (selectedEdge?.kind !== 'communicationLink') return
              run(() => {
                engine.addCommunicationMessage(selectedEdge.id)
                if (aiDocked) onShowProperties?.()
                setInspector(true)
                setPropertyTab('text')
              })
            }}
          >
            {relation !== 'erAuto' && isSequenceRelation(relation) && (
              <MessageComposer
                doc={doc}
                engine={engine}
                run={run}
                kind={relation}
                selectedMessage={selectedEdge?.messageY !== undefined ? selectedEdge : undefined}
              />
            )}
          </ShapeLibrary>
        </aside>
        <main className="main-area">
          {headerStart && <SidebarResizeHandle {...sidebars.handle('left')} />}
          {headerStart && sidebarOpen && <SidebarResizeHandle {...sidebars.handle('right')} />}
          <div
            className="canvas-stage"
            onContextMenu={(event) => {
              event.preventDefault()
              if (inkTool) return
              try {
                if (busy || externalBusy || adapter.current?.active) throw Error('请先结束当前操作')
                engine.flushEdit()
                const element = (event.target as Element).closest('[data-cell-id]'),
                  id = element?.getAttribute('data-cell-id')
                if (id && !state.selection.includes(id)) engine.setSelection([id])
                const point = adapter.current!.graph.clientToLocal({ x: event.clientX, y: event.clientY })
                setContext({
                  x: Math.max(8, Math.min(event.clientX, window.innerWidth - 205)),
                  y: Math.max(8, Math.min(event.clientY, window.innerHeight - 285)),
                  point: { x: point.x, y: point.y },
                  cell: !!id,
                })
              } catch (e) {
                notify(e instanceof Error ? e.message : '菜单不可用')
              }
            }}
          >
            <div className="canvas-paper">
              <div
                className="canvas-host"
                ref={host}
                aria-label={`${definition.name}编辑画布`}
                onDragOver={(event) => {
                  if (draggedLine.current && event.dataTransfer.types.includes(lineDragType)) {
                    event.preventDefault()
                    event.dataTransfer.dropEffect = 'copy'
                    adapter.current?.showLinePalettePreview(draggedLine.current, {
                      x: event.clientX,
                      y: event.clientY,
                    })
                    return
                  }
                  const shape = draggedShape.current
                  if (!shape || !event.dataTransfer.types.includes(paletteDragType)) return
                  event.preventDefault()
                  event.dataTransfer.dropEffect = 'copy'
                  adapter.current?.showPalettePreview(shape.kind, { x: event.clientX, y: event.clientY }, shape.preset)
                }}
                onDragLeave={(event) => {
                  if (
                    !(event.relatedTarget instanceof Node) ||
                    !event.currentTarget.contains(event.relatedTarget)
                  )
                    adapter.current?.clearPalettePreview()
                }}
                onDrop={(event) => {
                  if (event.dataTransfer.types.includes(lineDragType)) {
                    const line = draggedLine.current
                    draggedLine.current = null
                    adapter.current?.clearPalettePreview()
                    if (!line) return
                    event.preventDefault()
                    run(() => addPaletteLine(line, { x: event.clientX, y: event.clientY }))
                    return
                  }
                  if (!event.dataTransfer.types.includes(paletteDragType)) return
                  event.preventDefault()
                  const shape = draggedShape.current
                  draggedShape.current = null
                  if (shape?.kind === event.dataTransfer.getData(paletteDragType))
                    run(() => adapter.current?.addNode(shape.kind, { x: event.clientX, y: event.clientY }, shape.type, shape.preset))
                  adapter.current?.clearPalettePreview()
                }}
              />
              {inlineNode && adapter.current && (
                <CanvasLabelEditor
                  key={inlineNode.id}
                  node={inlineNode}
                  canvas={adapter.current}
                  engine={engine}
                  onFinish={() => setInlineLabelId((id) => id === inlineNode.id ? undefined : id)}
                />
              )}
              {edgeEndEdit && selectedEdge?.id === edgeEndEdit.id && adapter.current && (
                <EdgeEndLabelEditor
                  key={edgeEndEdit.id + edgeEndEdit.field}
                  edit={edgeEndEdit}
                  edge={selectedEdge}
                  canvas={adapter.current}
                  engine={engine}
                  onFinish={() => setEdgeEndEdit((current) => current === edgeEndEdit ? undefined : current)}
                />
              )}
            </div>
            {!doc.nodes.length && !doc.edges.length && (
              <div className="empty-state">
                <Frame size={36} />
                <h2>从一个图形开始</h2>
                <p>点击或拖入左侧的图形</p>
              </div>
            )}
          </div>
        </main>
        <aside
          id="studio-inspector"
          className={`right-panel studio-inspector ${sidebarOpen ? 'mobile-open' : 'inspector-hidden'} ${aiDocked ? 'ai-active' : ''}`}
        >
          <div className="property-header">
            {onShowAi ? (
              <div className="studio-inspector-tabs" role="group" aria-label="侧边栏">
                <button
                  ref={propertiesTab}
                  type="button"
                  aria-pressed={!aiDocked}
                  onClick={showProperties}
                >
                  属性
                </button>
                {!aiFloating && (
                  <button
                    id="studio-ai-tab"
                    type="button"
                    aria-pressed={aiDocked}
                    aria-controls="ai-drawing-panel"
                    onClick={onShowAi}
                  >
                    <Sparkles size={15} aria-hidden="true" /> AI 画图
                  </button>
                )}
              </div>
            ) : (
              <strong>属性</strong>
            )}
            <div className="studio-inspector-actions">
              {aiDocked && <div ref={aiActionsRef} className="ai-dock-actions" />}
              {aiDocked && (
                <button
                  className="tool"
                  type="button"
                  aria-label="弹出 AI 面板"
                  title="弹出 AI 面板"
                  onClick={() => {
                    setInspector(false)
                    onFloatAi?.()
                  }}
                >
                  <ExternalLink size={15} aria-hidden="true" />
                </button>
              )}
              <button
                className="tool inspector-close"
                type="button"
                aria-label="收起侧栏"
                title="收起侧栏"
                onClick={() => {
                  setReopenAi(aiDocked)
                  if (aiDocked) onShowProperties?.()
                  setInspector(false)
                  requestAnimationFrame(() => reopenSidebar.current?.focus())
                }}
              >
                <PanelRight size={15} aria-hidden="true" />
              </button>
            </div>
          </div>
          <div className="ai-dock-slot" ref={aiDockRef} hidden={!aiDocked} />
          {!aiDocked && ((selectedNode && selectedNode.kind !== 'freehand' && !selectedNode.vectorPath) || selectedEdge) && (
            <div className="selection-property-tabs" role="group" aria-label="所选元素属性">
              {(
                [
                  ['style', '样式'],
                  ['text', selectedEdge?.kind === 'communicationLink' ? '消息' : '文本'],
                  ['arrange', '排列'],
                ] as const
              ).map(([tab, label]) => (
                <button
                  type="button"
                  key={tab}
                  aria-pressed={propertyTab === tab}
                  onClick={() => run(() => setPropertyTab(tab))}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <div className="properties-scroll" hidden={aiDocked}>
            {selectedNode?.kind === 'freehand' ? (
              <FreehandProperties key={selectedNode.id} node={selectedNode} engine={engine} />
            ) : selectedNode?.vectorPath ? (
              <VectorPathProperties key={selectedNode.id} node={selectedNode} engine={engine} />
            ) : selectedNode ? (
              <NodeProperties
                key={selectedNode.id}
                node={selectedNode}
                doc={doc}
                engine={engine}
                run={run}
                nameRef={nameInput}
                tab={propertyTab}
              />
            ) : selectedEdge?.kind === 'freeLine' ? (
              <FreeLineProperties
                key={selectedEdge.id}
                edge={selectedEdge}
                engine={engine}
                run={run}
                setRouting={(routing) => adapter.current?.setRouting(selectedEdge.id, routing)}
                tab={propertyTab}
              />
            ) : selectedEdge && edgeDiagramType(doc, selectedEdge) !== 'usecase' ? (
              <UmlEdgeProperties
                key={selectedEdge.id}
                edge={selectedEdge}
                doc={doc}
                engine={engine}
                run={run}
                tab={propertyTab}
              />
            ) : selectedEdge ? (
              <EdgeProperties
                key={selectedEdge.id}
                edge={selectedEdge}
                doc={doc}
                engine={engine}
                run={run}
                setRouting={(id, routing) => adapter.current?.setRouting(id, routing)}
                tab={propertyTab}
              />
            ) : state.selection.length > 1 ? (
              <>
                <section className="property-section">
                  <h4>排列与对齐</h4>
                  <p className="subtle">
                    已选中 {nodes.length} 个图形、{edges.length} 条关系
                  </p>
                  <div className="align-grid">
                    {[
                      ['left', '左侧对齐'],
                      ['center', '水平居中'],
                      ['right', '右侧对齐'],
                      ['top', '顶部对齐'],
                      ['middle', '垂直居中'],
                      ['bottom', '底部对齐'],
                      ['distribute', '垂直分布'],
                      ['distributeX', '水平等距分布'],
                    ].map(([mode, name]) => (
                      <button
                        className="button"
                        disabled={engine.alignmentCount < (mode.startsWith('distribute') ? 3 : 2)}
                        key={mode}
                        onClick={() => run(() => engine.align(mode as Parameters<EditorEngine['align']>[0]))}
                      >
                        {name}
                      </button>
                    ))}
                  </div>
                  {nodes.length === 2 &&
                    state.selection.length === 2 &&
                    nodes.every((node) => node.kind !== 'freehand' && !node.vectorPath) && (
                      <button
                        className="button full"
                        onClick={() => run(() => engine.connect(nodes[0].id, nodes[1].id, relation))}
                      >
                        <Link2 size={14} />
                        连接：{relationToolName(relation)}
                      </button>
                    )}
                  <p className="subtle">连接方向按选择顺序：先起点，后终点。</p>
                  {nodes.length > engine.alignmentCount && (
                    <p className="subtle">
                      对齐已排除 {nodes.length - engine.alignmentCount} 个锁定图形或重复后代。
                    </p>
                  )}
                </section>
                {nodes.length > 1 && <BatchStyle nodes={nodes} engine={engine} run={run} />}
              </>
            ) : (
              <div className="inspector-empty">选择图形或连线</div>
            )}
            {!nodes.length && spreadable && (propertyTab === 'arrange' || edges.length > 1) && (
              <section className="property-section">
                <button className="button" type="button" onClick={() => run(spreadSelectedLines)}>拉开连线间距</button>
              </section>
            )}
          </div>
        </aside>
      </div>
      <footer className="statusbar studio-statusbar" inert={storageOpen || !!modal || busy}>
        {footerStart}
        <div className="canvas-status-tools">
          <button
            className={grid ? 'enabled' : ''}
            aria-pressed={grid}
            title="网格"
            onClick={() => changePreferences({ grid: !grid })}
          >
            <Grid2X2 size={13} aria-hidden="true" />
            <span className="canvas-status-label">网格</span>
          </button>
        </div>
      </footer>
      <input
        ref={file}
        type="file"
        accept=".json,.aidraw.json"
        hidden
        onChange={async (event) => {
          const input = event.currentTarget,
            source = input.files?.[0]
          if (!source) return
          try {
            const plan = await readImportFile(source, false)
            engine.flushEdit()
            if (onRequestImport) onRequestImport(plan)
            else {
              setImportPlan(plan)
              setModal('import')
            }
          } catch (error) {
            notify(error instanceof Error ? error.message : '文件打开失败')
          } finally {
            input.value = ''
          }
        }}
      />
      <input
        ref={vectorFile}
        type="file"
        accept={vectorImageAccept}
        aria-label="选择矢量导入图片"
        hidden
        onChange={async ({ currentTarget: input }) => {
          const source = input.files?.[0]
          input.value = ''
          if (!source || busy || externalBusy || !lease.writable) return
          setBusy('正在转换可编辑路径…')
          try {
            const { readVectorImage } = await import('../persistence/vector-import')
            const plan = await readVectorImage(source)
            engine.flushEdit()
            if (onRequestImport) onRequestImport(plan)
            else {
              setImportPlan(plan)
              setModal('import')
            }
          } catch (error) {
            notify(error instanceof Error ? error.message : '图片导入失败')
          } finally {
            setBusy('')
          }
        }}
      />
      {storageOpen && (
        <RecoveryDialog
          sourceRepository={autosave.repo}
          writable={lease.writable}
          restore={restore}
          downloadCurrent={() => {
            engine.flushEdit()
            downloadSource(engine.getSnapshot().document)
            if (managedSession) managedSession.downloadedRevision = engine.getSnapshot().document.revision
          }}
          onClose={() => {
            returnDialogFocus.current = true
            setStorageOpen(false)
          }}
        />
      )}
      {busy && (
        <div className="busy-overlay" role="status">
          {busyMessage}
        </div>
      )}
      {toast && (
        <div ref={toastRef} role="status" className="toast">
          <span>{toast.text}</span>
          <button aria-label="关闭提示" onClick={() => setToast(null)}>
            <X size={14} />
          </button>
        </div>
      )}
      {modal === 'generation' && (
        <GenerationDialog
          engine={engine}
          draft={generationDraft}
          onDraft={(spec) => {
            setGenerationDraft(spec)
            if (managedSession) managedSession.draft = spec
          }}
          onReadCurrent={() => extractSpec(engine.getSnapshot().document)}
          onCreate={onCreateCandidate}
          onOpenCreated={onOpenCreated}
          protectedStorage={startup.status === 'protected' && !!protection}
          onClose={() => {
            setModal(null)
            requestAnimationFrame(() => moreTrigger.current?.focus({ preventScroll: true }))
          }}
          onApply={(candidate, baseline) => {
            if (busy || adapter.current?.active) throw new Error('请先结束当前画布操作')
            if (startup.status === 'protected' && protection) throw new Error('请先处理受保护的本机存档')
            applyCandidate(
              engine,
              managedSession ? { ...candidate, document: { ...candidate.document, id: doc.id } } : candidate,
              baseline,
            )
            requestAnimationFrame(() => adapter.current?.fit())
            notify('结构图已应用，可撤销返回原图；保存状态请查看顶部提示', 'success')
          }}
        />
      )}
      {modal === 'structure' && structureEdit && (
        <StructureEditDialog
          engine={engine}
          edit={structureEdit}
          onChange={(edit) => {
            setStructureEdit(edit)
            if (managedSession) managedSession.structureEdit = edit
          }}
          onClose={(applied) => {
            if (applied) setStructureEdit(null)
            setModal(null)
            requestAnimationFrame(() => moreTrigger.current?.focus({ preventScroll: true }))
          }}
          protectedStorage={startup.status === 'protected' && !!protection}
          onOpenCreated={
            onOpenCreated
              ? async (id) => {
                  await onOpenCreated(id)
                  if (managedSession) managedSession.structureEdit = undefined
                }
              : undefined
          }
          onApply={(candidate) => {
            if (busy || externalBusy || adapter.current?.active) throw Error('请先完成当前画布操作')
            if (startup.status === 'protected' && protection) throw Error('请先处理受保护的本机存档')
            applyExisting(engine, structureEdit, candidate)
            if (managedSession) managedSession.structureEdit = undefined
            notify('结构修改已应用，可一次撤销；保存状态请查看顶部提示', 'success')
          }}
          onCreate={
            lease.writable && onCreateExisting
              ? async (candidate) => {
                  await onCreateExisting(candidate, structureEdit)
                  if (managedSession) managedSession.structureEdit = undefined
                }
              : undefined
          }
        />
      )}
      {modal === 'export' && exportSnapshot && (
        <ExportDialog
          snapshot={exportSnapshot}
          defaults={preferences.export}
          returnFocus={exportTrigger}
          onClose={closeExport}
        />
      )}
      {modal === 'routing' && routePreview && (
        <RouteOptimizationDialog
          preview={routePreview}
          stale={doc.id !== routePreview.base.id || doc.revision !== routePreview.base.revision}
          onClose={closeRoutePreview}
          onApply={() => {
            if (busy || externalBusy || adapter.current?.active) throw Error('请先完成当前画布操作')
            if (startup.status === 'protected' && protection) throw Error('请先处理受保护的本机存档')
            if (applyRouteOptimization(engine, routePreview)) notify('已应用走线优化，可一次撤销', 'success')
          }}
        />
      )}
      {displayedContext && (
        <div
          className="canvas-context-menu"
          ref={contextPopup}
          data-menu-open={!!context}
          inert={!context}
          role="menu"
          style={{ left: displayedContext.x, top: displayedContext.y }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {[
            ...(displayedContext.cell
              ? ([
                  ...(selectedHref
                    ? [['打开链接', () => window.open(selectedHref, '_blank', 'noopener,noreferrer'), false] as const]
                    : []),
                  ...(selectedEdge?.messageY !== undefined
                    ? [['在此后留出一行', () => engine.insertMessageGap(selectedEdge.id), false] as const]
                    : []),
                  ...(spreadable
                    ? [['拉开连线间距', spreadSelectedLines, false] as const]
                    : []),
                  [
                    '复制',
                    () => engine.copySelection(),
                    !nodes.length && !edges.some((edge) => edge.kind === 'freeLine'),
                  ],
                  [
                    '复制一份',
                    () => {
                      if (engine.copySelection()) engine.paste()
                    },
                    !nodes.length && !edges.some((edge) => edge.kind === 'freeLine'),
                  ],
                  ['锁定位置', () => engine.lockSelection(true), !nodes.length],
                  ['解除锁定', () => engine.lockSelection(false), !nodes.length],
                  ['删除选中对象', () => engine.removeSelection(), false],
                ] as const)
              : []),
            ['粘贴到此处', () => engine.paste(displayedContext.point), !engine.canPaste] as const,
          ].map(([label, fn, disabled]) => (
            <button
              key={label}
              role="menuitem"
              disabled={disabled}
              onClick={() => {
                if (!context) return
                run(fn)
                setContext(null)
              }}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {modal === 'import' && importPlan && (
        <ImportDialog
          plan={importPlan}
          close={() => {
            returnDialogFocus.current = true
            setImportPlan(null)
            setModal(null)
          }}
          commit={async () => {
            engine.flushEdit()
            engine.replace(importPlan.documents[0], '打开源文件')
            requestAnimationFrame(() => adapter.current?.fit())
          }}
        />
      )}
      {(modal === 'samples' || modal === 'help') && (
        <ReferenceDialog
          view={modal}
          diagramType={doc.diagramType}
          onClose={() => {
            returnDialogFocus.current = true
            setModal(null)
          }}
          onLoad={(sample, onLoaded) =>
            run(() => {
              engine.replace(managedSession ? { ...sample, id: doc.id } : sample)
              onLoaded()
              requestAnimationFrame(() => adapter.current?.fit())
            })
          }
        />
      )}
    </div>
  )
}
