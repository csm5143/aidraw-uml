import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type KeyboardEvent, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useDisplayedMenu } from './useDisplayedMenu'
import { useDialogExit } from './useDialogExit'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  Folder,
  FolderOpen,
  Pencil,
  Plus,
  Trash2,
  Workflow,
  X,
} from 'lucide-react'
import { WORKSPACE_TAB_LIMIT } from '../persistence/library'
import { hasDraftContent, type DiagramSession, type WorkspaceSession } from '../workspace/session'

type Drop = { id: string; side: 'before' | 'after' }
const tabDragType = 'application/x-aidraw-document-tab'
const titleOf = (tab: DiagramSession) => tab.engine.getSnapshot().document.title
type CollectionMenu = {
  id: string
  tabId: string
  anchor: HTMLElement
  left: number
  bottom: number
  width: number
  pinned: boolean
}

export function DocumentTabs({
  workspace,
  tabs,
  activeId,
  scrollLeft,
  run,
}: {
  workspace: WorkspaceSession
  tabs: DiagramSession[]
  activeId?: string
  scrollLeft: RefObject<number>
  run: (fn: () => unknown) => void
}) {
  const strip = useRef<HTMLDivElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const collectionRef = useRef<HTMLDivElement>(null)
  const enterTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [collectionMenu, setCollectionMenu] = useState<CollectionMenu>()
  const source = useRef<string>(null)
  const [dragging, setDragging] = useState<string>()
  const [drop, setDrop] = useState<Drop>()
  const [menu, setMenu] = useState<{ id: string; left: number; bottom: number; anchor: HTMLElement }>()
  const [rename, setRename] = useState<{ id: string; name: string }>()
  const sheetPopup = useDisplayedMenu(menu, menuRef)
  const folderPopup = useDisplayedMenu(collectionMenu, collectionRef)
  const targeted = tabs.find(({ id }) => id === sheetPopup?.id)
  const targetIndex = targeted ? tabs.indexOf(targeted) : -1
  const limit = tabs.length >= WORKSPACE_TAB_LIMIT
  const writable = workspace.writable
  const entries = workspace
    .getSnapshot()
    .items.filter((entry) => !entry.trashedAt && !entry.protected && !entry.unavailable)
  const collectionRows = entries
    .filter((entry) => folderPopup && entry.collection?.id === folderPopup.id)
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
    const width = Math.min(324, window.innerWidth - 16)
    setMenu(undefined)
    setCollectionMenu((previous) => {
      if (!pin && previous?.pinned) return previous
      if (pin && previous?.id === id && previous.pinned) return undefined
      return {
        id,
        tabId,
        anchor,
        pinned: pin,
        left: Math.max(8, Math.min(window.innerWidth - width - 8, rect.left)),
        bottom: window.innerHeight - rect.top + 6,
        width,
      }
    })
    if (focus)
      requestAnimationFrame(() => {
        const popup = collectionRef.current
        const row = popup?.querySelector<HTMLElement>('[aria-current="true"]') ?? popup?.querySelector('button')
        row?.focus()
      })
  }
  function leaveCollection() {
    stopCollectionTimers()
    leaveTimer.current = setTimeout(
      () => setCollectionMenu((previous) => (previous?.pinned ? previous : undefined)),
      180,
    )
  }
  useEffect(() => () => stopCollectionTimers(), [])
  const collectionId = collectionMenu?.id
  useLayoutEffect(() => {
    if (collectionId) collectionRef.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [collectionId, activeId])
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
      if (collectionMenu.pinned) collectionMenu.anchor.focus()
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
  useLayoutEffect(() => {
    const list = strip.current
    if (!list) return
    list.scrollLeft = scrollLeft.current
    const reveal = () => {
      const tab = list.querySelector('.document-tab.selected')
      if (!tab) return
      const clip = list.getBoundingClientRect()
      const bounds = tab.getBoundingClientRect()
      if (bounds.left < clip.left) list.scrollLeft += bounds.left - clip.left
      else if (bounds.right > clip.right) list.scrollLeft += bounds.right - clip.right
    }
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(list)
    return () => observer.disconnect()
  }, [activeId, scrollLeft])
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
      left: Math.max(8, Math.min(window.innerWidth - 174, rect.right - 166)),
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
      <div
        className="document-tab-list"
        ref={strip}
        role="tablist"
        aria-label="已打开的图纸"
        onScroll={(event) => {
          scrollLeft.current = event.currentTarget.scrollLeft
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
              className={`document-tab${collection ? ' collection-tab' : ''}${active ? ' selected' : ''}`}
              key={collection ? `collection:${collection.id}` : tab.id}
              role="presentation"
              draggable={tabs.length > 1}
              data-dragging={dragging === tab.id || undefined}
              data-drop={drop?.id === tab.id ? drop.side : undefined}
              onDragStart={(event) => {
                if (event.target instanceof Element && event.target.closest('.tab-menu-trigger, .tab-collection-trigger')) {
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
                const folder = (event.target as Element).closest<HTMLElement>('.tab-collection-trigger')
                if (collection && folder) showCollection(collection.id, tab.id, folder, true, true)
                else {
                  const arrow = event.currentTarget.querySelector<HTMLElement>('.tab-menu-trigger')
                  if (arrow) showMenu(tab.id, arrow)
                }
              }}
            >
              {collection && (
                <button
                  className="tab-collection-trigger"
                  type="button"
                  title={collection.title}
                  aria-label={`查看文件夹：${collection.title}`}
                  aria-haspopup="dialog"
                  aria-expanded={collectionMenu?.id === collection.id}
                  onPointerEnter={(event) => {
                    if (event.pointerType === 'touch') return
                    const anchor = event.currentTarget
                    stopCollectionTimers()
                    enterTimer.current = setTimeout(() => showCollection(collection.id, tab.id, anchor), 120)
                  }}
                  onPointerLeave={leaveCollection}
                  onClick={(event) => showCollection(collection.id, tab.id, event.currentTarget, true, event.detail === 0)}
                >
                  {collectionMenu?.id === collection.id ? <FolderOpen size={16} /> : <Folder size={16} />}
                </button>
              )}
              <div className="tab-sheet">
                <button
                  className="tab-open"
                  type="button"
                  role="tab"
                  data-tab-id={tab.id}
                  aria-label={collection ? `${title}，${collection.title}` : title}
                  aria-selected={active}
                  tabIndex={active ? 0 : -1}
                  title={title}
                  onClick={() => select(tab.id)}
                  onKeyDown={(event) => {
                    if (collection && event.key === 'ArrowDown') {
                      event.preventDefault()
                      const folder = event.currentTarget.closest('.document-tab')?.querySelector<HTMLElement>('.tab-collection-trigger')
                      if (collectionMenu?.pinned && collectionMenu.id === collection.id)
                        collectionRef.current?.querySelector<HTMLElement>('button')?.focus()
                      else if (folder) showCollection(collection.id, tab.id, folder, true, true)
                      return
                    }
                    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                      event.preventDefault()
                      showMenu(tab.id, event.currentTarget)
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
                  {!collection && <Workflow size={14} aria-hidden="true" />}
                  <span className="tab-sheet-name">{title}</span>
                </button>
                <button
                  className="tab-menu-trigger"
                  type="button"
                  aria-label={`图纸操作：${title}`}
                  title="图纸操作"
                  aria-haspopup="menu"
                  aria-expanded={menu?.id === tab.id}
                  onClick={(event) => showMenu(tab.id, event.currentTarget)}
                >
                  <ChevronDown size={14} aria-hidden="true" />
                </button>
              </div>
            </div>
          )
        })}
      </div>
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
      {portalHost &&
        folderPopup &&
        collectionRows.length > 0 &&
        createPortal(
          <div
            className="document-tab-menu document-collection-popover"
            data-menu-open={!!collectionMenu}
            inert={!collectionMenu}
            ref={collectionRef}
            role="dialog"
            aria-label={`${collectionRows[0].collection?.title}的图纸`}
            style={{
              left: folderPopup.left,
              bottom: folderPopup.bottom,
              width: folderPopup.width,
              maxHeight: Math.min(432, window.innerHeight - folderPopup.bottom - 8),
            }}
            onPointerEnter={stopCollectionTimers}
            onPointerLeave={leaveCollection}
            onBlur={(event) => {
              if (
                collectionMenu?.pinned &&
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
              <FolderOpen size={17} aria-hidden="true" />
              <div>
                <strong>{collectionRows[0].collection?.title}</strong>
                <small>{collectionRows.length} 张图纸</small>
              </div>
            </header>
            <ul>
              {collectionRows.map((entry) => (
                <li key={entry.id}>
                  <button
                    type="button"
                    aria-current={entry.id === folderPopup.tabId ? 'true' : undefined}
                    title={entry.title}
                    onClick={() => {
                      closeCollectionMenu()
                      if (entry.id === activeId)
                        focusTab(entry.id)
                      else select(entry.id, true)
                    }}
                  >
                    <span className="collection-drawing-label">{entry.title}</span>
                    {entry.id === folderPopup.tabId && <Check className="collection-current" size={15} aria-hidden="true" />}
                  </button>
                </li>
              ))}
            </ul>
            <footer>
              <button
                type="button"
                onClick={() => {
                  closeCollectionMenu()
                  run(() => workspace.closeCollection(folderPopup.tabId))
                }}
              >
                <X size={14} aria-hidden="true" />
                关闭文件夹标签
              </button>
            </footer>
          </div>,
          portalHost,
        )}
      {portalHost &&
        sheetPopup &&
        targeted &&
        createPortal(
          <div
            ref={menuRef}
            className="document-tab-menu"
            data-menu-open={!!menu}
            inert={!menu}
            role="menu"
            aria-label={`${titleOf(targeted)}的图纸操作`}
            style={{ left: sheetPopup.left, bottom: sheetPopup.bottom }}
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
              disabled={!writable || targeted.startup.status === 'protected'}
              onClick={() => {
                setMenu(undefined)
                if (targeted.isDraft) close(targeted, true)
                else if (
                  window.confirm(`确定永久删除图纸「${targeted.engine.getSnapshot().document.title}」？`)
                )
                  run(() => workspace.deleteDiagram(targeted.id))
              }}
            >
              <Trash2 size={15} aria-hidden="true" />
              {targeted.isDraft ? '删除草稿' : '删除图纸'}
            </button>
          </div>,
          portalHost,
        )}
      {portalHost &&
        rename &&
        createPortal(
          <RenameDialog
            initialName={rename.name}
            save={(name) => workspace.renameTab(rename.id, name)}
            onClose={() => {
              setRename(undefined)
              focusTab(rename.id)
            }}
          />,
          portalHost,
        )}
    </div>
  )
}

function RenameDialog({
  initialName,
  save,
  onClose,
}: {
  initialName: string
  save: (name: string) => Promise<void>
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const { closing, dismiss } = useDialogExit(dialog)
  const [name, setName] = useState(initialName)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  useLayoutEffect(() => {
    const element = dialog.current!
    element.showModal()
    element.querySelector('input')?.select()
    return () => element.close()
  }, [])
  return (
    <dialog
      ref={dialog}
      className="document-rename-dialog"
      data-dialog-phase={closing ? 'closing' : 'open'}
      inert={closing}
      aria-labelledby="document-rename-title"
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing && (event.key === 'Enter' || event.key === 'Escape'))
          event.preventDefault()
      }}
      onCancel={(event) => {
        event.preventDefault()
        if (!saving) dismiss(onClose)
      }}
    >
      <form
        onSubmit={async (event) => {
          event.preventDefault()
          if (closing || saving || !name.trim()) return
          setSaving(true)
          try {
            await save(name)
            dismiss(onClose)
          } catch (failure) {
            setError(failure instanceof Error ? failure.message : '无法重命名图纸')
          } finally {
            setSaving(false)
          }
        }}
      >
        <h2 id="document-rename-title">重命名图纸</h2>
        <label>
          图纸名称
          <input
            value={name}
            maxLength={100}
            disabled={saving}
            onChange={(event) => {
              setName(event.target.value)
              setError('')
            }}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <div className="document-rename-actions">
          <button type="button" className="button" disabled={saving} onClick={() => dismiss(onClose)}>
            取消
          </button>
          <button type="submit" className="button primary" disabled={saving || !name.trim()}>
            确定
          </button>
        </div>
      </form>
    </dialog>
  )
}
