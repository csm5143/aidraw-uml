import {
  ArrowUpRight,
  Cable,
  Check,
  ChevronDown,
  CircleAlert,
  Eye,
  EyeOff,
  LoaderCircle,
  LockKeyhole,
  Plug,
  Settings2,
} from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { modelBaseUrl } from '../persistence/model-address'
import { MODEL_SETTINGS_PATH } from '../persistence/preferences'
import { modelProviders, providerForAddress } from './model-providers'
import { useSuccessFeedback } from './change-feedback'

type ModelStatus = {
  source: 'settings' | 'env' | 'none'
  configured: boolean
  baseUrl: string
  model: string
  hasKey: boolean
  warning?: string
}
type Fields = { baseUrl: string; model: string; apiKey: string }
type Action = 'read' | 'testAndSave' | 'save' | 'reset'
type Feedback = { text: string; error?: boolean; retryRead?: boolean }

const defaultProvider = modelProviders[0]
const newFields = { baseUrl: defaultProvider.baseUrl, model: defaultProvider.models[0].id, apiKey: '' }
const manualModelOption = ''
const pendingTitles: Record<Action, string> = {
  read: '正在读取配置',
  testAndSave: '正在测试连接…',
  save: '正在保存…',
  reset: '正在移除配置…',
}

async function requestSettings(input: object, signal: AbortSignal): Promise<ModelStatus> {
  const response = await fetch(MODEL_SETTINGS_PATH, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input),
    signal,
  }).catch(() => {
    throw Error('无法连接 AIdraw 本机服务，请确认服务已启动。')
  })
  const result = await response.json().catch(() => null)
  if (!result) throw Error('请从 AIdraw 本机服务打开页面，然后重试。')
  if (!response.ok) throw Error(typeof result.error === 'string' ? result.error : '设置接口不可用，请重试。')
  return result
}

