import { openDB, type DBSchema } from 'idb'
import { newId } from '../core/model'
import type { ElementClarification } from '../generation/ai-element-reference'
import type { AiAttachment } from '../generation/ai-chat'
import type { AiDiagramKind } from '../generation/ai-draft'
import type { AvatarSpec } from '../generation/avatar-spec'
import type { FreeArt } from '../generation/free-art'
import type { Candidate } from '../generation/compile'
import type { LocalCandidate } from '../generation/ai-local-edit'
import type { AiMemory } from '../generation/ai-memory'
import type { Diagram } from '../core/model'
import type { AiCollectionBatch } from '../generation/ai-collection'
import type { CrossDiagramRow } from '../generation/ai-cross-review'
import type { DfdFlowReview } from '../generation/dfd-review'
import type { CritiqueRecord } from '../generation/ai-critique'
import type { DiagramSplitPlan } from '../generation/diagram-split'
import type { RuleRevision } from '../generation/ai-memory'
import type { DfdContext } from '../core/dfd'
import type { ChatDiagram } from '../generation/ai-chat-target'
import type { CourseworkRequirements } from '../generation/coursework-coverage'

export type AiSinglePreview = { turnId: number } & (
  | { mode: 'generate'; candidate: Candidate; kind: AiDiagramKind | 'free'; avatar?: AvatarSpec; freeArt?: FreeArt;
      alternateArt?: { original: boolean; spec: FreeArt; candidate: Candidate }
      referenceWarnings?: string[]; coverageWarnings?: string[]; coverageRequirements?: CourseworkRequirements; fillChanges?: LocalCandidate['changes'] }
  | { mode: 'edit'; candidate: LocalCandidate; base: Diagram }
)

export type AiCrossResult = {
  message: string
  purpose?: 'delivery' | 'ruleChange'
  rows: {
    id: string
    title: string
    reason: string
    status: 'change' | 'keep' | 'review' | 'applied' | 'discarded' | 'reverted'
    evidence?: string
    cells?: string[]
    problems?: { title: string; cells: string[] }[]
    changes?: { action: '新增' | '删除' | '调整'; kind: '图形' | '关系' }[]
  }[]
}

export type AiCrossPreview = {
  turnId: number
  rows: CrossDiagramRow[]
  applied: string[]
  rule?: string
  automatic?: boolean
}

export type AiTurn = {
  id: number
  role: 'user' | 'assistant'
  text: string
  files?: string[]
  crossResult?: AiCrossResult
  scopeId?: string
  question?: boolean
  elementRefs?: string[]
  elementClarification?: ElementClarification
  newDrawing?: boolean
  collectionQuestion?: boolean
  splitPlanning?: boolean
  deliveryCollectionId?: string
  approvedDfdReview?: DfdFlowReview
  critique?: CritiqueRecord
  split?: DiagramSplitPlan
  dfdSplitContext?: DfdContext
}

export type AiConversation = {
  id: string
  turns: AiTurn[]
  references: AiAttachment[]
  brief: string
  rules: string[]
  diagramIds: string[]
  previewTurnId?: number
  preview?: AiSinglePreview
  crossPreview?: AiCrossPreview
  collectionBatch?: AiCollectionBatch
  dfdReview?: { turnId: number; draft: DfdFlowReview; coverageRequirements?: CourseworkRequirements }
  memory?: AiMemory
  retryMemoryAfter?: number
  ruleRevisions?: RuleRevision[]
  memoryNeedsRefresh?: boolean
  targetChoice?: { prompt: string; diagrams: ChatDiagram[] }
}

export function emptyAiConversation(): AiConversation {
  return { id: newId(), turns: [], references: [], brief: '', rules: [], diagramIds: [] }
}

export type AiConversationSummary = { id: string; title: string; updatedAt: number }

export function summarizeAiConversation(chat: AiConversation): AiConversationSummary {
  const first = chat.turns.find((turn) => turn.role === 'user')
  const title = first?.text.replace(/\s+/gu, ' ').trim() || first?.files?.[0] || '新对话'
  return { id: chat.id, title: title.slice(0, 100), updatedAt: Date.now() }
}

interface HistoryDb extends DBSchema {
  conversations: { key: string; value: AiConversation }
  summaries: { key: string; value: AiConversationSummary }
  preferences: { key: 'active'; value: string }
}

export function createAiHistoryStore(name = 'aidraw-ai-history') {
  const connect = () =>
    openDB<HistoryDb>(name, 1, {
      upgrade(db) {
        db.createObjectStore('conversations', { keyPath: 'id' })
        db.createObjectStore('summaries', { keyPath: 'id' })
        db.createObjectStore('preferences')
      },
    })

  let settled: Promise<unknown> = Promise.resolve()
  const run = <T>(action: (db: Awaited<ReturnType<typeof connect>>) => Promise<T>) => {
    const result = settled.then(async () => {
      const db = await connect()
      try {
        return await action(db)
      } finally {
        db.close()
      }
    })
    settled = result.catch(() => undefined)
    return result
  }

  return {
    load: () =>
      run(async (db) => {
        const tx = db.transaction(['conversations', 'summaries', 'preferences'])
        const [active, summaries] = await Promise.all([
          tx.objectStore('preferences').get('active'),
          tx.objectStore('summaries').getAll(),
        ])
        const conversation = active ? await tx.objectStore('conversations').get(active) : undefined
        await tx.done
        return { conversation, summaries: summaries.sort((a, b) => b.updatedAt - a.updatedAt) }
      }),
    read: (id: string) => run((db) => db.get('conversations', id)),
    save: (chat: AiConversation, summary: AiConversationSummary) =>
      run(async (db) => {
        const tx = db.transaction(['conversations', 'summaries', 'preferences'], 'readwrite')
        await Promise.all([
          tx.objectStore('conversations').put(chat),
          tx.objectStore('summaries').put(summary),
          tx.objectStore('preferences').put(chat.id, 'active'),
          tx.done,
        ])
      }),
    select: (id?: string) =>
      run(async (db) => {
        if (id) await db.put('preferences', id, 'active')
        else await db.delete('preferences', 'active')
      }),
  }
}

export type AiHistoryStore = ReturnType<typeof createAiHistoryStore>
