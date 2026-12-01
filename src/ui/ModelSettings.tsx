import { useEffect, useRef, useState } from 'react'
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
const emptyFields: Fields = { baseUrl: '', model: '', apiKey: '' }

async function requestSettings(input: object, signal: AbortSignal) {
  const response = await fetch(MODEL_SETTINGS_PATH, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
    signal,
  }).catch(() => {
    throw Error('无法连接 AIdraw 本机服务，请检查服务是否在运行。')
  })
  const result = await response.json().catch(() => null)
  if (!response.ok || !result)
    throw Error(
      typeof result?.error === 'string' ? result.error : '设置接口不可用，请通过 AIdraw 本机服务打开。',
    )
  return result
}

export function ModelSettings() {
  const [status, setStatus] = useState<ModelStatus>()
  const [fields, setFields] = useState(emptyFields)
  const [busy, setBusy] = useState<Action | undefined>('read')
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean }>()
  const request = useRef<AbortController | null>(null)
  const fill = (value: ModelStatus) => {
    setStatus(value)
    setFields({ baseUrl: value.baseUrl, model: value.model, apiKey: '' })
  }
  const run = async (action: Action) => {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setBusy(action)
    setFeedback(undefined)
    try {
      const value = await requestSettings(
        action === 'save' || action === 'test' ? { action, ...fields } : { action },
        controller.signal,
      )
      if (controller.signal.aborted) return
      if (action !== 'test') fill(value)
      if (action === 'test') setFeedback({ text: '连接成功。保存后才会启用这份配置。' })
      if (action === 'save') setFeedback({ text: '已保存。下一次 AI 请求将使用此配置。' })
      if (action === 'reset') setFeedback({ text: '已移除界面保存的配置。' })
    } catch (error) {
      if (!controller.signal.aborted)
        setFeedback({ text: error instanceof Error ? error.message : '无法连接本机服务。', error: true })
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
    setFeedback(undefined)
  }
  const ready =
    !!fields.baseUrl.trim() && !!fields.model.trim() && (!!fields.apiKey.trim() || !!status?.hasKey)
  return (
    <>
      <div className="settings-model-status">
        <strong>{status?.configured ? status.model : '尚未配置模型'}</strong>
        <span>
          {busy === 'read'
            ? '正在读取…'
            : status?.source === 'env'
              ? '来自 .env.local'
              : status?.source === 'settings'
                ? '已保存在本机服务'
                : '配置后即可使用 AI 画图'}
        </span>
      </div>
      {status?.warning && <p className="settings-hint">{status.warning}</p>}
      <form
        className="settings-model-form"
        aria-busy={!!busy}
        onSubmit={(event) => {
          event.preventDefault()
          if (ready && !busy) void run('save')
        }}
      >
        <label>
          API 地址
          <input
            value={fields.baseUrl}
            onChange={(e) => change('baseUrl', e.target.value)}
            placeholder="https://api.example.com/v1"
            maxLength={2048}
            disabled={!!busy}
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <label>
          模型 ID
          <input
            value={fields.model}
            onChange={(e) => change('model', e.target.value)}
            placeholder="填写服务商提供的模型 ID"
            maxLength={200}
            disabled={!!busy}
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <label>
          API Key
          <input
            type="password"
            value={fields.apiKey}
            onChange={(e) => change('apiKey', e.target.value)}
            placeholder={status?.hasKey ? '同一 API 地址下，留空沿用现有密钥' : '填写你的 API Key'}
            maxLength={8192}
            disabled={!!busy}
            autoComplete="new-password"
          />
        </label>
        <p className="settings-hint">
          支持兼容 Chat Completions 的接口。测试只发送一条简短消息，可能消耗少量额度。
        </p>
        <div className="settings-model-actions">
          {status?.source === 'settings' && (
            <button className="button" type="button" disabled={!!busy} onClick={() => void run('reset')}>
              移除本机配置
            </button>
          )}
          <button
            className="button"
            type="button"
            disabled={!ready || !!busy}
            onClick={() => void run('test')}
          >
            {busy === 'test' ? '测试中…' : '测试连接'}
          </button>
          <button className="button settings-primary" type="submit" disabled={!ready || !!busy}>
            {busy === 'save' ? '保存中…' : '保存配置'}
          </button>
        </div>
        {feedback && (
          <p
            className={feedback.error ? 'settings-feedback is-error' : 'settings-feedback'}
            role={feedback.error ? 'alert' : 'status'}
          >
            {feedback.text}
          </p>
        )}
      </form>
      <p className="settings-hint">
        密钥保存在本机服务。使用 AI 时，相关消息和附件内容可能发给所选模型服务商。
      </p>
    </>
  )
}
