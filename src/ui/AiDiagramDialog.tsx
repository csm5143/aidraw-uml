import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type DragEvent,
  type FormEvent,
  type PointerEvent,
} from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowUp,
  ArrowDownToLine,
  Ellipsis,
  FileText,
  History,
  LoaderCircle,
  MoveDiagonal2,
  PanelRight,
  PanelTopClose,
  PanelTopOpen,
  Paperclip,
  PenTool,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import type { EditorEngine } from '../core/editor'
import { newId, type Diagram } from '../core/model'
import { diagramDefinitions } from '../core/uml'
import {
  AI_ATTACHMENT_COUNT,
  AI_CROSS_DIAGRAM_LIMIT,
  aiChatAnswerSchema,
  aiRouteDecisionSchema,
  drawingRouteSchema,
  crossDiagramIntent,
  type AiAttachment,
  type AiChatRequest,
} from '../generation/ai-chat'
import {
  compileCrossDiagramReview,
  collectionRuleChange,
  describeCrossDiagramReview,
  inspectAiPreview,
  inspectDelivery,
  type CrossDiagramRow,
} from '../generation/ai-cross-review'
import { compileAiDraft } from '../generation/ai-draft'
import { filterElementReferences, resolveRecentElement } from '../generation/ai-element-reference'
import { backgroundDeliveryScope, collectionTaskPrompt, deliveryQuestion, deliveryReplyIntent, filledCandidate, finishBackgroundDelivery, generateCollectionTask, groundBackgroundDelivery, prepareFirstDraft, releaseFirstPreview } from '../generation/ai-delivery'
import { collectTaskHistory, recallAiRules, recallAiTemporaryMaterial, selectAiHistory } from '../generation/ai-chat-context'
import { projectTemporaryBrief, retainedMaterialText, temporaryRoutingText } from '../generation/ai-temporary-material'
import { aiMemorySchema, explicitRuleText, filterRetiredMemory, filterRuleHistory, planMemoryBatch, remapMemoryScope, remapRuleScope, restoreMemoryScopes, withoutExpiredMemory, type AiMemoryEntry, type RuleRevision } from '../generation/ai-memory'
import { aiFailureSchema, type AiFailure } from '../generation/ai-diagnostic'
import { asksForCritique, selectionOf, wantsSelectionCritique, type CritiqueRecord } from '../generation/ai-critique'
import { inspectCourseworkCoverage, previewCourseworkFill, reconcileCourseworkRequirements } from '../generation/coursework-coverage'
import { AI_DIAGRAM_PATH, AI_PROMPT_LIMIT } from '../generation/ai-usecase'
import {
  chatTarget,
  communicationSequenceReferenceRequest,
  compositeComponentReferenceRequest,
  dfdDecompositionRequest,
  objectClassReferenceRequest,
  shouldResolveChatScope,
  targetChoiceIndex,
  type ChatDiagram,
} from '../generation/ai-chat-target'
import { asksToRedrawImage } from '../generation/image-redraw'
import { readObjectClassReference } from '../generation/object-draft'
import { readCommunicationSequenceReference } from '../generation/communication-draft'
import { readCompositeComponentReference } from '../generation/composite-draft'
import { readDfdContext, readDfdProcessContext, type DfdContext } from '../core/dfd'
import { asksToSplitDrawing, describeSplit, splitErDrawing, type DiagramSplitPlan } from '../generation/diagram-split'
import { confirmDfdFlowReview, type DfdFlowReview as ReviewDraft } from '../generation/dfd-review'
import type { Candidate } from '../generation/compile'
import { isThesisFigureWarning } from '../export/paper-export'
import {
  applyLocalEdit,
  assertLocalEditBase,
  buildLocalEdit,
  describeChanges,
  localEditBaseError,
  localCanvasSchema,
  localOperationsSchema,
  semanticCanvas,
  type LocalCandidate,
} from '../generation/ai-local-edit'
import { CreatedDocumentError } from '../workspace/session'
import {
  emptyAiConversation,
  summarizeAiConversation,
  type AiConversation,
  type AiConversationSummary,
  type AiCrossResult,
  type AiHistoryStore,
  type AiTurn,
} from '../persistence/ai-history'
import { aiAttachmentAccept, readAiAttachment } from './ai-attachments'
import { GenerationPreview } from './GenerationPreview'
import { CrossDiagramReview } from './CrossDiagramReview'
import { AiConversationHistory } from './AiConversationHistory'
import { revealChange, useViewChange } from './change-feedback'
import { shouldSendChat, type SendShortcut } from '../persistence/preferences'
import {
  awaitsCollectionReply,
  collectionSupplement,
  collectionDeliveryStatus,
  collectionGenerationTargets,
  collectionReplyTarget,
  wantsCollection,
  withCollectionReply,
  type AiCollectionBatch,
  type AiCollectionTask,
} from '../generation/ai-collection'
import { startsDrawingRequest } from '../generation/ai-diagram-intent'
import { describeSceneChecks } from '../generation/collection-scene'
import { AiCollectionReview } from './AiCollectionReview'
import { savedDraftCheckWarnings } from '../generation/draft-checks'
import { DfdFlowReview, DfdFlowReviewArchive } from './DfdFlowReview'
import { DiagramCritique } from './DiagramCritique'
import { DiagramSplit } from './DiagramSplit'
import { AiRulesPanel, type RuleRow } from './AiRulesPanel'
import { readVectorFill, vectorCandidate, wantsVectorFill } from '../generation/vector-edit'
import { mapVectorRegions } from '../generation/vector-regions'
import { avatarAnswer } from '../generation/avatar-spec'
import { freeArtAnswer } from '../generation/free-art'
import { artworkDiscussion, asksPreviewPathCount, illustrationIntent, freeArtPrefix } from '../generation/free-art-intent'

const noSubscription = () => () => {}
const floatingInset = 8
const floatingMinWidth = 340
const floatingMinHeight = 380
type FloatingBounds = { x: number; y: number; width: number; height: number }
const automaticDeliveryPrompt =
  '对照原始材料核对整套图，每张图只核对其各自场景及明确的共享规则。已定位的实质遗漏或冲突，请在同一条 change 结果里给出可预览的 operations，并在 evidence 中逐字引用材料。仅在事实或目标不明确时标记 review，符合题面的图标记 keep。'
type AutomaticDelivery = {
  chatId: string
  batch: AiCollectionBatch
  question?: string
  rows?: CrossDiagramRow[]
}
const noSnapshot = () => undefined
const hasFiles = (transfer: DataTransfer) => transfer.types.includes('Files') || transfer.files.length > 0
const collectionMessage = (error: unknown) =>
  error instanceof Error ? error.message : '图纸请求失败，请重试。'

function localChangeSummary(message: string, candidate: LocalCandidate) {
  if (
    !['activity', 'class', 'component', 'sequence', 'state'].includes(candidate.document.diagramType) ||
    !candidate.changes.length
  )
    return message
  const nodes = candidate.changes.filter(({ kind }) => kind === '图形').length
  const edges = candidate.changes.length - nodes
  const counts = [nodes && `${nodes} 个图形`, edges && `${edges} 条连线`].filter(Boolean)
  return message + ` 涉及 ${counts.join('、')}。`
}

function chatRequestBody(request: AiChatRequest) {
  const { current, crossDiagram } = request
  return JSON.stringify({
    ...request,
    current: current?.canvas ? { ...current, canvas: semanticCanvas(current.canvas) } : current,
    crossDiagram: crossDiagram && { ...crossDiagram, canvases: crossDiagram.canvases.map(semanticCanvas) },
  })
}
const requestBasis = (request: AiChatRequest) => {
  const { memoryContext: _memoryContext, attachments: _attachments, ...context } = request
  return JSON.stringify(context)
}

async function requestCollection(body: AiChatRequest, signal: AbortSignal, retryDrawing = false) {
  const request = () => fetch(AI_DIAGRAM_PATH, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: chatRequestBody(body),
    signal,
  })
  let response = await request()
  if (retryDrawing && (response.status === 502 || response.status === 504) && !signal.aborted)
    response = await request()
  const payload = await response.json().catch(() => undefined)
  if (!response.ok)
    throw Error(typeof payload?.error === 'string' ? payload.error : '无法连接 AIdraw 的 AI 接口。')
  return aiChatAnswerSchema.parse(payload)
}

function AssistantText({ text }: { text: string }) {
  return text
    .split(/\n\s*\n/u)
    .map((paragraph, index) => (
      <p key={index}>
        {paragraph
          .split(/(\*\*[^*\n]+\*\*)/u)
          .map((part, i) => (i % 2 ? <strong key={i}>{part.slice(2, -2)}</strong> : part))}
      </p>
    ))
}

function markCrossRows(
  turns: AiTurn[],
  turnId: number,
  status: 'applied' | 'discarded' | 'reverted',
  id?: string,
) {
  return turns.map((turn) =>
    turn.id === turnId && turn.crossResult
      ? {
          ...turn,
          crossResult: {
            ...turn.crossResult,
            rows: turn.crossResult.rows.map((row) =>
              row.status === (status === 'reverted' ? 'applied' : 'change') && (!id || row.id === id)
                ? { ...row, status }
                : row,
            ),
          },
        }
      : turn,
  )
}

function crossResultOf(
  message: string,
  rows: CrossDiagramRow[],
  purpose?: AiCrossResult['purpose'],
): AiCrossResult {
  return {
    message,
    purpose,
    rows: rows.map(({ base, reason, status, candidate, evidence, cells, problems }) => ({
      id: base.id,
      title: base.title,
      reason,
      status,
      evidence,
      cells,
      problems,
      changes: candidate?.changes.map(({ action, kind }) => ({ action, kind })),
    })),
  }
}

