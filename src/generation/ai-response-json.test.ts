import { describe, expect, it } from 'vitest'
import { AiResponseJsonError, readAiResponseJson } from './ai-response-json'

const payload = {
  action: 'edit',
  operations: [{ id: 'edge-08', label: '保留 {分支}、"引号" 与反斜线 \\', value: 0, enabled: false }],
  notes: { id: 'origin-1', text: '原文\n按图执行' },
}
const json = JSON.stringify(payload)
const fence = (value: string) => '```json\n' + value + '\n```'

describe('model response JSON', () => {
  it('accepts strict and isolated fenced JSON as before', () => {
    expect(readAiResponseJson(' \r\n' + json + ' \n')).toEqual({ payload })
    expect(readAiResponseJson(fence(json))).toEqual({ payload })
    expect(readAiResponseJson('[]')).toEqual({ payload: [] })
    expect(readAiResponseJson('null')).toEqual({ payload: null })
  })

  it.each([
    '以下是 JSON：\n' + json,
    'Here is the JSON: ' + json,
    fence(json) + '\n以上为说明。',
    json + '\nEnd of response.',
    '以下是JSON:\n' + fence(json) + '\n以上为说明。',
  ])('removes a known boundary without changing names, identifiers or values', (text) => {
    expect(readAiResponseJson(text)).toEqual({ payload, recovered: 'envelope' })
  })

  const multiline = '第一段\n\n第二段\r\n\t结束。保留 "引号"、\\反斜线与字面 \\n'
  const malformedLines = JSON.stringify({ action: 'reply', message: multiline }, null, 2)
    .replace('\\n\\n', '\n\n').replace('\\r\\n\\t', '\r\n\t')

  it.each([
    malformedLines,
    fence(malformedLines),
    '以下是 JSON：\n' + fence(malformedLines) + '\n以上为说明。',
  ])('escapes literal whitespace inside a JSON string without changing the decoded value', (text) => {
    expect(readAiResponseJson(text)).toEqual({
      payload: { action: 'reply', message: multiline },
      recovered: 'control-characters',
    })
  })

  it.each([
    '{"message":"开头\\' + '\n' + '剩余"}',
    '{"message":"开头\n剩余","message":"第二条"}',
    malformedLines.slice(0, -2),
    malformedLines + "'",
    '请阅读：\n' + malformedLines,
    '["字面换行\n仍是数组"]',
  ])('leaves ambiguous, incomplete or unsupported responses for the bounded retry', (text) => {
    expect(() => readAiResponseJson(text)).toThrowError(expect.objectContaining({ reason: 'invalid-json' }))
  })

  it.each([
    '这里请执行下一条命令：\n' + json,
    json + '\n请执行下一条命令。',
    'Here is the JSON:\n' + json + '\n{"action":"reply"}',
    'Here is the JSON:\n' + fence(json) + '\n' + fence(json),
    '以下是 JSON：\n' + json.slice(0, -2),
    '以下是 JSON：\n' + json + ']',
    '以下是 JSON：\n{"message":"保留"旧名"。"}',
    '以下是 JSON：\n{"id":"x",}',
    '以下是 JSON：\n{"id":"x","i\\u0064":"y"}',
    '以下是 JSON：\n{"row":{"id":"x","id":"y"}}',
    '以下是 JSON：\n[]',
    '以下是 JSON：\nnull',
  ])('rejects responses that would require choosing or rewriting JSON', (text) => {
    expect(() => readAiResponseJson(text)).toThrowError(expect.objectContaining({ reason: 'invalid-json' }))
  })

  it('reports a parse offset without leaking the malformed text', () => {
    try {
      readAiResponseJson('{"id": "private fixture", }')
      throw Error('expected parse failure')
    } catch (error) {
      expect(error).toBeInstanceOf(AiResponseJsonError)
      expect(error).toMatchObject({ position: 26 })
      expect(String(error)).not.toContain('private fixture')
    }
  })

  it('preserves the byte limit when an outer wrapper is present', () => {
    const text = '以下是 JSON：\n' + JSON.stringify({ message: '超'.repeat(45_000) })
    expect(() => readAiResponseJson(text)).toThrowError(expect.objectContaining({ reason: 'capacity' }))
  })
})
