import { StructureEditDialog } from './StructureEditDialog'
import { readExisting, type ExistingEdit } from '../generation/existing-draft'
import { applyExisting, type IncrementalCandidate } from '../generation/reconcile'
import { ImportDialog } from './ImportDialog'
import { readImportFile, type ImportPlan } from '../persistence/import'
import { diagramDefinitions, edgeDiagramType, isSequenceRelation } from '../core/uml'
import {
  RelationIcon,
  ShapeLibrary,
  paletteDiagramType,
  paletteDragType,
  paletteGroupDragType,
} from './ShapeLibrary'
import { FreeLineProperties, lineDragType } from './FreeLines'
import type { PaletteLine } from '../core/free-lines'
import { UmlEdgeProperties, MessageComposer } from './UmlProperties'
import { umlTemplates } from '../core/uml-samples'
import { NodeProperties, EdgeProperties } from './Properties'
import type { PropertyTab } from './PropertyAppearance'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import {
  ArrowDownToLine,
  Check,
  ChevronDown,
  FilePlus2,
  ExternalLink,
  FolderOpen,
  Frame,
  Grid2X2,
  Hand,
  Link2,
  Magnet,
  Maximize,
  Minus,
  MoreHorizontal,
  MousePointer2,
  PenLine,
  Plus,
  Redo2,
  ScanLine,
  Save,
  PanelRight,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react'
import { CanvasAdapter } from '../canvas/adapter'
import { EditorEngine } from '../core/editor'
import { emptyDiagram, relationNames, type NodeKind, type RelationKind } from '../core/model'
import { bankSample, campusSample } from '../core/samples'
import { downloadSource, type Startup } from '../persistence/storage'
import { Autosave, type WriteLease } from '../persistence/autosave'
import { RecoveryDialog } from './RecoveryDialog'
import { TitleField } from './Fields'
import { renderSvg, exportPng, exportSvg } from '../export/export'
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
import { inspectDrawing } from '../core/checks'
import { separateAiLines } from '../generation/ai-local-routing'
import { applyRouteOptimization, buildRouteOptimization, routeOptimizationUnavailable, type RouteOptimization } from '../generation/route-optimization'
import { RouteOptimizationDialog } from './RouteOptimizationDialog'
import { SidebarResizeHandle, useSidebarWidths } from './SidebarResize'
import { FreehandProperties, FreehandTools } from './FreehandTools'
import type { InkStyle } from '../core/freehand'

const iconsize = 16
function Tool({
  title,
  children,
  active,
  ...rest
}: { title: string; children: ReactNode; active?: boolean } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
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

export type CanvasFocus =
  | { diagramId: string; cells: string[] }
  | { diagramId: string; before: Diagram; revision: number }

export function App({
  engine,
  initialWarning,
  autosave,
  lease,
  startup,
  managedSession,
  externalBusy = false,
  onImport,
  importState,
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
  readRelatedDiagram,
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
  importState?: { count: number; tabs: number }
  onImport?: (document: Diagram) => Promise<void>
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
  readRelatedDiagram?: (id: string) => Promise<Diagram>
  onSaveTemplate?: () => void
  canvasFocus?: CanvasFocus
  onCanvasRevealHandled?: (request: CanvasFocus) => void
}) {
  const state = useSyncExternalStore(engine.subscribe, engine.getSnapshot),
    doc = state.document
  const definition = diagramDefinitions[doc.diagramType]
  const host = useRef<HTMLDivElement>(null),
    adapter = useRef<CanvasAdapter | null>(null),
    file = useRef<HTMLInputElement>(null)
  const nameInput = useRef<HTMLTextAreaElement>(null)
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
  const draggedKind = useRef<NodeKind | null>(null)
  const draggedLine = useRef<PaletteLine | null>(null)
  const [importPlan, setImportPlan] = useState<ImportPlan | null>(null)
  const [zoom, setZoom] = useState(1)
  const [localPreferences, setLocalPreferences] = useState(defaultPreferences)
  const preferences = sharedPreferences ?? localPreferences
  const changePreferences =
    onPreferencesChange ?? ((patch) => setLocalPreferences((old) => ({ ...old, ...patch })))
  const { grid, snap } = preferences
  const [preferredRelation, setRelation] = useState<RelationKind>(definition.relations[0])
  const relation = definition.relations.includes(preferredRelation)
    ? preferredRelation
    : definition.relations[0]
  const chooseRelation = (kind: RelationKind) => {
    setRelation(kind)
    adapter.current?.setRelation(kind)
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
  const closeInk = useCallback((restoreFocus = false) => {
    adapter.current?.setFreehand()
    setInkTool(false)
    if (restoreFocus) inkButton.current?.querySelector('button')?.focus({ preventScroll: true })
  }, [])
  const [moreOpen, setMoreOpen] = useState(false)
  const saveStatus = useSyncExternalStore(autosave.subscribe, autosave.getSnapshot)
  const [toast, setToast] = useState(initialWarning)
  const [storageOpen, setStorageOpen] = useState(startup.status === 'protected'),
    [busy, setBusy] = useState(false)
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
  const [context, setContext] = useState<{
    x: number
    y: number
    point: { x: number; y: number }
    cell: boolean
  } | null>(null)
  const [modal, setModal] = useState<
      'samples' | 'help' | 'generation' | 'structure' | 'export' | 'import' | 'routing' | null
    >(null),
    [exportMenu, setExportMenu] = useState(false),
    [checking, setChecking] = useState(false)
  const [routePreview, setRoutePreview] = useState<RouteOptimization>()
  const routeTrigger = useRef<HTMLButtonElement>(null)
  const closeRoutePreview = () => {
    setModal(null)
    setRoutePreview(undefined)
    requestAnimationFrame(() => routeTrigger.current?.focus())
  }
  const closeExport = useCallback(() => {
    setModal(null)
    setExportSnapshot(null)
  }, [])
  const notify = useCallback((message: string) => setToast(message), [])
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
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(''), 5500)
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
        if (aiPanelState.current.aiDocked) aiPanelState.current.onShowProperties?.()
        setInspector(true)
        setChecking(false)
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
      if (moreOpen && event.key === 'Escape') {
        setMoreOpen(false)
        return
      }
      if (context && event.key === 'Escape') {
        setContext(null)
        event.preventDefault()
        return
      }
      if (modal) {
        if (modal !== 'export' && modal !== 'routing' && event.key === 'Escape' && !event.isComposing) {
          event.preventDefault()
          setModal(null)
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
  const spreadable = edges.length > 0 &&
    edges.every((edge) => !edge.pendingRelation && edge.messageY === undefined && edge.routing !== 'curve')
  const spreadSelectedLines = () => {
    engine.flushEdit()
    engine.commit('拉开连线间距', (draft) => separateAiLines(draft, edges.map(({ id }) => id)))
  }
  const parentId = doc.dfdContext?.parentDiagramId
  const [checkedParent, setCheckedParent] = useState<{ id: string; document: Diagram | null }>()
  useEffect(() => {
    if (!parentId || !readRelatedDiagram || parentId === doc.id) return
    let active = true
    void readRelatedDiagram(parentId).then(
      (document) => { if (active) setCheckedParent({ id: parentId, document }) },
      () => { if (active) setCheckedParent({ id: parentId, document: null }) },
    )
    return () => { active = false }
  }, [checking, doc.id, parentId, readRelatedDiagram])
  const parent = parentId && parentId === checkedParent?.id ? checkedParent.document : undefined
  const issues = useMemo(() => inspectDrawing(doc, parent), [doc, parent])
  const routingUnavailable = checking ? routeOptimizationUnavailable(doc) : undefined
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
      notify('文件已生成，请查看浏览器下载列表')
    } catch (error) {
      notify(error instanceof Error ? error.message : '导出失败')
    }
  }
  const restore = async (candidate: import('../core/model').Diagram) => {
    if (!lease.writable) throw new Error('请先重新读取并接管保存权限')
    engine.flushEdit()
    adapter.current?.cancelGesture()
    setBusy(true)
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
      setBusy(false)
    }
  }
  return (
    <div
      className={`app-shell ${headerStart ? 'studio-shell' : ''}`}
      onPointerDown={() => {
        if (context) setContext(null)
      }}
    >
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
          <span className={`save-state ${saveStatus.includes('失败') ? 'failed' : ''}`}>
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
              <button className="button quiet storage-button" onClick={() => run(() => setStorageOpen(true))}>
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
            {exportMenu && (
              <>
                <button
                  className="menu-dismiss"
                  aria-label="关闭导出菜单"
                  tabIndex={-1}
                  onClick={() => setExportMenu(false)}
                />
                <div
                  id="studio-export-options"
                  className="dropdown export-dropdown"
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
          <button onClick={() => setStorageOpen(true)}>本机存档</button>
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
              {inkTool && (
                <FreehandTools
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
            options={definition.relations.map((value) => ({ value, label: relationNames[value] }))}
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
          <div className="export-wrap studio-more">
            <Tool title="更多操作" aria-expanded={moreOpen} onClick={() => setMoreOpen(!moreOpen)}>
              <MoreHorizontal size={17} />
            </Tool>
            {moreOpen && (
              <>
                <button
                  className="menu-dismiss"
                  aria-label="关闭更多操作"
                  tabIndex={-1}
                  onClick={() => setMoreOpen(false)}
                />
                <div className="dropdown">
                  <button
                    onClick={() => {
                      setMoreOpen(false)
                      run(() => file.current?.click())
                    }}
                  >
                    打开文件
                  </button>
                  <button
                    onClick={() => {
                      setMoreOpen(false)
                      run(() => setStorageOpen(true))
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
          <div className="library-content">
            <ShapeLibrary
              type={doc.diagramType}
              onNode={(kind, type) => run(() => adapter.current?.addNode(kind, undefined, type))}
              onDragKind={(kind) => {
                draggedKind.current = kind
                if (!kind) adapter.current?.clearPalettePreview()
              }}
              onAddLine={(line) => run(() => adapter.current?.addPaletteLine(line))}
              onDragLine={(line) => {
                draggedLine.current = line
                if (!line) adapter.current?.clearPalettePreview()
              }}
              canAddActivation={selectedNode?.kind === 'lifeline' && !selectedNode.locked}
              onAddActivation={() => {
                if (selectedNode?.kind === 'lifeline') run(() => engine.addActivation(selectedNode.id))
              }}
            />
            {isSequenceRelation(relation) && (
              <MessageComposer
                doc={doc}
                engine={engine}
                run={run}
                kind={relation}
                selectedMessage={selectedEdge?.messageY !== undefined ? selectedEdge : undefined}
              />
            )}
          </div>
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
                  const kind = draggedKind.current
                  if (!kind || !event.dataTransfer.types.includes(paletteDragType)) return
                  event.preventDefault()
                  event.dataTransfer.dropEffect = 'copy'
                  adapter.current?.showPalettePreview(kind, { x: event.clientX, y: event.clientY })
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
                    run(() => adapter.current?.addPaletteLine(line, { x: event.clientX, y: event.clientY }))
                    return
                  }
                  if (!event.dataTransfer.types.includes(paletteDragType)) return
                  event.preventDefault()
                  const kind = event.dataTransfer.getData(paletteDragType) as NodeKind
                  const group = event.dataTransfer.getData(paletteGroupDragType)
                  const type =
                    (Object.keys(diagramDefinitions) as (keyof typeof diagramDefinitions)[]).find(
                      (value) => value === group && diagramDefinitions[value].nodes.includes(kind),
                    ) ?? paletteDiagramType(kind)
                  if (type)
                    run(() => adapter.current?.addNode(kind, { x: event.clientX, y: event.clientY }, type))
                  draggedKind.current = null
                  adapter.current?.clearPalettePreview()
                }}
              />
            </div>
            {!doc.nodes.length && !doc.edges.length && (
              <div className="empty-state">
                <Frame size={36} />
                <h2>从一个图形开始</h2>
                <p>点击或拖入左侧的图形</p>
              </div>
            )}
            <div className="canvas-bottom">
              <div className="zoom-control">
                <Tool title="缩小" onClick={() => adapter.current?.zoom(-0.1)}>
                  <Minus size={14} />
                </Tool>
                <span>{Math.round(zoom * 100)}%</span>
                <Tool title="放大" onClick={() => adapter.current?.zoom(0.1)}>
                  <Plus size={14} />
                </Tool>
                <i />
                <Tool title="适应画布" onClick={() => adapter.current?.fit()}>
                  <Maximize size={15} />
                </Tool>
              </div>
            </div>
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
                  onClick={() => {
                    setChecking(false)
                    showProperties()
                  }}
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
              <strong>{checking ? '图形检查' : '属性'}</strong>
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
          {!aiDocked && !checking && ((selectedNode && selectedNode.kind !== 'freehand') || selectedEdge) && (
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
            {checking ? (
              <div className="checks">
                <button
                  ref={routeTrigger}
                  className="button"
                  type="button"
                  disabled={!!routingUnavailable}
                  aria-describedby={routingUnavailable ? 'route-optimization-unavailable' : undefined}
                  onClick={() => run(() => {
                    setRoutePreview(buildRouteOptimization(engine.getSnapshot().document))
                    setModal('routing')
                  })}
                >
                  整图走线优化
                </button>
                {routingUnavailable && <p className="subtle" id="route-optimization-unavailable">{routingUnavailable}</p>}
                <p className="subtle">提示仅供核对，不影响保存。</p>
                {issues.length === 0 ? (
                  <div className="check-success">
                    <Check size={26} />
                    <h3>基础结构检查通过</h3>
                    <p>可以继续检查关系含义与排版。</p>
                  </div>
                ) : (
                  issues.map((issue, index) => (
                    <button
                      key={index}
                      onClick={() =>
                        run(() => {
                          engine.setSelection(issue.ids ?? [issue.id])
                          adapter.current?.focus(issue.ids ?? [issue.id])
                        })
                      }
                    >
                      <span className={issue.severity} />
                      {issue.message}
                    </button>
                  ))
                )}
              </div>
            ) : selectedNode?.kind === 'freehand' ? (
              <FreehandProperties key={selectedNode.id} node={selectedNode} engine={engine} />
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
                    nodes.every((node) => node.kind !== 'freehand') && (
                      <button
                        className="button full"
                        onClick={() => run(() => engine.connect(nodes[0].id, nodes[1].id, relation))}
                      >
                        <Link2 size={14} />
                        连接：{relationNames[relation]}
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
            {!checking && !nodes.length && spreadable && (propertyTab === 'arrange' || edges.length > 1) && (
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
            onClick={() => changePreferences({ grid: !grid })}
          >
            <Grid2X2 size={13} />
            网格
          </button>
          <button
            className={snap ? 'enabled' : ''}
            aria-pressed={snap}
            onClick={() => changePreferences({ snap: !snap })}
          >
            <Magnet size={13} />
            吸附
          </button>
          <button
            onClick={() =>
              run(() => {
                setChecking(!checking || aiDocked)
                showProperties()
              })
            }
          >
            <ScanLine size={13} />
            检查
            {issues.filter((i) => i.severity === 'warning').length > 0 && (
              <b>{issues.filter((i) => i.severity === 'warning').length}</b>
            )}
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
            setImportPlan(plan)
            setModal('import')
          } catch (error) {
            notify(error instanceof Error ? error.message : '文件打开失败')
          } finally {
            input.value = ''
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
            if (!busy) setStorageOpen(false)
          }}
        />
      )}
      {busy && (
        <div className="busy-overlay" role="status">
          正在恢复，请稍候…
        </div>
      )}
      {toast && (
        <div role="status" className="toast">
          <span>{toast}</span>
          <button aria-label="关闭提示" onClick={() => setToast('')}>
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
          onClose={() => setModal(null)}
          onApply={(candidate, baseline) => {
            if (busy || adapter.current?.active) throw new Error('请先结束当前画布操作')
            if (startup.status === 'protected' && protection) throw new Error('请先处理受保护的本机存档')
            applyCandidate(
              engine,
              managedSession ? { ...candidate, document: { ...candidate.document, id: doc.id } } : candidate,
              baseline,
            )
            requestAnimationFrame(() => adapter.current?.fit())
            notify('结构图已应用，可撤销返回原图；保存状态请查看顶部提示')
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
          onClose={() => setModal(null)}
          protectedStorage={startup.status === 'protected' && !!protection}
          onOpenCreated={
            onOpenCreated
              ? async (id) => {
                  await onOpenCreated(id)
                  if (managedSession) managedSession.structureEdit = undefined
                  setStructureEdit(null)
                }
              : undefined
          }
          onApply={(candidate) => {
            if (busy || externalBusy || adapter.current?.active) throw Error('请先完成当前画布操作')
            if (startup.status === 'protected' && protection) throw Error('请先处理受保护的本机存档')
            applyExisting(engine, structureEdit, candidate)
            setStructureEdit(null)
            if (managedSession) managedSession.structureEdit = undefined
            notify('结构修改已应用，可一次撤销；保存状态请查看顶部提示')
          }}
          onCreate={
            lease.writable && onCreateExisting
              ? async (candidate) => {
                  await onCreateExisting(candidate, structureEdit)
                  if (managedSession) managedSession.structureEdit = undefined
                  setStructureEdit(null)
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
            if (applyRouteOptimization(engine, routePreview)) notify('已应用走线优化，可一次撤销')
            closeRoutePreview()
          }}
        />
      )}
      {context && (
        <div
          className="canvas-context-menu"
          role="menu"
          style={{ left: context.x, top: context.y }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {[
            ...(context.cell
              ? ([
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
            ['粘贴到此处', () => engine.paste(context.point), !engine.canPaste] as const,
          ].map(([label, fn, disabled]) => (
            <button
              key={label}
              role="menuitem"
              disabled={disabled}
              onClick={() => {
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
          count={importState?.count}
          tabs={importState?.tabs}
          close={() => {
            setImportPlan(null)
            setModal(null)
          }}
          commit={async () => {
            engine.flushEdit()
            if (onImport) await onImport(importPlan.documents[0])
            else {
              engine.replace(importPlan.documents[0], '打开源文件')
              requestAnimationFrame(() => adapter.current?.fit())
            }
          }}
        />
      )}
      {modal &&
        modal !== 'generation' &&
        modal !== 'structure' &&
        modal !== 'export' &&
        modal !== 'routing' &&
        modal !== 'import' && (
          <div
            className="modal-backdrop"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) setModal(null)
            }}
          >
            <div
              className="modal"
              role="dialog"
              aria-modal="true"
              aria-label={modal === 'samples' ? '选择示例' : '操作指南'}
            >
              <button className="modal-close tool" aria-label="关闭对话框" onClick={() => setModal(null)}>
                <X size={19} />
              </button>
              {modal === 'samples' ? (
                <>
                  <span className="eyebrow">START WITH A TEMPLATE</span>
                  <h2>从一张清晰的图开始</h2>
                  <p>载入后可自由编辑，原图可以通过撤销恢复。</p>
                  <div className="sample-options">
                    {(doc.diagramType === 'usecase'
                      ? [
                          { title: '校园二手交易平台', note: '学生用户 · 管理员', create: campusSample },
                          { title: '银行应用', note: '包含 · 扩展 · 泛化', create: bankSample },
                        ]
                      : umlTemplates
                          .filter((t) => doc.diagramType === 'free' || t.type === doc.diagramType)
                          .map((t) => ({
                            title: t.title,
                            note: diagramDefinitions[t.type].name,
                            create: t.create,
                          }))
                    ).map((sample) => (
                      <button
                        key={sample.title}
                        onClick={() =>
                          run(() => {
                            const sampleDoc = sample.create()
                            engine.replace(managedSession ? { ...sampleDoc, id: doc.id } : sampleDoc)
                            setModal(null)
                            requestAnimationFrame(() => adapter.current?.fit())
                          })
                        }
                      >
                        <div className="actual-template-thumbnail">
                          <img
                            src={
                              'data:image/svg+xml;charset=utf-8,' +
                              encodeURIComponent(renderSvg(sample.create()).svg)
                            }
                            alt={sample.title}
                          />
                        </div>
                        <strong>{sample.title}</strong>
                        <small>{sample.note}</small>
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  <span className="eyebrow">A LITTLE HELP</span>
                  <h2>画布操作指南</h2>
                  <div className="help-list">
                    {[
                      ['添加图形', '点击左侧图形，或拖拽到画布。'],
                      ['移动与缩放', '拖动图形调整位置；选中后拖动四角缩放。锁定位置后不能移动或缩放。'],
                      [
                        '创建关系',
                        '在左侧点击或拖入 UML 连线后，可拖动两端接到图形。也可在顶部选关系类型，再从图形的连接点拉线。',
                      ],
                      [
                        '调整连线',
                        '从左侧拖入自由线条。选中后拖动蓝色端点，靠近图形时吸附，拖回空白处时解除连接。按住 Alt 拖动线段可新增折点。',
                      ],
                      [
                        '系统边界',
                        '在边界内添加的用例自动归属该系统。已有用例可在右侧设置归属。移动系统边界会带动内部用例。',
                      ],
                      [
                        '画布导航',
                        '滚轮以指针位置为中心缩放。按住鼠标中键拖动画布，或按住空格拖动空白区域。',
                      ],
                      [
                        '保存与备份',
                        '自动保存到当前浏览器。Ctrl / ⌘ + S 下载可编辑源文件，清理浏览器数据前请先备份。',
                      ],
                    ].map(([title, description]) => (
                      <div key={title}>
                        <strong>{title}</strong>
                        <p>{description}</p>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        )}
    </div>
  )
}
