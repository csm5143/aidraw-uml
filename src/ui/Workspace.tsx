import { FolderOpen, Settings, Workflow } from 'lucide-react'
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
import type { DiagramSession, WorkspaceSession } from '../workspace/session'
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
  const readDiagram = useCallback((id: string) => workspace.readDiagramForReview(id), [workspace])
  const [aiDock, setAiDock] = useState<HTMLDivElement | null>(null)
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
  const completedActivity = () => {
    if (activity) activity.owner.activityForm = undefined
    setActivity(null)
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
  const completedStructured = () => {
    if (!structured) return
    rememberStructured({ text: '' })
    setStructured(null)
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
          : null)
      setSettings(page)
    })
  const closeSettings = () => {
    setSettings(null)
    requestAnimationFrame(() => {
      const target = settingsReturn.current
      if (target?.isConnected) target.focus()
      else document.querySelector<HTMLElement>('[data-open-settings]')?.focus()
    })
  }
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
  const modalOpen = !!dialog || !!activity || !!structured || !!settings
  const aiDocked = aiPlacement === 'docked' && !!active
  const aiVisible = aiPlacement !== 'closed'
  useLayoutEffect(() => {
    const host = aiDocked && aiDock ? aiDock : aiHome.current
    if (!host || aiMount.parentElement === host) return
    const focused = aiMount.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null
    host.append(aiMount)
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
  const documentTabs = (
    <DocumentTabs workspace={workspace} tabs={state.tabs} activeId={active?.id} run={run} />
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
    <div className="workspace-root" data-workspace-theme={theme}>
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
            aiDockRef={setAiDock}
            aiActionsRef={setAiActions}
            onShowAi={openAi}
            onShowProperties={() => closeAi(false)}
            onFloatAi={() => setAiPlacement('floating')}
            settingsAction={settingsAction}
            preferences={preferences}
            onPreferencesChange={updatePreferences}
            onSaveDrawing={workspace.writable ? saveDrawing : undefined}
            readRelatedDiagram={readDiagram}
            onSaveTemplate={() =>
              void run(async () => {
                await workspace.saveTemplate()
                setDialog('templates')
              })
            }
            importState={{ count: state.items.length, tabs: state.tabs.length }}
            onImport={(doc) => workspace.create(doc, true, true).then(() => {})}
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
          onDock={active ? () => setAiPlacement('docked') : undefined}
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
            completedStructured()
          }}
          onOpenCreated={async (id) => {
            await workspace.openCreated(id)
            completedStructured()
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
            completedActivity()
          }}
          onOpenCreated={async (id) => {
            await workspace.openCreated(id)
            completedActivity()
          }}
        />
      )}
      {dialog && <LibraryDialog workspace={workspace} initialTab={dialog} onClose={() => setDialog(null)} />}
      {settings && (
        <SettingsDialog
          initialPage={settings}
          preferences={preferences}
          storageError={preferenceError}
          onChange={updatePreferences}
          onClose={closeSettings}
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
