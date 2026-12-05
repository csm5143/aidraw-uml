import { mkdtemp, rm, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { createModelSettings, modelEndpoint } from '../../server/model-settings'
import { shouldSendChat } from './preferences'
import { modelProviders, providerForAddress } from '../ui/model-providers'

it('probes without writing and atomically replaces only the saved model settings', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'aidraw-model-settings-'))
  const file = join(dir, '.env.aidraw-model.local')
  const env = { baseUrl: 'https://env.example.test/v1', model: 'env-model', apiKey: 'env-secret' }
  const probe = vi.fn()
  const settings = createModelSettings(file, env, probe)
  const signal = new AbortController().signal
  const alternative = { baseUrl: 'https://other.example.test/v1/', model: 'new-model', apiKey: 'new-secret' }
  try {
    const previous = await settings.handle({ action: 'read' }, signal)
    expect(previous).toMatchObject({ configured: true, source: 'env', hasKey: true })
    expect(previous).not.toHaveProperty('apiKey')
    probe.mockRejectedValueOnce(Error('provider denied'))
    await expect(settings.handle({ action: 'test', ...alternative }, signal)).rejects.toThrow(
      'provider denied',
    )
    await expect(settings.handle({ action: 'test', ...alternative }, signal)).resolves.toEqual({
      connected: true,
    })
    expect(probe.mock.lastCall?.[0]).toMatchObject({ model: 'new-model', apiKey: 'new-secret' })
    expect(await settings.current()).toEqual(env)
    await expect(settings.handle({ action: 'save', ...alternative, apiKey: '' }, signal)).rejects.toThrow(
      '密钥',
    )
    await expect(
      settings.handle({ action: 'save', ...alternative, baseUrl: 'http://other.example.test' }, signal),
    ).rejects.toThrow('HTTPS')
    const saved = await settings.handle({ action: 'save', ...alternative }, signal)
    expect(saved).toMatchObject({ model: 'new-model', source: 'settings', hasKey: true })
    expect(saved).not.toHaveProperty('apiKey')
    const reopened = createModelSettings(file, env, probe)
    expect(await reopened.current()).toMatchObject({ model: 'new-model', apiKey: 'new-secret' })
    await reopened.handle({ action: 'save', ...alternative, model: 'changed', apiKey: '' }, signal)
    expect(await settings.current()).toMatchObject({ model: 'changed', apiKey: 'new-secret' })
    await reopened.handle({ action: 'reset' }, signal)
    expect(await settings.current()).toEqual(env)
  } finally {
    await rm(file, { force: true })
    await rmdir(dir)
  }
})

it('only persists the exact credentials that passed the combined connection test', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'aidraw-verified-model-'))
  const env = { baseUrl: 'https://saved.example/v1', model: 'previous', apiKey: 'original-key' }
  const next = { baseUrl: 'https://new.example/v1', model: 'next', apiKey: 'new-key' }
  const probe = vi.fn()
  const settings = createModelSettings(join(dir, 'config.local'), env, probe)
  const signal = new AbortController().signal
  try {
    await expect(settings.handle({ action: 'testAndSave', ...next, apiKey: '' }, signal)).rejects.toThrow(
      '密钥',
    )
    expect(probe).not.toHaveBeenCalled()
    probe.mockRejectedValueOnce(Error('invalid key'))
    await expect(settings.handle({ action: 'testAndSave', ...next }, signal)).rejects.toThrow('invalid key')
    expect(await settings.current()).toEqual(env)
    const cancel = new AbortController()
    probe.mockImplementationOnce(() => cancel.abort())
    await expect(settings.handle({ action: 'testAndSave', ...next }, cancel.signal)).rejects.toThrow()
    expect(await settings.current()).toEqual(env)
    const saved = await settings.handle({ action: 'testAndSave', ...next }, signal)
    expect(probe).toHaveBeenLastCalledWith(next, signal)
    expect(saved).not.toHaveProperty('apiKey')
    expect(await settings.current()).toEqual(next)
    await settings.handle(
      { action: 'testAndSave', ...next, baseUrl: next.baseUrl + '/chat/completions', apiKey: '' },
      signal,
    )
    expect(probe).toHaveBeenLastCalledWith(next, signal)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

it('matches known provider endpoints while keeping gateways and custom paths separate', () => {
  for (const provider of modelProviders) {
    const endpoint = modelEndpoint({
      baseUrl: provider.baseUrl,
      model: provider.models[0].id,
      apiKey: 'dummy',
    })
    expect(providerForAddress(endpoint.href)).toBe(provider)
  }
  expect(providerForAddress('https://api.deepseek.com/v1/')?.id).toBe('deepseek')
  expect(providerForAddress('https://api.openai.com.other.test/v1')).toBeUndefined()
  expect(providerForAddress('https://api.openai.com/custom')).toBeUndefined()
})

it('builds a completion endpoint from either the service base or complete endpoint', () => {
  for (const path of ['/v1', '/v1/', '/v1/chat/completions'])
    expect(
      modelEndpoint({ baseUrl: 'http://127.0.0.1:7777' + path, model: 'test', apiKey: 'dummy' }).pathname,
    ).toBe('/v1/chat/completions')
})

it('respects chat shortcut preferences without submitting during Chinese IME composition', () => {
  const enter = {
    key: 'Enter',
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    isComposing: false,
    keyCode: 13,
  }
  expect(shouldSendChat(enter, 'enter')).toBe(true)
  expect(shouldSendChat(enter, 'modifier')).toBe(false)
  expect(shouldSendChat({ ...enter, ctrlKey: true }, 'modifier')).toBe(true)
  expect(shouldSendChat({ ...enter, metaKey: true, shiftKey: true }, 'modifier')).toBe(false)
  expect(shouldSendChat({ ...enter, isComposing: true }, 'enter')).toBe(false)
  expect(shouldSendChat({ ...enter, keyCode: 229 }, 'enter')).toBe(false)
})
