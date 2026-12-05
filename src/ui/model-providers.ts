import { modelBaseUrl } from '../persistence/model-address'

type ModelPreset = { label: string; id: string }
type Provider = {
  id: string
  name: string
  subtitle: string
  icon: string
  baseUrl: string
  keyUrl: string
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
    models: [
      { label: 'DeepSeek Flash', id: 'deepseek-flash' },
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
    models: [
      { label: 'GPT-5.4 mini', id: 'gpt-5.4-mini' },
      { label: 'GPT-5.4', id: 'gpt-5.4' },
    ],
  },
  {
    id: 'qwen',
    name: '通义千问',
    subtitle: '阿里云百炼',
    icon: 'qwen-color.svg',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    keyUrl: 'https://bailian.console.aliyun.com/?tab=model#/api-key',
    models: [
      { label: '千问 Plus', id: 'qwen-plus' },
      { label: '千问 Flash', id: 'qwen-flash' },
    ],
  },
  {
    id: 'kimi',
    name: 'Kimi',
    subtitle: '月之暗面',
    icon: 'kimi-color.svg',
    baseUrl: 'https://api.moonshot.cn/v1',
    keyUrl: 'https://platform.moonshot.cn/console/api-keys',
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
    models: [
      { label: 'Gemini 3.8 Flash', id: 'gemini-3.8-flash' },
      { label: 'Gemini 3.5 Flash-Lite', id: 'gemini-3.5-flash-lite' },
    ],
  },
]

export function providerForAddress(address: string) {
  const url = modelBaseUrl(address)
  return modelProviders.find(
    (provider) =>
      provider.baseUrl === url || (provider.id === 'deepseek' && url === provider.baseUrl + '/v1'),
  )
}
