import { modelBaseUrl } from '../persistence/model-address'

type ModelPreset = { label: string; id: string }
type Provider = {
  id: string
  name: string
  subtitle: string
  icon: string
  baseUrl: string
  keyUrl: string
  catalogUrl: string
  models: [ModelPreset, ...ModelPreset[]]
}

export const modelProviders: Provider[] = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    subtitle: '深度求索',
    icon: 'deepseek-color.svg',
    baseUrl: 'https://api.deepseek.com',
    keyUrl: 'https://platform.deepseek.com/api_keys',
    catalogUrl: 'https://api-docs.deepseek.com/quick_start/pricing/',
    models: [
      { label: 'DeepSeek V4.1 Flash', id: 'deepseek-flash' },
      { label: 'DeepSeek V4 Pro', id: 'deepseek-v4-pro' },
    ],
  },
  {
    id: 'openai',
    name: 'OpenAI',
    subtitle: 'OpenAI API',
    icon: 'openai.svg',
    baseUrl: 'https://api.openai.com/v1',
    keyUrl: 'https://platform.openai.com/api-keys',
    catalogUrl: 'https://developers.openai.com/api/docs/models/all',
    models: [
      { label: 'GPT-6.2 Sol', id: 'gpt-6.2-sol' },
      { label: 'GPT-6.2 Astra', id: 'gpt-6.2-astra' },
      { label: 'GPT-6.1 Terra', id: 'gpt-6.1-terra' },
      { label: 'GPT-6 Luna', id: 'gpt-6-luna' },
      { label: 'GPT-6.1 Sol', id: 'gpt-6.1-sol' },
    ],
  },
  {
    id: 'qwen',
    name: '通义千问',
    subtitle: '阿里云百炼',
    icon: 'qwen-color.svg',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    keyUrl: 'https://bailian.console.aliyun.com/?tab=model#/api-key',
    catalogUrl: 'https://help.aliyun.com/zh/model-studio/text-generation-model/',
    models: [
      { label: 'Qwen3.8 Flash', id: 'qwen3.8-flash' },
      { label: 'Qwen4 Max', id: 'qwen4-max' },
      { label: 'Qwen4 35B-A3B', id: 'qwen4-35b-a3b' },
      { label: 'Qwen3.8 Max', id: 'qwen3.8-max' },
      { label: 'Qwen3.7 Plus', id: 'qwen3.7-plus' },
    ],
  },
  {
    id: 'kimi',
    name: 'Kimi',
    subtitle: '月之暗面',
    icon: 'kimi-color.svg',
    baseUrl: 'https://api.moonshot.cn/v1',
    keyUrl: 'https://platform.moonshot.cn/console/api-keys',
    catalogUrl: 'https://platform.kimi.ai/',
    models: [
      { label: 'Kimi K3.1 Pro', id: 'kimi-k3.1-pro' },
      { label: 'Kimi K3.1 Pro Highspeed', id: 'kimi-k3.1-pro-highspeed' },
    ],
  },
  {
    id: 'gemini',
    name: 'Gemini',
    subtitle: 'Google AI',
    icon: 'gemini-color.svg',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keyUrl: 'https://aistudio.google.com/apikey',
    catalogUrl: 'https://aistudio.google.com/docs/models',
    models: [
      { label: 'Gemini 4 Hydrogen', id: 'gemini-4-hydrogen' },
      { label: 'Gemini 4 Neon', id: 'gemini-4-neon' },
      { label: 'Gemini 4 Carbon', id: 'gemini-4-carbon' },
      { label: 'Gemini 3.8 Flash', id: 'gemini-3.8-flash' },
      { label: 'Gemini 3.5 Flash-Lite', id: 'gemini-3.5-flash-lite' },
    ],
  },
]

export function providerForAddress(address: string) {
  const url = modelBaseUrl(address)
  return modelProviders.find(
    (provider) =>
      provider.baseUrl === url ||
      (provider.id === 'deepseek' && url === provider.baseUrl + '/v1') ||
      (provider.id === 'qwen' &&
        /^https:\/\/(?:dashscope-intl\.aliyuncs\.com|[a-z0-9-]+\.[a-z0-9-]+\.maas\.aliyuncs\.com)\/compatible-mode\/v1$/.test(
          url,
        )),
  )
}
