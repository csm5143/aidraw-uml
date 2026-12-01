import type { z } from 'zod'
import type { sequenceSpecSchema } from './sequence-spec'

export const sequenceSample = {
  specVersion: 1,
  diagramType: 'sequence',
  title: '文档预览 · 时序图',
  lifelines: [
    { id: 'reader', name: '读者' },
    { id: 'page', name: '预览页面' },
    { id: 'service', name: '文档服务' },
  ],
  steps: [
    { type: 'message', kind: 'sync', source: 'reader', target: 'page', label: '打开文档' },
    { type: 'message', kind: 'sync', source: 'page', target: 'service', label: '请求预览内容' },
    {
      type: 'fragment',
      operator: 'alt',
      operands: [
        {
          guard: '文档可读取',
          messages: [
            { type: 'message', kind: 'reply', source: 'service', target: 'page', label: '返回预览内容' },
            { type: 'message', kind: 'reply', source: 'page', target: 'reader', label: '显示文档' },
          ],
        },
        {
          guard: '读取失败',
          messages: [
            { type: 'message', kind: 'reply', source: 'service', target: 'page', label: '返回错误' },
            { type: 'message', kind: 'reply', source: 'page', target: 'reader', label: '提示重新加载' },
          ],
        },
      ],
    },
  ],
} satisfies z.input<typeof sequenceSpecSchema>
