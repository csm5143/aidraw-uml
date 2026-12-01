import { randomUUID } from 'node:crypto'
import { readFile, rename, rm, writeFile } from 'node:fs/promises'
import { z } from 'zod'

export class ModelSettingsError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

const fields = {
  baseUrl: z.string().trim().min(1).max(2048),
  model: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^[^\x00-\x1f\x7f]+$/),
  apiKey: z
    .string()
    .trim()
    .max(8192)
    .regex(/^[\x21-\x7e]*$/),
}
const modelConfig = z.object(fields).strict()
type ModelConfig = z.infer<typeof modelConfig>
export type AiConfig = Partial<ModelConfig>

const settingsRequest = z.discriminatedUnion('action', [
  z.object({ action: z.literal('read') }).strict(),
  z.object({ action: z.literal('reset') }).strict(),
  z.object({ action: z.literal('save'), ...fields }).strict(),
  z.object({ action: z.literal('test'), ...fields }).strict(),
])

function canonicalBase(value: string) {
  try {
    const url = new URL(value.trim())
    if (
      (url.protocol !== 'https:' &&
        !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) ||
      url.search ||
      url.hash ||
      url.username ||
      url.password
    )
      throw Error()
    url.pathname = url.pathname.replace(/\/+$/, '').replace(/\/chat\/completions$/, '') || '/'
    return url
  } catch {
    throw new ModelSettingsError(
      400,
      'API 地址须使用 HTTPS；本机模型可以使用 HTTP。地址不能带账号、参数或片段。',
    )
  }
}

export function modelEndpoint(config: AiConfig) {
  if (!config.baseUrl?.trim() || !config.model?.trim() || !config.apiKey?.trim())
    throw new ModelSettingsError(503, 'AI API 尚未配置，请在设置的「模型」中填写。')
  try {
    const url = canonicalBase(config.baseUrl)
    url.pathname = url.pathname.replace(/\/+$/, '') + '/chat/completions'
    return url
  } catch {
    throw new ModelSettingsError(503, 'AI API 地址无效，请检查「模型」设置或 .env.local。')
  }
}

type Probe = (config: ModelConfig, signal: AbortSignal) => Promise<void>

export function createModelSettings(file: string, env: AiConfig, probe: Probe) {
  const load = async () => {
    try {
      const config = modelConfig.parse(JSON.parse(await readFile(file, 'utf8')))
      modelEndpoint(config)
      return { config, source: 'settings' as const }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        return {
          config: env,
          source: 'env' as const,
          warning: '本机设置文件读取失败，已回退到环境配置。可重新保存。',
        }
      return { config: env, source: 'env' as const }
    }
  }
  const describe = ({ config, source, warning }: Awaited<ReturnType<typeof load>>) => {
    let configured = false
    let baseUrl = ''
    if (config.baseUrl) {
      try {
        baseUrl = canonicalBase(config.baseUrl).href.replace(/\/$/, '')
      } catch {
        warning ??= '已有 API 地址格式不受支持，请重新填写。'
      }
    }
    try {
      modelEndpoint(config)
      configured = true
    } catch {
      /* Show incomplete configuration without exposing the key. */
    }
    return {
      source: configured || config.baseUrl || config.model || config.apiKey ? source : 'none',
      configured,
      baseUrl,
      model: config.model ?? '',
      hasKey: !!config.apiKey?.trim(),
      warning,
    }
  }
  return {
    current: async () => (await load()).config,
    async handle(input: unknown, signal: AbortSignal) {
      const parsed = settingsRequest.safeParse(input)
      if (!parsed.success) throw new ModelSettingsError(400, '请检查 API 地址、模型 ID 和 API Key 的格式。')
      const request = parsed.data
      const status = await load()
      if (request.action === 'read') return describe(status)
      if (request.action === 'reset') {
        await rm(file, { force: true })
        return describe(await load())
      }
      const baseUrl = canonicalBase(request.baseUrl).href.replace(/\/$/, '')
      let apiKey = request.apiKey
      if (!apiKey && status.config.apiKey && status.config.baseUrl) {
        try {
          if (canonicalBase(status.config.baseUrl).href === canonicalBase(baseUrl).href)
            apiKey = status.config.apiKey.trim()
        } catch {
          /* An invalid previous address cannot reuse a key. */
        }
      }
      if (!apiKey) throw new ModelSettingsError(400, '请填写这个 API 地址对应的密钥。')
      const config = { baseUrl, model: request.model, apiKey }
      if (request.action === 'test') {
        await probe(config, signal)
        return { connected: true }
      }
      const temporary = file + '.' + randomUUID() + '.local'
      try {
        await writeFile(temporary, JSON.stringify(config) + '\n', { mode: 0o600, flag: 'wx' })
        await rename(temporary, file)
      } finally {
        await rm(temporary, { force: true }).catch(() => undefined)
      }
      return describe({ config, source: 'settings' })
    },
  }
}
