import {
  ArrowUpRight,
  Check,
  ChevronDown,
  Database,
  Github,
  Info,
  Keyboard,
  PencilRuler,
  SlidersHorizontal,
  Sparkles,
  Terminal,
  Workflow,
  X,
} from 'lucide-react'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { version } from '../../package.json'
import type { ExportPreferences, Preferences } from '../persistence/preferences'
import { ModelSettings } from './ModelSettings'
import { useViewChange } from './change-feedback'
import { useDialogExit } from './useDialogExit'
import './settings.css'

const pages = {
  model: { label: '模型', Icon: Sparkles },
  general: { label: '通用', Icon: SlidersHorizontal },
  drawing: { label: '绘图', Icon: PencilRuler },
  about: { label: '关于', Icon: Info },
}
export type SettingsPage = keyof typeof pages
const displayVersion = version.split('.').slice(0, 2).join('.')

function Setting({ name, children }: { name: string; children: ReactNode }) {
  return (
    <label className="settings-row">
      <span>{name}</span>
      {children}
    </label>
  )
}

export function SettingsDialog({
  initialPage,
  preferences,
  storageError,
  onChange,
  onClose,
}: {
  initialPage: SettingsPage
  preferences: Preferences
  storageError: boolean
  onChange: (patch: Partial<Preferences>) => void
  onClose: () => void
}) {
  const root = useRef<HTMLDialogElement>(null)
  const { closing, dismiss } = useDialogExit(root)
  const close = () => dismiss(onClose)
  const closeButton = useRef<HTMLButtonElement>(null)
  const [page, setPage] = useState(initialPage)
  useViewChange(root, page, '.settings-content')
  useLayoutEffect(() => {
    const dialog = root.current!
    dialog.showModal()
    closeButton.current?.focus()
    return () => dialog.close()
  }, [])
  const updateExport = (patch: Partial<ExportPreferences>) =>
    onChange({ export: { ...preferences.export, ...patch } })
  return (
    <dialog
      ref={root}
      className="settings-dialog"
      data-dialog-phase={closing ? 'closing' : 'open'}
      inert={closing}
      aria-labelledby="settings-title"
      onCancel={(event) => {
        event.preventDefault()
        close()
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <div className="settings-shell">
        <header className="settings-header">
          <div className="settings-header-title">
            <span className="settings-brand-mark">
              <Workflow size={19} aria-hidden="true" />
            </span>
            <strong className="settings-brand">AIdraw Studio</strong>
            <h2 id="settings-title">设置</h2>
          </div>
          <button className="tool" ref={closeButton} type="button" aria-label="关闭设置" onClick={close}>
            <X size={18} aria-hidden="true" />
          </button>
        </header>
        <nav className="settings-nav" aria-label="设置分类">
          {(Object.keys(pages) as SettingsPage[]).map((key) => {
            const { label, Icon } = pages[key]
            return (
              <button
                key={key}
                className="settings-nav-item"
                type="button"
                aria-current={page === key ? 'page' : undefined}
                onClick={() => setPage(key)}
              >
                <Icon size={16} aria-hidden="true" />
                {label}
              </button>
            )
          })}
        </nav>
        <div
          className={page === 'model' ? 'settings-content settings-content-model' : 'settings-content'}
          key="settings-content"
        >
          <div hidden={page !== 'model'}>
            <ModelSettings />
          </div>
          {page === 'general' && (
            <section className="settings-page">
              <h3>通用</h3>
              <div className="settings-group">
                <h4 id="settings-theme-label">主题</h4>
                <div className="settings-themes" role="group" aria-labelledby="settings-theme-label">
                  {(
                    [
                      ['light', '浅色'],
                      ['dark', '深色'],
                      ['system', '跟随系统'],
                    ] as const
                  ).map(([theme, label]) => (
                    <button
                      type="button"
                      key={theme}
                      aria-pressed={preferences.theme === theme}
                      className={'settings-theme theme-' + theme}
                      onClick={() => onChange({ theme })}
                    >
                      <span className="settings-theme-preview" aria-hidden="true">
                        <i />
                        <i />
                        <i />
                      </span>
                      <span className="settings-theme-name">
                        {label}
                        {preferences.theme === theme && <Check size={14} aria-hidden="true" />}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
              <div className="settings-group">
                <h4>AI 对话</h4>
                <div className="settings-group-body">
                  <Setting name="发送方式">
                    <select
                      aria-describedby="settings-send-hint"
                      value={preferences.sendShortcut}
                      onChange={(event) =>
                        onChange({ sendShortcut: event.target.value === 'modifier' ? 'modifier' : 'enter' })
                      }
                    >
                      <option value="enter">Enter 发送</option>
                      <option value="modifier">Ctrl / ⌘ + Enter 发送</option>
                    </select>
                  </Setting>
                  <p className="settings-hint" id="settings-send-hint">
                    Shift + Enter 始终换行。
                  </p>
                </div>
              </div>
            </section>
          )}
          {page === 'drawing' && (
            <section className="settings-page">
              <h3>绘图</h3>
              <div className="settings-group">
                <h4>画布</h4>
                <div className="settings-group-body">
                  <Setting name="显示网格">
                    <input
                      className="settings-switch"
                      type="checkbox"
                      role="switch"
                      checked={preferences.grid}
                      onChange={(event) => onChange({ grid: event.target.checked })}
                    />
                  </Setting>
                  <Setting name="吸附到网格">
                    <input
                      className="settings-switch"
                      type="checkbox"
                      role="switch"
                      checked={preferences.snap}
                      onChange={(event) => onChange({ snap: event.target.checked })}
                    />
                  </Setting>
                </div>
              </div>
              <div className="settings-group">
                <h4>导出默认值</h4>
                <div className="settings-group-body">
                  <Setting name="图片格式">
                    <select
                      value={preferences.export.format}
                      onChange={(event) =>
                        updateExport({ format: event.target.value === 'svg' ? 'svg' : 'png' })
                      }
                    >
                      <option value="png">PNG 图片</option>
                      <option value="svg">SVG 矢量图</option>
                    </select>
                  </Setting>
                  <Setting name="PNG 清晰度">
                    <select
                      value={preferences.export.scale}
                      onChange={(event) =>
                        updateExport({ scale: Number(event.target.value) as ExportPreferences['scale'] })
                      }
                    >
                      <option value={1}>1 倍</option>
                      <option value={2}>2 倍</option>
                      <option value={3}>3 倍</option>
                    </select>
                  </Setting>
                  <Setting name="透明背景">
                    <input
                      className="settings-switch"
                      type="checkbox"
                      role="switch"
                      checked={preferences.export.transparent}
                      onChange={(event) => updateExport({ transparent: event.target.checked })}
                    />
                  </Setting>
                </div>
              </div>
            </section>
          )}
          {page === 'about' && (
            <section className="settings-page settings-about">
              <h3>关于</h3>
              <div className="settings-about-identity">
                <span className="settings-brand-mark">
                  <Workflow size={27} aria-hidden="true" />
                </span>
                <div className="settings-product">
                  <strong>AIdraw Studio</strong>
                  <span>版本 {displayVersion}</span>
                </div>
                <a
                  className="settings-repo"
                  href="https://github.com/csm5143/aidraw-uml"
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="GitHub 项目仓库（在新标签页打开）"
                >
                  <Github size={16} aria-hidden="true" />
                  GitHub
                  <ArrowUpRight size={13} aria-hidden="true" />
                </a>
              </div>
              <a
                className="settings-local-data settings-mcp-link"
                href="https://github.com/csm5143/aidraw-uml#%E6%9C%AC%E5%9C%B0-mcp"
                target="_blank"
                rel="noopener noreferrer"
              >
                <Terminal size={19} aria-hidden="true" />
                <div>
                  <h4>本地 MCP</h4>
                  <p className="settings-hint">查看接入说明，让 AI 客户端在 AIdraw 里创建和编辑图纸。</p>
                </div>
                <ArrowUpRight size={16} aria-hidden="true" />
              </a>
              <div className="settings-local-data">
                <Database size={19} aria-hidden="true" />
                <div>
                  <h4>本机数据</h4>
                  <p className="settings-hint">
                    图纸和 AI 对话保存在当前浏览器。换设备、浏览器或访问地址前，可在「图纸库」备份图纸。
                  </p>
                </div>
              </div>
              <details className="settings-shortcuts">
                <summary>
                  <Keyboard size={18} aria-hidden="true" />
                  键盘快捷键
                  <ChevronDown size={15} aria-hidden="true" />
                </summary>
                <dl>
                  <div>
                    <dt>保存到图纸库</dt>
                    <dd>
                      <kbd>Ctrl / ⌘ + S</kbd>
                    </dd>
                  </div>
                  <div>
                    <dt>撤销</dt>
                    <dd>
                      <kbd>Ctrl / ⌘ + Z</kbd>
                    </dd>
                  </div>
                  <div>
                    <dt>复制 / 粘贴图形</dt>
                    <dd>
                      <kbd>Ctrl / ⌘ + C / V</kbd>
                    </dd>
                  </div>
                  <div>
                    <dt>删除选中项</dt>
                    <dd>
                      <kbd>Delete</kbd>
                    </dd>
                  </div>
                  <div>
                    <dt>移动选中项</dt>
                    <dd>方向键</dd>
                  </div>
                </dl>
              </details>
            </section>
          )}
          {storageError && (page === 'drawing' || page === 'general') && (
            <p className="settings-feedback is-error" role="alert">
              无法写入浏览器存储，此次改动只在当前页面生效。
            </p>
          )}
        </div>
      </div>
    </dialog>
  )
}
