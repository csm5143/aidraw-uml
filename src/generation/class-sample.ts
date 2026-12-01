import type { z } from 'zod'
import type { classSpecSchema } from './class-spec'

export const classSample = {
  specVersion: 1,
  diagramType: 'class',
  title: '文档导出 · 类图',
  classifiers: [
    {
      id: 'exporter',
      kind: 'interface',
      name: '导出器',
      operations: [{ name: '导出', parameters: '文档: 文档', type: '文件' }],
    },
    {
      id: 'svg',
      kind: 'class',
      name: 'SVG 导出器',
      operations: [{ name: '导出', parameters: '文档: 文档', type: '文件' }],
    },
    { id: 'document', kind: 'class', name: '文档', attributes: [{ name: '标题', type: 'String' }] },
    { id: 'page', kind: 'class', name: '页面', attributes: [{ name: '页码', type: 'Integer' }] },
  ],
  relations: [
    { kind: 'realization', source: 'svg', target: 'exporter' },
    { kind: 'dependency', source: 'svg', target: 'document' },
    {
      kind: 'composition',
      source: 'page',
      target: 'document',
      wholeEnd: 'target',
      sourceMultiplicity: '1..*',
      targetMultiplicity: '1',
    },
  ],
} satisfies z.input<typeof classSpecSchema>
