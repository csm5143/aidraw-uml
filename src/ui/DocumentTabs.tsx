import { useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  Folder,
  Pencil,
  Plus,
  Trash2,
  Workflow,
  X,
} from 'lucide-react'
import { WORKSPACE_TAB_LIMIT } from '../persistence/library'
import { hasDraftContent, type DiagramSession, type WorkspaceSession } from '../workspace/session'
import { diagramDefinitions } from '../core/uml'

type Drop = { id: string; side: 'before' | 'after' }
const tabDragType = 'application/x-aidraw-document-tab'
const titleOf = (tab: DiagramSession) => tab.engine.getSnapshot().document.title
type CollectionMenu = {
  id: string
  tabId: string
  anchor: HTMLElement
  left: number
  bottom: number
  pinned: boolean
}

export function DocumentTabs({
  workspace,
  tabs,
  activeId,
  run,
}: {
  workspace: WorkspaceSession
  tabs: DiagramSession[]
  activeId?: string
  run: (fn: () => unknown) => void
}) {
  const strip = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const renameRef = useRef<HTMLDialogElement>(null)
  const collectionRef = useRef<HTMLDivElement>(null)
  const enterTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [collectionMenu, setCollectionMenu] = useState<CollectionMenu>()
  const source = useRef<string>(null)
  const [dragging, setDragging] = useState<string>()
  const [drop, setDrop] = useState<Drop>()
  const [menu, setMenu] = useState<{ id: string; left: number; bottom: number; anchor: HTMLElement }>()
  const [rename, setRename] = useState<{ id: string; name: string; error?: string }>()
  const [renaming, setRenaming] = useState(false)
  const targeted = tabs.find(({ id }) => id === menu?.id)
  const targetIndex = targeted ? tabs.indexOf(targeted) : -1
  const limit = tabs.length >= WORKSPACE_TAB_LIMIT
  const writable = workspace.writable
  const entries = workspace
    .getSnapshot()
    .items.filter((entry) => !entry.trashedAt && !entry.protected && !entry.unavailable)
  const collectionRows = entries
    .filter((entry) => collectionMenu && entry.collection?.id === collectionMenu.id)
    .sort((a, b) => a.collection!.position - b.collection!.position)

  function stopCollectionTimers() {
    clearTimeout(enterTimer.current)
    clearTimeout(leaveTimer.current)
  }
  function closeCollectionMenu() {
    stopCollectionTimers()
    setCollectionMenu(undefined)
  }
  function showCollection(id: string, tabId: string, anchor: HTMLElement, pin = false, focus = false) {
    stopCollectionTimers()
    const rect = anchor.getBoundingClientRect()
    if (!rect.width) return
    setMenu(undefined)
    setCollectionMenu((previous) => {
      if (!pin && previous?.pinned) return previous
      if (pin && previous?.id === id && previous.pinned) return undefined
      return {
        id,
        tabId,
        anchor,
        pinned: pin,
        left: Math.max(8, Math.min(window.innerWidth - Math.min(332, window.innerWidth - 16) - 8, rect.left)),
        bottom: window.innerHeight - rect.top + 5,
      }
    })
    if (focus)
      requestAnimationFrame(() =>
        collectionRef.current?.querySelector<HTMLElement>('[aria-current="true"], button')?.focus(),
      )
  }
  function leaveCollection() {
    stopCollectionTimers()
    leaveTimer.current = setTimeout(
      () => setCollectionMenu((previous) => (previous?.pinned ? previous : undefined)),
      180,
    )
  }
  useEffect(() => () => stopCollectionTimers(), [])
  useEffect(() => {
    if (!collectionMenu) return
    const outside = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !collectionMenu.anchor.contains(event.target) &&
        !collectionRef.current?.contains(event.target)
      )
        closeCollectionMenu()
    }
    const cancel = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (collectionMenu.pinned) collectionMenu.anchor.querySelector<HTMLElement>('.tab-open')?.focus()
      closeCollectionMenu()
      event.stopPropagation()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('keydown', cancel, true)
    window.addEventListener('resize', closeCollectionMenu)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('keydown', cancel, true)
      window.removeEventListener('resize', closeCollectionMenu)
    }
  }, [collectionMenu])

  const focusTab = (id: string, host = strip.current?.closest('.workspace-root')) =>
    requestAnimationFrame(() =>
      host?.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(id)}"]`)?.focus(),
    )
  useEffect(() => {
    strip.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeId])
  useEffect(() => {
    if (!menu) return
    menuRef.current?.querySelector<HTMLElement>('button:not(:disabled)')?.focus()
    const dismiss = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !menuRef.current?.contains(event.target) &&
        !menu.anchor.contains(event.target)
      )
        setMenu(undefined)
    }
    const reset = () => setMenu(undefined)
    document.addEventListener('pointerdown', dismiss, true)
    window.addEventListener('resize', reset)
    return () => {
      document.removeEventListener('pointerdown', dismiss, true)
      window.removeEventListener('resize', reset)
    }
  }, [menu])
  useEffect(() => {
    if (renameRef.current && rename && !renameRef.current.open) {
      renameRef.current.showModal()
      renameRef.current.querySelector('input')?.select()
    }
  }, [rename])

  function showMenu(id: string, anchor: HTMLElement) {
    closeCollectionMenu()
    if (menu?.id === id) {
      setMenu(undefined)
      return
    }
    const rect = anchor.getBoundingClientRect()
    setMenu({
      id,
      anchor,
      left: Math.max(8, Math.min(window.innerWidth - 186, rect.left)),
      bottom: Math.max(8, window.innerHeight - rect.top + 6),
    })
  }
  function handleMenuKey(event: KeyboardEvent<HTMLDivElement>) {
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
    const index = items.findIndex((item) => item === document.activeElement)
    if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault()
      event.stopPropagation()
      menu?.anchor.focus()
      setMenu(undefined)
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault()
      const next =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? items.length - 1
            : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
      items[next]?.focus()
    }
  }
  function select(id: string, focus = false) {
    if (id === activeId) return
    const host = strip.current?.closest('.workspace-root')
    run(async () => {
      await workspace.open(id)
      if (focus) focusTab(id, host)
    })
  }
  function close(tab: DiagramSession, discard = false) {
    if (
      tab.isDraft &&
      (discard || hasDraftContent(tab)) &&
      !window.confirm(
        discard ? '删除此草稿将清除本机缓存，且无法恢复。确定删除？' : '关闭此草稿会清除本机缓存。确定关闭？',
      )
    )
      return
    run(() => workspace.close(tab.id, discard))
  }
  function endDrag() {
    source.current = null
    setDragging(undefined)
    setDrop(undefined)
  }
  function placement(event: DragEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect()
    return event.clientX < rect.left + rect.width / 2 ? 'before' : 'after'
  }
  const portalHost = strip.current?.closest('.workspace-root')
  return (
    <div className="document-switcher">
      <button
        className="tool studio-new"
        type="button"
        aria-label="新建图纸"
        title={limit ? '最多同时打开 5 张图纸' : '新建图纸'}
        disabled={limit}
        data-activity-return
        data-structured-return
        onClick={() => run(() => workspace.createDraft())}
      >
        <Plus size={16} aria-hidden="true" />
      </button>
      <div
        className="document-tab-list"
        ref={strip}
        role="tablist"
        aria-label="已打开的图纸"
        onScroll={() => {
          setMenu(undefined)
          closeCollectionMenu()
        }}
      >
        {tabs.map((tab, index) => {
          const active = tab.id === activeId
          const title = titleOf(tab)
          const collection = entries.find((entry) => entry.id === tab.id)?.collection
          return (
            <div
              className={`document-tab${active ? ' selected' : ''}`}
              key={collection ? `collection:${collection.id}` : tab.id}
              role="presentation"
              draggable={tabs.length > 1}
              data-dragging={dragging === tab.id || undefined}
              data-drop={drop?.id === tab.id ? drop.side : undefined}
              onPointerEnter={(event) => {
                if (!collection || event.pointerType === 'touch') return
                stopCollectionTimers()
                const anchor = event.currentTarget
                enterTimer.current = setTimeout(() => showCollection(collection.id, tab.id, anchor), 120)
              }}
              onPointerLeave={collection ? leaveCollection : undefined}
              onDragStart={(event) => {
                if (event.target instanceof Element && event.target.closest('.tab-menu-trigger')) {
                  event.preventDefault()
                  return
                }
                source.current = tab.id
                event.dataTransfer.effectAllowed = 'move'
                event.dataTransfer.setData(tabDragType, tab.id)
                setDragging(tab.id)
                setMenu(undefined)
                closeCollectionMenu()
              }}
              onDragOver={(event) => {
                if (!source.current || source.current === tab.id) {
                  if (source.current === tab.id) setDrop(undefined)
                  return
                }
                event.preventDefault()
                event.dataTransfer.dropEffect = 'move'
                const side = placement(event)
                setDrop((current) =>
                  current?.id === tab.id && current.side === side ? current : { id: tab.id, side },
                )
              }}
              onDragLeave={(event) => {
                if (
                  !(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))
                )
                  setDrop((current) => (current?.id === tab.id ? undefined : current))
              }}
              onDrop={(event) => {
                const id = source.current
                if (!id) return
                event.preventDefault()
                const side = placement(event)
                endDrag()
                if (tab.id !== id) run(() => workspace.moveTab(id, tab.id, side))
              }}
              onDragEnd={endDrag}
              onContextMenu={(event) => {
                event.preventDefault()
                if (collection) {
                  showCollection(collection.id, tab.id, event.currentTarget, true, true)
                  return
                }
                const anchor = event.currentTarget.querySelector<HTMLElement>('.tab-menu-trigger, .tab-open')
                if (anchor) showMenu(tab.id, anchor)
              }}
            >
              <button
                className="tab-open"
                type="button"
                role="tab"
                data-tab-id={tab.id}
                aria-selected={active}
                aria-haspopup={collection ? 'dialog' : undefined}
                aria-expanded={collection ? collectionMenu?.id === collection.id : undefined}
                tabIndex={active ? 0 : -1}
                title={collection ? `${collection.title} · ${title}` : title}
                onClick={(event) =>
                  collection && event.currentTarget.parentElement
                    ? showCollection(
                        collection.id,
                        tab.id,
                        event.currentTarget.parentElement,
                        true,
                        event.detail === 0,
                      )
                    : select(tab.id)
                }
                onKeyDown={(event) => {
                  if (collection && event.key === 'ArrowDown' && event.currentTarget.parentElement) {
                    event.preventDefault()
                    if (collectionMenu?.id === collection.id && collectionMenu.pinned)
                      collectionRef.current?.querySelector<HTMLElement>('button')?.focus()
                    else showCollection(collection.id, tab.id, event.currentTarget.parentElement, true, true)
                    return
                  }
                  if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                    event.preventDefault()
                    if (collection && event.currentTarget.parentElement)
                      showCollection(collection.id, tab.id, event.currentTarget.parentElement, true, true)
                    else showMenu(tab.id, event.currentTarget)
                    return
                  }
                  const next =
                    event.key === 'Home'
                      ? tabs[0]
                      : event.key === 'End'
                        ? tabs.at(-1)
                        : event.key === 'ArrowLeft'
                          ? tabs[(index - 1 + tabs.length) % tabs.length]
                          : event.key === 'ArrowRight'
                            ? tabs[(index + 1) % tabs.length]
                            : undefined
                  if (next) {
                    event.preventDefault()
                    select(next.id, true)
                  }
                }}
              >
                {collection ? (
                  <Folder size={14} aria-hidden="true" />
                ) : (
                  <Workflow size={14} aria-hidden="true" />
                )}
                <span>
                  {collection ? (
                    <>
                      <b>{collection.title}</b>
                      <small> · {title}</small>
                    </>
                  ) : (
                    title
                  )}
                </span>
                {collection && <ChevronDown size={13} aria-hidden="true" />}
              </button>
              {active && !collection && (
                <button
                  className="tab-menu-trigger"
                  type="button"
                  aria-label={`图纸操作：${title}`}
                  title="图纸操作"
                  aria-haspopup="menu"
                  aria-expanded={menu?.id === tab.id}
                  onClick={(event) => showMenu(tab.id, event.currentTarget)}
                >
                  <ChevronDown size={13} aria-hidden="true" />
                </button>
              )}
            </div>
          )
        })}
      </div>
      {portalHost &&
        collectionMenu &&
        collectionRows.length > 0 &&
        createPortal(
          <div
            className="document-tab-menu document-collection-popover"
            ref={collectionRef}
            role="dialog"
            aria-label={`${collectionRows[0].collection?.title}的图纸`}
            style={{ left: collectionMenu.left, bottom: collectionMenu.bottom }}
            onPointerEnter={stopCollectionTimers}
            onPointerLeave={leaveCollection}
            onBlur={(event) => {
              if (
                collectionMenu.pinned &&
                event.relatedTarget instanceof Node &&
                !event.currentTarget.contains(event.relatedTarget) &&
                !collectionMenu.anchor.contains(event.relatedTarget)
              )
                closeCollectionMenu()
            }}
            onKeyDown={(event) => {
              if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
              event.preventDefault()
              const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button')]
              const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
              const next =
                event.key === 'Home'
                  ? 0
                  : event.key === 'End'
                    ? buttons.length - 1
                    : (index + buttons.length + (event.key === 'ArrowDown' ? 1 : -1)) % buttons.length
              buttons[next]?.focus()
            }}
          >
            <header>
              <strong>{collectionRows[0].collection?.title}</strong>
              <span>{collectionRows.length} 张图</span>
            </header>
            <ul>
              {collectionRows.map((entry) => (
                <li key={entry.id}>
                  <button
                    type="button"
                    aria-current={entry.id === activeId ? 'true' : undefined}
                    title={entry.title}
                    onClick={() => {
                      closeCollectionMenu()
                      if (entry.id === activeId)
                        collectionMenu.anchor.querySelector<HTMLElement>('.tab-open')?.focus()
                      else select(entry.id, true)
                    }}
                  >
                    <span>{entry.diagramType ? diagramDefinitions[entry.diagramType].name : '图纸'}</span>
                    <b>{entry.title}</b>
                    {entry.id === activeId && <Check size={14} aria-hidden="true" />}
                  </button>
                </li>
              ))}
            </ul>
            <div role="separator" />
            <button
              type="button"
              onClick={() => {
                closeCollectionMenu()
                run(() => workspace.closeCollection(collectionMenu.tabId))
              }}
            >
              <X size={14} aria-hidden="true" />
              关闭集合标签
            </button>
          </div>,
          portalHost,
        )}
      {portalHost &&
        menu &&
        targeted &&
        createPortal(
          <div
            ref={menuRef}
            className="document-tab-menu"
            role="menu"
            aria-label={`${titleOf(targeted)}的图纸操作`}
            style={{ left: menu.left, bottom: menu.bottom }}
            onKeyDown={handleMenuKey}
          >
            <button
              type="button"
              role="menuitem"
              disabled={!writable || targeted.startup.status === 'protected'}
              onClick={() => {
                setRename({ id: targeted.id, name: titleOf(targeted) })
                setMenu(undefined)
              }}
            >
              <Pencil size={15} aria-hidden="true" />
              重命名
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={!writable || limit || targeted.startup.status === 'protected'}
              onClick={() => {
                setMenu(undefined)
                run(() => workspace.duplicateTab(targeted.id))
              }}
            >
              <Copy size={15} aria-hidden="true" />
              复制图纸
            </button>
            <div role="separator" />
            <button
              type="button"
              role="menuitem"
              disabled={targetIndex <= 0}
              onClick={() => {
                setMenu(undefined)
                run(async () => {
                  await workspace.moveTab(targeted.id, tabs[targetIndex - 1].id, 'before')
                  focusTab(targeted.id)
                })
              }}
            >
              <ArrowLeft size={15} aria-hidden="true" />
              向左移动
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={targetIndex >= tabs.length - 1}
              onClick={() => {
                setMenu(undefined)
                run(async () => {
                  await workspace.moveTab(targeted.id, tabs[targetIndex + 1].id, 'after')
                  focusTab(targeted.id)
                })
              }}
            >
              <ArrowRight size={15} aria-hidden="true" />
              向右移动
            </button>
            <div role="separator" />
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenu(undefined)
                close(targeted)
              }}
            >
              <X size={15} aria-hidden="true" />
              关闭标签
            </button>
            <button
              className="tab-delete"
              type="button"
              role="menuitem"
              disabled={!writable}
              onClick={() => {
                setMenu(undefined)
                if (targeted.isDraft) close(targeted, true)
                else run(() => workspace.trash(targeted.id))
              }}
            >
              <Trash2 size={15} aria-hidden="true" />
              {targeted.isDraft ? '删除草稿' : '移入回收站'}
            </button>
          </div>,
          portalHost,
        )}
      {portalHost &&
        rename &&
        createPortal(
          <dialog
            ref={renameRef}
            className="document-rename-dialog"
            aria-labelledby="document-rename-title"
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing && (event.key === 'Enter' || event.key === 'Escape'))
                event.preventDefault()
            }}
            onCancel={(event) => {
              event.preventDefault()
              if (!renaming) {
                setRename(undefined)
                focusTab(rename.id)
              }
            }}
          >
            <form
              onSubmit={async (event) => {
                event.preventDefault()
                if (renaming || !rename.name.trim()) return
                setRenaming(true)
                try {
                  await workspace.renameTab(rename.id, rename.name)
                  setRename(undefined)
                  focusTab(rename.id)
                } catch (error) {
                  setRename({ ...rename, error: error instanceof Error ? error.message : '无法重命名图纸' })
                } finally {
                  setRenaming(false)
                }
              }}
            >
              <h2 id="document-rename-title">重命名图纸</h2>
              <label>
                图纸名称
                <input
                  value={rename.name}
                  maxLength={100}
                  disabled={renaming}
                  onChange={(event) => setRename({ ...rename, name: event.target.value, error: undefined })}
                />
              </label>
              {rename.error && <p role="alert">{rename.error}</p>}
              <div className="document-rename-actions">
                <button
                  type="button"
                  className="button"
                  disabled={renaming}
                  onClick={() => {
                    setRename(undefined)
                    focusTab(rename.id)
                  }}
                >
                  取消
                </button>
                <button type="submit" className="button primary" disabled={renaming || !rename.name.trim()}>
                  确定
                </button>
              </div>
            </form>
          </dialog>,
          portalHost,
        )}
    </div>
  )
}
