import { expect, it, vi } from 'vitest'
import { testModel } from '../../server/diagram-ai'
import { modelProviders, providerForAddress } from '../ui/model-providers'

const signal = new AbortController().signal
const completion = (content: string | null) => Response.json({ choices: [{ message: { content } }] })

it('tests GPT-6.2 with its completion token limit and supported reasoning effort in one request', async () => {
  const call = vi.fn<typeof fetch>().mockResolvedValue(completion('OK'))
  await testModel(
    { baseUrl: 'https://api.openai.com/v1', model: 'gpt-6.2-sol', apiKey: 'test' },
    signal,
    call,
  )
  expect(call).toHaveBeenCalledTimes(1)
  expect(JSON.parse(String(call.mock.calls[0][1]?.body))).toMatchObject({
    model: 'gpt-6.2-sol',
    max_completion_tokens: 1024,
    reasoning_effort: 'low',
  })
  expect(JSON.parse(String(call.mock.calls[0][1]?.body))).not.toHaveProperty('max_tokens')
})

it('uses the recognized model service without applying provider controls to custom endpoints', async () => {
  const baseUrl = 'https://ws-123.cn-beijing.maas.aliyuncs.com/compatible-mode/v1'
  expect(providerForAddress(baseUrl + '/chat/completions')).toBe(
    modelProviders.find(({ id }) => id === 'qwen'),
  )
  expect(providerForAddress('https://not.maas.aliyuncs.com.example.com/compatible-mode/v1')).toBeUndefined()
  const call = vi.fn<typeof fetch>().mockImplementation(async () => completion('OK'))
  await testModel({ baseUrl, model: 'qwen4-max', apiKey: 'test' }, signal, call)
  await testModel({ baseUrl: 'http://localhost:4000/v1', model: 'gpt-6.2-sol', apiKey: 'test' }, signal, call)
  expect(JSON.parse(String(call.mock.calls[0][1]?.body))).toMatchObject({ enable_thinking: false })
  const customBody = JSON.parse(String(call.mock.calls[1][1]?.body))
  expect(customBody).not.toHaveProperty('reasoning_effort')
  expect(customBody).not.toHaveProperty('enable_thinking')
})

it('requires an actual text response before reporting a successful connection', async () => {
  const call = vi.fn<typeof fetch>().mockResolvedValue(completion(null))
  await expect(
    testModel(
      {
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
        model: 'gemini-4-hydrogen',
        apiKey: 'test',
      },
      signal,
      call,
    ),
  ).rejects.toThrow('没有返回文本')
  expect(JSON.parse(String(call.mock.calls[0][1]?.body))).toMatchObject({ reasoning_effort: 'low' })
})
