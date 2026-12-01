import { mkdtemp, rm, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { createModelSettings, modelEndpoint } from '../../server/model-settings'
import { shouldSendChat } from './preferences'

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
