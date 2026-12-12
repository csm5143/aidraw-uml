import { z } from 'zod'
import { critiqueAnswerSchema, selectionOf } from './ai-critique'
import { AI_DIAGRAM_KINDS } from './ai-draft'
import { objectClassReferenceSchema } from './object-draft'
import { communicationSequenceReferenceSchema } from './communication-draft'
import { compositeComponentReferenceSchema } from './composite-draft'
import { existingUseCaseDraftSchema } from './existing-draft'
import { AI_PROMPT_LIMIT } from './ai-usecase'
import { localCanvasSchema } from './ai-local-edit'
import { vectorViewSchema } from './vector-edit'
import { avatarRequest } from './avatar-spec'
import { freeArtRequest } from './free-art'
import { aiMemoryBatchSchema, aiMemorySchema, ruleRevisionSchema } from './ai-memory'
import { collectionPlanSchema, collectionRepliesSchema } from './ai-collection'
import { activityExitsSchema } from './activity-exits'
import { draftChecksSchema } from './draft-checks'
import { erDiagramPattern } from '../core/er'
import { dfdContextSchema, dfdDiagramPattern } from '../core/dfd'
import { dfdFlowReviewSchema } from './dfd-review'
import { courseworkRequirementsSchema } from './coursework-coverage'

export const AI_ATTACHMENT_COUNT = 3
export const AI_IMAGE_BYTES = 4 * 1024 * 1024
export const AI_ATTACHMENT_TEXT = 24000
export const aiImageTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const

const aiTextAttachmentSchema = z.object({
  type: z.literal('text'),
  name: z.string().min(1).max(180),
  text: z.string().min(1).max(AI_ATTACHMENT_TEXT),
  truncated: z.boolean().optional(),
}).strict()

export const aiAttachmentSchema = z.discriminatedUnion('type', [
  aiTextAttachmentSchema,
  z
    .object({
      type: z.literal('image'),
      name: z.string().min(1).max(180),
      mime: z.enum(aiImageTypes),
      data: z
        .string()
        .min(4)
        .max(Math.ceil(AI_IMAGE_BYTES / 3) * 4)
        .regex(/^[A-Za-z0-9+/]+={0,2}$/),
    })
    .strict(),
])
export type AiAttachment = z.infer<typeof aiAttachmentSchema>
const coverageWarningsSchema = z.array(z.string().min(1).max(200)).max(6)

export const AI_CROSS_DIAGRAM_LIMIT = 8

export function crossDiagramIntent(prompt: string) {
  if (/^(?:请\s*)?(?:什么是|怎么|如何|能不能解释|介绍)/u.test(prompt)) return
  const namedKinds = new Set(
    prompt
      .match(
        /用例图|活动图|类图|对象图|通信图|协作图|状态图|时序图|顺序图|组件图|构件图|组合结构图|复合结构图|部署图|包图|轮廓图|Profile Diagram/giu,
      )
      ?.map((name) =>
        name === '顺序图'
          ? '时序图'
          : name === '协作图'
            ? '通信图'
            : name === '复合结构图'
              ? '组合结构图'
              : /^profile diagram$/iu.test(name)
                ? '轮廓图'
                : name,
      ),
  )
  if (erDiagramPattern.test(prompt)) namedKinds.add('E-R 图')
  if (dfdDiagramPattern.test(prompt)) namedKinds.add('数据流图')
  if (
    !/跨图|整套(?:课设)?图|全套(?:课设)?图|(?:整个|当前|这套)集合|所有图(?:纸)?|每张图|各张图|多张图|这几张图|这[二三四五六七八]张图|这些图/u.test(
      prompt,
    ) &&
    !(namedKinds.size > 1 && /检查|核对|修改|改动|改成|改为|同步|调整/u.test(prompt))
  )
    return
  if (/^(?:请\s*)?(?:帮我\s*)?(?:画|生成|绘制|创建|新建)/u.test(prompt)) return
  return /只(?:做)?检查|仅检查|只核对|不(?:要|用)?(?:修改|改图|改动)|先别改/u.test(prompt) ||
    !/修改|改图|改动|改成|改为|调整|更新|修正|修复|补齐|同步|改到|补上/u.test(prompt)
    ? ('check' as const)
    : ('edit' as const)
}

const crossDiagramRequestSchema = z
  .object({
    intent: z.enum(['check', 'edit']),
    purpose: z.enum(['delivery', 'ruleChange']).optional(),
    canvases: z.array(localCanvasSchema).min(1).max(AI_CROSS_DIAGRAM_LIMIT),
    supplementalEvidence: z.record(z.string().min(1).max(100), z.string().min(1).max(1200)).optional(),
  })
  .strict()
  .refine(
    ({ canvases, purpose, supplementalEvidence }) =>
      (canvases.length > 1 || !!purpose) &&
      new Set(canvases.map(({ document }) => document.id)).size === canvases.length &&
      Object.keys(supplementalEvidence ?? {}).every((id) =>
        canvases.some(({ document }) => document.id === id),
      ),
  )