export function ModelSettings() {
  const [status, setStatus] = useState<ModelStatus>()
  const [providerId, setProviderId] = useState(defaultProvider.id)
  const [fields, setFields] = useState<Fields>(newFields)
  const [enterModelId, setEnterModelId] = useState(false)
  const [keyVisible, setKeyVisible] = useState(false)
  const [busy, setBusy] = useState<Action | undefined>('read')
  const [feedback, setFeedback] = useState<Feedback>()
  const feedbackRef = useSuccessFeedback<HTMLDivElement>(busy ? undefined : feedback)
  const request = useRef<AbortController | null>(null)
  const customDraft = useRef({ baseUrl: '', model: '' })
  const id = useId()
  const provider = modelProviders.find((item) => item.id === providerId)
  const baseUrl = modelBaseUrl(fields.baseUrl)
  const reuseKey = !!baseUrl && !!status?.hasKey && baseUrl === status.baseUrl
  const ready = !!baseUrl && !!fields.model.trim() && (!!fields.apiKey.trim() || reuseKey)

  const fill = (value: ModelStatus) => {
    setStatus(value)
    const preset = providerForAddress(value.baseUrl)
    const fresh = value.source === 'none'
    setEnterModelId(!!preset && !!value.model && !preset.models.some(({ id }) => id === value.model))
    setProviderId(fresh ? defaultProvider.id : (preset?.id ?? 'custom'))
    setFields(
      fresh
        ? newFields
        : { baseUrl: value.baseUrl, model: value.model || preset?.models[0].id || '', apiKey: '' },
    )
    if (!preset && !fresh) customDraft.current = { baseUrl: value.baseUrl, model: value.model }
  }

  const run = async (action: Action) => {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setBusy(action)
    setFeedback(undefined)
    setKeyVisible(false)
    try {
      const value = await requestSettings(
        action === 'save' || action === 'testAndSave' ? { action, ...fields } : { action },
        controller.signal,
      )
      if (controller.signal.aborted) return
      if (action === 'read' || action === 'reset') fill(value)
      else {
        setStatus(value)
        setFields({ baseUrl: value.baseUrl, model: value.model, apiKey: '' })
      }
      if (action === 'testAndSave') setFeedback({ text: '连接成功，配置已保存' })
      if (action === 'save') setFeedback({ text: '配置已保存，尚未测试' })
      if (action === 'reset')
        setFeedback({ text: value.configured ? '已移除本机配置，当前使用环境配置' : '已移除本机配置' })
    } catch (error) {
      if (!controller.signal.aborted)
        setFeedback({
          text: error instanceof Error ? error.message : '请稍后重试。',
          error: true,
          retryRead: action === 'read',
        })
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

  const selectProvider = (nextId: string) => {
    if (nextId === providerId) return
    if (!provider) customDraft.current = { baseUrl: fields.baseUrl, model: fields.model }
    const next = modelProviders.find((item) => item.id === nextId)
    const saved = status && next && providerForAddress(status.baseUrl)?.id === nextId
    const nextFields = next
      ? {
          baseUrl: saved ? status.baseUrl : next.baseUrl,
          model: saved && status.model ? status.model : next.models[0].id,
        }
      : customDraft.current
    setFields({
      ...nextFields,
      apiKey: baseUrl && modelBaseUrl(nextFields.baseUrl) === baseUrl ? fields.apiKey : '',
    })
    setProviderId(nextId)
    setEnterModelId(!!next && !next.models.some(({ id }) => id === nextFields.model))
    setKeyVisible(false)
    setFeedback(undefined)
  }

  const change = (key: keyof Fields, value: string) => {
    const addressChanged = key === 'baseUrl' && !!baseUrl && modelBaseUrl(value) !== baseUrl
    setFields((old) => ({ ...old, ...(addressChanged && { apiKey: '' }), [key]: value }))
    if (addressChanged) setKeyVisible(false)
    setFeedback(undefined)
  }

  const notice = busy
    ? pendingTitles[busy]
    : (feedback?.text ??
      (status?.configured && reuseKey && fields.model === status.model && !fields.apiKey
        ? status.source === 'env'
          ? '使用环境配置'
          : '已使用本机配置'
        : '待测试'))

  return (
    <section className="settings-model" aria-labelledby={id + '-title'}>
      <form
        className="settings-model-form"
        aria-busy={!!busy}
        onSubmit={(event) => {
          event.preventDefault()
          if (ready && !busy) void run('testAndSave')
        }}
      >
        <div className="settings-model-body">
          <header className="settings-model-heading">
            <h3 id={id + '-title'}>模型连接</h3>
            <p>选择服务商，配置 AI 画图使用的模型。</p>
          </header>
          <fieldset className="settings-providers" disabled={!!busy}>
            <legend>模型服务商</legend>
            <div className="settings-provider-grid">
              {[
                ...modelProviders,
                { id: 'custom', name: '自定义接口', subtitle: 'OpenAI 兼容', icon: '' },
              ].map((item) => (
                <label key={item.id} className="settings-provider">
                  <input
                    type="radio"
                    name={id + '-provider'}
                    value={item.id}
                    checked={providerId === item.id}
                    onChange={() => selectProvider(item.id)}
                  />
                  {item.icon ? (
                    <img
                      className={'provider-logo logo-' + item.id}
                      src={import.meta.env.BASE_URL + 'model-providers/' + item.icon}
                      alt=""
                    />
                  ) : (
                    <Cable className="provider-logo" aria-hidden="true" />
                  )}
                  <span className="settings-provider-copy">
                    <strong>{item.name}</strong>
                    <small>{item.subtitle}</small>
                  </span>
                  {providerId === item.id && (
                    <Check className="settings-provider-check" size={15} aria-hidden="true" />
                  )}
                </label>
              ))}
            </div>
          </fieldset>

          {!provider && (
            <div className="settings-model-fields">
              <div className="settings-model-field">
                <label htmlFor={id + '-address'}>API 地址</label>
                <input
                  id={id + '-address'}
                  name="baseUrl"
                  value={fields.baseUrl}
                  onChange={(e) => change('baseUrl', e.target.value)}
                  placeholder="https://api.example.com/v1"
                  maxLength={2048}
                  disabled={!!busy}
                  inputMode="url"
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={!!fields.baseUrl.trim() && !baseUrl}
                  aria-describedby={id + '-address-hint'}
                />
                <small className="settings-field-hint" id={id + '-address-hint'}>
                  {fields.baseUrl.trim() && !baseUrl
                    ? '请输入 HTTPS 基础地址，去掉账号、参数和片段。本机地址也可使用 HTTP。'
                    : '使用兼容 Chat Completions 的基础地址。'}
                </small>
              </div>
              <div className="settings-model-field">
                <label htmlFor={id + '-model'}>模型 ID</label>
                <input
                  id={id + '-model'}
                  name="model"
                  value={fields.model}
                  onChange={(e) => change('model', e.target.value)}
                  placeholder="服务商提供的模型 ID"
                  maxLength={200}
                  disabled={!!busy}
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>
            </div>
          )}

          <div className="settings-model-field">
            <div className="settings-key-label">
              <label htmlFor={id + '-key'}>API 密钥</label>
              {provider && (
                <a href={provider.keyUrl} target="_blank" rel="noreferrer">
                  获取密钥 <ArrowUpRight size={13} aria-hidden="true" />
                </a>
              )}
            </div>
            <div className="settings-key-input">
              <input
                id={id + '-key'}
                name="apiKey"
                type={keyVisible ? 'text' : 'password'}
                value={fields.apiKey}
                onChange={(e) => change('apiKey', e.target.value)}
                placeholder={reuseKey ? '已配置密钥，留空沿用' : '粘贴 API 密钥'}
                maxLength={8192}
                disabled={!!busy}
                autoComplete="new-password"
                spellCheck={false}
                aria-describedby={id + '-key-hint'}
              />
              <button
                className="tool"
                type="button"
                aria-label={keyVisible ? '隐藏密钥' : '显示密钥'}
                disabled={!!busy || !fields.apiKey}
                onClick={() => setKeyVisible((visible) => !visible)}
              >
                {keyVisible ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
            <p className="settings-field-hint" id={id + '-key-hint'}>
              <LockKeyhole size={13} aria-hidden="true" />
              密钥保存在本机，请求将发送至所选服务商。
            </p>
          </div>

          {provider && (
            <div className="settings-model-field">
              <div className="settings-key-label">
                <label htmlFor={id + '-model'}>模型</label>
                <a href={provider.catalogUrl} target="_blank" rel="noreferrer">
                  官方模型目录 <ArrowUpRight size={13} aria-hidden="true" />
                </a>
              </div>
              <select
                id={id + '-model'}
                name={enterModelId ? undefined : 'model'}
                value={enterModelId ? manualModelOption : fields.model}
                disabled={!!busy}
                onChange={(e) => {
                  const model = e.target.value
                  setEnterModelId(model === manualModelOption)
                  if (model !== manualModelOption) change('model', model)
                }}
              >
                {provider.models.map((model) => (
                  <option key={model.id} value={model.id}>
                    {model.label}　·　{model.id}
                    {model === provider.models[0] ? '（默认）' : ''}
                  </option>
                ))}
                <option value={manualModelOption}>手动输入模型 ID</option>
              </select>
              {enterModelId && (
                <input
                  aria-label="模型 ID"
                  name="model"
                  value={fields.model}
                  onChange={(e) => change('model', e.target.value)}
                  placeholder="填写官方目录中的模型 ID"
                  maxLength={200}
                  disabled={!!busy}
                  autoComplete="off"
                  spellCheck={false}
                />
              )}
            </div>
          )}

          {(provider || status?.source === 'settings') && (
            <details key={providerId} className="settings-advanced">
              <summary>
                <Settings2 size={15} aria-hidden="true" />
                高级设置 <span>{provider && baseUrl ? new URL(baseUrl).host : ''}</span>
                <ChevronDown size={14} aria-hidden="true" />
              </summary>
              {provider && (
                <div className="settings-endpoint">
                  <code>{fields.baseUrl}</code>
                  <button
                    className="button quiet"
                    type="button"
                    disabled={!!busy}
                    onClick={() => {
                      customDraft.current = { baseUrl: fields.baseUrl, model: fields.model }
                      selectProvider('custom')
                    }}
                  >
                    自定义此接口
                  </button>
                </div>
              )}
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
            </details>
          )}
          {status?.warning && (
            <p className="settings-model-warning" role="status">
              {status.warning}
            </p>
          )}
        </div>

        <footer className="settings-model-actions">
          <div
            className={'settings-connection' + (feedback?.error ? ' is-error' : '')}
            ref={feedbackRef}
            role={feedback?.error ? 'alert' : 'status'}
          >
            {busy ? (
              <LoaderCircle size={14} className="settings-spinner" />
            ) : feedback?.error ? (
              <CircleAlert size={15} />
            ) : feedback ? (
              <Check size={15} />
            ) : (
              <i aria-hidden="true" />
            )}
            <span>{notice}</span>
            {feedback?.retryRead && (
              <button className="button quiet" type="button" onClick={() => void run('read')}>
                重新读取
              </button>
            )}
          </div>
          <button
            className="button"
            type="button"
            disabled={!ready || !!busy}
            onClick={() => void run('save')}
          >
            仅保存
          </button>
          <button
            className="button settings-primary"
            type="submit"
            disabled={!ready || !!busy}
            title="发送一条简短消息测试连接，成功后保存"
          >
            <Plug size={16} aria-hidden="true" />
            {busy === 'testAndSave' ? '测试中…' : '测试并保存'}
          </button>
        </footer>
      </form>
    </section>
  )
}
