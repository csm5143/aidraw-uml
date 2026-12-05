import { FolderOpen, Settings, Unplug, Workflow } from 'lucide-react'
import { AiDiagramDialog } from './AiDiagramDialog'
import { ActivityDraftDialog } from './ActivityDraftDialog'
import { StructuredDraftDialog } from './StructuredDraftDialog'
import type { StructuredDraftForm, StructuredDraftKind } from '../generation/structured-draft'
import { emptyActivity, type ActivityForm } from '../generation/activity-spec'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { App, type CanvasFocus } from './App'
import { DocumentTabs } from './DocumentTabs'
import './workbench.css'
import { LibraryDialog } from './LibraryDialog'
import { ImportDialog } from './ImportDialog'
import type { ImportPlan } from '../persistence/import'
import type { DiagramSession, WorkspaceSession } from '../workspace/session'
import { connectLocalMcp, type McpStatus } from '../workspace/mcp-browser'
import type { WriteLease } from '../persistence/autosave'
import type { AiHistoryStore } from '../persistence/ai-history'
import { persistPreferences, readPreferences, type Preferences } from '../persistence/preferences'
import { SettingsDialog, type SettingsPage } from './SettingsDialog'

export function Workspace({
  workspace,
  lease,
  aiHistory,
}: {
  workspace: WorkspaceSession
  lease: WriteLease
  aiHistory?: AiHistoryStore
}) {
  const state = useSyncExternalStore(workspace.subscribe, workspace.getSnapshot),
    [dialog, setDialog] = useState<'diagrams' | 'templates' | null>(null),
    [error, setError] = useState(''),
    [aiPlacement, setAiPlacement] = useState<'closed' | 'docked' | 'floating'>('closed'),
    [activity, setActivity] = useState<{ owner: DiagramSession; form: ActivityForm } | null>(null),
    [structured, setStructured] = useState<{
      kind: StructuredDraftKind
      owner: DiagramSession
      form: StructuredDraftForm
    } | null>(null)
  const [aiMount] = useState(() => document.createElement('div'))
  const [mcp, setMcp] = useState<McpStatus>({ connected: false, message: '' })
  const bridge = useRef<ReturnType<typeof connectLocalMcp>>(undefined)
  useEffect(() => {
    bridge.current = connectLocalMcp(workspace, setMcp)
    return () => bridge.current?.stop()
  }, [workspace])
  const readDiagram = useCallback((id: string) => workspace.readDiagramForReview(id), [workspace])
  const [aiDock, setAiDock] = useState<HTMLDivElement | null>(null)
  const aiDockScroll = useRef<number | undefined>(undefined)
  const rememberAiScroll = useCallback(() => {
    const thread = aiMount.querySelector<HTMLDivElement>('.ai-thread')
    if (thread?.clientHeight) aiDockScroll.current = thread.scrollTop
  }, [aiMount])
  const setAiDockSlot = useCallback(
    (node: HTMLDivElement | null) => {
      if (!node && aiMount.parentElement?.classList.contains('ai-dock-slot')) rememberAiScroll()
      setAiDock(node)
    },
    [aiMount, rememberAiScroll],
  )
  const [canvasFocus, setCanvasFocus] = useState<CanvasFocus>()
  const onCanvasRevealHandled = useCallback((request: CanvasFocus) => {
    setCanvasFocus((current) => (current === request ? undefined : current))
  }, [])
  const [aiActions, setAiActions] = useState<HTMLDivElement | null>(null)
  const aiHome = useRef<HTMLDivElement>(null)
  const [preferences, setPreferences] = useState(readPreferences)
  const currentPreferences = useRef(preferences)
  const [preferenceError, setPreferenceError] = useState(false)
  const [systemTheme] = useState(() => window.matchMedia('(prefers-color-scheme: dark)'))
  const [systemDark, setSystemDark] = useState(systemTheme.matches)
  const theme = preferences.theme === 'system' ? (systemDark ? 'dark' : 'light') : preferences.theme
  const [settings, setSettings] = useState<SettingsPage | null>(null)
  const [importPlan, setImportPlan] = useState<ImportPlan | null>(null)
  const workspaceRoot = useRef<HTMLDivElement>(null)
  const settingsReturn = useRef<HTMLElement | null>(null)
  const updatePreferences = (patch: Partial<Preferences>) => {
    const next = { ...currentPreferences.current, ...patch }
    currentPreferences.current = next
    setPreferences(next)
    setPreferenceError(!persistPreferences(next))
  }
  useEffect(() => {
    const update = (event: MediaQueryListEvent) => setSystemDark(event.matches)
    systemTheme.addEventListener('change', update)
    return () => systemTheme.removeEventListener('change', update)
  }, [systemTheme])
  const openActivity = (owner: DiagramSession) => {
    setActivity({
      owner,
      form: owner.activityForm ?? { draft: emptyActivity() },
    })
  }
  const rememberActivity = (form: ActivityForm) => {
    if (!activity) return
    activity.owner.activityForm = form
    setActivity({ ...activity, form })
  }
  const openStructured = (kind: StructuredDraftKind, owner: DiagramSession) => {
    owner.guard?.()
    setStructured({ kind, owner, form: owner.structuredForm ?? { text: '' } })
  }
  const rememberStructured = (form: StructuredDraftForm) => {
    if (!structured) return
    structured.owner.structuredForm = form
    setStructured({ ...structured, form })
  }
  const run = useCallback(async (fn: () => unknown) => {
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : '操作失败')
    }
  }, [])
  const openLibrary = (tab: 'diagrams' | 'templates') =>
    void run(() => {
      state.active?.guard?.()
      setDialog(tab)
    })
  const openSettings = (page: SettingsPage = 'model', opener?: HTMLElement) =>
    void run(() => {
      state.active?.guard?.()
      settingsReturn.current =
        opener ??
        (document.activeElement instanceof HTMLElement && document.activeElement !== document.body
          ? document.activeElement
          : document.querySelector<HTMLElement>('[data-open-settings]'))
      setSettings(page)
    })
  useLayoutEffect(() => {
    const target = settingsReturn.current
    if (settings || state.busy || !target) return
    settingsReturn.current = null
    const opener = target.isConnected ? target : document.querySelector<HTMLElement>('[data-open-settings]')
    opener?.focus({ preventScroll: true })
  }, [settings, state.busy])
  useEffect(() => {
    const unload = (e: BeforeUnloadEvent) => {
      if (workspace.dirty) {
        e.preventDefault()
        e.returnValue = ''
      }
    }
    window.addEventListener('beforeunload', unload)
    return () => window.removeEventListener('beforeunload', unload)
  }, [workspace])
  const active = state.active
  useEffect(() => {
    setCanvasFocus((current) =>
      current && 'before' in current && current.diagramId !== active?.id ? undefined : current,
    )
  }, [active?.id])
  const modalOpen = !!dialog || !!activity || !!structured || !!settings || !!importPlan
  const aiDocked = aiPlacement === 'docked' && !!active
  const aiVisible = aiPlacement !== 'closed'
  useLayoutEffect(() => {
    const host = aiDocked && aiDock ? aiDock : aiHome.current
    if (!host || aiMount.parentElement === host) return
    const focused = aiMount.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null
    const thread = aiMount.querySelector<HTMLDivElement>('.ai-thread')
    // Each canvas owns a dock slot. Capture the scroll offset before React removes the old slot.
    const offset = aiDockScroll.current ?? thread?.scrollTop
    host.append(aiMount)
    if (thread && offset !== undefined) thread.scrollTop = offset
    aiDockScroll.current = undefined
    focused?.focus({ preventScroll: true })
  }, [aiDock, aiDocked, aiMount])
  const openAi = () =>
    void run(() => {
      active?.guard?.()
      if (aiVisible) {
        const target =
          aiMount.querySelector<HTMLElement>('#ai-history-search') ??
          aiMount.querySelector<HTMLElement>('#ai-diagram-prompt')
        target?.focus()
      } else setAiPlacement(active ? 'docked' : 'floating')
    })
  const closeAi = (returnFocus = true) => {
    setAiPlacement('closed')
    if (returnFocus)
      requestAnimationFrame(() => {
        const target = document.querySelector<HTMLElement>('[data-sidebar-reopen], #studio-ai-tab')
        target?.focus()
      })
  }
  const saveDrawing = useCallback(() => void run(() => workspace.saveActive()), [workspace, run])
  const tabScrollLeft = useRef(0)
  const documentTabs = (
    <DocumentTabs workspace={workspace} tabs={state.tabs} activeId={active?.id} scrollLeft={tabScrollLeft} run={run} />
  )
  const navigation = (
    <div className="studio-navigation">
      <div className="brand">
        <span className="brand-mark">
          <Workflow size={19} aria-hidden="true" />
        </span>
        AIdraw
      </div>
      <button
        className="button quiet studio-library-button"
        type="button"
        aria-label="图纸库"
        title="图纸库"
        onClick={() => openLibrary('diagrams')}
      >
        <FolderOpen size={16} aria-hidden="true" />
        <span className="studio-action-label">图纸库</span>
      </button>
      {mcp.connected && (
        <button
          className="button quiet"
          type="button"
          title="断开本地 MCP 连接"
          aria-label="断开本地 MCP 连接"
          onClick={() => bridge.current?.disconnect()}
        >
          <Unplug size={15} aria-hidden="true" /> MCP
        </button>
      )}
    </div>
  )
  const settingsAction = (
    <button
      className="button quiet studio-settings"
      type="button"
      aria-label="设置"
      title="设置"
      data-open-settings
      onClick={(event) => openSettings('model', event.currentTarget)}
    >
      <Settings size={17} aria-hidden="true" />
    </button>
  )
  return (
    <div className="workspace-root" data-workspace-theme={theme} ref={workspaceRoot}>
      {mcp.message && (
        <div className="workspace-message" role="status">
          {mcp.message}
          <button className="button quiet" onClick={() => setMcp((current) => ({ ...current, message: '' }))}>
            关闭
          </button>
        </div>
      )}
      {!active && (
        <header className="app-header studio-titlebar" inert={modalOpen || state.busy}>
          {navigation}
          <div className="header-actions">{settingsAction}</div>
        </header>
      )}
      {active && (
        <div className="workspace-editor" inert={modalOpen || state.busy}>
          <App
            canvasFocus={canvasFocus}
            onCanvasRevealHandled={onCanvasRevealHandled}
            key={active.id}
            engine={active.engine}
            autosave={active.autosave}
            lease={lease}
            startup={active.startup}
            initialWarning={active.startup.message || lease.reason}
            managedSession={active}
            externalBusy={modalOpen || state.busy}
            headerStart={navigation}
            footerStart={documentTabs}
            aiDocked={aiDocked}
            aiFloating={aiVisible && !aiDocked}
            aiDockRef={setAiDockSlot}
            aiActionsRef={setAiActions}
            onShowAi={openAi}
            onShowProperties={() => closeAi(false)}
            onFloatAi={() => {
              rememberAiScroll()
              setAiPlacement('floating')
            }}
            settingsAction={settingsAction}
            preferences={preferences}
            onPreferencesChange={updatePreferences}
            onSaveDrawing={workspace.writable ? saveDrawing : undefined}
            onSaveTemplate={() =>
              void run(async () => {
                await workspace.saveTemplate()
                setDialog('templates')
              })
            }
            onRequestImport={setImportPlan}
            onCreateCandidate={(candidate) => workspace.create(candidate.document, true).then(() => {})}
            onCreateExisting={(candidate, edit) =>
              workspace.createExisting(candidate, edit, active.engine).then(() => {})
            }
            onOpenCreated={(id) => workspace.openCreated(id).then(() => {})}
            onActivityDraft={() => openActivity(active)}
            onStructuredDraft={(kind) => openStructured(kind, active)}
          />
        </div>
      )}
      {!active && (
        <footer className="statusbar studio-statusbar" inert={modalOpen || state.busy}>
          {documentTabs}
        </footer>
      )}
      {!active && !state.busy && state.items.some((item) => item.protected && !item.trashedAt) && (
        <p className="workspace-message" role="status">
          有受保护的图纸，原始记录已保留，可从图纸库处理。
        </p>
      )}
      <div ref={aiHome} className="ai-floating-host" inert={modalOpen || state.busy} />
      {createPortal(
        <AiDiagramDialog
          historyStore={aiHistory}
          visible={aiVisible}
          floating={!aiDocked}
          dockActions={aiActions}
          onDock={
            active
              ? () => {
                  rememberAiScroll()
                  setAiPlacement('docked')
                }
              : undefined
          }
          currentDocument={active?.engine.getSnapshot().document}
          documents={state.items.flatMap((item) => {
            if (item.trashedAt || item.protected || item.unavailable || !item.diagramType) return []
            const doc = state.tabs.find((tab) => tab.id === item.id)?.engine.getSnapshot().document
            return [
              { id: item.id, title: doc?.title ?? item.title, kind: doc?.diagramType ?? item.diagramType },
            ]
          })}
          readDiagram={readDiagram}
          locateDiagram={async (id, cells) => {
            if (workspace.getSnapshot().active?.id !== id) await workspace.open(id)
            setCanvasFocus({ diagramId: id, cells })
          }}
          onLocalEditApplied={(before, after) => {
            if (after.diagramType === 'sequence' && workspace.getSnapshot().active?.id === after.id)
              setCanvasFocus({ diagramId: after.id, before, revision: after.revision })
          }}
          openDiagram={async (id) => {
            const current = workspace.getSnapshot().active
            const session = current?.id === id ? current : await workspace.open(id)
            if (session.startup.status === 'protected') throw Error('目标图纸受保护，暂时无法修改。')
            return session.engine
          }}
          engine={active?.startup.status !== 'protected' ? active?.engine : undefined}
          writable={workspace.writable && lease.writable}
          sendShortcut={preferences.sendShortcut}
          onModelSettings={() => openSettings('model')}
          onClose={() => closeAi()}
          onCreate={async ({ document }) => {
            return (await workspace.create(document)).id
          }}
          onOpenCreated={async (id) => {
            await workspace.open(id)
          }}
          onSaveCollection={async (id, title, diagrams) => {
            const ids = await workspace.saveCollection(id, title, diagrams)
            if (ids.includes(workspace.getSnapshot().active?.id ?? '')) return { ids, opened: true }
            try {
              await workspace.open(diagrams[0].id)
              return { ids, opened: true }
            } catch {
              return { ids, opened: false }
            }
          }}
        />,
        aiMount,
      )}
      {structured && (
        <StructuredDraftDialog
          kind={structured.kind}
          form={structured.form}
          onChange={rememberStructured}
          onClose={() => setStructured(null)}
          writable={workspace.writable && lease.writable}
          onCreate={async ({ document }) => {
            await workspace.create(document, true)
            structured.owner.structuredForm = undefined
          }}
          onOpenCreated={async (id) => {
            await workspace.openCreated(id)
            structured.owner.structuredForm = undefined
          }}
        />
      )}
      {activity && (
        <ActivityDraftDialog
          form={activity.form}
          onChange={rememberActivity}
          onClose={() => setActivity(null)}
          writable={workspace.writable && lease.writable}
          onCreate={async ({ document }) => {
            await workspace.create(document, true)
            activity.owner.activityForm = undefined
          }}
          onOpenCreated={async (id) => {
            await workspace.openCreated(id)
            activity.owner.activityForm = undefined
          }}
        />
      )}
      {dialog && <LibraryDialog workspace={workspace} initialTab={dialog} onClose={() => setDialog(null)} />}
      {importPlan && (
        <ImportDialog
          plan={importPlan}
          count={state.items.length}
          tabs={state.tabs.length}
          commit={async () => {
            await workspace.create(importPlan.documents[0], true, true)
          }}
          close={() => {
            setImportPlan(null)
            requestAnimationFrame(() =>
              workspaceRoot.current?.querySelector<HTMLElement>('.studio-more > button')?.focus({ preventScroll: true }),
            )
          }}
        />
      )}
      {settings && (
        <SettingsDialog
          initialPage={settings}
          preferences={preferences}
          storageError={preferenceError}
          onChange={updatePreferences}
          onClose={() => setSettings(null)}
        />
      )}
      {error && (
        <div role="alert" className="workspace-message">
          {error}
          <button aria-label="关闭工作台提示" onClick={() => setError('')}>
            ×
          </button>
        </div>
      )}
      {state.busy && (
        <div className="workspace-saving" role="status">
          正在保存与切换图纸…
        </div>
      )}
    </div>
  )
}
