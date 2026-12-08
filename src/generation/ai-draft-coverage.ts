import type { AiDiagramKind } from './ai-draft'

const noShow = /未按时到店|未到店|没有到店|未入住|未报到|未签到|无人到店|爽约|no[ -]?show/iu
const cancellation = /取消|撤回|撤销|主动退出|放弃预订|放弃申请|从(?:便道)?队列移出|排队车辆(?:离开|退出)/u
const independentCancel =
  /主动(?:申请)?(?:取消|撤回)|(?:客人|用户|学生|申请人)(?:可以?|申请|要求)?(?:取消|撤回)|(?:申请|请求)(?:取消|撤回)/u
const exceptions = [
  { name: '未到店', terms: noShow },
  { name: '取消或撤回', terms: cancellation },
  {
    name: '超时或逾期',
    terms: /超时|超期|逾期|超出(?:预订|规定|时限)|到期未|超过.{0,8}(?:时间|期限|小时|分钟|天)|到期仍未|(?:超|届满|满)\s*[\d一二两三四五六七八九十百]+\s*(?:小时|分钟|天)(?:且|后)?(?:仍|尚)?未/u,
  },
  {
    name: '驳回或退回',
    terms: /驳回|拒绝|审核不通过|审批不通过|审核未通过|审批未通过|退回(?:补充|修改|重填|申请)|退件/u,
  },
  { name: '续住或延期', terms: /续住|延长(?:住宿|预订|住期|借用|归还)|延期|续借/u },
  {
    name: '信息不完整',
    terms: /信息不全|资料不齐|材料不齐|信息不完整|补充(?:信息|资料|材料)|缺少(?:信息|资料|材料)/u,
  },
  {
    name: '失败或异常',
    terms: /失败|异常|故障|错误|未能|未成功/u,
    sourceTerms: /失败|故障|错误|未能|未成功|(?:发生|出现|处理|登记|报告)异常|异常(?:情况|处理|流程|时)/u,
  },
]

const sourceClauses = (text: string) =>
  text
    .split(/[。；;！？!?\n]/u)
    .flatMap((sentence) => sentence.split(/[,，](?=\s*(?:不画|无需|省略|去掉|排除|不考虑))/u))
const omissionInstruction =
  /(?:^|[,，、])\s*(?:不(?:用|要|必)?(?:画|考虑|包含|展示|体现)|无需(?:展示|包含|画)|省略|去掉|排除)|放在(?:其他|另一|别的)图/u
const includeInstruction =
  /需要|必须|务必|保留|包含|考虑|涉及|支持|允许|可(?:以|取消|撤回|续住|延期|续借)|应当|应在|处理|分支|流程|若|如果|时|后|则/u
const explicitOnly = /只(?:画|绘制|关注)|仅(?:画|绘制|覆盖|关注)|范围(?:限定|只包括)/u
const labelFields = new Set(['name', 'label', 'guard', 'elseGuard', 'trigger', 'effect'])

function draftLabels(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(draftLabels)
  if (!value || typeof value !== 'object') return []
  return Object.entries(value).flatMap(([key, child]) =>
    typeof child === 'string' && labelFields.has(key) ? [child] : draftLabels(child),
  )
}

export function findDraftOmissions(
  kind: AiDiagramKind,
  spec: unknown,
  { latest, sources }: { latest: string; sources: string[] },
) {
  const labels = draftLabels(spec)
  const warnings: string[] = []
  const latestClauses = sourceClauses(latest)
  const selectedSources = explicitOnly.test(latest) ? [] : sources
  const clauses = [...latestClauses, ...selectedSources.flatMap(sourceClauses)]

  if (kind === 'activity' || kind === 'state' || kind === 'sequence') {
    const separateCancelEvidence = clauses.find(
      (sentence) =>
        !omissionInstruction.test(sentence) &&
        (independentCancel.test(sentence) ||
          (/保留|包含|考虑|分别/u.test(sentence) &&
            cancellation.test(sentence) &&
            noShow.test(sentence) &&
            /、|和|及|与/u.test(sentence))),
    )
    for (const { name, terms, sourceTerms = terms } of exceptions) {
      if (latestClauses.some((sentence) => terms.test(sentence) && omissionInstruction.test(sentence)))
        continue
      const separateCancel = terms === cancellation && separateCancelEvidence
      if (
        labels.some(
          (label) =>
            terms.test(label) &&
            (!separateCancel || (!noShow.test(label) && !/^(?:不|未|无法|不能)(?:取消|撤回)/u.test(label))),
        )
      )
        continue
      const evidence =
        separateCancel ||
        clauses.find(
          (sentence) =>
            sourceTerms.test(sentence) &&
            includeInstruction.test(sentence) &&
            !omissionInstruction.test(sentence),
        )
      if (evidence) {
        const quote = evidence.trim().replace(/\s+/gu, ' ')
        const location = Math.max(0, quote.search(sourceTerms) - 18)
        const excerpt =
          (location ? '…' : '') +
          quote.slice(location, location + 52) +
          (quote.length > location + 52 ? '…' : '')
        warnings.push(`可能遗漏「${separateCancel ? '主动取消或撤回' : name}」 · 题面「${excerpt}」`)
      }
    }
  }

  for (const clause of latestClauses) {
    const explicit =
      /(?:至少包含|必须包含|必须保留|务必包含)\s*[：:]?\s*((?:[「“『][^」”』]{1,48}[」”』]\s*[、，,与和]?\s*)+)/u.exec(
        clause,
      )
    if (!explicit) continue
    for (const [, name] of explicit[1].matchAll(/[「“『]([^」”』]+)[」”』]/gu))
      if (!labels.some((label) => label.includes(name)))
        warnings.push(`必画项「${name}」未找到同名图元，请核对是否用了别名。`)
  }
  return [...new Set(warnings)].slice(0, 6)
}
