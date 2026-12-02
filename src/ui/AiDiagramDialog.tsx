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
  ChevronDown,
  FileText,
  History,
  LoaderCircle,
  PanelRight,
  Paperclip,
  Plus,
  Sparkles,
  X,
} from 'lucide-react'
import type { EditorEngine } from '../core/editor'
import { newId, type Diagram } from '../core/model'
import { diagramDefinitions } from '../core/uml'
import {
  AI_ATTACHMENT_COUNT,
  AI_CROSS_DIAGRAM_LIMIT,
  aiChatAnswerSchema,
  crossDiagramIntent,
  type AiAttachment,
  type AiChatRequest,
} from '../generation/ai-chat'
import {
  compileCrossDiagramReview,
  collectionRuleChange,
  describeCrossDiagramReview,
  inspectDelivery,
  type CrossDiagramRow,
} from '../generation/ai-cross-review'
import { compileAiDraft } from '../generation/ai-draft'
import { selectAiHistory } from '../generation/ai-chat-context'
import { aiMemorySchema, planMemoryBatch, remapMemoryScope } from '../generation/ai-memory'
import { AI_DIAGRAM_PATH, AI_PROMPT_LIMIT } from '../generation/ai-usecase'
import {
  chatTarget,
  communicationSequenceReferenceRequest,
  compositeComponentReferenceRequest,
  objectClassReferenceRequest,
  type ChatDiagram,
} from '../generation/ai-chat-target'
import { readObjectClassReference } from '../generation/object-draft'
import { readCommunicationSequenceReference } from '../generation/communication-draft'
import { readCompositeComponentReference } from '../generation/composite-draft'
import type { Candidate } from '../generation/compile'
import {
  applyLocalEdit,
  assertLocalEditBase,
  buildLocalEdit,
  localEditBaseError,
  localCanvasSchema,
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
import { shouldSendChat, type SendShortcut } from '../persistence/preferences'
import {
  awaitsCollectionReply,
  collectionReplyTarget,
  wantsCollection,
  withCollectionReply,
  type AiCollectionBatch,
  type AiCollectionTask,
} from '../generation/ai-collection'
import { AiCollectionReview } from './AiCollectionReview'

const noSubscription = () => () => {}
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

async function requestCollection(body: AiChatRequest, signal: AbortSignal) {
  const response = await fetch(AI_DIAGRAM_PATH, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: chatRequestBody(body),
    signal,
  })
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
    brief,
    rules,
    diagramIds,
    previewTurnId,
    preview: review,
    crossPreview: crossReview,
    collectionBatch,
  } = conversation
  const [runningCollection, setRunningCollection] = useState<number>()
  const [supplementTarget, setSupplementTarget] = useState<{ batchId: string; index: number }>()
  const supplementTask =
    collectionBatch && supplementTarget?.batchId === collectionBatch.id
      ? collectionBatch.tasks[supplementTarget.index]
      : undefined
  const supplying = supplementTask && awaitsCollectionReply(supplementTask) ? supplementTask : undefined
  const [pendingTurn, setPendingTurn] = useState<AiTurn>()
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
  const anchoredTurn = useRef<number | undefined>(undefined)
  const crossPending = crossReview?.rows.some(
    (row) => row.candidate && !crossReview.applied.includes(row.base.id),
  )
  const [previewOpen, setPreviewOpen] = useState(false)
  const [error, setError] = useState('')
  const [previewError, setPreviewError] = useState('')
  const [requesting, setRequesting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [createdId, setCreatedId] = useState<string>()
  const root = useRef<HTMLElement>(null)
  const [position, setPosition] = useState<{ x: number; y: number }>()
  const [dragging, setDragging] = useState(false)
  const drag = useRef<{ id: number; dx: number; dy: number }>(null)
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
  const stalePreview = useMemo(() =>
    activeDocument && reviewBase?.id === activeDocument.id
      ? localEditBaseError(activeDocument, reviewBase)
      : undefined,
  [activeDocument, reviewBase])
  const chatDiagrams = diagramIds.flatMap((id) => documents.find((doc) => doc.id === id) ?? [])
  const deliveryProblems = useMemo(
    () =>
      (collectionBatch?.tasks ?? []).flatMap((task) => {
        if (!task.candidate) return []
        return inspectDelivery(task.candidate.document).map((problem) => ({
          ...problem,
          diagramId: task.candidate!.document.id,
          diagramTitle: task.title,
        }))
      }),
    [collectionBatch?.tasks],
  )
  const [collectionFocus, setCollectionFocus] = useState<{ id: string; cells: string[] }>()
  const activeChart = currentDocument && {
    id: currentDocument.id,
    title: currentDocument.title,
    kind: currentDocument.diagramType,
  }
  const restoreConversation = (chat: AiConversation) => {
    turnId.current = (chat.turns.at(-1)?.id ?? -1) + 1
    anchoredTurn.current = undefined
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
  }

  const move = (x: number, y: number) => {
    const bounds = root.current?.getBoundingClientRect()
    if (!bounds) return
    setPosition({
      x: Math.max(8, Math.min(x, window.innerWidth - bounds.width - 8)),
      y: Math.max(8, Math.min(y, window.innerHeight - bounds.height - 8)),
    })
  }
  const startDrag = (event: PointerEvent<HTMLElement>) => {
    if (!floating || event.button !== 0 || drag.current || (event.target as HTMLElement).closest('button'))
      return
    const bounds = root.current!.getBoundingClientRect()
    drag.current = { id: event.pointerId, dx: event.clientX - bounds.left, dy: event.clientY - bounds.top }
    event.currentTarget.setPointerCapture(event.pointerId)
    setDragging(true)
  }
  const stopDrag = (event: PointerEvent<HTMLElement>) => {
    if (event.pointerId !== drag.current?.id) return
    drag.current = null
    setDragging(false)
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
    if (!visible || !log) return
    const latest = turns.at(-1)
    const longReply = latest?.role === 'assistant' && latest.text.length > 320
    const startAtReply =
      !pendingTurn &&
      latest &&
      latest.id !== anchoredTurn.current &&
      (latest.crossResult || (longReply && followTranscript.current))
    if (startAtReply) {
      const item = log.querySelector(`[data-ai-turn="${latest.id}"]`)
      if (item) {
        anchoredTurn.current = latest.id
        log.scrollTop += item.getBoundingClientRect().top - log.getBoundingClientRect().top - 10
        followTranscript.current = log.scrollHeight - log.clientHeight - log.scrollTop <= 32
      }
    } else if (followTranscript.current) log.scrollTop = log.scrollHeight
  }, [visible, turns, pendingTurn, requesting, error])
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
        rect.left < 8 ||
        rect.top < 8 ||
        rect.right > window.innerWidth - 8 ||
        rect.bottom > window.innerHeight - 8
      )
        move(rect.x, rect.y)
    }
    const observer = new ResizeObserver(keepVisible)
    observer.observe(panel)
    window.addEventListener('resize', keepVisible)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', keepVisible)
    }
  }, [floating, visible])

  const addFiles = async (files: File[]) => {
    if (
      !files.length ||
      historyLoading ||
      readPending.current ||
      pending.current ||
      savePending.current ||
      createdId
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

  async function planCollection(description: string) {
    setError('')
    const attachmentList = [...references, ...attachments].slice(-AI_ATTACHMENT_COUNT)
    const sent: AiTurn = {
      id: turnId.current++,
      role: 'user',
      text: description,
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
          history: selectAiHistory(turns, undefined, description),
          coursework: { brief: brief || undefined, rules, drawings: [] },
        },
        controller.signal,
      )
      if (controller.signal.aborted) return
      if (answer.action !== 'question' && answer.action !== 'planCollection')
        throw Error('AI 没有返回整套绘图清单。')
      const responseId = turnId.current++
      const batch: AiCollectionBatch | undefined =
        answer.action === 'planCollection'
          ? {
              id: newId(),
              title: answer.title,
              facts: answer.facts,
              tasks: answer.tasks,
              turnId: responseId,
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
        setPrompt(description)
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
    const targets = batch.tasks.flatMap((task, i) =>
      !task.diagramId &&
      !task.candidate &&
      !awaitsCollectionReply(task) &&
      (only === undefined ? !task.error : i === only)
        ? [i]
        : [],
    )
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
        setRunningCollection(index)
        let result: AiCollectionTask = { ...task, error: undefined, needsInfo: undefined }
        try {
          const answer = await requestCollection(
            {
              mode: 'chat',
              collectionMode: task.kind,
              prompt: `画「${task.title}」。\n${task.requirements}`,
              coursework: {
                brief: batch.facts || undefined,
                rules: [...chat.rules, ...(batch.rules ?? [])].slice(-12),
                drawings: [],
              },
              history: [],
              attachments: task.supplement?.files ?? [],
              collectionReplies: task.supplement?.replies,
            },
            controller.signal,
          )
          if (answer.action === 'question') {
            const waiting = { ...result, needsInfo: answer.message }
            if (!awaitsCollectionReply(waiting)) throw Error('模型未说明还缺什么资料，请重试这张图。')
            result = waiting
          } else if (answer.action !== 'generate' || answer.diagramType !== task.kind)
            throw Error('AI 没有返回这张图的草稿。')
          else {
            const candidate = compileAiDraft(answer.diagramType, answer.spec)
            candidate.document.title = task.title
            result = {
              ...result,
              candidate: {
                ...candidate,
                warnings: [...candidate.warnings, ...(answer.coverageWarnings ?? [])],
              },
            }
          }
        } catch (e) {
          result.error = collectionMessage(e)
        }
        if (controller.signal.aborted) break
        batch = { ...batch, tasks: batch.tasks.map((other, i) => (i === index ? result : other)) }
        const receipt =
          only !== undefined &&
          task.supplement &&
          (result.needsInfo
            ? `「${task.title}」还需要补充。 ${result.needsInfo}`
            : result.candidate
              ? `「${task.title}」已生成，可在集合中预览。`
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
    recordConversation({ ...conversation, collectionBatch: { ...collectionBatch, paused: true } })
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

  async function reviewCollection(description: string, intent: 'check' | 'edit', rule?: string) {
    if (!collectionBatch || pending.current || savePending.current || historyLoading || readPending.current)
      return
    if (review || crossPending) {
      setError('请先应用或关闭当前预览。')
      return
    }
    const batch = collectionBatch
    const sent: AiTurn = {
      id: turnId.current++,
      role: 'user',
      text: description,
      files: attachments.map(({ name }) => name),
    }
    const controller = new AbortController()
    pending.current = controller
    followTranscript.current = true
    setPendingTurn(sent)
    setPrompt('')
    setError('')
    setRequesting(true)
    const files = [...(rule ? [] : references), ...attachments].slice(-AI_ATTACHMENT_COUNT)
    try {
      const tasks = batch.tasks.filter(
        (task) => task.candidate || documents.some(({ id }) => id === task.diagramId),
      )
      const canvases = await Promise.all(
        tasks.map(async (task) =>
          localCanvasSchema.parse({
            document: task.candidate?.document ?? (await readDiagram(task.diagramId!)),
            selected: [],
          }),
        ),
      )
      if (!canvases.length) throw Error('集合里还没有可以检查的图纸。')
      const supplementalEvidence = Object.fromEntries(
        tasks.flatMap(({ supplement }, index) => {
          if (!supplement) return []
          const snippets = [
            ...supplement.replies.toReversed().map(({ answer }) => answer),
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
          history: [],
          attachments: files,
          coursework: {
            brief: batch.facts || brief || undefined,
            rules: [...rules, ...(batch.rules ?? [])].slice(-12),
            drawings: [],
          },
          crossDiagram,
        },
        controller.signal,
      )
      if (controller.signal.aborted) return
      const responseId = turnId.current++
      if (answer.action !== 'crossReview' && answer.action !== 'question')
        throw Error('AI 没有返回整套图的检查结果。')
      const rows =
        answer.action === 'crossReview' ? compileCrossDiagramReview(crossDiagram, answer, description) : []
      const crossPreview = rows.some((row) => row.candidate)
        ? { turnId: responseId, rows, applied: [], rule }
        : undefined
      recordConversation({
        ...conversation,
        references: [...references, ...attachments].slice(-AI_ATTACHMENT_COUNT),
        crossPreview,
        turns: [
          ...turns,
          sent,
          {
            id: responseId,
            role: 'assistant',
            text: rows.length ? describeCrossDiagramReview(answer.message, rows) : answer.message,
            crossResult: rows.length ? crossResultOf(answer.message, rows, crossDiagram.purpose) : undefined,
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

  async function saveCollection() {
    if (!collectionBatch || crossPending || pending.current || savePending.current || !writable) return
    const ready = collectionBatch.tasks.flatMap((task) =>
      task.candidate && !task.diagramId ? [task.candidate.document] : [],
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

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const description = prompt.trim()
    if (
      (!description && !attachments.length) ||
      historyLoading ||
      pending.current ||
      savePending.current ||
      readPending.current ||
      createdId
    )
      return
    setAttachmentError('')
    const rule =
      !attachments.length && /^(?:补充|新增)课设规则\s*[:：]\s*([\s\S]+)$/u.exec(description)?.[1]?.trim()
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
      supplying && supplementTarget
        ? { index: supplementTarget.index, answer: description }
        : collectionBatch && collectionReplyTarget(collectionBatch, description)
    if (supplement) {
      if ('error' in supplement) setError(supplement.error)
      else await supplyCollectionTask(supplement.index, supplement.answer, description)
      return
    }
    if (wantsCollection(description) || turns.at(-1)?.collectionQuestion) {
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
      await planCollection(description)
      return
    }
    const intent = crossDiagramIntent(description)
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
    const targeted = chatTarget(description, chatDiagrams, activeChart)
    const sharedRule =
      collectionContext && (!targeted || intent === 'edit') && collectionRuleChange(description)
    if (collectionContext && (intent || sharedRule)) {
      await reviewCollection(description, intent ?? 'edit', sharedRule ? description : undefined)
      return
    }
    if (crossPending || (intent && review)) {
      setError('请先应用或放弃待处理的预览。')
      return
    }
    if (intent && (chatDiagrams.length < 2 || chatDiagrams.length > AI_CROSS_DIAGRAM_LIMIT)) {
      setError(`跨图检查需要本对话关联 2–${AI_CROSS_DIAGRAM_LIMIT} 张可用图纸。`)
      return
    }
    const target = intent ? undefined : targeted
    if (target?.action === 'choose') {
      setError('这条指令涉及多张图。请点选其中一张，再说要改哪里。')
      return
    }
    if (
      target?.action === 'missing' &&
      (review?.mode !== 'generate' || !description.includes(diagramDefinitions[review.kind].name))
    ) {
      setError('当前对话里没有这张图。请先打开要修改的图纸。')
      return
    }
    const explicitCanvas = /当前(?:画布|图纸|图)|选中的/u.test(description)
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
        (review.mode === 'generate' && (target?.action === 'target' || explicitCanvas)))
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
    try {
      const referenceFor = (prompt: string) => {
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
      const referenceRequest = newDrawing
        ? (referenceFor(description) ?? (referencePrompt && referenceFor(referencePrompt)))
        : undefined
      let objectClassReference: AiChatRequest['objectClassReference']
      let communicationSequenceReference: AiChatRequest['communicationSequenceReference']
      let compositeComponentReference: AiChatRequest['compositeComponentReference']
      if (referenceRequest) {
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
          chatDiagrams.map(async ({ id }) =>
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
      const canvas =
        editDocument &&
        localCanvasSchema.safeParse({
          document: editDocument,
          selected: snapshot?.selection.slice(0, 100) ?? [],
        }).data
      if (review && !canvas) throw Error('这份预览暂时无法继续修改。可以先保存后在画布中调整。')
      const document = editDocument ?? (intent || newDrawing ? undefined : currentDocument)
      const checkpoint = aiMemorySchema.safeParse(conversation.memory).data
      const batch =
        turns.length >= (conversation.retryMemoryAfter ?? 0)
          ? planMemoryBatch(turns, checkpoint?.through)
          : undefined
      const body: AiChatRequest = {
        mode: 'chat',
        prompt: description,
        history: selectAiHistory(turns, scopeId, description, checkpoint?.through, !!batch),
        memoryContext: checkpoint || batch ? { scopeId, checkpoint, batch } : undefined,
        attachments: files,
        newAttachmentCount: attachments.length,
        objectClassReference,
        communicationSequenceReference,
        compositeComponentReference,
        crossDiagram,
        coursework:
          brief || rules.length || chatDiagrams.length
            ? {
                ...(brief && { brief }),
                ...(rules.length && { rules }),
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
                ...(draftPreview && { unpublished: true }),
              }
            : undefined,
      }
      let response: Response
      try {
        response = await fetch(AI_DIAGRAM_PATH, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: chatRequestBody(body),
          signal: controller.signal,
        })
      } catch {
        throw Error('无法连接 AIdraw 的 AI 接口，请检查本机服务是否在运行。')
      }
      const result = await response.json().catch(() => null)
      if (!response.ok)
        throw Error(
          typeof result?.error === 'string' ? result.error : 'AI 接口不可用，请通过 AIdraw 本机服务打开。',
        )
      const { memoryCheckpoint, ...action } = result ?? {}
      const returnedMemory = aiMemorySchema.safeParse(memoryCheckpoint).data
      const nextMemory =
        returnedMemory && batch && returnedMemory.through === batch.at(-1)?.id ? returnedMemory : undefined
      const answer = aiChatAnswerSchema.parse(action)
      const responseId = turnId.current++
      let message: string
      let crossResult: AiCrossResult | undefined
      let nextBrief = brief
      let nextPreviewTurnId = previewTurnId
      let nextReview = review
      let crossPreview = crossReview
      let responseScope = scopeId
      let previousTurns = turns
      if (crossDiagram && answer.action !== 'crossReview' && answer.action !== 'question')
        throw Error('AI 没有返回跨图检查结果，请重试。')
      if (answer.action === 'crossReview') {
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
        if (draftPreview) {
          const patch = buildLocalEdit(canvas.document, answer.operations)
          nextReview = {
            ...draftPreview,
            turnId: responseId,
            candidate: { document: patch.document, warnings: patch.warnings },
            coverageWarnings: answer.coverageWarnings,
          }
          message = localChangeSummary(
            patch.changes.length ? '已更新绘图预览。' : '这次没有改动画布。',
            patch,
          )
        } else {
          const base = pendingEdit?.base ?? snapshot!.document
          const candidate = buildLocalEdit(canvas.document, answer.operations, base)
          nextReview = candidate.changes.length
            ? { turnId: responseId, mode: 'edit', candidate, base }
            : undefined
          message = localChangeSummary(
            candidate.changes.length ? '已准备修改预览。' : '预览与当前图一致。',
            candidate,
          )
        }
        setPreviewOpen(false)
        setPreviewError('')
        nextPreviewTurnId = nextReview?.turnId
      } else if (answer.action === 'generate') {
        if (review) throw Error('这轮没有返回局部修改，已保留原预览。请说明要调整的图形或连线。')
        const candidate = compileAiDraft(answer.diagramType, answer.spec)
        if (!brief && (!files.length || description.length >= 40)) {
          const material = [...turns, sent]
            .filter(
              (t) =>
                t.role === 'user' &&
                (!('scopeId' in t) || !t.scopeId || t.scopeId === scopeId) &&
                !/^(补充|新增)课设规则[:：]/u.test(t.text),
            )
            .map((t) => t.text)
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
          coverageWarnings: answer.coverageWarnings,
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
        if (answer.coverageWarnings?.length)
          message += `有 ${answer.coverageWarnings.length} 项题面要求待核对。`
      } else {
        if (answer.action === 'planCollection') throw Error('整套绘图需要从当前对话发起。')
        message = answer.message
      }
      recordConversation({
        ...conversation,
        brief: nextBrief,
        references: files,
        previewTurnId: nextPreviewTurnId,
        preview: nextReview,
        crossPreview,
        memory: remapMemoryScope(nextMemory ?? checkpoint, newDrawing ? scopeId : undefined, responseScope),
        retryMemoryAfter: batch && !nextMemory ? turns.length + 6 : conversation.retryMemoryAfter,
        turns: [
          ...previousTurns,
          { ...sent, scopeId: responseScope },
          {
            id: responseId,
            role: 'assistant',
            text: message,
            scopeId: responseScope,
            ...(answer.action === 'question' && { question: true, newDrawing }),
            crossResult,
          },
        ],
      })
      setAttachments([])
    } catch (error) {
      if (!controller.signal.aborted) {
        setPrompt(description)
        setError(error instanceof Error ? error.message : 'AI 请求失败，请重试。')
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
        turns: [
          ...turns.map((turn) => (turn.scopeId === priorId ? { ...turn, scopeId: diagramId } : turn)),
          {
            id: turnId.current++,
            role: 'assistant',
            scopeId: diagramId,
            text: review.mode === 'edit' ? '已应用修改。' : '已保存为新图。',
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
      requestAnimationFrame(() =>
        transcript.current
          ?.querySelector(`[data-ai-turn="${collectionBatch.turnId}"]`)
          ?.scrollIntoView({ block: 'nearest' }),
      )
    } else void locateDiagram(id, cells).catch((e) => setError(collectionMessage(e)))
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
  const reviewCard = review && (
    <div className="ai-review">
      {review.mode === 'edit' && (
        <span className="ai-review-target" title={review.base.title}>
          修改 {review.base.title}
        </span>
      )}
      {stalePreview && <p className="generation-error" role="status">{stalePreview}</p>}
      <button
        type="button"
        className="button ai-preview-toggle"
        aria-expanded={previewOpen}
        aria-controls="ai-review-details"
        onClick={() => {
          if (!previewOpen) setPreviewError('')
          setPreviewOpen(!previewOpen)
        }}
      >
        {previewOpen ? '收起预览' : '查看预览'}
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      <div id="ai-review-details" className="ai-review-details" hidden={!previewOpen}>
        {previewOpen && (
          <>
            {!createdId && (
              <>
                {review.mode === 'generate' && !!review.coverageWarnings?.length && (
                  <details className="ai-warnings" open>
                    <summary>题面覆盖 · {review.coverageWarnings.length} 项待核对</summary>
                    <ul>
                      {review.coverageWarnings.map((warning) => (
                        <li key={warning}>{warning}</li>
                      ))}
                    </ul>
                  </details>
                )}
                <GenerationPreview
                  candidate={review.candidate}
                  onError={setPreviewError}
                  checkRoutes
                  highlightIds={
                    review.mode === 'edit'
                      ? review.candidate.changes.filter((c) => c.action !== '删除').map((c) => c.id)
                      : undefined
                  }
                />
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
                {review.mode === 'edit' && (
                  <ul className="ai-change-list" aria-label="修改内容">
                    {review.candidate.changes.map((change) => (
                      <li key={change.action + change.id}>
                        {change.action}
                        {change.kind} · {change.label}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
            <div className="ai-actions">
              {!writable && <p className="generation-error">此窗口暂时无法保存图纸。</p>}
              {!createdId && (
                <button
                  className="button"
                  type="button"
                  disabled={requesting || saving}
                  onClick={discardReview}
                >
                  放弃预览
                </button>
              )}
              <button
                className="button primary"
                type="button"
                disabled={requesting || saving || !!previewError || !!stalePreview || !writable}
                onClick={() => void save()}
              >
                {saving
                  ? '正在保存…'
                  : createdId
                    ? '打开已保存图纸'
                    : review.mode === 'edit'
                      ? '应用修改'
                      : '保存为新图'}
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
      role={visible ? (floating ? 'dialog' : 'region') : undefined}
      aria-modal={visible && floating ? false : undefined}
      style={
        floating && position
          ? { left: position.x, top: position.y, right: 'auto', bottom: 'auto' }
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
          onPointerDown={startDrag}
          onPointerMove={(event) => {
            if (event.pointerId === drag.current?.id)
              move(event.clientX - drag.current.dx, event.clientY - drag.current.dy)
          }}
          onPointerUp={stopDrag}
          onPointerCancel={stopDrag}
          onLostPointerCapture={stopDrag}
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
              onBack={() => setHistoryOpen(false)}
              onSelect={(id) => void selectConversation(id)}
            />
          )}
        </section>
        <div className="ai-chat-content" inert={historyOpen}>
          {!!(references.length || brief || rules.length || chatDiagrams.length) && (
            <details className="ai-coursework">
              <summary>
                本轮课设 {chatDiagrams.length > 0 && <span>· {chatDiagrams.length} 张图</span>}
              </summary>
              <div className="ai-coursework-context">
                {brief && (
                  <span className="ai-coursework-material" title={brief}>
                    对话中的题目
                  </span>
                )}
                {!!rules.length && (
                  <span className="ai-coursework-material" title={rules.join('\n')}>
                    补充规则 · {rules.length} 条
                  </span>
                )}
                {references.map((file, i) => (
                  <span key={i} className="ai-coursework-material" title={file.name}>
                    <Paperclip size={12} aria-hidden="true" />
                    {file.name}
                  </span>
                ))}
                {chatDiagrams.map((diagram) => (
                  <button
                    type="button"
                    className="button ai-coursework-diagram"
                    key={diagram.id}
                    title={diagram.title}
                    aria-current={currentDocument?.id === diagram.id ? 'true' : undefined}
                    disabled={requesting || saving}
                    onClick={() => {
                      void openDiagram(diagram.id).catch((e) =>
                        setError(e instanceof Error ? e.message : '无法打开图纸。'),
                      )
                    }}
                  >
                    <span>{diagramDefinitions[diagram.kind].name}</span> {diagram.title}
                  </button>
                ))}
              </div>
            </details>
          )}
          <div
            ref={transcript}
            className="ai-thread"
            role="log"
            aria-label="AI 对话"
            onScroll={({ currentTarget }) => {
              followTranscript.current =
                currentTarget.scrollHeight - currentTarget.clientHeight - currentTarget.scrollTop <= 32
            }}
          >
            {(pendingTurn ? [...turns, pendingTurn] : turns).map((turn) => (
              <div className="ai-message" data-ai-turn={turn.id} key={turn.id}>
                {!turn.crossResult && turn.id !== collectionBatch?.turnId && (
                  <div className={`ai-turn is-${turn.role}`}>
                    {!!turn.files?.length && (
                      <ul className="ai-turn-files" aria-label="附件">
                        {turn.files.map((name, index) => (
                          <li key={index}>
                            <Paperclip size={12} /> {name}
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
                )}
                {turn.id === review?.turnId && reviewCard}
                {turn.id === collectionBatch?.turnId && (
                  <AiCollectionReview
                    key={collectionBatch.id}
                    batch={collectionBatch}
                    running={runningCollection}
                    busy={requesting || saving}
                    writable={writable}
                    checking={!!crossPending || !!review}
                    problems={deliveryProblems}
                    focus={collectionFocus}
                    onSave={() => void saveCollection()}
                    onCheck={() =>
                      void reviewCollection('对照原课设材料，检查整套图是否遗漏关键业务规则。', 'edit')
                    }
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
                {error.includes('「模型」') && (
                  <button className="button" type="button" onClick={onModelSettings}>
                    打开模型设置
                  </button>
                )}
              </div>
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
              rows={2}
              maxLength={AI_PROMPT_LIMIT}
              value={prompt}
              readOnly={historyLoading || requesting || saving || !!createdId}
              placeholder={supplying ? '填写补充资料，或添加附件…' : '描述要画或修改的内容…'}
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
              {!!selection?.length && (
                <span className="ai-selection-context">已选 {selection.length} 项</span>
              )}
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
                className="tool"
                type="button"
                aria-label="添加图片或文件"
                title="添加图片或文件，也可拖入聊天栏"
                disabled={chatBusy || !!createdId || attachments.length >= AI_ATTACHMENT_COUNT}
                onClick={() => filePicker.current?.click()}
              >
                <Paperclip size={17} />
              </button>
              {reading && (
                <span className="ai-reading" role="status">
                  读取附件…
                </span>
              )}
              <button
                className="tool ai-send"
                type="submit"
                aria-label="发送"
                title={sendShortcut === 'enter' ? '发送（Enter）' : '发送（Ctrl / ⌘ + Enter）'}
                disabled={(!prompt.trim() && !attachments.length) || chatBusy || !!createdId}
              >
                <ArrowUp size={17} />
              </button>
            </div>
          </form>
        </div>
      </div>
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