export const crossDiagramAnswerSchema = z
  .object({
    action: z.literal('crossReview'),
    message: z.string().trim().min(1).max(650),
    drawings: z
      .array(
        z
          .object({
            diagram: z.string().regex(/^d[1-8]$/u),
            status: z.enum(['change', 'keep', 'review']),
            reason: z.string().trim().min(1).max(350),
            question: z.string().trim().min(1).max(200).optional(),
            evidence: z.string().trim().min(1).max(180).optional(),
            cells: z.array(z.string().min(1).max(100)).max(5).optional(),
            operations: z.unknown().optional(),
          })
          .strict(),
      )
      .min(1)
      .max(AI_CROSS_DIAGRAM_LIMIT),
  })
  .strict()
export type CrossDiagramAnswer = z.infer<typeof crossDiagramAnswerSchema>

export const aiChatRequestSchema = z
  .object({
    mode: z.literal('chat'),
    vectorView: vectorViewSchema.optional(),
    avatar: avatarRequest.optional(),
    freeArt: freeArtRequest.optional(),
    activityExits: activityExitsSchema.optional(),
    draftChecks: draftChecksSchema.optional(),
    critique: z.enum(['drawing', 'selection']).optional(),
    awaitingAnswer: z.literal(true).optional(),
    taskHistory: z.object({
      sources: aiMemoryBatchSchema.optional(),
      blocked: z.literal(true).optional(),
    }).strict().optional(),
    coreScope: z.string().trim().min(1).max(180).optional(),
    retiredRules: z.array(ruleRevisionSchema).max(32).optional(),
    routing: z.object({
      activeId: z.string().max(100).optional(),
      diagrams: z.array(z.object({
        id: z.string().min(1).max(100), title: z.string().min(1).max(100),
        kind: z.enum([...AI_DIAGRAM_KINDS, 'free']),
      }).strict()).min(1).max(8),
    }).strict().or(z.object({ drawing: z.literal(true) }).strict()).optional(),
    collectionMode: z.enum(['plan', ...AI_DIAGRAM_KINDS]).optional(),
    collectionReplies: collectionRepliesSchema.optional(),
    collectionSources: z.array(aiTextAttachmentSchema).max(AI_ATTACHMENT_COUNT).optional(),
    prompt: z.string().trim().max(AI_PROMPT_LIMIT),
    history: z
      .array(
        z
          .object({
            id: z.number().int().nonnegative().safe().optional(),
            role: z.enum(['user', 'assistant']),
            text: z.string().max(1200),
          })
          .strict(),
      )
      .max(10),
    attachments: z.array(aiAttachmentSchema).max(AI_ATTACHMENT_COUNT),
    newAttachmentCount: z.number().int().min(0).max(AI_ATTACHMENT_COUNT).optional(),
    memoryContext: z
      .object({
        scopeId: z.string().min(1).max(100).optional(),
        checkpoint: aiMemorySchema.optional(),
        batch: aiMemoryBatchSchema.optional(),
        pressureBatch: aiMemoryBatchSchema.optional(),
        recalled: aiMemoryBatchSchema.optional(),
      })
      .strict()
      .refine(({ checkpoint, batch, pressureBatch }) => !checkpoint ||
        [batch, pressureBatch].every((candidate) => !candidate || candidate[0].id > checkpoint.through))
      .optional(),
    crossDiagram: crossDiagramRequestSchema.optional(),
    objectClassReference: objectClassReferenceSchema.optional(),
    communicationSequenceReference: communicationSequenceReferenceSchema.optional(),
    compositeComponentReference: compositeComponentReferenceSchema.optional(),
    dfdContextReference: dfdContextSchema.optional(),
    current: z
      .object({
        title: z.string().min(1).max(100),
        kind: z.enum([...AI_DIAGRAM_KINDS, 'free']),
        draft: existingUseCaseDraftSchema.optional(),
        canvas: localCanvasSchema.optional(),
        pending: z.boolean().optional(),
        elementTarget: z.string().min(1).max(100).optional(),
        unpublished: z.boolean().optional(),
      })
      .strict()
      .optional(),
    preview: z
      .object({
        kind: z.enum(AI_DIAGRAM_KINDS),
        spec: z
          .unknown()
          .refine((spec) => !!spec && typeof spec === 'object' && JSON.stringify(spec).length <= 36000),
        coverageWarnings: coverageWarningsSchema.optional(),
      })
      .strict()
      .optional(),
    coursework: z
      .object({
        brief: z.string().max(AI_PROMPT_LIMIT).optional(),
        rules: z.array(z.string().min(1).max(1000)).max(12).optional(),
        drawings: z
          .array(
            z
              .object({ title: z.string().min(1).max(100), kind: z.enum([...AI_DIAGRAM_KINDS, 'free']) })
              .strict(),
          )
          .max(20),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine(({ prompt, attachments }) => !!prompt || attachments.length > 0)
  .refine(request => !request.routing || !('drawing' in request.routing) ||
    (!request.history.length && request.prompt.length <= 600 &&
      Object.keys(request).every(key => ['mode', 'prompt', 'history', 'attachments', 'routing'].includes(key))))
  .refine(request => !request.freeArt || (!request.attachments.length && !request.history.length &&
    Object.keys(request).every(key => ['mode', 'prompt', 'history', 'attachments', 'freeArt'].includes(key))))
  .refine(({ avatar, vectorView, current, routing, critique, crossDiagram, collectionMode, attachments, memoryContext, preview }) =>
    !avatar || (!vectorView && !current && !routing && !critique && !crossDiagram && !collectionMode &&
      !attachments.length && !memoryContext && !preview))
  .refine(({ vectorView, current, routing, critique, crossDiagram, collectionMode, attachments, memoryContext, preview }) =>
    !vectorView || (!current && !routing && !critique && !crossDiagram && !collectionMode && !attachments.length && !memoryContext && !preview))
  .refine(
    ({ newAttachmentCount, attachments }) =>
      newAttachmentCount === undefined || newAttachmentCount <= attachments.length,
  )
  .refine(({ crossDiagram, current, preview }) => !crossDiagram || (!current && !preview))
  .refine(
    ({ collectionMode, crossDiagram, current, preview }) =>
      !collectionMode || (!crossDiagram && !current && !preview),
  )
  .refine(
    ({ collectionMode, collectionReplies, collectionSources }) =>
      (!collectionReplies && !collectionSources) || (!!collectionMode && collectionMode !== 'plan'),
  )
  .refine(({ current }) => !current?.unpublished || (!!current.canvas && !!current.pending))
  .refine(({ current, critique, preview }) => !current?.elementTarget || (!!current.canvas && !critique && !preview &&
    [...current.canvas.document.nodes, ...current.canvas.document.edges].some(({ id }) => id === current.elementTarget)))
  .refine(({ critique, current, crossDiagram, collectionMode }) =>
    !critique || (!!current?.canvas && !crossDiagram && !collectionMode &&
      (critique !== 'selection' || selectionOf(current.canvas.document, current.canvas.selected).length > 0)),
  )
  .refine(({ routing, attachments, critique, current, crossDiagram, collectionMode }) =>
    !routing || (!attachments.length && !critique && !current && !crossDiagram && !collectionMode),
  )
export type AiChatRequest = z.infer<typeof aiChatRequestSchema>

export const drawingRouteSchema = z.object({
  action: z.literal('drawingRoute'),
  intent: z.enum(['illustration', 'ordinary']),
}).strict()

export const aiRouteDecisionSchema = z.object({
  action: z.literal('route'),
  intent: z.enum(['ordinary', 'critique', 'checkMultiple', 'editMultiple', 'choose']),
  ids: z.array(z.string().min(1).max(100)).max(AI_CROSS_DIAGRAM_LIMIT),
}).strict()

const singleChatAnswerSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('question'), message: z.string().trim().min(1).max(500) }).strict(),
  z.object({
    action: z.literal('reply'),
    message: z.string().trim().min(1).max(1200),
    elementRefs: z.array(z.string().min(1).max(100)).max(24).optional(),
  }).strict(),
  z.object({ action: z.literal('dfdReview'), review: dfdFlowReviewSchema, coverageRequirements: courseworkRequirementsSchema.optional() }).strict(),
  critiqueAnswerSchema,
  z
    .object({
      action: z.literal('generate'),
      diagramType: z.enum(AI_DIAGRAM_KINDS),
      spec: z.unknown(),
      draftChecks: draftChecksSchema.optional(),
      referenceWarnings: coverageWarningsSchema.optional(),
      coverageWarnings: coverageWarningsSchema.optional(),
      coverageRequirements: courseworkRequirementsSchema.optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('edit'),
      operations: z.unknown(),
      coverageWarnings: coverageWarningsSchema.optional(),
      coverageRequirements: courseworkRequirementsSchema.optional(),
    })
    .strict(),
  crossDiagramAnswerSchema,
])
export const aiChatAnswerSchema = singleChatAnswerSchema.or(collectionPlanSchema)
