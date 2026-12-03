import { Check, CircleAlert, Eye, EyeOff, LoaderCircle, LockKeyhole, Plug, RefreshCw } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { MODEL_SETTINGS_PATH } from '../persistence/preferences'

type ModelStatus = {
  source: 'settings' | 'env' | 'none'
  configured: boolean
  baseUrl: string
  model: string
  hasKey: boolean
  warning?: string
}
type Fields = { baseUrl: string; model: string; apiKey: string }
type Action = 'read' | 'test' | 'save' | 'reset'
type Feedback = { title: string; detail: string; error?: boolean; retryRead?: boolean }
const emptyFields: Fields = { baseUrl: '', model: '', apiKey: '' }
const pendingTitles: Record<Action, string> = {
  read: '正在读取配置',
  test: '正在测试连接',
  save: '正在保存配置',
  reset: '正在移除配置',
}
const failureTitles: Record<Action, string> = {
  read: '读取配置失败',
  test: '模型连接测试失败',
  save: '保存配置失败',
  reset: '移除配置失败',
}

class LocalSettingsUnavailable extends Error {}

async function requestSettings(input: object, signal: AbortSignal) {
  const response = await fetch(MODEL_SETTINGS_PATH, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
    signal,
  }).catch(() => {
    throw new LocalSettingsUnavailable('确认 AIdraw 本机服务已启动，然后重试。')
  })
  const result = await response.json().catch(() => null)
  if (!result) throw new LocalSettingsUnavailable('请从 AIdraw 本机服务打开页面，然后重试。')
  if (!response.ok)
    throw Error(
      typeof result?.error === 'string' ? result.error : '设置接口不可用，请通过 AIdraw 本机服务打开。',
    )
  return result
}