export function AiDiagramDialog({
  visible,
  historyStore,
  floating,
  dockActions,
  onDock,
  engine,
  currentDocument,
  documents,
  readDiagram,
  openDiagram,
  locateDiagram,
  onLocalEditApplied,
  writable,
  sendShortcut,
  onModelSettings,
  onClose,
  onCreate,
  onOpenCreated,
  onSaveCollection,
}: {
  visible: boolean
  historyStore?: AiHistoryStore
  floating: boolean
  dockActions: HTMLDivElement | null
  onDock?: () => void
  engine?: EditorEngine
  currentDocument?: Diagram
  documents: ChatDiagram[]
  readDiagram: (id: string) => Promise<Diagram>
  openDiagram: (id: string) => Promise<EditorEngine>
  locateDiagram: (id: string, cells: string[]) => Promise<void>
  onLocalEditApplied?: (before: Diagram, after: Diagram) => void
  writable: boolean
  sendShortcut: SendShortcut
  onModelSettings: () => void
  onClose: () => void
  onCreate: (candidate: Candidate) => Promise<string>
  onOpenCreated: (id: string) => Promise<void>
  onSaveCollection: (
    id: string,
    title: string,
    diagrams: Diagram[],
  ) => Promise<{ ids: string[]; opened: boolean }>
}) {
  const [prompt, setPrompt] = useState('')
  const [conversation, setConversation] = useState(emptyAiConversation)
  const {
    turns,
    references,
    brief: storedBrief,
    rules,
    diagramIds,
    previewTurnId,
    preview: review,
    crossPreview: crossReview,
    collectionBatch,
    dfdReview,
    targetChoice: targetChoices,
  } = conversation
  const retiredRules = conversation.ruleRevisions ?? []
  const effectiveTurns = filterRuleHistory(turns, retiredRules)
  const brief = projectTemporaryBrief(storedBrief, turns)
  const savedMemory = restoreMemoryScopes(aiMemorySchema.safeParse(conversation.memory).data, turns)
  const currentMemory = withoutExpiredMemory(filterRetiredMemory(savedMemory, retiredRules), turns)
  const effectiveRules = [...new Set([
    ...rules,
    ...(currentMemory?.entries.filter((entry) => entry.confirmed && entry.kind === 'rule' && !entry.scopeId).map(({ text }) => text) ?? []),
  ])].slice(-12)
  const withRetiredRules = retiredRules.length ? { retiredRules: retiredRules.slice(-32) } : {}
  const [runningCollection, setRunningCollection] = useState<number>()
  const automaticDelivery = useRef<AbortController>(null)
  const [deliveryResult, setDeliveryResult] = useState<AutomaticDelivery>()
  const [supplementTarget, setSupplementTarget] = useState<{ batchId: string; index: number }>()
  const supplementTask =
    collectionBatch && supplementTarget?.batchId === collectionBatch.id
      ? collectionBatch.tasks[supplementTarget.index]
      : undefined
  const supplying = supplementTask && awaitsCollectionReply(supplementTask) ? supplementTask : undefined
  const [pendingTurn, setPendingTurn] = useState<AiTurn>()
  const [failedTurn, setFailedTurn] = useState<{
    chat: AiConversation
    turn: AiTurn
    attachments: AiAttachment[]
    current?: Diagram
    basis: string
    splitSource?: { prompt: string; boundary: DfdContext }
    chosen?: ChatDiagram
    target?: string
    details: AiFailure
  }>()
  const [history, setHistory] = useState<AiConversationSummary[]>([])
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyLoading, setHistoryLoading] = useState(!!historyStore)
  const [historyError, setHistoryError] = useState('')
  const historySearch = useRef<HTMLInputElement>(null)
  const historySwitching = useRef(false)
  const unsaved = useRef(new Map<string, AiConversation>())
  const turnId = useRef(0)
  const [attachments, setAttachments] = useState<AiAttachment[]>([])
  const [reading, setReading] = useState(false)
  const [attachmentError, setAttachmentError] = useState('')
  const [fileDragging, setFileDragging] = useState(false)
  const fileDragDepth = useRef(0)
  const readPending = useRef(false)
  const filePicker = useRef<HTMLInputElement>(null)
  const transcript = useRef<HTMLDivElement>(null)
  const followTranscript = useRef(true)
  const shownTurn = useRef<number | undefined>(undefined)
  const lastReplyTurn = useRef(turns.at(-1)?.id)
  const crossPending = !crossReview?.automatic && crossReview?.rows.some(
    (row) => row.candidate && !crossReview.applied.includes(row.base.id),
  )
  const [previewOpen, setPreviewOpen] = useState(false)
  const [error, setError] = useState('')
  const [previewError, setPreviewError] = useState('')
  const [dfdReviewError, setDfdReviewError] = useState('')
  const [requesting, setRequesting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [createdId, setCreatedId] = useState<string>()
  const root = useRef<HTMLElement>(null)
  useViewChange(root, historyOpen ? 'history' : 'chat', '.ai-panel-body')
  const [position, setPosition] = useState<{ x: number; y: number }>()
  const [size, setSize] = useState<{ width: number; height: number }>()
  const [restoreBounds, setRestoreBounds] = useState<FloatingBounds>()
  const [dragging, setDragging] = useState(false)
  const floatingGesture = useRef<AbortController>(null)
  const didResize = useRef(false)
  const field = useRef<HTMLTextAreaElement>(null)
  const pending = useRef<AbortController | null>(null)
  const savePending = useRef(false)
  const activeSnapshot = useSyncExternalStore(
    engine?.subscribe ?? noSubscription,
    engine?.getSnapshot ?? noSnapshot,
  )
  const selection = activeSnapshot?.selection
  const activeDocument = activeSnapshot?.document
  const reviewBase = review?.mode === 'edit' ? review.base : undefined
  const previewFindings = useMemo(
    () => review ? inspectAiPreview(review.candidate.document, reviewBase) : [],
    [review, reviewBase],
  )
  const coverage = useMemo(() => review?.mode === 'generate' && review.coverageRequirements
    ? inspectCourseworkCoverage(review.candidate.document, review.coverageRequirements) : [], [review])
  const stalePreview = useMemo(() =>
    activeDocument && reviewBase?.id === activeDocument.id
      ? localEditBaseError(activeDocument, reviewBase)
      : undefined,
  [activeDocument, reviewBase])
  const chatDiagrams = diagramIds.flatMap((id) => documents.find((doc) => doc.id === id) ?? [])
  const deliveryProblems = useMemo(
    () =>
      (collectionBatch?.tasks ?? []).flatMap((task) => {
        if (!task.candidate || task.preparingPreview) return []
        return [
          ...inspectDelivery(task.candidate.document),
          ...savedDraftCheckWarnings(task.candidate.document,task.draftChecks ?? []).map(title => {
            const labels = Array.from(title.matchAll(/「([^」]+)」/gu),m=>m[1])
            const cells = task.candidate!.document.nodes.filter(n=>labels.some(label=>n.label.includes(label))).map(n=>n.id)
            return {title,cells}
          }),
          ...inspectCourseworkCoverage(task.candidate.document, task.coverageRequirements ?? [])
            .map(({ message, cells }) => ({ title: message, cells })),
        ].map((problem) => ({
          ...problem,
          diagramId: task.candidate!.document.id,
          diagramTitle: task.title,
        }))
      }),
    [collectionBatch?.tasks],
  )
  const [collectionFocus, setCollectionFocus] = useState<{ id: string; cells: string[] }>()
  const [critiqueFocus, setCritiqueFocus] = useState<{ id: string; cells: string[] }>()
  const activeChart = currentDocument && {
    id: currentDocument.id,
    title: currentDocument.title,
    kind: currentDocument.diagramType,
  }
  const restoreConversation = (chat: AiConversation) => {
    // Older versions persisted automatic suggestions as actionable chat cards.
    const automatic = chat.crossPreview?.automatic ? chat.crossPreview : undefined
    const batch = chat.collectionBatch
    const decisions = automatic && batch ? automatic.rows
      .filter(row => !automatic.applied.includes(row.base.id) && batch.tasks.some(task =>
        (task.diagramId ?? task.candidate?.document.id) === row.base.id))
      .flatMap(row => deliveryQuestion(row) ?? []) : []
    const restoredTurns = chat.turns.flatMap((turn, i) => {
      if (turn.crossResult?.purpose !== 'delivery' || !turn.deliveryCollectionId ||
          (turn.id !== automatic?.turnId && chat.turns[i - 1]?.role !== 'assistant')) return [turn]
      if (turn.id !== automatic?.turnId || !decisions.length) return []
      return [{ ...turn, crossResult: undefined, text: decisions[0].question }]
    })
    const lastId = chat.turns.at(-1)?.id ?? -1
    chat = { ...chat, turns: restoredTurns, crossPreview: automatic ? undefined : chat.crossPreview,
      collectionBatch: automatic && batch ? { ...batch, decisions } : batch }
    turnId.current = lastId + 1
    lastReplyTurn.current = chat.turns.at(-1)?.id
    shownTurn.current = undefined
    followTranscript.current = true
    setSupplementTarget(undefined)
    setConversation(chat)
  }
  const recordConversation = (chat: AiConversation) => {
    setConversation(chat)
    const summary = summarizeAiConversation(chat)
    setHistory((rows) => [summary, ...rows.filter((row) => row.id !== summary.id)])
    unsaved.current.set(chat.id, chat)
    if (!historyStore) return
    if (!writable) {
      setHistoryError('此窗口暂时无法保存对话，刷新后可能丢失本次消息。')
      return
    }
    void historyStore.save(chat, summary).then(
      () => {
        if (unsaved.current.get(chat.id) === chat) unsaved.current.delete(chat.id)
        if (!unsaved.current.size) setHistoryError('')
      },
      () => setHistoryError('对话未能保存到本机，请保留此页面。'),
    )
  }

  useEffect(() => {
    if (!historyStore) return
    let cancelled = false
    void historyStore
      .load()
      .then(({ conversation: saved, summaries }) => {
        if (cancelled) return
        setHistory(summaries)
        if (saved) restoreConversation(saved)
      })
      .catch(() => {
        if (!cancelled) setHistoryError('暂时无法读取本机对话记录。')
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [historyStore])

  const discardReview = () => {
    if (previewTurnId !== undefined || review)
      recordConversation({ ...conversation, previewTurnId: undefined, preview: undefined })
    setPreviewOpen(false)
    setPreviewError('')
    setError('')
    field.current?.focus({ preventScroll: true })
  }

  const move = (x: number, y: number, dimensions?: { width: number; height: number }) => {
    const panel = root.current
    if (!panel) return
    const { width, height } = dimensions ?? { width: panel.offsetWidth, height: panel.offsetHeight }
    setPosition({
      x: Math.max(floatingInset, Math.min(x, window.innerWidth - width - floatingInset)),
      y: Math.max(floatingInset, Math.min(y, window.innerHeight - height - floatingInset)),
    })
  }
  const readFloatingBounds = (): FloatingBounds => {
    const panel = root.current!
    const { left, top } = panel.getBoundingClientRect()
    return { x: left, y: top, width: panel.offsetWidth, height: panel.offsetHeight }
  }
  const resizeFloating = ({ x, y, width, height }: FloatingBounds) => {
    const dimensions = {
      width: Math.min(window.innerWidth - 2 * floatingInset, Math.max(floatingMinWidth, width)),
      height: Math.min(window.innerHeight - 2 * floatingInset, Math.max(floatingMinHeight, height)),
    }
    setSize(dimensions)
    move(x, y, dimensions)
  }
  const toggleFloatingSize = () => {
    if (restoreBounds) {
      resizeFloating(restoreBounds)
      setRestoreBounds(undefined)
      return
    }
    const bounds = readFloatingBounds()
    const width = Math.max(bounds.width, Math.min(800, window.innerWidth - 2 * floatingInset))
    const height = window.innerHeight - 2 * floatingInset
    setRestoreBounds(bounds)
    resizeFloating({ ...bounds, width, height })
  }
  const startFloatingGesture = (event: PointerEvent<HTMLElement>, mode: 'move' | 'resize') => {
    if (event.button !== 0 || !event.isPrimary || floatingGesture.current) return
    if (mode === 'move' && (event.target as Element).closest('button')) return
    event.preventDefault()
    const { pointerId, clientX, clientY, currentTarget } = event
    const bounds = readFloatingBounds()
    const gesture = new AbortController()
    const options = { signal: gesture.signal, capture: true }
    floatingGesture.current = gesture
    didResize.current = false
    setDragging(mode === 'move')
    currentTarget.focus({ preventScroll: true })
    currentTarget.setPointerCapture(pointerId)
    const end = (next?: globalThis.PointerEvent) => {
      if (next && next.pointerId !== pointerId) return
      gesture.abort()
      floatingGesture.current = null
      setDragging(false)
    }
    window.addEventListener(
      'pointermove',
      (next) => {
        if (next.pointerId !== pointerId) return
        const dx = next.clientX - clientX
        const dy = next.clientY - clientY
        if (mode === 'move') {
          move(bounds.x + dx, bounds.y + dy, bounds)
          return
        }
        if (!didResize.current && Math.max(Math.abs(dx), Math.abs(dy)) < 4) return
        didResize.current = true
        setRestoreBounds(undefined)
        resizeFloating({ ...bounds, width: bounds.width + dx, height: bounds.height + dy })
      },
      options,
    )
    window.addEventListener('pointerup', end, options)
    window.addEventListener('pointercancel', end, options)
    currentTarget.addEventListener('lostpointercapture', end, { signal: gesture.signal })
    window.addEventListener('blur', () => end(), { signal: gesture.signal })
  }
  useEffect(() => () => pending.current?.abort(), [])
  useEffect(() => {
    if (!visible || (historyLoading && !historyOpen)) return
    const frame = requestAnimationFrame(() => {
      const target = historyOpen ? historySearch.current : field.current
      target?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [visible, floating, historyLoading, historyOpen])
  useLayoutEffect(() => {
    const log = transcript.current
    const latest = turns.at(-1)
    const isNew = latest && latest.id > (lastReplyTurn.current ?? -1)
    lastReplyTurn.current = latest?.id
    if (!visible || historyOpen || !log?.clientHeight) return
    if (isNew && latest.role === 'assistant') {
      revealChange(log.querySelector(`[data-ai-turn="${latest.id}"]`))
    }
    if (!pendingTurn && latest && latest.id !== shownTurn.current) {
      shownTurn.current = latest.id
      const longReply = latest.role === 'assistant' && latest.text.length > 320
      if (followTranscript.current && (latest.crossResult || latest.id === dfdReview?.turnId || longReply)) {
        const item = log.querySelector(`[data-ai-turn="${latest.id}"]`)
        if (item) {
          log.scrollTop += item.getBoundingClientRect().top - log.getBoundingClientRect().top - 10
          followTranscript.current = log.scrollHeight - log.clientHeight - log.scrollTop <= 32
          return
        }
      }
    }
    if (followTranscript.current) log.scrollTop = log.scrollHeight
  }, [visible, historyOpen, turns, pendingTurn, requesting, error, dfdReview?.turnId])
  useEffect(() => {
    fileDragDepth.current = 0
    setFileDragging(false)
  }, [visible, floating, historyOpen])
  useEffect(() => {
    if (!floating || !visible) return
    const panel = root.current!
    const keepVisible = () => {
      const rect = panel.getBoundingClientRect()
      if (!rect.width || !rect.height) return
      if (
        rect.left < floatingInset ||
        rect.top < floatingInset ||
        rect.right > window.innerWidth - floatingInset ||
        rect.bottom > window.innerHeight - floatingInset
      )
        move(rect.x, rect.y)
      const log = transcript.current
      if (log && followTranscript.current) log.scrollTop = log.scrollHeight
    }
    const observer = new ResizeObserver(keepVisible)
    observer.observe(panel)
    window.addEventListener('resize', keepVisible)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', keepVisible)
      floatingGesture.current?.abort()
      floatingGesture.current = null
      setDragging(false)
    }
  }, [floating, visible])

  const addFiles = async (files: File[]) => {
    if (
      !files.length ||
      historyLoading ||
      readPending.current ||
      pending.current ||
      savePending.current ||
      createdId ||
      dfdReview
    )
      return
    const slots = AI_ATTACHMENT_COUNT - attachments.length
    readPending.current = true
    setReading(true)
    setAttachmentError('')
    try {
      const results = await Promise.allSettled(files.slice(0, slots).map(readAiAttachment))
      const accepted: AiAttachment[] = []
      const errors = files.length > slots ? ['每条消息最多添加 3 个附件。'] : []
      results.forEach((result, index) => {
        if (result.status === 'fulfilled') accepted.push(result.value)
        else
          errors.push(
            files[index].name +
              ' · ' +
              (result.reason instanceof Error ? result.reason.message : '读取失败。'),
          )
      })
      setAttachments((current) => [...current, ...accepted])
      setAttachmentError(errors.join('\n'))
    } finally {
      readPending.current = false
      setReading(false)
    }
  }

  const canDropFiles =
    !historyOpen &&
    !historyLoading &&
    !requesting &&
    !reading &&
    !saving &&
    !createdId &&
    !dfdReview &&
    attachments.length < AI_ATTACHMENT_COUNT
  const releaseFiles = (event: DragEvent<HTMLElement>) => {
    if (!hasFiles(event.dataTransfer)) return
    event.preventDefault()
    event.stopPropagation()
    if (historyOpen) return
    fileDragDepth.current = 0
    setFileDragging(false)
    if (!canDropFiles) {
      setAttachmentError(
        attachments.length >= AI_ATTACHMENT_COUNT
          ? '每条消息最多添加 3 个附件。'
          : '正在处理，请稍后添加附件。',
      )
      return
    }
    field.current?.focus({ preventScroll: true })
    void addFiles(Array.from(event.dataTransfer.files))
  }

  async function planCollection(description: string, splitting = false, visiblePrompt = description) {
    setError('')
    const attachmentList = [...references, ...attachments].slice(-AI_ATTACHMENT_COUNT)
    const sent: AiTurn = {
      id: turnId.current++,
      role: 'user',
      text: visiblePrompt,
      files: attachments.map(({ name }) => name),
    }
    const controller = new AbortController()
    pending.current = controller
    setPendingTurn(sent)
    setRequesting(true)
    followTranscript.current = true
    setPrompt('')
    try {
      const answer = await requestCollection(
        {
          mode: 'chat',
          collectionMode: 'plan',
          prompt: description,
          attachments: attachmentList,
          history: selectAiHistory(effectiveTurns, undefined, description),
          coursework: { brief: brief || undefined, rules: effectiveRules, drawings: [] },
          ...withRetiredRules,
        },
        controller.signal,
      )
      if (controller.signal.aborted) return
      if (answer.action !== 'question' && answer.action !== 'planCollection')
        throw Error('AI 没有返回整套绘图清单。')
      if (splitting && answer.action === 'planCollection' &&
        (answer.tasks.length < 2 || new Set(answer.tasks.map(({ kind }) => kind)).size !== 1))
        throw Error('拆图方案需要至少两张同图种的子图。可重新规划，或先在需求中写清楚要拆的场景。')
      const responseId = turnId.current++
      const batch: AiCollectionBatch | undefined =
        answer.action === 'planCollection'
          ? {
              id: newId(),
              title: answer.title,
              facts: answer.facts,
              tasks: answer.tasks,
              turnId: responseId,
              source: {
                brief: [...new Set([description, brief].filter(Boolean))].join('\n\n').slice(0, AI_PROMPT_LIMIT),
                attachments: attachmentList,
              },
              ...(splitting && { paused: true }),
            }
          : undefined
      const turn: AiTurn =
        answer.action === 'question'
          ? {
              id: responseId,
              role: 'assistant',
              text: answer.message,
              question: true,
              collectionQuestion: true,
              ...(splitting && { splitPlanning: true }),
            }
          : { id: responseId, role: 'assistant', text: '' }
      recordConversation({
        ...conversation,
        references: attachmentList,
        collectionBatch: batch ?? conversation.collectionBatch,
        turns: [...turns, sent, turn],
      })
      setAttachments([])
    } catch (e) {
      if (!controller.signal.aborted) {
        setPrompt(visiblePrompt)
        setError(collectionMessage(e))
      }
    } finally {
      if (pending.current === controller) {
        pending.current = null
        setRequesting(false)
        setPendingTurn(undefined)
      }
    }
  }

  async function runCollection(chat: AiConversation, only?: number) {
    if (!writable || !chat.collectionBatch || pending.current || savePending.current) return
    let batch: AiCollectionBatch = chat.collectionBatch
    let updatedChat = chat
    const targets = collectionGenerationTargets(batch.tasks, only)
    if (!targets.length) return
    const controller = new AbortController()
    pending.current = controller
    setRequesting(true)
    batch = { ...batch, paused: only !== undefined ? batch.paused : false }
    recordConversation({ ...chat, collectionBatch: batch })
    try {
      for (const index of targets) {
        if (controller.signal.aborted) break
        const task: AiCollectionTask = batch.tasks[index]
        const sourceFiles = batch.source?.attachments ?? chat.references
        const supplements = task.supplement?.files ?? []
        const referenceImages = sourceFiles.filter(({ type, name }) => type === 'image' &&
          !supplements.some((file) => file.type === type && file.name === name))
        setRunningCollection(index)
        let result: AiCollectionTask = { ...task, error: undefined, needsInfo: undefined }
        try {
          result = await generateCollectionTask(task, (feedback) => requestCollection(
            {
              mode: 'chat',
              collectionMode: task.kind,
              ...(task.draftChecks?.length && { draftChecks: task.draftChecks }),
              ...(task.kind === 'activity' && task.activityExits?.length && { activityExits: task.activityExits }),
              ...withRetiredRules,
              prompt: collectionTaskPrompt(task, feedback),
              coursework: {
                brief: batch.source?.brief || batch.facts || undefined,
                rules: [...effectiveRules, ...(batch.rules ?? [])].slice(-12),
                drawings: [],
              },
              history: [],
              collectionSources: sourceFiles.filter((file) => file.type === 'text'),
              attachments: [...referenceImages, ...supplements].slice(-AI_ATTACHMENT_COUNT),
              collectionReplies: task.supplement?.replies,
            },
            controller.signal,
            !feedback,
          ), controller.signal)
        } catch (e) {
          result.error = collectionMessage(e)
        }
        if (controller.signal.aborted) break
        batch = { ...batch, tasks: batch.tasks.map((other, i) => (i === index ? result : other)) }
        if (!batch.delivery) batch = { ...batch, delivery: collectionDeliveryStatus(batch.tasks) }
        if (batch.delivery !== 'pending' && index === targets.at(-1))
          batch = { ...batch, tasks: batch.tasks.map(releaseFirstPreview) }
        const receipt =
          only !== undefined &&
          task.supplement &&
          (result.needsInfo
            ? `「${task.title}」还需要补充。 ${result.needsInfo}`
            : result.candidate
              ? `「${task.title}」已完成起稿。`
              : '本次补充已保留，可以重试这张图。')
        updatedChat = {
          ...updatedChat,
          collectionBatch: batch,
          ...(receipt && {
            turns: [...updatedChat.turns, { id: turnId.current++, role: 'assistant', text: receipt }],
          }),
        }
        recordConversation(updatedChat)
      }
    } finally {
      if (pending.current === controller) {
        pending.current = null
        setRunningCollection(undefined)
        setRequesting(false)
      }
    }
  }

  const collectionQueued = collectionBatch?.tasks.some(
    (task) => !task.diagramId && !task.candidate && !task.error && !awaitsCollectionReply(task),
  )
  useEffect(() => {
    if (
      visible &&
      writable &&
      !historyLoading &&
      !requesting &&
      !saving &&
      collectionQueued &&
      !collectionBatch?.paused
    )
      void runCollection(conversation)
  }, [
    visible,
    writable,
    historyLoading,
    requesting,
    saving,
    collectionQueued,
    collectionBatch?.id,
    collectionBatch?.paused,
  ])

  function pauseCollection() {
    if (!collectionBatch || runningCollection === undefined) return
    recordConversation({ ...conversation, collectionBatch: { ...collectionBatch, paused: true,
      tasks: collectionBatch.tasks.map(releaseFirstPreview),
    } })
    pending.current?.abort()
  }

  function chooseSupplement(index: number) {
    if (!collectionBatch || !awaitsCollectionReply(collectionBatch.tasks[index])) return
    setSupplementTarget({ batchId: collectionBatch.id, index })
    setError('')
    field.current?.focus({ preventScroll: true })
  }

  async function supplyCollectionTask(index: number, answer: string, description: string) {
    if (!collectionBatch || !writable) return
    if (review || crossPending) {
      setError('请先应用或关闭当前预览。')
      return
    }
    let task: AiCollectionTask
    try {
      task = withCollectionReply(collectionBatch.tasks[index], answer, attachments)
    } catch (e) {
      setError(collectionMessage(e))
      return
    }
    const turn: AiTurn = {
      id: turnId.current++,
      role: 'user',
      text: description || `为「${task.title}」补充资料`,
      files: attachments.map(({ name }) => name),
    }
    setPrompt('')
    setError('')
    setAttachments([])
    setSupplementTarget(undefined)
    followTranscript.current = true
    await runCollection(
      {
        ...conversation,
        turns: [...turns, turn],
        collectionBatch: {
          ...collectionBatch,
          tasks: collectionBatch.tasks.map((item, i) => (i === index ? task : item)),
        },
      },
      index,
    )
  }

  async function requestBatchReview(
    batch: AiCollectionBatch,
    description: string,
    intent: 'check' | 'edit',
    files: AiAttachment[],
    signal: AbortSignal,
    rule?: string,
    reviewTasks = batch.tasks,
    reviewBrief?: string,
  ) {
    const original = reviewBrief ?? batch.source?.brief ?? turns.findLast((turn) => turn.role === 'user' && turn.id < batch.turnId)?.text
    const context = [...new Set([original, batch.source ? undefined : brief, batch.facts].filter(Boolean))]
      .join('\n\n')
      .slice(0, AI_PROMPT_LIMIT)
    const tasks = reviewTasks.filter(
      (task) => task.candidate || documents.some(({ id }) => id === task.diagramId),
    )
    const canvases = await Promise.all(
      tasks.map(async (task) =>
        localCanvasSchema.parse({
          document: task.candidate?.document ?? (engine?.getSnapshot().document.id === task.diagramId
            ? engine!.getSnapshot().document : await readDiagram(task.diagramId!)),
          selected: [],
        }),
      ),
    )
    if (!canvases.length) throw Error('集合里还没有可以检查的图纸。')
    const supplementalEvidence = Object.fromEntries(
      tasks.flatMap(({ supplement }, index) => {
        if (!supplement) return []
        const snippets = [
          ...supplement.replies.toReversed().map(({ question, answer }) => `${question}\n${answer}`),
          ...supplement.files
            .toReversed()
            .flatMap((file) => (file.type === 'text' ? [`${file.name}：${file.text}`] : [])),
        ].filter(Boolean)
        return snippets.length ? [[canvases[index].document.id, snippets.join('\n').slice(0, 1200)]] : []
      }),
    )
    const crossDiagram = {
      intent,
      purpose: rule ? 'ruleChange' : 'delivery',
      canvases,
      supplementalEvidence,
    } as const
    const answer = await requestCollection(
      {
        mode: 'chat',
        prompt: description,
        ...withRetiredRules,
        history: [],
        attachments: files,
        coursework: {
          brief: context || undefined,
          rules: [...effectiveRules, ...(batch.rules ?? [])].slice(-12),
          drawings: [],
        },
        crossDiagram,
      },
      signal,
    )
    if (answer.action !== 'crossReview' && answer.action !== 'question')
      throw Error('AI 没有返回整套图的检查结果。')
    const rows =
      answer.action === 'crossReview' ? compileCrossDiagramReview(crossDiagram, answer, description) : []
    const evidenceSources = [
      original ?? '',
      ...(batch.source ? [] : [brief]),
      ...effectiveRules,
      ...(batch.rules ?? []),
      ...files.flatMap((file) => (file.type === 'text' ? [file.text] : [])),
    ]
    return { answer, rows, purpose: crossDiagram.purpose, evidenceSources, supplementalEvidence }
  }

  async function reviewCollection(description: string, intent: 'check' | 'edit', rule?: string) {
    if (!collectionBatch || pending.current || savePending.current || historyLoading || readPending.current)
      return
    if (review || crossPending) {
      setError('请先应用或关闭当前预览。')
      return
    }
    const batch = collectionBatch
    automaticDelivery.current?.abort()
    automaticDelivery.current = null
    const sent: AiTurn = {
      id: turnId.current++,
      role: 'user',
      text: description,
      files: attachments.map(({ name }) => name),
    }
    const controller = new AbortController()
    pending.current = controller
    setPendingTurn(sent)
    setPrompt('')
    setError('')
    setRequesting(true)
    const files = [...(rule ? [] : batch.source?.attachments ?? references), ...attachments].slice(-AI_ATTACHMENT_COUNT)
    try {
      const { answer, rows, purpose } = await requestBatchReview(
        batch,
        description,
        intent,
        files,
        controller.signal,
        rule,
      )
      if (controller.signal.aborted) return
      const responseId = turnId.current++
      const crossPreview = rows.some((row) => row.candidate)
        ? { turnId: responseId, rows, applied: [], rule }
        : undefined
      recordConversation({
        ...conversation,
        references: [...references, ...attachments].slice(-AI_ATTACHMENT_COUNT),
        collectionBatch:
          batch.delivery === 'pending' && rows.length === batch.tasks.length
            ? { ...batch, delivery: 'checked', tasks: batch.tasks.map(releaseFirstPreview) }
            : batch,
        crossPreview,
        turns: [
          ...turns,
          sent,
          {
            id: responseId,
            role: 'assistant',
            text: rows.length ? describeCrossDiagramReview(answer.message, rows) : answer.message,
            crossResult: rows.length ? crossResultOf(answer.message, rows, purpose) : undefined,
            deliveryCollectionId: batch.id,
          },
        ],
      })
      setAttachments([])
    } catch (e) {
      if (!controller.signal.aborted) {
        setPrompt(description)
        setError(collectionMessage(e))
      }
    } finally {
      if (pending.current === controller) {
        pending.current = null
        setPendingTurn(undefined)
        setRequesting(false)
      }
    }
  }

  useEffect(
    () => () => {
      automaticDelivery.current?.abort()
      automaticDelivery.current = null
    },
    [conversation.id, collectionBatch?.id],
  )

  useEffect(() => {
    if (
      !writable ||
      historyLoading ||
      requesting ||
      saving ||
      collectionBatch?.delivery !== 'pending' ||
      automaticDelivery.current ||
      deliveryResult
    )
      return
    const batch = collectionBatch
    const chatId = conversation.id
    const controller = new AbortController()
    automaticDelivery.current = controller
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(16000)])
    const files = batch.source?.attachments ?? references.slice(-AI_ATTACHMENT_COUNT)
    const scope = backgroundDeliveryScope(batch, files, effectiveRules)
    const suspects = scope.findings.flatMap(({ task, issues }) => issues.slice(0, 3)
      .map((issue) => task.title + ' · ' + issue))
    const scopes = scope.tasks.flatMap(({ title, sceneChecks }) => {
      const checks = describeSceneChecks(sceneChecks).slice(0, 3)
      return checks.length ? ['「' + title + '」：' + checks.join('；')] : []
    })
    const description = [
      scope.focused
        ? '这次只核对输入图上的下列线索，不审查其他问题。先根据原文确认线索描述的具体行为，再检查图上是否已表达。只有原文明确要求该行为且现图与之不符，才返回 change，同一行给出 operations 和一段直接支持修改的原句 evidence。没有找到支持这项改动的原句时返回 keep。有明确要求但业务事实需要用户决定时才返回 review 并说明疑问。'
        : automaticDeliveryPrompt,
      scope.focused && '各图任务要求：\n' + scope.tasks.map(({ title, requirements }) =>
        '「' + title + '」：' + requirements.slice(0, Math.floor(3400 / scope.tasks.length))).join('\n'),
      scopes.length && '各图场景要求：\n' + scopes.join('\n'),
      suspects.length && '请从原材料核实这些线索是否适用于对应图纸。\n' + suspects.join('\n'),
    ].filter(Boolean).join('\n')
    void requestBatchReview(batch, description.slice(0, AI_PROMPT_LIMIT), 'edit', scope.files, signal, undefined,
      scope.tasks, scope.brief)
      .then(({ answer, rows, evidenceSources, supplementalEvidence }) => {
        if (controller.signal.aborted) return
        if (answer.action !== 'crossReview' || rows.length !== scope.tasks.length) {
          setDeliveryResult({ chatId, batch, question: answer.action === 'question' ? answer.message : undefined })
          return
        }
        setDeliveryResult({
          chatId,
          batch,
          rows: groundBackgroundDelivery(rows, evidenceSources, supplementalEvidence, scope.rowEvidence),
        })
      })
      .catch(() => {
        if (!controller.signal.aborted) setDeliveryResult({ chatId, batch })
      })
      .finally(() => {
        if (automaticDelivery.current === controller) automaticDelivery.current = null
      })
  }, [
    writable,
    historyLoading,
    requesting,
    saving,
    conversation.id,
    collectionBatch,
    deliveryResult,
  ])

  useEffect(() => {
    if (!deliveryResult) return
    const { chatId, batch } = deliveryResult
    if (
      chatId !== conversation.id ||
      batch.id !== collectionBatch?.id ||
      collectionBatch.delivery !== 'pending'
    ) {
      setDeliveryResult(undefined)
      return
    }
    if (
      !writable ||
      historyLoading ||
      requesting ||
      saving ||
      pending.current ||
      savePending.current
    )
      return
    const rows = deliveryResult.rows?.filter(({ base }) => {
      const original = batch.tasks.find((task) => task.candidate?.document.id === base.id)
      return collectionBatch.tasks.some(
        (task) =>
          task.diagramId === base.id ||
          (task.candidate && task.candidate.document === original?.candidate?.document),
      )
    })
    const published = finishBackgroundDelivery(collectionBatch, rows, deliveryResult.question)
    const next: AiConversation = {
      ...conversation,
      collectionBatch: published,
    }
    if (published.decisions?.length)
      next.turns = [...turns, { id: turnId.current++, role: 'assistant', text: published.decisions[0].question, deliveryCollectionId: batch.id }]
    setDeliveryResult(undefined)
    recordConversation(next)
  }, [
    deliveryResult,
    conversation,
    collectionBatch,
    writable,
    historyLoading,
    requesting,
    saving,
  ])

  async function saveCollection() {
    if (!collectionBatch || crossPending || pending.current || savePending.current || !writable) return
    const ready = collectionBatch.tasks.flatMap((task) =>
      task.candidate && !task.preparingPreview && !task.diagramId ? [task.candidate.document] : [],
    )
    if (!ready.length) return
    savePending.current = true
    setSaving(true)
    setError('')
    try {
      const { ids, opened } = await onSaveCollection(collectionBatch.id, collectionBatch.title, ready)
      const saved = new Set(ids)
      recordConversation({
        ...conversation,
        diagramIds: [...new Set([...diagramIds, ...ids])],
        collectionBatch: {
          ...collectionBatch,
          tasks: collectionBatch.tasks.map((task) =>
            task.candidate && saved.has(task.candidate.document.id)
              ? {
                  ...task,
                  diagramId: task.candidate.document.id,
                  candidate: undefined,
                  deliveryUndo: undefined,
                }
              : task,
          ),
        },
        turns: [
          ...turns,
          {
            id: turnId.current++,
            role: 'assistant',
            text: opened
              ? `已保存到「${collectionBatch.title}」。`
              : `已保存到图纸库的「${collectionBatch.title}」，可从图纸库打开。`,
          },
        ],
      })
    } catch (e) {
      setError(collectionMessage(e))
    } finally {
      savePending.current = false
      setSaving(false)
    }
  }

  async function answerDelivery(batch: AiCollectionBatch, reply: string) {
    const [decision, ...remaining] = batch.decisions!
    const intent = deliveryReplyIntent(reply)
    const controller = new AbortController()
    pending.current = controller
    setRequesting(true)
    setError('')
    const user: AiTurn = { id: turnId.current++, role: 'user', text: reply, files: attachments.map(f => f.name) }
    setPendingTurn(user)
    let tasks = batch.tasks
    let receipt = ''
    let proposal = decision.proposal
    try {
      if (intent === 'skip') {
        proposal = undefined
        receipt = '好的，保留当前图纸。'
      } else if (!proposal || intent !== 'accept') {
        proposal = undefined
        const focused = decision.diagramId ? tasks.filter(task =>
          (task.diagramId ?? task.candidate?.document.id) === decision.diagramId) : tasks
        if (!focused.length) throw Error('这张图纸已移出当前集合。')
        if (decision.diagramId) {
          const original = focused[0]
          const supplemented = { ...original, supplement: collectionSupplement(original, decision.question, reply, attachments) }
          tasks = tasks.map(task => task === original ? supplemented : task)
        }
        const instruction = `用户正在回答「${decision.question}」\n用户回复：${reply}\n只按这次明确的选择修改相关图纸，change 的 evidence 逐字引用用户本次答复。询问或解释不授权改图，答复仍有歧义时返回具体问题。`
        const result = await requestBatchReview({ ...batch, tasks: focused }, instruction, 'edit',
          [...(batch.source?.attachments ?? references), ...attachments].slice(-AI_ATTACHMENT_COUNT), controller.signal)
        if (controller.signal.aborted) return
        if (result.answer.action === 'question') {
          remaining.unshift({ diagramId: decision.diagramId, question: result.answer.message })
        } else {
          const changes = result.rows.filter(row => row.candidate)
          // A scoped answer can authorize its own edit. For a collection-wide
          // clarification, show each changed drawing's proposal before applying it.
          const edit = changes.length === 1 ? changes[0] : undefined
          const authorization = edit?.evidence?.replace(/^[「“"]|[」”"]$/gu, '').trim()
          if (decision.diagramId && edit?.candidate && authorization && reply.includes(authorization))
            proposal = { base: edit.base, candidate: edit.candidate }
          const followups = result.rows.filter(row => row.base.id !== proposal?.base.id)
            .flatMap(row => deliveryQuestion(row) ?? [])
          remaining.unshift(...followups)
          const note = result.rows.find(row => row.status === 'review' && !deliveryQuestion(row))
          if (note) receipt = note.reason
          else if (!proposal && !followups.length) receipt = '已按你的答复核对，图纸无需调整。'
        }
      }
      if (proposal) {
        const { base, candidate } = proposal
        const task = tasks.find(t => (t.diagramId ?? t.candidate?.document.id) === base.id)
        if (!task) throw Error('这张图纸已移出当前集合。')
        const target = task.diagramId ? (currentDocument?.id === base.id && engine ? engine : await openDiagram(base.id)) : undefined
        target?.flushEdit()
        const current = target?.getSnapshot().document ?? task.candidate?.document
        if (!current || localEditBaseError(current, base)) {
          remaining.unshift({ diagramId: base.id, question: `「${base.title}」已更新。对于原建议“${decision.question.slice(0, 180)}”，你希望最新版怎么改？` })
          receipt = '已保留你最新的修改。'
        } else {
          if (target && applyLocalEdit(target, base, candidate))
            onLocalEditApplied?.(base, target.getSnapshot().document)
          tasks = tasks.map(t => t === task ? { ...t, deliveryNote: undefined,
            ...(t.candidate && { candidate, deliveryUndo: { turnId: user.id, candidate: t.candidate } }) } : t)
          receipt = `已更新「${base.title}」。`
        }
      }
      const next = remaining[0]?.question
      recordConversation({ ...conversation, collectionBatch: { ...batch, tasks, decisions: remaining },
        turns: [...turns, user, { id: turnId.current++, role: 'assistant', text: [receipt, next].filter(Boolean).join('\n\n'),
          deliveryCollectionId: batch.id }] })
      setPrompt('')
      setAttachments([])
    } catch (error) {
      if (!controller.signal.aborted) setError(collectionMessage(error))
    } finally {
      if (pending.current === controller) {
        pending.current = null
        setRequesting(false)
        setPendingTurn(undefined)
      }
    }
  }

  // Use the same decision for the send path and the disclosure above the input.
  const illustrationFor = (text: string) => illustrationIntent(text, {
    freeCanvas: (activeDocument ?? currentDocument)?.diagramType === 'free',
    preview: !review ? undefined : review.mode !== 'generate' ? 'other' :
      review.freeArt ? 'art' : review.avatar ? 'avatar' : 'other',
    selection: !!selection?.length,
    blocked: !!(attachments.length || supplying || targetChoices || dfdReview || crossPending),
    continuing: !!(turns.at(-1)?.question || collectionBatch?.decisions?.length || turns.at(-1)?.collectionQuestion),
  })

  const submit = async (
    event?: FormEvent, retry = false, chosen?: ChatDiagram,
    splitSource?: { prompt: string; boundary: DfdContext },
  ) => {
    event?.preventDefault()
    if (retry && failedTurn) {
      splitSource = failedTurn.splitSource
      chosen = failedTurn.chosen
    }
    const imageOnly = !review && attachments.length > 0 && attachments.every(({ type }) => type === 'image')
    const entered = prompt.trim() || (imageOnly ? '按图复现，请生成可编辑预览。' : '')
    const index = !chosen && !splitSource && targetChoices ? targetChoiceIndex(entered) : undefined
    const ordinal = index !== undefined ? targetChoices?.diagrams[index] : undefined
    if (ordinal) chosen = ordinal
    const description = splitSource?.prompt ?? (chosen && targetChoices ? targetChoices.prompt : entered)
    const routingText = temporaryRoutingText(description)
    const explicitArt = description.startsWith(freeArtPrefix)
    const imageRedraw = !explicitArt && !chosen && !splitSource && asksToRedrawImage(routingText) &&
      [...references, ...attachments].some(({ type }) => type === 'image')
    const coreScope = /(?:^|\n)本轮只画的核心范围[：:]\s*([^\r\n]+)$/u.exec(description)?.[1]?.trim()
    if (
      (!description && !attachments.length) ||
      description === freeArtPrefix ||
      historyLoading ||
      pending.current ||
      savePending.current ||
      readPending.current ||
      createdId ||
      dfdReview
    )
      return
    if (index !== undefined && !ordinal) {
      setError(`请选择第 1 至第 ${targetChoices!.diagrams.length} 张图，或点击下方的图名。`)
      return
    }
    if (/本轮只画的核心范围[：:]\s*$/u.test(description)) {
      setError('请写出本轮先画的范围，例如「退款审核到退款回执」，再发送。')
      return
    }
    if (coreScope && coreScope.length > 180) {
      setError('核心范围最多 180 字。请用一句话指定起止场景。')
      return
    }
    if (retry && (!failedTurn || failedTurn.chat !== conversation || failedTurn.turn.text !== description ||
      failedTurn.attachments !== attachments || failedTurn.current?.id !== currentDocument?.id ||
      failedTurn.current?.revision !== currentDocument?.revision)) {
      setFailedTurn(undefined)
      setError('图纸或输入已更新。请核对目标后重新发送这条消息。')
      return
    }
    setFailedTurn(undefined)
    setAttachmentError('')
    if (explicitArt && attachments.length) {
      setAttachmentError('自由绘图使用文字描述。请移除附件，或删除开头的「自由绘图」前缀后按图生成。')
      return
    }
    const avatarBase = review?.mode === 'generate' ? review.avatar : undefined
    const artBase = review?.mode === 'generate' ? review.freeArt : undefined
    if (review && (artBase || avatarBase) && !chosen && !splitSource && !attachments.length && asksPreviewPathCount(description)) {
      const { id: scopeId, nodes } = review.candidate.document
      const count = nodes.filter(node => node.vectorPath).length
      recordConversation({ ...conversation, turns: [...turns,
        { id: turnId.current++, role: 'user', text: description, scopeId },
        { id: turnId.current++, role: 'assistant', text: `当前预览有 ${count} 条可编辑的矢量路径。`, scopeId },
      ] })
      setPrompt('')
      setError('')
      return
    }
    const route = chosen || splitSource || imageRedraw ? undefined : illustrationFor(routingText)
    let art = route === 'revise' || route === 'create' ? route : undefined
    if (route === 'classify') {
      const controller = new AbortController()
      pending.current = controller
      setRequesting(true)
      setError('')
      try {
        const response = await fetch(AI_DIAGRAM_PATH, {
          method: 'POST', headers: { 'content-type': 'application/json' }, signal: controller.signal,
          body: chatRequestBody({
            mode: 'chat', prompt: routingText, history: [], attachments: [], routing: { drawing: true },
          }),
        })
        if (response.ok && drawingRouteSchema.parse(await response.json()).intent === 'illustration') art = 'create'
      } catch {
        // Uncertain intent stays with the ordinary conversation.
      } finally {
        if (pending.current === controller) {
          pending.current = null
          setRequesting(false)
        }
      }
      if (controller.signal.aborted) return
    }
    const avatarRevision = route === 'reviseAvatar'
    const avatarCreation = route === 'avatar'
    const illustrationCreation = art === 'create' || avatarCreation
    const illustrationRevision = art === 'revise' || avatarRevision
    const explicitCreation = illustrationCreation || startsDrawingRequest(routingText)
    const decision = collectionBatch?.decisions?.[0]
    const lastQuestion = decision ? turns.findLast(t => t.deliveryCollectionId === collectionBatch?.id && t.text.endsWith(decision.question)) : undefined
    const namedDifferentDrawing = decision?.diagramId && collectionBatch?.tasks.some(task => {
      if ((task.diagramId ?? task.candidate?.document.id) === decision.diagramId) return false
      const number = task.title.match(/^图\s*\d+(?:[.．-]\d+)+/u)?.[0]
      return description.includes(task.title) || (number && description.match(/图\s*\d+(?:[.．-]\d+)+/gu)?.includes(number))
    })
    if (routingText && decision && collectionBatch && lastQuestion && !turns.some(t => t.id > lastQuestion.id && t.role === 'user') &&
        !namedDifferentDrawing && !chosen && !splitSource && !review && !crossPending && !supplying && !explicitCreation && !wantsCollection(routingText) &&
        !crossDiagramIntent(routingText) &&
        !/^(?:请|帮我)?(?:介绍|解释|新建|画一|另画|重新生成)|^(?:补充|新增)课设规则/u.test(description)) {
      if (!writable) { setError('请在可保存的工作台窗口回复。'); return }
      await answerDelivery(collectionBatch, description)
      return
    }
    const splitDocument = engine?.getSnapshot().document ?? currentDocument
    if (!art && !splitSource && !attachments.length && splitDocument && asksToSplitDrawing(routingText, splitDocument.diagramType)) {
      const plan = describeSplit(splitDocument)
      if (plan) {
        if (review || crossPending) {
          setError('请先处理现有预览，再拆分当前图。')
          return
        }
        recordConversation({
          ...conversation, turns: [...turns,
            { id: turnId.current++, role: 'user', text: description, scopeId: plan.id },
            { id: turnId.current++, role: 'assistant', text: '请选择要先处理的分图。', scopeId: plan.id, split: plan },
          ],
        })
        setPrompt('')
        setError('')
        return
      }
    }
    const suggestion = !attachments.length && /^(?:那(?:就)?|好[，,]?)?\s*(?:按|照|用)\s*第\s*([1-9]\d?|[一二三四五六七八九十])\s*条(?:建议)?(?:改|修|处理|调整)(?:吧|一下)?[。！!]?$/u.exec(description)
    const lastCritique = turns.at(-1)?.critique ?? turns.findLast(({ critique }) => critique && critique.documentId === currentDocument?.id)?.critique
    if (suggestion && lastCritique) {
      const order = Number(suggestion[1]) || '一二三四五六七八九十'.indexOf(suggestion[1]) + 1
      await previewCritique(lastCritique, order - 1, description)
      return
    }
    const rule =
      !attachments.length && /^(?:补充|新增)课设规则\s*[:：]/u.test(description) ? explicitRuleText(description) : undefined
    if (rule) {
      if (rule.length > 1000 || (!rules.includes(rule) && rules.length >= 12)) {
        setError('每条课设规则最多 1000 字，一个对话最多补充 12 条。')
        return
      }
      const userId = turnId.current++,
        assistantId = turnId.current++
      recordConversation({
        ...conversation,
        rules: rules.includes(rule) ? rules : [...rules, rule],
        ruleRevisions: retiredRules.filter(({ retired, scopeId }) => scopeId || retired !== rule),
        turns: [
          ...turns,
          { id: userId, role: 'user', text: description },
          { id: assistantId, role: 'assistant', text: '这条规则会用于本对话接下来的画图与改图。' },
        ],
      })
      setPrompt('')
      setError('')
      return
    }
    const supplement =
      art ? undefined : supplying && supplementTarget
        ? { index: supplementTarget.index, answer: description }
        : collectionBatch && collectionReplyTarget(collectionBatch, description)
    if (supplement) {
      if ('error' in supplement) setError(supplement.error)
      else await supplyCollectionTask(supplement.index, supplement.answer, description)
      return
    }
    if (!illustrationCreation && !illustrationRevision && !imageRedraw && (wantsCollection(routingText) || (!explicitCreation && turns.at(-1)?.collectionQuestion))) {
      if (!writable) {
        setError('请在可保存的工作台窗口生成整套图。')
        return
      }
      if (review || crossPending) {
        setError('请先应用或关闭当前预览。')
        return
      }
      if (collectionBatch?.tasks.some((task) => !!task.candidate && !task.diagramId)) {
        setError('请先保存这批图，随后可以生成新的集合。')
        return
      }
      await planCollection(description, !!turns.at(-1)?.splitPlanning)
      return
    }
    let intent = chosen || splitSource || imageRedraw || illustrationCreation || illustrationRevision ? undefined : crossDiagramIntent(routingText)
    const collectionSelected = collectionBatch?.tasks.some(
      (task) => task.diagramId && task.diagramId === currentDocument?.id,
    )
    const latestReview = turns.findLast((turn) => turn.deliveryCollectionId)
    const collectionContext =
      collectionBatch &&
      (collectionSelected ||
        (latestReview?.deliveryCollectionId === collectionBatch.id &&
          !currentDocument?.nodes.length &&
          !currentDocument?.edges.length) ||
        (collectionBatch.tasks.some((task) => task.candidate) &&
          !collectionBatch.tasks.some((task) => task.diagramId)))
    const namedLibraryCharts = documents.filter(({ title }) => title.length >= 2 && routingText.includes(title))
    const known = [...new Map([...(activeChart ? [activeChart] : []), ...chatDiagrams, ...namedLibraryCharts].map((item) => [item.id, item])).values()]
    let targeted = illustrationRevision ? undefined :
      illustrationCreation || splitSource || imageRedraw ? { action: 'new' as const } :
      chosen ? { action: 'target' as const, diagram: chosen } : chatTarget(routingText, known, activeChart)
    let routedCharts = namedLibraryCharts.length >= 2 ? namedLibraryCharts : chatDiagrams
    let routedCritique = false
    const pick = (diagrams: ChatDiagram[]) => {
      recordConversation({ ...conversation, targetChoice: { prompt: description, diagrams } })
      setError('请确认本轮要处理哪张图。')
    }
    if (targeted?.action === 'choose' && !intent) {
      pick(targeted.diagrams)
      return
    }
    if (!chosen && !intent && !targeted && !/当前|选中/u.test(description) && asksForCritique(routingText)) {
      const repeated = namedLibraryCharts.filter(({ title }) => namedLibraryCharts.filter((item) => item.title === title).length > 1)
      if (repeated.length) {
        pick(repeated)
        return
      }
    }
    if (!chosen && !intent && !targeted && !review && !crossPending && shouldResolveChatScope(routingText, known)) {
      const candidates = known.slice(0, AI_CROSS_DIAGRAM_LIMIT)
      const controller = new AbortController()
      pending.current = controller
      setError('')
      setRequesting(true)
      try {
        const response = await fetch(AI_DIAGRAM_PATH, {
          method: 'POST', headers: { 'content-type': 'application/json' }, signal: controller.signal,
          body: chatRequestBody({
            mode: 'chat', prompt: description, attachments: [],
            history: selectAiHistory(effectiveTurns, activeChart?.id, description).slice(-4),
            routing: { activeId: activeChart?.id, diagrams: candidates },
          }),
        })
        if (!response.ok) throw Error('无法确认本轮图纸。')
        const { intent: decision, ids } = aiRouteDecisionSchema.parse(await response.json())
        const matches = ids.flatMap((id) => candidates.filter((item) => item.id === id))
        if (decision === 'choose' || (decision === 'ordinary' && matches.length > 1)) {
          pick(matches.length ? matches : candidates)
          return
        }
        if (decision === 'checkMultiple' || decision === 'editMultiple') {
          routedCharts = matches
          intent = decision === 'editMultiple' && /改|更新|同步/u.test(description) &&
            !/先别改|别改|不要改|只检查|只核对/u.test(description) ? 'edit' : 'check'
        } else {
          if (matches.length === 1) targeted = { action: 'target', diagram: matches[0] }
          routedCritique = decision === 'critique'
        }
      } catch {
        if (!controller.signal.aborted) pick(candidates)
        return
      } finally {
        if (pending.current === controller) {
          pending.current = null
          setRequesting(false)
        }
      }
      if (controller.signal.aborted) return
    }
    const sharedRule =
      !illustrationRevision && collectionContext && (!targeted || intent === 'edit') && collectionRuleChange(routingText)
    if (collectionContext && ((intent && routedCharts === chatDiagrams) || sharedRule)) {
      followTranscript.current = true
      await reviewCollection(description, intent ?? 'edit', sharedRule ? description : undefined)
      return
    }
    if (crossPending || (intent && review)) {
      setError('请先应用或放弃待处理的预览。')
      return
    }
    if (intent && (routedCharts.length < 2 || routedCharts.length > AI_CROSS_DIAGRAM_LIMIT)) {
      setError(`跨图检查需要本对话关联 2–${AI_CROSS_DIAGRAM_LIMIT} 张可用图纸。`)
      return
    }
    const target = intent ? undefined : targeted
    if (
      target?.action === 'missing' &&
      (review?.mode !== 'generate' || !description.includes(diagramDefinitions[review.kind].name))
    ) {
      setError('当前对话里没有这张图。请先打开要修改的图纸。')
      return
    }
    const previewDiscussion = !!(artBase || avatarBase) && artworkDiscussion(routingText) &&
      !/(?:当前|这张)画布|选中|原图|已保存/u.test(description)
    const explicitCanvas = !previewDiscussion && /(?:当前|这张)(?:画布|图纸|图)|选中的/u.test(description)
    const previousTurn = turns.at(-1)
    const newDrawing =
      target?.action === 'new' ||
      (!intent && !target && !review && !explicitCanvas && previousTurn?.question && previousTurn.newDrawing)
    const targetId =
      target?.action === 'target'
        ? target.diagram.id
        : review?.mode === 'edit' && !explicitCanvas
          ? review.base.id
          : !target && !explicitCanvas && previousTurn?.question && previousTurn.scopeId && !review
            ? previousTurn.scopeId
            : currentDocument?.id
    if (
      review &&
      (target?.action === 'new' ||
        (review.mode === 'edit' && review.base.id !== targetId) ||
        (review.mode === 'generate' && !illustrationRevision && (target?.action === 'target' || explicitCanvas)))
    ) {
      setError('请先保存、应用或放弃这份预览，再处理下一张图。')
      return
    }
    setError('')
    const sent = {
      id: turnId.current++,
      role: 'user' as const,
      text: description,
      files: attachments.map((file) => file.name),
    }
    const files = [...references, ...attachments].slice(-AI_ATTACHMENT_COUNT)
    const draftPreview = review?.mode === 'generate' ? review : undefined
    const scopeId = intent
      ? undefined
      : newDrawing
        ? target?.action === 'new'
          ? `draft:${sent.id}`
          : previousTurn?.scopeId
        : (draftPreview?.candidate.document.id ?? targetId)
    const controller = new AbortController()
    pending.current = controller
    field.current?.focus({ preventScroll: true })
    followTranscript.current = true
    setPendingTurn(sent)
    setPrompt('')
    setRequesting(true)
    let failure: AiFailure | undefined
    let retryTarget: string | undefined
    let basis = ''
    let requestDocument: Diagram | undefined
    try {
      const referenceFor = (prompt: string) => {
        const dfd = dfdDecompositionRequest(prompt, activeChart)
        if (dfd) return { ...dfd, kind: 'dfd' as const }
        const component = compositeComponentReferenceRequest(prompt)
        if (component) return { ...component, kind: 'component' as const }
        const sequence = communicationSequenceReferenceRequest(prompt)
        if (sequence) return { ...sequence, kind: 'sequence' as const }
        const klass = objectClassReferenceRequest(prompt)
        if (klass) return { ...klass, kind: 'class' as const }
      }
      const referencePrompt =
        newDrawing && previousTurn?.question && previousTurn.scopeId
          ? turns.findLast(
              (turn) =>
                turn.role === 'user' && turn.scopeId === previousTurn.scopeId && referenceFor(turn.text),
            )?.text
          : undefined
      const referenceRequest = newDrawing && !illustrationCreation && !splitSource && !imageRedraw
        ? (referenceFor(description) ?? (referencePrompt && referenceFor(referencePrompt)))
        : undefined
      let objectClassReference: AiChatRequest['objectClassReference']
      let communicationSequenceReference: AiChatRequest['communicationSequenceReference']
      let compositeComponentReference: AiChatRequest['compositeComponentReference']
      let dfdContextReference: AiChatRequest['dfdContextReference'] = splitSource?.boundary
      const priorBoundary = newDrawing && previousTurn?.question && !target ? previousTurn.dfdSplitContext : undefined
      if (priorBoundary?.parentDiagramId) {
        const parent = engine?.getSnapshot().document.id === priorBoundary.parentDiagramId
          ? engine.getSnapshot().document : await readDiagram(priorBoundary.parentDiagramId)
        const context = priorBoundary.parentNumber ? readDfdProcessContext(parent, priorBoundary.parentNumber, priorBoundary.parentProcessId) : readDfdContext(parent)
        if (!context || JSON.stringify(context) !== JSON.stringify(priorBoundary))
          throw Error('父图的边界或加工已更新。请回到父图重新生成拆图方案。')
        dfdContextReference = context
      } else if (referenceRequest && referenceRequest.kind === 'dfd' && referenceRequest.requiresContext) {
        if ('process' in referenceRequest) {
          const source = engine?.getSnapshot().document ?? currentDocument
          if (!source || source.diagramType !== 'dfd' || !referenceRequest.process)
            throw Error('请打开父数据流图，并用名称或编号指定要分解的加工。')
          engine?.flushEdit()
          dfdContextReference = readDfdProcessContext(engine?.getSnapshot().document ?? source, referenceRequest.process)
        } else {
          const active = currentDocument?.diagramType === 'dfd' && currentDocument.dfdLevel === 'context'
          ? currentDocument : undefined
          if (active && (!referenceRequest.title || referenceRequest.title === active.title)) {
            engine?.flushEdit()
            dfdContextReference = readDfdContext(engine?.getSnapshot().document ?? active)
            if (!dfdContextReference) throw Error('当前上下文图有未完成的数据流，请先核对画布上的数据流名称和连接端点。')
          } else if (!referenceRequest.current) {
            const candidates = chatDiagrams.filter(({ kind, id, title }) =>
              kind === 'dfd' && id !== active?.id && (!referenceRequest.title || title === referenceRequest.title),
            )
            const contexts = (await Promise.all(candidates.map(async ({ id }) => readDfdContext(await readDiagram(id)))))
              .filter((context) => context !== undefined)
            if (contexts.length > 1) throw Error('有多张上下文图，请先打开其中一张，或用书名号指定图名。')
            dfdContextReference = contexts[0]
          }
          if (!dfdContextReference) throw Error('请先打开或保存顶层数据流图，再生成它的分解图。')
        }
      } else if (referenceRequest && referenceRequest.kind !== 'dfd') {
        const type = referenceRequest.kind
        const hasContents = (doc?: Diagram) =>
          doc?.nodes.some(
            (node) =>
              node.label.trim() &&
              (type === 'class'
                ? node.classifier
                : node.kind === (type === 'component' ? 'component' : 'lifeline')),
          )
        const candidates = chatDiagrams.filter((item) => item.kind === type)
        const title = referenceRequest.title
        const named = title ? candidates.filter((item) => item.title === title) : []
        const useCurrent = hasContents(currentDocument) && (title ? currentDocument?.title === title : true)
        let source: Diagram | undefined
        if (useCurrent) {
          engine?.flushEdit()
          source = engine?.getSnapshot().document ?? currentDocument
        } else if (!referenceRequest.current && (title ? named.length === 1 : candidates.length === 1)) {
          source = await readDiagram((title ? named : candidates)[0].id)
        }
        if (source && hasContents(source)) {
          if (type === 'class') objectClassReference = readObjectClassReference(source)
          else if (type === 'sequence')
            communicationSequenceReference = readCommunicationSequenceReference(source)
          else if (referenceRequest.kind === 'component') {
            const snapshot = source.id === currentDocument?.id ? engine?.getSnapshot() : undefined
            const selected =
              snapshot?.selection.length === 1
                ? source.nodes.find((node) => node.id === snapshot.selection[0] && node.kind === 'component')
                    ?.label
                : undefined
            compositeComponentReference = readCompositeComponentReference(
              source,
              referenceRequest.focus ?? selected,
            )
          }
        } else if (!files.length || referenceRequest.current) {
          const name = diagramDefinitions[type].name
          throw Error(`请打开要参考的${name}，或用书名号写出本对话中已有的${name}名称。`)
        }
      }
      const crossDiagram = intent && {
        intent,
        canvases: await Promise.all(
          routedCharts.map(async ({ id }) =>
            localCanvasSchema.parse({ document: await readDiagram(id), selected: [] }),
          ),
        ),
      }
      const targetEngine =
        intent || newDrawing || draftPreview
          ? undefined
          : targetId && targetId !== currentDocument?.id
            ? await openDiagram(targetId)
            : engine
      targetEngine?.flushEdit()
      const snapshot = targetEngine?.getSnapshot()
      const pendingEdit = review?.mode === 'edit' ? review : undefined
      if (pendingEdit) {
        if (!snapshot) throw Error('原图无法读取，请检查图纸是否还在。')
        assertLocalEditBase(snapshot.document, pendingEdit.base)
      }
      const editDocument = review?.candidate.document ?? snapshot?.document
      const selected = editDocument ? selectionOf(editDocument, snapshot?.selection.slice(0, 100) ?? []) : []
      const reference = editDocument && !illustrationRevision && !intent && !newDrawing && !attachments.length
        ? resolveRecentElement(editDocument, description, previousTurn, !!review, selected) : undefined
      if (reference?.action === 'question' && editDocument) {
        recordConversation({ ...conversation, turns: [...turns,
          { ...sent, scopeId: editDocument.id },
          { id: turnId.current++, role: 'assistant', text: reference.question, scopeId: editDocument.id,
            question: true, elementClarification: reference.clarification },
        ] })
        return
      }
      const elementTarget = reference?.action === 'target' ? reference.id : undefined
      const isCritiqueRequest = !illustrationRevision && !elementTarget && !intent && !newDrawing && (routedCritique || asksForCritique(routingText))
      const canvas = editDocument && localCanvasSchema.safeParse({
        document: editDocument, selected: elementTarget ? [elementTarget] : selected,
      }).data
      if (review && !canvas) throw Error('这份预览暂时无法继续修改。可以先保存后在画布中调整。')
      const document = editDocument ?? (intent || newDrawing ? undefined : currentDocument)
      const selectionCritique = isCritiqueRequest && wantsSelectionCritique(description)
      if (selectionCritique && !canvas?.selected.length) throw Error('请先在当前图中选中要检查的图元，再发送这条消息。')
      const checkpoint = currentMemory
      const canCompact = turns.length >= (conversation.retryMemoryAfter ?? 0)
      const batch = canCompact ? planMemoryBatch(effectiveTurns, checkpoint?.through) : undefined
      const pressureBatch = canCompact && !batch ? planMemoryBatch(effectiveTurns, checkpoint?.through, true) : undefined
      const recallScopes = scopeId ? [scopeId] : crossDiagram?.canvases.map(({ document }) => document.id) ?? []
      const recalled = (!crossDiagram && recallAiTemporaryMaterial(effectiveTurns, scopeId, description)) ||
        recallAiRules(turns, recallScopes, description, checkpoint, retiredRules)
      const body: AiChatRequest = {
        mode: 'chat',
        prompt: reference?.action === 'target' ? reference.prompt : description,
        ...(previousTurn?.question && (!previousTurn.scopeId || previousTurn.scopeId === scopeId) &&
          { awaitingAnswer: true as const }),
        ...withRetiredRules,
        ...(coreScope && { coreScope }),
        ...(!intent && !newDrawing && canvas && (canvas.document.nodes.length || canvas.document.edges.length) &&
          isCritiqueRequest && {
            critique: selectionCritique ? 'selection' : 'drawing',
          }),
        history: selectAiHistory(effectiveTurns, scopeId, description, checkpoint?.through, !!(scopeId || batch || pressureBatch || recalled)),
        ...(scopeId && !crossDiagram && !intent && { taskHistory: collectTaskHistory(turns, scopeId, description, retiredRules) }),
        memoryContext: checkpoint || batch || pressureBatch || recalled
          ? { scopeId, checkpoint, batch, pressureBatch, recalled }
          : undefined,
        attachments: files,
        newAttachmentCount: attachments.length,
        objectClassReference,
        communicationSequenceReference,
        compositeComponentReference,
        dfdContextReference,
        crossDiagram,
        coursework:
          brief || effectiveRules.length || chatDiagrams.length
            ? {
                ...(brief && { brief }),
                ...(effectiveRules.length && { rules: effectiveRules }),
                drawings: chatDiagrams.slice(-20).map(({ title, kind }) => ({ title, kind })),
              }
            : undefined,
        current:
          document && (review || document.nodes.length || document.edges.length)
            ? {
                kind: document.diagramType,
                title: document.title,
                canvas,
                pending: !!review,
                ...(elementTarget && { elementTarget }),
                ...(draftPreview && { unpublished: true }),
              }
            : undefined,
      }
      retryTarget = body.current?.title
      requestDocument = snapshot?.document
      basis = requestBasis(body)
      if (retry && failedTurn?.basis !== basis)
        throw Error('本轮使用的图纸、选区或资料已更新。请核对后重新发送。')
      const vectorEdit = canvas?.document.diagramType === 'free' && !draftPreview &&
        canvas.document.nodes.some(n => n.vectorPath) && !attachments.length &&
        !isCritiqueRequest && !crossDiagram && !elementTarget && !artworkDiscussion(routingText) && wantsVectorFill(description)
      const onlySelected = /选中|选区|这(?:个|条|些|几条)路径|selected/iu.test(description)
      if (vectorEdit && onlySelected && !canvas.selected.length) throw Error('请先选中要换色的矢量路径。')
      if (vectorEdit && onlySelected && (snapshot?.selection.length ?? 0) > 100)
        throw Error('请缩小选区后分次换色。')
      const vectorMap = vectorEdit
        ? mapVectorRegions(canvas.document, description, onlySelected ? canvas.selected : [])
        : undefined
      const request: AiChatRequest = art
        ? { mode: 'chat', prompt: description, freeArt: art === 'revise' ? { base: artBase } : { agent: true }, history: [], attachments: [] }
        : avatarCreation || avatarRevision
          ? { mode: 'chat', prompt: description, avatar: { base: avatarBase }, history: [], attachments: [] }
          : vectorMap
            ? { mode: 'chat', prompt: description, vectorView: vectorMap.view, history: [], attachments: [] }
            : body
      let response: Response
      try {
        response = await fetch(AI_DIAGRAM_PATH, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: chatRequestBody(request),
          signal: controller.signal,
        })
      } catch {
        failure = { code: 'request.network', nextStep: '确认本机 AIdraw 已启动后，可以按原请求重试。', retryable: true }
        throw Error('无法连接 AIdraw 的 AI 接口，请检查本机服务是否在运行。')
      }
      const result = await response.json().catch(() => null)
      if (!response.ok) {
        failure = aiFailureSchema.safeParse(result?.failure).data
        throw Error(
          typeof result?.error === 'string' ? result.error : 'AI 接口不可用，请通过 AIdraw 本机服务打开。',
        )
      }
      const { memoryCheckpoint, memoryCompactionFailed, ...action } = result ?? {}
      const returnedMemory = aiMemorySchema.safeParse(memoryCheckpoint).data
      const nextMemory =
        returnedMemory && [batch, pressureBatch].some((candidate) => returnedMemory.through === candidate?.at(-1)?.id)
          ? returnedMemory
          : undefined
      const compactionFailed = memoryCompactionFailed === true || (!!request.memoryContext?.batch && !nextMemory)
      const answer = request.freeArt ? freeArtAnswer.parse(action) :
        request.avatar ? avatarAnswer.parse(action) : aiChatAnswerSchema.parse(action)
      if (previewDiscussion && !['reply', 'question', 'critique'].includes(answer.action))
        throw Error('这轮只讨论已有预览，已保留原图。')
      if (vectorMap && answer.action !== 'edit' && answer.action !== 'question')
        throw Error('没有返回有效的矢量换色方案。')
      const responseId = turnId.current++
      let message: string
      let crossResult: AiCrossResult | undefined
      let elementRefs: string[] | undefined
      let critique: CritiqueRecord | undefined
      let nextBrief = brief
      let nextPreviewTurnId = previewTurnId
      let nextReview = review
      let crossPreview = crossReview
      let responseScope = scopeId
      let previousTurns = turns
      let nextDfdReview = conversation.dfdReview
      if (crossDiagram && answer.action !== 'crossReview' && answer.action !== 'question')
        throw Error('AI 没有返回跨图检查结果，请重试。')
      if (answer.action === 'freeArt' || answer.action === 'avatar') {
        const candidate = answer.action === 'freeArt'
          ? (await import('../generation/free-art-compile')).compileFreeArt(answer.spec, draftPreview?.candidate)
          : (await import('../generation/avatar-compile')).compileAvatar(answer.spec, draftPreview?.candidate.document.id)
        if (controller.signal.aborted) return
        nextReview = { turnId: responseId, mode: 'generate', kind: 'free', candidate,
          ...(answer.action === 'freeArt' ? { freeArt: answer.spec } : { avatar: answer.spec }) }
        nextPreviewTurnId = responseId
        responseScope = candidate.document.id
        setPreviewOpen(true)
        setPreviewError('')
        message = `已${illustrationRevision ? '更新' : '生成'}「${answer.spec.title}」预览，共 ${candidate.document.nodes.length} 条可编辑路径。可以继续描述要调整的地方，或保存到自由画布。`
        if (answer.action === 'freeArt' && answer.agent) {
          const { original, status } = answer.agent
          if (original && status === 'adjusted') {
            const { compileFreeArt } = await import('../generation/free-art-compile')
            if (controller.signal.aborted) return
            nextReview.alternateArt = { original: true, spec: original, candidate: compileFreeArt(original, candidate) }
          } else if (status === 'skipped') message += '本轮未完成看图检查，已保留初稿。'
        }
      } else if (answer.action === 'critique') {
        if (!canvas) throw Error('请先打开要评审的图纸。')
        critique = {
          documentId: canvas.document.id, title: canvas.document.title, revision: canvas.document.revision,
          ...(review && { previewTurnId: review.turnId }), findings: answer.findings,
        }
        message = answer.message
      } else if (answer.action === 'dfdReview') {
        if (review) throw Error('请先完成当前图纸预览。')
        nextDfdReview = { turnId: responseId, draft: answer.review, coverageRequirements: answer.coverageRequirements }
        if (!brief && description.length >= 40) nextBrief = description
        setDfdReviewError('')
        message = '请核对端点、方向和数据名称，确认后即可生成图纸预览。'
      } else if (answer.action === 'crossReview') {
        if (!crossDiagram) throw Error('当前请求是单图操作。')
        const rows = compileCrossDiagramReview(crossDiagram, answer, description)
        crossPreview = rows.some((row) => row.candidate)
          ? { turnId: responseId, rows, applied: [] }
          : undefined
        crossResult = crossResultOf(answer.message, rows)
        nextPreviewTurnId = undefined
        message = describeCrossDiagramReview(answer.message, rows)
      } else if (answer.action === 'edit') {
        if (!canvas || (!draftPreview && !snapshot)) throw Error('当前图纸无法应用这项修改。')
        const editOptions = { prompt: description, keepLabelPositions: !!elementTarget }
        if (vectorMap) {
          const base = pendingEdit?.base ?? snapshot!.document
          const operation = readVectorFill(answer.operations, vectorMap.regions.length, description)
          const candidate = vectorCandidate(canvas.document, vectorMap, [operation], base)
          nextReview = candidate.changes.length ? { turnId: responseId, mode: 'edit', candidate, base } : undefined
          message = nextReview
            ? `已准备「${operation.subject}」换色预览，主色为 ${operation.color}，保留原有明暗、描边和层次。`
            : '预览与当前图一致。'
        } else if (draftPreview) {
          const patch = buildLocalEdit(canvas.document, answer.operations, canvas.document, editOptions)
          elementRefs = filterElementReferences(patch.document, patch.changes.map(({ id }) => id))
          nextReview = {
            ...draftPreview,
            turnId: responseId,
            candidate: { document: patch.document, warnings: patch.warnings },
            coverageWarnings: answer.coverageWarnings,
            coverageRequirements: reconcileCourseworkRequirements(draftPreview.coverageRequirements ?? [], answer.coverageRequirements ?? [], description, canvas.document, patch.document),
            fillChanges: undefined,
          }
          message = localChangeSummary(
            patch.changes.length ? '已更新绘图预览。' : '这次没有改动画布。',
            patch,
          )
        } else {
          const base = pendingEdit?.base ?? snapshot!.document
          const candidate = buildLocalEdit(canvas.document, answer.operations, base, editOptions)
          const turnChanges = pendingEdit ? describeChanges(canvas.document, candidate.document) : candidate.changes
          elementRefs = filterElementReferences(candidate.document, turnChanges.map(({ id }) => id))
          nextReview = candidate.changes.length
            ? { turnId: responseId, mode: 'edit', candidate, base }
            : undefined
          message = localChangeSummary(
            candidate.changes.length ? '已准备修改预览。' : '预览与当前图一致。',
            candidate,
          )
        }
        if (vectorMap) setPreviewOpen(true)
        else if (!review) setPreviewOpen(false)
        setPreviewError('')
        nextPreviewTurnId = nextReview?.turnId
      } else if (answer.action === 'generate') {
        if (review) throw Error('这轮没有返回局部修改，已保留原预览。请说明要调整的图形或连线。')
        const compiled = compileAiDraft(answer.diagramType, answer.spec, { repairLayout: !imageRedraw, deferPaperReview: !imageRedraw })
        const candidate = imageRedraw ? compiled : prepareFirstDraft(compiled, answer.coverageRequirements, answer.draftChecks)
        if (!brief && (!files.length || description.length >= 40)) {
          const material = [...turns, sent]
            .filter(
              (t) =>
                t.role === 'user' &&
                (!('scopeId' in t) || !t.scopeId || t.scopeId === scopeId) &&
                !/^(补充|新增)课设规则[:：]/u.test(t.text),
            )
            .map((t) => retainedMaterialText(t.text))
            .filter(Boolean)
          nextBrief = material.join('\n').slice(0, AI_PROMPT_LIMIT)
        }
        setPreviewOpen(false)
        setPreviewError('')
        nextReview = {
          turnId: responseId,
          mode: 'generate',
          kind: answer.diagramType,
          candidate,
          referenceWarnings: answer.referenceWarnings,
          coverageWarnings: answer.coverageWarnings,
          coverageRequirements: answer.coverageRequirements,
        }
        responseScope = candidate.document.id
        if (newDrawing && scopeId) {
          previousTurns = turns.map((turn) =>
            turn.scopeId === scopeId ? { ...turn, scopeId: responseScope } : turn,
          )
        } else if (turns.at(-1)?.question && turns.at(-1)?.scopeId === scopeId) {
          const prior = turns.at(-2)
          previousTurns = turns.map((turn, index) =>
            index === turns.length - 1 || (turn === prior && turn.scopeId === scopeId)
              ? { ...turn, scopeId: responseScope }
              : turn,
          )
        }
        nextPreviewTurnId = responseId
        message = '已生成' + diagramDefinitions[answer.diagramType].name + '预览。'
        const paperWarning = !imageRedraw && candidate.warnings.find(isThesisFigureWarning)
        if (paperWarning) message += paperWarning
        if (answer.referenceWarnings?.length) message += `有 ${answer.referenceWarnings.length} 项需要对照原图核对。`
        const waiting = (answer.coverageWarnings?.length ?? 0) + inspectCourseworkCoverage(candidate.document, answer.coverageRequirements ?? []).length
        if (waiting) message += `有 ${waiting} 项题面要求待核对。`
      } else {
        if (answer.action === 'planCollection') throw Error('整套绘图需要从当前对话发起。')
        if (answer.action === 'reply') elementRefs = answer.elementRefs
        message = answer.message
      }
      recordConversation({
        ...conversation,
        brief: nextBrief,
        targetChoice: undefined,
        references: files,
        previewTurnId: nextPreviewTurnId,
        preview: nextReview,
        crossPreview,
        dfdReview: nextDfdReview,
        memory: remapMemoryScope(nextMemory ?? checkpoint, newDrawing ? scopeId : undefined, responseScope),
        ruleRevisions: remapRuleScope(retiredRules, newDrawing ? scopeId : undefined, responseScope),
        memoryNeedsRefresh: nextMemory ? false : compactionFailed || conversation.memoryNeedsRefresh,
        retryMemoryAfter: nextMemory ? undefined : compactionFailed ? turns.length + 6 : conversation.retryMemoryAfter,
        turns: [
          ...previousTurns,
          { ...sent, scopeId: responseScope },
          {
            id: responseId,
            role: 'assistant',
            text: message,
            scopeId: responseScope,
            ...(elementRefs?.length && { elementRefs }),
            ...(answer.action === 'question' && { question: true, newDrawing }),
            ...(answer.action === 'question' && dfdContextReference && { dfdSplitContext: dfdContextReference }),
            crossResult,
            critique,
          },
        ],
      })
      setAttachments([])
    } catch (error) {
      if (!controller.signal.aborted) {
        setPrompt(description)
        setError(error instanceof Error ? error.message : 'AI 请求失败，请重试。')
        if (failure) setFailedTurn({
          chat: conversation, turn: sent, attachments, current: requestDocument ?? currentDocument,
          target: retryTarget, details: failure, basis, ...(splitSource && { splitSource }), ...(chosen && { chosen }),
        })
      }
    } finally {
      if (pending.current === controller) {
        pending.current = null
        if (!controller.signal.aborted) {
          setPendingTurn(undefined)
          setRequesting(false)
        }
      }
    }
  }

  const updateDfdReview = (draft: ReviewDraft) => {
    if (!dfdReview || !writable) return
    setDfdReviewError('')
    followTranscript.current = false
    recordConversation({ ...conversation, dfdReview: { ...dfdReview, draft } })
  }

  const finishDfdReview = (confirm: boolean) => {
    if (!dfdReview || !writable || pending.current || savePending.current) return
    try {
      const candidate = confirm
          ? compileAiDraft('dfd', confirmDfdFlowReview(dfdReview.draft), { repairLayout: true })
        : undefined
      const id = turnId.current++
      const scopeId = candidate?.document.id
      const reviewed = turns.find((turn) => turn.id === dfdReview.turnId)
      setDfdReviewError('')
      setPreviewOpen(false)
      setPreviewError('')
      followTranscript.current = true
      recordConversation({
        ...conversation,
        dfdReview: undefined,
        previewTurnId: candidate ? id : undefined,
        preview: candidate ? { mode: 'generate', turnId: id, kind: 'dfd', candidate, coverageRequirements: dfdReview.coverageRequirements } : undefined,
        turns: [
          ...turns.map((turn) => ({
            ...turn,
            ...(scopeId && reviewed?.scopeId && turn.scopeId === reviewed.scopeId && { scopeId }),
            ...(confirm && turn.id === dfdReview.turnId && { approvedDfdReview: dfdReview.draft }),
          })),
          {
            id, role: 'assistant', scopeId,
            text: candidate ? '已按确认的清单生成数据流图预览。' : '已放弃数据流清单。',
          },
        ],
      })
    } catch (error) {
      setDfdReviewError(collectionMessage(error))
    }
  }

  const save = async () => {
    if (pending.current || savePending.current || !writable || previewError || stalePreview || !review) return
    savePending.current = true
    setSaving(true)
    setError('')
    try {
      let diagramId
      if (createdId) {
        await onOpenCreated(createdId)
        diagramId = createdId
      } else if (review.mode === 'generate') diagramId = await onCreate(review.candidate)
      else {
        const target =
          currentDocument?.id === review.base.id && engine ? engine : await openDiagram(review.base.id)
        if (applyLocalEdit(target, review.base, review.candidate))
          onLocalEditApplied?.(review.base, target.getSnapshot().document)
        diagramId = review.base.id
      }
      setCreatedId(undefined)
      const priorId = review.candidate.document.id
      recordConversation({
        ...conversation,
        diagramIds: diagramIds.includes(diagramId) ? diagramIds : [...diagramIds, diagramId],
        previewTurnId: undefined,
        preview: undefined,
        memory: remapMemoryScope(conversation.memory, priorId, diagramId),
        ruleRevisions: remapRuleScope(retiredRules, priorId, diagramId),
        turns: [
          ...turns.map((turn) => (turn.scopeId === priorId ? { ...turn, scopeId: diagramId } : turn)),
          {
            id: turnId.current++,
            role: 'assistant',
            scopeId: diagramId,
            text: review.mode === 'edit' ? '已应用修改。' : '已保存到画布。',
          },
        ],
      })
    } catch (e) {
      if (e instanceof CreatedDocumentError) setCreatedId(e.createdId)
      else setError(e instanceof Error ? e.message : '保存失败，请再试一次。')
    } finally {
      savePending.current = false
      setSaving(false)
    }
  }

  const applyCrossReview = async (row: CrossDiagramRow) => {
    if (
      !crossReview ||
      !row.candidate ||
      crossReview.applied.includes(row.base.id) ||
      pending.current ||
      savePending.current ||
      !writable
    )
      return
    savePending.current = true
    setSaving(true)
    setError('')
    try {
      const draft = collectionBatch?.tasks.find((task) => task.candidate?.document.id === row.base.id)
      const candidate = row.candidate
      if (draft?.candidate) assertLocalEditBase(draft.candidate.document, row.base)
      else {
        const target = currentDocument?.id === row.base.id && engine ? engine : await openDiagram(row.base.id)
        if (applyLocalEdit(target, row.base, candidate))
          onLocalEditApplied?.(row.base, target.getSnapshot().document)
      }
      const applied = [...crossReview.applied, row.base.id]
      const remaining = crossReview.rows.some((item) => item.candidate && !applied.includes(item.base.id))
      recordConversation({
        ...conversation,
        crossPreview: remaining ? { ...crossReview, applied } : undefined,
        collectionBatch: collectionBatch && {
          ...collectionBatch,
          rules:
            crossReview.rule && !remaining
              ? [...new Set([...(collectionBatch.rules ?? []), crossReview.rule.slice(0, 1000)])].slice(-12)
              : collectionBatch.rules,
          tasks: collectionBatch.tasks.map((task) =>
            task === draft && task.candidate
              ? {
                  ...task,
                  candidate,
                  deliveryUndo: { turnId: crossReview.turnId, candidate: task.candidate },
                }
              : task,
          ),
        },
        turns: [
          ...markCrossRows(turns, crossReview.turnId, 'applied', row.base.id),
          { id: turnId.current++, role: 'assistant', text: `已应用「${row.base.title}」的修改。` },
        ],
      })
    } finally {
      savePending.current = false
      setSaving(false)
    }
  }

  const discardCrossReview = () => {
    if (!crossReview) return
    setError('')
    recordConversation({
      ...conversation,
      crossPreview: undefined,
      turns: [
        ...markCrossRows(turns, crossReview.turnId, 'discarded'),
        { id: turnId.current++, role: 'assistant', text: '已放弃剩余的跨图修改预览。' },
      ],
    })
  }

  function undoDeliveryDraft(id: string) {
    if (!collectionBatch || !writable || pending.current || savePending.current || crossPending) return
    const task = collectionBatch.tasks.find((item) => item.candidate?.document.id === id)
    if (!task?.deliveryUndo) return
    recordConversation({
      ...conversation,
      collectionBatch: {
        ...collectionBatch,
        tasks: collectionBatch.tasks.map((item) =>
          item === task
            ? { ...item, candidate: task.deliveryUndo!.candidate, deliveryUndo: undefined }
            : item,
        ),
      },
      turns: markCrossRows(turns, task.deliveryUndo.turnId, 'reverted', id),
    })
  }

  function locateCheckedDiagram(id: string, cells: string[]) {
    if (collectionBatch?.tasks.some((task) => task.candidate?.document.id === id)) {
      setCollectionFocus({ id, cells })
    } else void locateDiagram(id, cells).catch((e) => setError(collectionMessage(e)))
  }

  function locateCritique(result: CritiqueRecord, cells: string[]) {
    if (result.previewTurnId === undefined) {
      locateCheckedDiagram(result.documentId, cells)
      return
    }
    if (review?.turnId !== result.previewTurnId) {
      setError('这份评审对应的预览已更新，请重新检查当前图。')
      return
    }
    setPreviewOpen(true)
    setCritiqueFocus({ id: result.documentId, cells })
  }

  async function openSplit(plan: DiagramSplitPlan, item: DiagramSplitPlan['items'][number]) {
    if (pending.current || savePending.current || attachments.length || review || crossPending || dfdReview) {
      setError('请先处理当前附件和预览，再打开分图。')
      return
    }
    setError('')
    try {
      const target = currentDocument?.id === plan.id && engine ? engine : await openDiagram(plan.id)
      target.flushEdit()
      const current = target.getSnapshot().document
      if (current.id !== plan.id || current.revision !== plan.revision)
        throw Error('原图已更新。请在当前图上重新生成拆图方案。')
      const fresh = describeSplit(current)?.items.find(({ id }) => id === item.id)
      if (!fresh || fresh.title !== item.title || fresh.unavailable) throw Error(fresh?.unavailable ?? '该分图已不可用，请重新生成拆图方案。')
      if (plan.type === 'dfd' && fresh.boundary) {
        const boundary = fresh.boundary
        const title = boundary.parentNumber ? `加工 ${boundary.parentNumber}「${boundary.system}」` : `顶层「${boundary.system}」`
        await submit(undefined, false, undefined, {
          boundary, prompt: `画${title}的${boundary.parentNumber ? '子加工' : '首次'}分解数据流图，逐条保留已确认的边界输入和输出。缺少内部过程时请先问我。`,
        })
      } else if (plan.type === 'er') {
        const candidate = splitErDrawing(current, item.id)
        const id = turnId.current++
        recordConversation({
          ...conversation, previewTurnId: id,
          preview: { mode: 'generate', kind: 'er', turnId: id, candidate },
          turns: [...turns, { id, role: 'assistant', text: `已准备「${item.title}」分图预览。`, scopeId: candidate.document.id }],
        })
        setPreviewError('')
        setPreviewOpen(true)
      }
    } catch (error) {
      setError(collectionMessage(error))
    }
  }

  function reviseRule(id: string, replacement?: string) {
    if (!writable || pending.current || savePending.current) return '正在处理对话，请稍后再试。'
    const manual = id.startsWith('rule:') ? rules[Number(id.slice(5))] : undefined
    const memory = currentMemory
    const entry = !manual && memory?.entries.find((item) => item.id === id)
    const text = manual || (entry && entry.text)
    if (!text) return '这条规则已更新，请重新查看。'
    if (replacement === text && (!entry || (entry && entry.confirmed))) return
    if (replacement !== undefined && (!replacement || replacement.length > (manual ? 1000 : 180)))
      return '请补全规则内容，并将文字控制在长度范围内。'
    const sourceTurnId = entry ? entry.sourceTurnId : turns.findLast((turn) =>
      turn.role === 'user' && !turn.scopeId && explicitRuleText(turn.text) === text)?.id
    const scopeId = entry ? entry.scopeId : undefined
    const nextRevisions: RuleRevision[] = retiredRules.filter((row) =>
      !(row.scopeId === scopeId && (row.retired === text || row.retired === replacement)))
    if (replacement !== text) nextRevisions.push({ retired: text, scopeId, sourceTurnId })
    const userId = turnId.current++
    const nextEntry: AiMemoryEntry | undefined = entry && replacement
      ? { ...entry, kind: entry.kind === 'open' ? (entry.scopeId ? 'constraint' : 'rule') : entry.kind,
          text: replacement, confirmed: true, quote: replacement.slice(0, 120) }
      : undefined
    const nextMemory = entry && memory ? {
      through: memory.through,
      entries: memory.entries.flatMap((item) => item !== entry ? [item] : nextEntry ? [nextEntry] : []),
    } : memory
    recordConversation({
      ...conversation,
      rules: manual ? [...new Set(rules.flatMap((value) => value !== manual ? [value] : replacement ? [replacement] : []))] : rules,
      collectionBatch: conversation.collectionBatch && !scopeId ? {
        ...conversation.collectionBatch,
        rules: conversation.collectionBatch.rules?.map((rule) => rule === text ? replacement ?? '' : rule).filter(Boolean),
      } : conversation.collectionBatch,
      memory: nextMemory,
      ruleRevisions: nextRevisions,
      turns: [...turns, { id: userId, role: 'user', scopeId,
        text: replacement ? `已纠正规则：${replacement}` : '已撤回一条规则。' }],
    })
    return
  }

  function recoverCapacity(mode: 'split' | 'core') {
    if (!failedTurn || failedTurn.chat !== conversation || pending.current || savePending.current) return
    if (mode === 'core') {
      const range = '\n\n本轮只画的核心范围：'
      setPrompt(failedTurn.turn.text.slice(0, AI_PROMPT_LIMIT - range.length - 120) + range)
      setFailedTurn(undefined)
      setError('')
      requestAnimationFrame(() => { field.current?.focus(); const length = field.current?.value.length ?? 0; field.current?.setSelectionRange(length, length) })
      return
    }
    if (!writable || review || crossPending || collectionBatch?.tasks.some((task) => task.candidate && !task.diagramId)) {
      setError('请先处理现有预览，再规划拆图。')
      return
    }
    const instruction = '请先把下面超出单图容量的任务规划为 2–8 张同图种的分图，只做清单，暂时不画。数据流图按加工层级，保留每张图的边界；E-R 图保留系统联系总览，按实体属性分图；状态图和活动图按明确场景。每个任务写明覆盖范围及与其他图的衔接。\n\n'
    const original = failedTurn.turn.text
    const removed = original.length + instruction.length - AI_PROMPT_LIMIT
    if (removed > 0) {
      setError('原话接近长度上限。请把长需求放入附件，再发起拆图规划。')
      return
    }
    void planCollection(instruction + original, true, `先规划拆图。\n${original}`)
  }

  const ruleRows: RuleRow[] = [
    ...rules.map((text, i) => ({ id: `rule:${i}`, text, scope: '整个对话', type: '手动规则', confirmed: true })),
    ...(currentMemory?.entries ?? []).map((entry) => ({
      id: entry.id, text: entry.text, confirmed: entry.confirmed,
      type: entry.kind === 'open' ? '待确认问题' : '从对话提取',
      scope: entry.scopeId ? documents.find(({ id }) => id === entry.scopeId)?.title ?? '单图约束' : '整个对话',
      source: entry.quote ?? turns.find(({ id }) => id === entry.sourceTurnId)?.text.slice(0, 180),
    })),
  ]

  async function previewCritique(result: CritiqueRecord, index: number, requested?: string) {
    if (pending.current || savePending.current || crossPending) return
    if (review && review.turnId !== result.previewTurnId) {
      setError('请先处理现有预览，再打开这条修改建议。')
      return
    }
    const operation = localOperationsSchema.safeParse(result.findings[index]?.operations)
    if (!operation.success) {
      setError('这条建议还需要确认细节。请告诉我你希望怎样修改。')
      return
    }
    setError('')
    savePending.current = true
    setSaving(true)
    try {
      const target = result.previewTurnId === undefined
        ? result.documentId === currentDocument?.id && engine ? engine : await openDiagram(result.documentId)
        : undefined
      target?.flushEdit()
      const current = result.previewTurnId === undefined ? target?.getSnapshot().document : review?.candidate.document
      if (!current || current.id !== result.documentId || current.revision !== result.revision ||
        (result.previewTurnId !== undefined && result.previewTurnId !== review?.turnId))
        throw Error('图纸在评审后已更新。请先重新检查当前图。')
      const user = turnId.current++
      const response = turnId.current++
      const base = review?.mode === 'edit' ? review.base : current
      const changes = buildLocalEdit(current, operation.data, base)
      if (!changes.changes.length) throw Error('这条建议已体现在图纸里。')
      const preview: NonNullable<AiConversation['preview']> = review?.mode === 'generate'
        ? { ...review, turnId: response, candidate: changes }
        : { turnId: response, mode: 'edit', candidate: changes, base }
      recordConversation({
        ...conversation, previewTurnId: response, preview,
        turns: [...turns,
          { id: user, role: 'user', text: requested ?? `预览第 ${index + 1} 条修改建议`, scopeId: result.documentId },
          { id: response, role: 'assistant', text: localChangeSummary('已准备这条建议的修改预览。', changes), scopeId: result.documentId },
        ],
      })
      if (requested) setPrompt('')
      setPreviewError('')
      setPreviewOpen(true)
    } catch (error) {
      setError(collectionMessage(error))
    } finally {
      savePending.current = false
      setSaving(false)
    }
  }

  function fillCoverage(index: number) {
    if (review?.mode !== 'generate' || !review.coverageRequirements || !writable || pending.current || savePending.current || createdId) return
    try {
      setError('')
      const patch = previewCourseworkFill(review.candidate.document, review.coverageRequirements, index)
      const id = turnId.current++
      recordConversation({ ...conversation, previewTurnId: id, preview: {
        ...review, turnId: id, candidate: filledCandidate(review.candidate, patch),
        fillChanges: patch.changes,
      }, turns: [...turns, { id, role: 'assistant', scopeId: patch.document.id,
        text: localChangeSummary('已补齐这项题面要求，请核对预览。', patch) }] })
      setPreviewError('')
      setPreviewOpen(true)
    } catch (error) {
      setError(collectionMessage(error))
    }
  }

  const showConversation = (chat: AiConversation) => {
    restoreConversation(chat)
    setPrompt('')
    setAttachments([])
    setAttachmentError('')
    setCollectionFocus(undefined)
    setPreviewOpen(false)
    setCreatedId(undefined)
    setPreviewError('')
    setDfdReviewError('')
    setError('')
    setHistoryOpen(false)
    if (!historyOpen) field.current?.focus()
  }

  const rememberActive = (id?: string) => {
    if (!writable || !historyStore) return
    void historyStore.select(id).catch(() => setHistoryError('未能记录当前对话，刷新后请从历史中打开。'))
  }

  const selectConversation = async (id: string) => {
    if (id === conversation.id) {
      setHistoryOpen(false)
      return
    }
    if (
      historyLoading ||
      historySwitching.current ||
      pending.current ||
      savePending.current ||
      readPending.current
    )
      return
    historySwitching.current = true
    setHistoryLoading(true)
    try {
      const chat = unsaved.current.get(id) ?? (await historyStore?.read(id))
      if (!chat) throw Error('找不到这条对话。')
      showConversation(chat)
      rememberActive(id)
    } catch {
      setHistoryError('暂时无法打开这条对话，当前对话仍然保留。')
    } finally {
      historySwitching.current = false
      setHistoryLoading(false)
    }
  }

  const chatBusy = historyLoading || requesting || saving || reading
  const forcedArt = prompt.startsWith(freeArtPrefix)
  const illustration = illustrationFor(temporaryRoutingText(prompt))
  const chatActions = (
    <>
      <button
        className="tool ai-history-toggle"
        type="button"
        aria-label="对话记录"
        title="对话记录"
        aria-expanded={historyOpen}
        aria-controls="ai-chat-history"
        onClick={() => setHistoryOpen(!historyOpen)}
      >
        <History size={16} aria-hidden="true" />
      </button>
      <button
        className="tool"
        type="button"
        aria-label="新对话"
        title="新对话"
        disabled={chatBusy}
        onClick={() => {
          showConversation(emptyAiConversation())
          rememberActive()
        }}
      >
        <Plus size={16} aria-hidden="true" />
      </button>
    </>
  )
  const reviewTitle = review?.mode === 'edit' ? review.base.title : review?.candidate.document.title
  const vectorChanges = review?.mode === 'edit' && review.candidate.changes.every(change =>
    review.candidate.document.nodes.some(node => node.id === change.id && node.vectorPath))
    ? review.candidate.changes.length : 0
  const reviewCard = review && (
    <div className="ai-review ai-preview-card">
      <header className="ai-preview-heading">
        <button
          type="button"
          className="ai-preview-toggle"
          aria-label={`${previewOpen ? '收起' : '展开'}图纸预览 · ${reviewTitle}`}
          aria-expanded={previewOpen}
          aria-controls="ai-review-details"
          onClick={() => {
            if (!previewOpen) setPreviewError('')
            setPreviewOpen(!previewOpen)
          }}
        >
          <span className="ai-preview-name">
            <strong title={reviewTitle}>{reviewTitle}</strong>
            <small>{diagramDefinitions[review.candidate.document.diagramType].name} · {createdId ? '已保存' : review.mode === 'edit' ? '待应用' : '未保存'}</small>
          </span>
          {previewOpen ? <PanelTopClose size={18} aria-hidden="true" /> : <PanelTopOpen size={18} aria-hidden="true" />}
        </button>
        {!createdId && (
          <details
            key={review.turnId}
            className="ai-preview-more"
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Escape' || !event.currentTarget.open) return
              event.preventDefault()
              event.stopPropagation()
              event.currentTarget.open = false
              event.currentTarget.querySelector('summary')?.focus()
            }}
          >
            <summary aria-label="更多预览操作" title="更多预览操作"><Ellipsis size={18} aria-hidden="true" /></summary>
            <div className="ai-preview-menu">
              <button type="button" className="button danger quiet" disabled={requesting || saving} onClick={discardReview}>
                <Trash2 size={15} aria-hidden="true" /> {review.mode === 'edit' ? '取消本次修改' : '丢弃草稿'}
              </button>
            </div>
          </details>
        )}
      </header>
      {stalePreview && <p className="generation-error ai-preview-status" role="status">{stalePreview}</p>}
      <div id="ai-review-details" className="ai-review-details" hidden={!previewOpen}>
        {previewOpen && (
          <>
            {!createdId && (
              <>
                {review.mode === 'generate' && !!review.referenceWarnings?.length && (
                  <details className="ai-warnings" open>
                    <summary>参考图 · {review.referenceWarnings.length} 项待核对</summary>
                    <ul>{review.referenceWarnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
                  </details>
                )}
                {review.mode === 'generate' && (coverage.length > 0 || !!review.coverageWarnings?.length) && (
                  <details className="ai-warnings" open>
                    <summary>题面覆盖 · {coverage.length + (review.coverageWarnings?.length ?? 0)} 项待核对</summary>
                    <ul>
                      {coverage.map(({ index, message, operations }) => <li key={index}>{message}
                        {operations && <div className="ai-critique-actions"><button type="button" className="button"
                          disabled={!writable || requesting || saving} onClick={() => fillCoverage(index)}>补齐到预览</button></div>}
                      </li>)}
                      {review.coverageWarnings?.map((warning) => (
                        <li key={warning}>{warning}</li>
                      ))}
                    </ul>
                  </details>
                )}
                <GenerationPreview
                  candidate={review.candidate}
                  onError={setPreviewError}
                  focusIds={critiqueFocus?.id === review.candidate.document.id ? critiqueFocus.cells : undefined}
                  checkRoutes
                  inCard
                  highlightIds={
                    (vectorChanges ? undefined : review.mode === 'edit' ? review.candidate.changes : review.fillChanges)
                      ?.filter((c) => c.action !== '删除').map((c) => c.id)
                  }
                />
                {!!previewFindings.length && (
                  <details className="ai-warnings">
                    <summary>图纸检查 · {previewFindings.length} 项待核对</summary>
                    <ul>
                      {previewFindings.map(({ id, ids, message }, index) => (
                        <li key={`${id}:${index}`}>
                          <button
                            type="button"
                            className="ai-delivery-locate"
                            onClick={() =>
                              setCritiqueFocus({ id: review.candidate.document.id, cells: ids ?? [id] })
                            }
                          >
                            {message}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
                {!!review.candidate.warnings.length && (
                  <details className="ai-warnings">
                    <summary>待核对 · {review.candidate.warnings.length} 项</summary>
                    <ul>
                      {review.candidate.warnings.map((warning) => (
                        <li key={warning}>{warning}</li>
                      ))}
                    </ul>
                  </details>
                )}
                {(review.mode === 'edit' || review.fillChanges?.length) && (
                  <ul className="ai-change-list" aria-label="修改内容">
                    {vectorChanges ? <li>调整 {vectorChanges} 条矢量路径的填色</li> :
                    (review.mode === 'edit' ? review.candidate.changes : review.fillChanges)?.map((change) => (
                      <li key={change.action + change.id}>
                        {change.action}
                        {change.kind} · {change.label}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
            <div className="ai-actions ai-preview-actions">
              {!writable && <p className="generation-error">此窗口暂时无法保存图纸。</p>}
              {!createdId && review.mode === 'generate' && review.alternateArt && review.freeArt && (
                <button type="button" className="button quiet" disabled={requesting || saving}
                  onClick={() => {
                    const other = review.alternateArt
                    if (!other || !review.freeArt) return
                    setFailedTurn(undefined)
                    setPreviewError('')
                    recordConversation({ ...conversation, preview: {
                      ...review, candidate: other.candidate, freeArt: other.spec,
                      alternateArt: { original: !other.original, spec: review.freeArt, candidate: review.candidate },
                    } })
                  }}
                >{review.alternateArt.original ? '切到初稿' : '切到修订稿'}</button>
              )}
              <button
                className="button primary"
                type="button"
                disabled={requesting || saving || !!previewError || !!stalePreview || !writable}
                onClick={() => void save()}
              >
                {review.mode === 'generate' && !createdId && !saving && <ArrowDownToLine size={16} aria-hidden="true" />}
                {saving
                  ? '正在保存…'
                  : createdId
                    ? '打开已保存图纸'
                    : review.mode === 'edit'
                      ? '应用修改'
                      : '保存到画布'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )

  return (
    <section
      id="ai-drawing-panel"
      className={`ai-drawing-panel ${floating ? 'ai-floating' : 'ai-docked'} ${dragging ? 'ai-dragging' : ''}`}
      ref={root}
      hidden={!visible}
      inert={!visible}
      role={visible ? (floating ? 'dialog' : 'region') : undefined}
      aria-modal={visible && floating ? false : undefined}
      style={
        floating
          ? { ...size, ...(position && { left: position.x, top: position.y, right: 'auto' }) }
          : undefined
      }
      aria-labelledby={floating ? 'ai-diagram-title' : 'studio-ai-tab'}
      onDragEnter={(event) => {
        if (!hasFiles(event.dataTransfer)) return
        event.preventDefault()
        if (historyOpen) return
        fileDragDepth.current += 1
        setFileDragging(true)
      }}
      onDragOver={(event) => {
        if (!hasFiles(event.dataTransfer)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = canDropFiles ? 'copy' : 'none'
      }}
      onDragLeave={() => {
        fileDragDepth.current = Math.max(0, fileDragDepth.current - 1)
        if (!fileDragDepth.current) setFileDragging(false)
      }}
      onDrop={releaseFiles}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
          if (historyOpen) {
            event.preventDefault()
            setHistoryOpen(false)
          } else if (!savePending.current) onClose()
        }
      }}
    >
      {floating ? (
        <header
          className="ai-dialog-header"
          tabIndex={0}
          aria-label="浮窗标题栏，可用方向键移动"
          onKeyDown={(event) => {
            if (!floating || event.target !== event.currentTarget) return
            const offsets: Record<string, [number, number]> = {
              ArrowLeft: [-16, 0],
              ArrowRight: [16, 0],
              ArrowUp: [0, -16],
              ArrowDown: [0, 16],
            }
            const offset = offsets[event.key]
            if (!offset) return
            event.preventDefault()
            const rect = root.current!.getBoundingClientRect()
            move(rect.left + offset[0], rect.top + offset[1])
          }}
          onPointerDown={(event) => startFloatingGesture(event, 'move')}
        >
          <span className="ai-dialog-icon">
            <Sparkles size={16} aria-hidden="true" />
          </span>
          <h2 id="ai-diagram-title">AI 画图</h2>
          {chatActions}
          {onDock && (
            <button
              className="tool"
              type="button"
              title="停靠到右侧"
              aria-label="停靠到右侧"
              onClick={onDock}
            >
              <PanelRight size={16} aria-hidden="true" />
            </button>
          )}
          <button
            className="tool"
            type="button"
            aria-label="关闭 AI 画图"
            title="关闭 AI 画图"
            disabled={saving}
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </header>
      ) : (
        dockActions && createPortal(chatActions, dockActions)
      )}
      <div className="ai-panel-body">
        <section
          id="ai-chat-history"
          className="ai-history"
          aria-labelledby="ai-history-title"
          hidden={!historyOpen}
        >
          {historyOpen && (
            <AiConversationHistory
              history={history}
              activeId={conversation.id}
              loading={historyLoading}
              busy={chatBusy}
              error={historyError}
              searchRef={historySearch}
              currentRules={ruleRows.length > 0 || conversation.memoryNeedsRefresh ? (
                <AiRulesPanel
                  key={conversation.id}
                  rows={ruleRows}
                  needsRefresh={!!conversation.memoryNeedsRefresh}
                  disabled={!writable || chatBusy}
                  onChange={reviseRule}
                />
              ) : undefined}
              onBack={() => setHistoryOpen(false)}
              onSelect={(id) => void selectConversation(id)}
            />
          )}
        </section>
        <div className="ai-chat-content" inert={historyOpen}>
          <div
            ref={transcript}
            className="ai-thread"
            role="log"
            aria-label="AI 对话"
            onClickCapture={(event) => {
              const control = event.target instanceof Element && event.target.closest('button[aria-expanded], summary')
              if (!control) return
              const log = event.currentTarget
              const offset = control.getBoundingClientRect().top - log.getBoundingClientRect().top
              followTranscript.current = false
              requestAnimationFrame(() => {
                if (!log.clientHeight || !control.isConnected) return
                log.scrollTop += control.getBoundingClientRect().top - log.getBoundingClientRect().top - offset
                followTranscript.current = log.scrollHeight - log.clientHeight - log.scrollTop <= 32
              })
            }}
            onScroll={({ currentTarget }) => {
              followTranscript.current =
                currentTarget.scrollHeight - currentTarget.clientHeight - currentTarget.scrollTop <= 32
            }}
          >
            {(pendingTurn ? [...turns, pendingTurn] : turns).map((turn) => (
              <div className="ai-message" data-ai-turn={turn.id} key={turn.id}>
                {!turn.crossResult && turn.id !== collectionBatch?.turnId && (
                  <div className={`ai-turn is-${turn.role}`}>
                    <div className="ai-turn-content">
                      {!!turn.files?.length && (
                        <ul className="ai-turn-files" aria-label="附件">
                          {turn.files.map((name, index) => (
                            <li key={index}>
                              <Paperclip size={12} aria-hidden="true" /> {name}
                            </li>
                          ))}
                        </ul>
                      )}
                      {turn.text &&
                        (turn.role === 'assistant' ? <AssistantText text={turn.text} /> : <p>{turn.text}</p>)}
                      {turn.id === previewTurnId && !review && (
                        <p className="ai-preview-unavailable">未保存的预览已关闭，可在对话中重新生成。</p>
                      )}
                    </div>
                  </div>
                )}
                {turn.id === review?.turnId && reviewCard}
                {turn.critique && (
                  <DiagramCritique
                    critique={turn.critique}
                    busy={requesting || saving}
                    onLocate={(cells) => locateCritique(turn.critique!, cells)}
                    onPreview={(index) => void previewCritique(turn.critique!, index)}
                  />
                )}
                {turn.split && <DiagramSplit plan={turn.split} busy={requesting || saving}
                  onOpen={(item) => void openSplit(turn.split!, item)} />}
                {turn.approvedDfdReview && <DfdFlowReviewArchive review={turn.approvedDfdReview} />}
                {turn.id === dfdReview?.turnId && (
                  <DfdFlowReview
                    review={dfdReview.draft}
                    disabled={!writable || requesting || saving}
                    error={dfdReviewError}
                    onChange={updateDfdReview}
                    onConfirm={() => finishDfdReview(true)}
                    onDiscard={() => finishDfdReview(false)}
                  />
                )}
                {turn.id === collectionBatch?.turnId && (
                  <AiCollectionReview
                    key={collectionBatch.id}
                    batch={collectionBatch}
                    activeId={currentDocument?.id}
                    running={runningCollection}
                    busy={requesting || saving}
                    writable={writable}
                    checking={!!crossPending || !!review}
                    problems={deliveryProblems}
                    focus={collectionFocus}
                    onSave={() => void saveCollection()}
                    onRun={(index) => void runCollection(conversation, index)}
                    onSupplement={chooseSupplement}
                    onPause={pauseCollection}
                    onOpen={(id) => void openDiagram(id).catch((e) => setError(collectionMessage(e)))}
                    onLocate={locateCheckedDiagram}
                    onUndo={undoDeliveryDraft}
                    onError={setError}
                  />
                )}
                {turn.crossResult && (
                  <CrossDiagramReview
                    result={turn.crossResult}
                    review={turn.id === crossReview?.turnId ? crossReview : undefined}
                    busy={requesting || saving}
                    writable={writable}
                    onApply={applyCrossReview}
                    onDiscard={discardCrossReview}
                    onLocate={locateCheckedDiagram}
                  />
                )}
              </div>
            ))}
            {requesting && runningCollection === undefined && (
              <p className="ai-progress">
                <LoaderCircle size={14} className="ai-spinner" /> 正在处理…
              </p>
            )}
            {error && (
              <div className="generation-error ai-chat-error" role="alert">
                {error}
                {failedTurn?.chat === conversation && (
                  <div className="ai-chat-recovery">
                    {failedTurn.target && <p>本轮图纸 · {failedTurn.target}</p>}
                    {failedTurn.details.issues?.slice(1).map(({ path, message }, i) => (
                      <p key={i}>{message}{path.length > 0 && `（${path.map((part) => typeof part === 'number' ? part + 1 : part).join(' / ')}）`}</p>
                    ))}
                    <p>{failedTurn.details.nextStep}</p>
                    {['shape.capacity', 'output.capacity'].includes(failedTurn.details.code) && (
                      <div className="ai-critique-actions">
                        <button type="button" className="button" disabled={requesting || saving} onClick={() => recoverCapacity('split')}>规划拆图</button>
                        <button type="button" className="button" disabled={requesting || saving} onClick={() => recoverCapacity('core')}>先画核心范围</button>
                      </div>
                    )}
                    {failedTurn.details.retryable && (
                      <button
                        type="button"
                        className="button"
                        disabled={requesting || saving || reading || failedTurn.turn.text !== prompt.trim() || failedTurn.attachments !== attachments}
                        onClick={() => void submit(undefined, true)}
                      >
                        重试本轮
                      </button>
                    )}
                  </div>
                )}
                {error.includes('「模型」') && (
                  <button className="button" type="button" onClick={onModelSettings}>
                    打开模型设置
                  </button>
                )}
              </div>
            )}
            {targetChoices && !requesting && (
              <section className="ai-critique" aria-label="选择本轮图纸">
                <p>请选择本轮图纸，也可以回复编号。</p>
                <blockquote>{targetChoices.prompt}</blockquote>
                <div className="ai-critique-actions">
                  {targetChoices.diagrams.map((diagram, index) => (
                    <button key={diagram.id} type="button" className="button" disabled={saving}
                      onClick={() => void submit(undefined, false, diagram)}>
                      {index + 1}. {diagram.title} · {diagramDefinitions[diagram.kind].name}{diagram.id === currentDocument?.id ? ' · 当前' : ''}
                    </button>
                  ))}
                  <button type="button" className="button" disabled={saving}
                    onClick={() => { recordConversation({ ...conversation, targetChoice: undefined }); setError('') }}>取消</button>
                </div>
              </section>
            )}
            {historyError && (
              <p className="generation-error ai-chat-error" role="alert">
                {historyError}
              </p>
            )}
          </div>
          <form
            className="ai-chat-composer"
            onSubmit={(event) => void submit(event)}
            aria-busy={requesting || reading || historyLoading}
          >
            {supplying && (
              <div className="ai-supplement-context">
                <span title={supplying.title}>补充 · {supplying.title}</span>
                <button
                  type="button"
                  className="tool"
                  aria-label="取消补充这张图"
                  onClick={() => {
                    setSupplementTarget(undefined)
                    field.current?.focus()
                  }}
                >
                  <X size={13} aria-hidden="true" />
                </button>
              </div>
            )}
            {!review && !requesting && illustration === 'create' && (
              <p className="subtle">自由绘图 · 将新建可编辑的矢量插画，并将本轮预览和两处放大图发送给当前模型精绘、检查。</p>
            )}
            {!requesting && illustration === 'classify' && (
              <p className="subtle">先根据这句话判断图种。若要画插画，将使用自由绘图，并发送新图预览和局部放大图给当前模型检查。</p>
            )}
            {!attachments.length && !illustration && !artworkDiscussion(prompt) &&
              !(review?.mode === 'generate' && (review.avatar || review.freeArt)) && wantsVectorFill(prompt) &&
              (review?.candidate.document ?? activeDocument)?.nodes.some(n => n.vectorPath) && (
                <p className="subtle">发送时会将矢量画面和分区预览交给已配置的模型识别，修改前可预览。</p>
              )}
            {attachmentError && (
              <p className="generation-error ai-attachment-error" role="alert">
                {attachmentError}
              </p>
            )}
            {!!attachments.length && (
              <ul className="ai-queued-files" aria-label="待发送附件">
                {attachments.map((file, index) => (
                  <li key={index}>
                    {file.type === 'image' ? (
                      <img
                        className="ai-attachment-thumb"
                        src={`data:${file.mime};base64,${file.data}`}
                        alt=""
                      />
                    ) : (
                      <FileText size={14} aria-hidden="true" />
                    )}
                    <span title={file.name}>
                      {file.name}
                      {file.type === 'text' && file.truncated ? '（部分正文）' : ''}
                    </span>
                    <button
                      className="tool"
                      type="button"
                      aria-label={`移除 ${file.name}`}
                      disabled={requesting || reading}
                      onClick={() => setAttachments((current) => current.filter((_, i) => i !== index))}
                    >
                      <X size={13} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <textarea
              ref={field}
              id="ai-diagram-prompt"
              aria-label="描述要画或修改的内容"
              rows={3}
              maxLength={AI_PROMPT_LIMIT}
              value={prompt}
              readOnly={historyLoading || requesting || saving || !!createdId || !!dfdReview}
              placeholder={dfdReview ? '请先在上方确认或放弃清单' : supplying ? '填写补充资料，或添加附件…' :
                review?.mode === 'generate' && review.avatar ? '例如：换成双马尾，戴上圆眼镜…' :
                review?.mode === 'generate' && review.freeArt ? '描述想修改的部位，或添加新的细节…' :
                activeDocument?.diagramType === 'free' && !activeDocument.nodes.length ? '例如：画一只游在星空里的鲸鱼，或画一个动漫头像…' :
                  '描述要画或修改的内容…'}
              onChange={(event) => setPrompt(event.target.value)}
              onKeyDown={(event) => {
                if (!shouldSendChat(event.nativeEvent, sendShortcut)) return
                event.preventDefault()
                event.currentTarget.form?.requestSubmit()
              }}
              onPaste={(event) => {
                const files = Array.from(event.clipboardData.files)
                if (!files.length || requesting || saving || !!createdId) return
                event.preventDefault()
                void addFiles(files)
              }}
            />
            <div className="ai-chat-tools">
              <input
                ref={filePicker}
                hidden
                type="file"
                multiple
                accept={aiAttachmentAccept}
                onChange={(event) => {
                  const files = Array.from(event.currentTarget.files ?? [])
                  event.currentTarget.value = ''
                  void addFiles(files)
                }}
              />
              <button
                className="tool ai-attach"
                type="button"
                aria-label="添加图片或文件"
                disabled={chatBusy || !!createdId || !!dfdReview || forcedArt || attachments.length >= AI_ATTACHMENT_COUNT}
                onClick={() => filePicker.current?.click()}
              >
                <Paperclip size={16} aria-hidden="true" />
              </button>
              {!review && !supplying && !targetChoices && !dfdReview && !crossPending && (forcedArt || (!attachments.length && !selection?.length)) && (
                <button
                  className={`tool ai-art-mode${forcedArt ? ' active' : ''}`}
                  type="button"
                  aria-pressed={forcedArt}
                  title={forcedArt ? '移除自由绘图前缀' : '为本轮添加自由绘图前缀，直接描述想画的内容'}
                  disabled={chatBusy || !!createdId || (!forcedArt && prompt.length + freeArtPrefix.length > AI_PROMPT_LIMIT)}
                  onClick={() => {
                    setAttachmentError('')
                    setPrompt(forcedArt ? prompt.slice(freeArtPrefix.length) : freeArtPrefix + prompt)
                    field.current?.focus()
                  }}
                >
                  <PenTool size={15} aria-hidden="true" />自由绘图
                </button>
              )}
              {!!selection?.length && !review && (
                <span className="ai-selection-context">已选 {selection.length} 项</span>
              )}
              {reading && (
                <span className="ai-reading" role="status">
                  读取附件…
                </span>
              )}
              <button
                className="tool ai-send"
                type="submit"
                aria-label="发送"
                disabled={(!prompt.trim() && !attachments.length) || prompt.trim() === freeArtPrefix || chatBusy || !!createdId || !!dfdReview}
              >
                <ArrowUp size={17} aria-hidden="true" />
              </button>
            </div>
          </form>
        </div>
      </div>
      {floating && (
        <button
          className="tool ai-resize-handle"
          type="button"
          aria-label={restoreBounds ? '还原浮窗尺寸' : '放大浮窗，可用方向键调节尺寸'}
          title={restoreBounds ? '拖动调节尺寸 · 点击还原' : '拖动调节尺寸 · 点击放大'}
          onClick={(event) => {
            if (!didResize.current || event.detail === 0) toggleFloatingSize()
          }}
          onKeyDown={(event) => {
            const offsets: Record<string, [number, number]> = {
              ArrowLeft: [-24, 0],
              ArrowRight: [24, 0],
              ArrowUp: [0, -24],
              ArrowDown: [0, 24],
            }
            const offset = offsets[event.key]
            if (!offset) return
            event.preventDefault()
            const bounds = readFloatingBounds()
            setRestoreBounds(undefined)
            resizeFloating({ ...bounds, width: bounds.width + offset[0], height: bounds.height + offset[1] })
          }}
          onPointerDown={(event) => startFloatingGesture(event, 'resize')}
        >
          <MoveDiagonal2 size={14} aria-hidden="true" />
        </button>
      )}
      {fileDragging && (
        <div className="ai-file-drop" data-accepts={canDropFiles} role="status">
          <div>
            <Paperclip size={20} aria-hidden="true" />
            <strong>
              {canDropFiles
                ? '松开添加附件'
                : attachments.length >= AI_ATTACHMENT_COUNT
                  ? '附件已满'
                  : '稍后再添加附件'}
            </strong>
            {canDropFiles && <span>把图片或文件拖到这里</span>}
          </div>
        </div>
      )}
    </section>
  )
}
