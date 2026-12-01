import { diagramSchema, edgeSchema, validateDiagram, type Diagram } from './model'
import { z } from 'zod'
import { presetAnchor } from './geometry'

export class FutureDocumentError extends Error {}
const legacyEdge = edgeSchema.extend({
  sourceAnchor: z.enum(['auto', 'left', 'right', 'top', 'bottom']),
  targetAnchor: z.enum(['auto', 'left', 'right', 'top', 'bottom']),
})
const legacySchema = diagramSchema.extend({
  schemaVersion: z.literal(1),
  diagramType: z.literal('usecase'),
  edges: z.array(legacyEdge).max(1200),
})
export function decodeDocument(input: unknown): Diagram {
  if (typeof input !== 'object' || input === null) throw new Error('源文件不是有效图纸')
  const version = (input as { schemaVersion?: number }).schemaVersion
  if (typeof version === 'number' && version > 5)
    throw new FutureDocumentError('此图纸由更新版本创建，请保留原文件并使用兼容版本打开')
  if (version === 2 || version === 3 || version === 4 || version === 5) return validateDiagram(input)
  if (version !== 1) throw new Error('无法识别图纸格式版本')
  const result = legacySchema.safeParse(input)
  if (!result.success) throw new Error('旧源文件结构不完整或包含非法数据')
  return validateDiagram({
    ...result.data,
    schemaVersion: 2,
    edges: result.data.edges.map((edge) => ({
      ...edge,
      sourceAnchor: presetAnchor(edge.sourceAnchor),
      targetAnchor: presetAnchor(edge.targetAnchor),
    })),
  })
}