export function ModelSettings() {
  const [status, setStatus] = useState<ModelStatus>()
  const [fields, setFields] = useState(emptyFields)
  const [keyVisible, setKeyVisible] = useState(false)
  const [busy, setBusy] = useState<Action | undefined>('read')
  const [feedback, setFeedback] = useState<Feedback>()
  const request = useRef<AbortController | null>(null)
  const id = useId()
  const fill = (value: ModelStatus) => {
    setStatus(value)
    setFields({ baseUrl: value.baseUrl, model: value.model, apiKey: '' })
  }
  const run = async (action: Action, keepDraft = false) => {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setBusy(action)
    setFeedback(undefined)
    setKeyVisible(false)
    try {
      const value = await requestSettings(
        action === 'save' || action === 'test' ? { action, ...fields } : { action },
        controller.signal,
      )
      if (controller.signal.aborted) return
      if (action === 'read' && keepDraft && Object.values(fields).some(Boolean)) setStatus(value)
      else if (action !== 'test') fill(value)
      if (action === 'test') setFeedback({ title: '模型连接成功', detail: '点击保存配置即可启用。' })
      if (action === 'save') setFeedback({ title: '配置已保存', detail: '下一次 AI 请求将使用此配置。' })
      if (action === 'reset')
        setFeedback({
          title: '已移除本机配置',
          detail: value.configured ? '当前使用环境配置。' : '填写模型信息后可重新启用 AI 绘图。',
        })
    } catch (error) {
      if (!controller.signal.aborted) {
        const local = error instanceof LocalSettingsUnavailable
        setFeedback({
          title: local ? '无法连接 AIdraw 本机服务' : failureTitles[action],
          detail: error instanceof Error ? error.message : '请稍后重试。',
          error: true,
          retryRead: local && action === 'read',
        })
      }
    } finally {
      if (request.current === controller) {
        request.current = null
        setBusy(undefined)
      }
    }
  }
  useEffect(() => {
    void run('read')
    return () => {
      request.current?.abort()
      request.current = null
    }
  }, [])
  const change = (key: keyof Fields, value: string) => {
    setFields((old) => ({ ...old, [key]: value }))
    setFeedback((notice) => (notice?.retryRead ? notice : undefined))
    if (key === 'apiKey' && !value) setKeyVisible(false)
  }
  const ready =
    !!fields.baseUrl.trim() && !!fields.model.trim() && (!!fields.apiKey.trim() || !!status?.hasKey)
  const notice = busy
    ? { title: pendingTitles[busy], detail: '' }
    : (feedback ?? { title: '尚未测试连接', detail: '测试会发送一条简短消息，可能消耗少量额度。' })
  const StatusIcon = busy ? LoaderCircle : feedback?.error ? CircleAlert : feedback ? Check : Plug
  return (
    <section className="settings-model" aria-labelledby={`${id}-title`}>
      <header className="settings-model-heading">
        <div>
          <h3 id={`${id}-title`}>模型连接</h3>
          <p>配置用于 AI 画图的模型服务。</p>
        </div>
        {status?.configured && (
          <p className="settings-model-source">
            <span>{status.source === 'env' ? '来自环境配置' : '已保存在本机'}</span>
            <strong title={status.model}>{status.model}</strong>
          </p>
        )}
      </header>
      <form
        className="settings-model-form"
        aria-busy={!!busy}
        onSubmit={(event) => {
          event.preventDefault()
          if (ready && !busy) void run('save')
        }}
      >
        <div className="settings-model-fields">
          <div className="settings-model-field">
            <label htmlFor={`${id}-address`}>API 地址</label>
            <input
              id={`${id}-address`}
              name="baseUrl"
              value={fields.baseUrl}
              onChange={(e) => change('baseUrl', e.target.value)}
              placeholder="https://api.example.com/v1"
              maxLength={2048}
              disabled={!!busy}
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              aria-describedby={`${id}-address-hint`}
            />
            <p className="settings-field-hint" id={`${id}-address-hint`}>
              使用兼容 Chat Completions 的 API 基础地址。
            </p>
          </div>
          <div className="settings-model-field">
            <label htmlFor={`${id}-model`}>模型 ID</label>
            <input
              id={`${id}-model`}
              name="model"
              value={fields.model}
              onChange={(e) => change('model', e.target.value)}
              placeholder="填写服务商提供的模型 ID"
              maxLength={200}
              disabled={!!busy}
              autoComplete="off"
              spellCheck={false}
            />
          </div>
          <div className="settings-model-field settings-model-key">
            <label htmlFor={`${id}-key`}>API Key</label>
            <div className="settings-key-input">
              <input
                id={`${id}-key`}
                name="apiKey"
                type={keyVisible ? 'text' : 'password'}
                value={fields.apiKey}
                onChange={(e) => change('apiKey', e.target.value)}
                placeholder={status?.hasKey ? '同一 API 地址下，留空沿用现有密钥' : '填写你的 API Key'}
                maxLength={8192}
                disabled={!!busy}
                autoComplete="new-password"
                spellCheck={false}
                aria-describedby={`${id}-key-hint`}
              />
              <button
                className="tool"
                type="button"
                aria-label={keyVisible ? '隐藏 API Key' : '显示 API Key'}
                disabled={!!busy || !fields.apiKey}
                onClick={() => setKeyVisible((visible) => !visible)}
              >
                {keyVisible ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
              </button>
            </div>
            <p className="settings-field-hint" id={`${id}-key-hint`}>
              <LockKeyhole size={14} aria-hidden="true" /> 密钥保存在本机。AI
              请求可能向模型服务商发送相关消息和附件。
            </p>
          </div>
        </div>
        {status?.warning && (
          <p className="settings-model-warning" role="status">
            {status.warning}
          </p>
        )}
        <div
          className={`settings-connection${feedback?.error ? ' is-error' : ''}`}
          role={feedback?.error ? 'alert' : 'status'}
        >
          <span className="settings-connection-icon">
            <StatusIcon size={18} className={busy ? 'settings-spinner' : undefined} aria-hidden="true" />
          </span>
          <div className="settings-connection-copy">
            <strong>{notice.title}</strong>
            {notice.detail && <p>{notice.detail}</p>}
          </div>
          {feedback?.retryRead && (
            <button className="button quiet" type="button" onClick={() => void run('read', true)}>
              <RefreshCw size={15} aria-hidden="true" /> 重新读取
            </button>
          )}
        </div>
        <div className="settings-model-actions">
          {status?.source === 'settings' && (
            <button
              className="button quiet settings-reset"
              type="button"
              disabled={!!busy}
              onClick={() => void run('reset')}
            >
              移除本机配置
            </button>
          )}
          <button
            className="button"
            type="button"
            disabled={!ready || !!busy}
            onClick={() => void run('test')}
          >
            <Plug size={17} aria-hidden="true" />
            {busy === 'test' ? '测试中…' : '测试连接'}
          </button>
          <button className="button settings-primary" type="submit" disabled={!ready || !!busy}>
            {busy === 'save' ? '保存中…' : '保存配置'}
          </button>
        </div>
      </form>
    </section>
  )
}
