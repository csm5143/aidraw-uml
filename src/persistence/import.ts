import { decodeDocument } from '../core/migrations'
import type { Diagram } from '../core/model'
import { z } from 'zod'

export const vectorImageAccept = '.png,.jpg,.jpeg,.webp,.svg'

export const collectionSchema = z
  .object({
    id: z.string().min(1).max(100),
    title: z.string().trim().min(1).max(100),
    diagramIds: z.array(z.string()).min(1).max(100),
  })
  .strict()
export type DiagramCollection = z.infer<typeof collectionSchema>
export type ImportPlan = {
  kind: 'single' | 'project'
  documents: Diagram[]
  collections?: DiagramCollection[]
  filename: string
  bytes: number
}
export function decodeProjectCollections(input: unknown, documents: Diagram[]) {
  const raw = (input as { collections?: unknown }).collections
  if (raw === undefined) return undefined
  const result = z.array(collectionSchema).max(100).safeParse(raw)
  if (!result.success) throw Error('备份中的集合信息无效')
  const groups = result.data
  const references = groups.flatMap((group) => group.diagramIds)
  const ids = new Set(documents.map((doc) => doc.id))
  if (
    ids.size !== documents.length ||
    new Set(groups.map((group) => group.id)).size !== groups.length ||
    new Set(references).size !== references.length ||
    references.some((id) => !ids.has(id))
  )
    throw Error('备份中的集合包括重复或缺失的图纸')
  return groups.length ? groups : undefined
}
export class ImportCommittedError extends Error {}
export function decodeProject(input: unknown): Diagram[] {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('不是有效的图纸集合')
  const p = input as { projectVersion?: unknown; diagrams?: unknown }
  if (
    Object.keys(p).some((k) => !['projectVersion', 'diagrams', 'collections'].includes(k)) ||
    p.projectVersion !== 1 ||
    !Array.isArray(p.diagrams) ||
    p.diagrams.length < 1 ||
    p.diagrams.length > 100
  )
    throw Error('整套备份应为 v1，包含 1～100 张图')
  if (new TextEncoder().encode(JSON.stringify(input)).length > 20 * 1024 * 1024)
    throw Error('整套备份请控制在 20MB 以内')
  return p.diagrams.map((d, i) => {
    try {
      return decodeDocument(d)
    } catch (error) {
      throw Error(`第 ${i + 1} 张图无法导入：${error instanceof Error ? error.message : '内容无效'}`)
    }
  })
}
export async function readImportFile(file: File, allowProject = true): Promise<ImportPlan> {
  if (file.size > 20 * 1024 * 1024) throw Error('文件请控制在 20MB 以内')
  let input: unknown
  try {
    input = JSON.parse(await file.text())
  } catch {
    throw Error('文件不是有效的 JSON，请选择图纸源文件')
  }
  const project = !!input && typeof input === 'object' && 'projectVersion' in input
  if (project && !allowProject) throw Error('请从图纸库导入整套备份')
  if (!project && file.size > 5 * 1024 * 1024) throw Error('单图源文件请控制在 5MB 以内')
  const documents = project ? decodeProject(input) : [decodeDocument(input)]
  const collections = project ? decodeProjectCollections(input, documents) : undefined
  return {
    kind: project ? 'project' : 'single',
    documents,
    collections,
    filename: file.name,
    bytes: file.size,
  }
}
