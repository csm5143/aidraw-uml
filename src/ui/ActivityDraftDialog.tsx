import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, ClipboardList, Plus, Trash2, X } from 'lucide-react'
import { newId } from '../core/model'
import { compileActivity } from '../generation/activity-compile'
import { activitySamples } from '../generation/activity-samples'
import {
  ACTIVITY_LIMITS,
  END,
  NEXT,
  removeActivityStep,
  validateActivityDraft,
  type ActivityDraft,
  type ActivityForm,
  type ActivityStep,
} from '../generation/activity-spec'
import type { Candidate } from '../generation/compile'
import { CreatedDocumentError } from '../workspace/session'
import { GenerationPreview } from './GenerationPreview'
import { useAddedRow, useViewChange } from './change-feedback'
import { useDialogExit } from './useDialogExit'
import { ActivityPastePanel } from './ActivityPastePanel'

function fieldName(field: string, originalLine?: number) {
  const [section, i, part, branch, key] = field.split('.')
  if (section === 'title') return '图纸名称'
  if (section === 'roles') return i ? `责任方 ${Number(i) + 1}` : '责任方'
  if (section !== 'steps' || i === undefined) return '流程步骤'
  const prefix = originalLine ? '原文第 ' + originalLine + ' 行' : '第 ' + (Number(i) + 1) + ' 步'
  if (part === 'branches')
    return `${prefix} · 分支 ${Number(branch) + 1} ${key === 'guard' ? '条件' : '去向'}`
  return part === 'roleId' ? prefix + ' · 责任方' : part === 'next' ? prefix + ' · 下一步' : prefix
}

export function ActivityDraftDialog({
  form,
  onChange,
  onClose,
  onCreate,
  onOpenCreated,
  writable,
}: {
  form: ActivityForm
  onChange: (value: ActivityForm) => void
  onClose: () => void
  onCreate: (candidate: Candidate) => Promise<unknown>
  onOpenCreated: (id: string) => Promise<unknown>
  writable: boolean
}) {
  const { draft, createdId, pastedText = '', sourceLines } = form
  const [candidate, setCandidate] = useState<Candidate>()
  const [problems, setProblems] = useState<{ field: string; message: string }[]>([])
  const [error, setError] = useState('')
  const [previewError, setPreviewError] = useState('')
  const [sample, setSample] = useState('')
  const [confirmSample, setConfirmSample] = useState(false)
  const [busy, setBusy] = useState(false)
  const [pasteOpen, setPasteOpen] = useState(false)
  const [importNotice, setImportNotice] = useState('')
  const root = useRef<HTMLDivElement>(null),
    saving = useRef(false),
    composing = useRef(false)
  const summary = useRef<HTMLDivElement>(null),
    formBody = useRef<HTMLDivElement>(null)
  const previewHeading = useRef<HTMLHeadingElement>(null)
  const editScroll = useRef(0)
  const bodyMode = createdId ? 'created' : candidate ? 'preview' : pasteOpen ? 'paste' : 'edit'
  const { closing, dismiss } = useDialogExit(root)
  const markAdded = useAddedRow(root)
  useViewChange(root, bodyMode, '.activity-created, .generation-review, .generation-form')
  const first = () => root.current?.querySelector<HTMLElement>('#activity-title')
  useEffect(() => {
    const prior = document.activeElement instanceof HTMLElement ? document.activeElement : null
    return () => {
      requestAnimationFrame(() => {
        if (
          !document.querySelector('[role="dialog"][aria-modal="true"]') &&
          (document.activeElement === document.body || document.activeElement === prior)
        ) {
          const restore =
            prior?.isConnected && !prior.closest('[inert]')
              ? prior
              : document.querySelector<HTMLElement>('[data-activity-return]')
          restore?.focus()
        }
      })
    }
  }, [])
  useEffect(() => {
    if (bodyMode === 'edit') {
      first()?.focus({ preventScroll: true })
      if (formBody.current) formBody.current.scrollTop = editScroll.current
      if (editScroll.current > 0)
        root.current?.querySelector<HTMLElement>('#activity-steps')?.focus({ preventScroll: true })
    } else previewHeading.current?.focus({ preventScroll: true })
  }, [bodyMode])
  useEffect(() => {
    if (problems.length) summary.current?.focus()
  }, [problems])

  const finishComposition = (message: string) => {
    if (!composing.current) return true
    setError(message)
    return false
  }
  const close = () => {
    if (!saving.current && finishComposition('请先完成输入法组词，再关闭窗口。')) dismiss(onClose)
  }
  const returnFromPaste = () => {
    if (!finishComposition('请先完成输入法组词，再返回表单。')) return
    setPasteOpen(false)
    setError('')
    placeFocus('paste-launch')
  }
  const change = (next: ActivityDraft, lines = sourceLines) => {
    onChange({ ...form, draft: next, sourceLines: lines })
    setError('')
    setProblems([])
    setConfirmSample(false)
    setImportNotice('')
  }
  const only = draft.steps[0]
  const hasSteps =
    draft.mode === 'lanes' ||
    draft.roles.length > 0 ||
    draft.steps.length !== 1 ||
    only?.label !== '' ||
    only?.kind !== 'action' ||
    only.next !== NEXT
  const patchStep = (i: number, update: (s: ActivityStep) => ActivityStep) =>
    change({ ...draft, steps: draft.steps.map((s, j) => (j === i ? update(s) : s)) })
  const placeFocus = (id: string) =>
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-field="${id}"]`)?.focus())
  const shiftStep = (i: number, delta: number) => {
    const next = draft.steps.slice()
    ;[next[i], next[i + delta]] = [next[i + delta], next[i]]
    change({ ...draft, steps: next })
    placeFocus(`steps.${i + delta}.label`)
  }
  const applySample = () => {
    if (sample === '' || !finishComposition('请先完成输入法组词，再加载示例。')) return
    if (!confirmSample && (draft.title || hasSteps)) {
      setConfirmSample(true)
      return
    }
    change(structuredClone(activitySamples[Number(sample)]), {})
    first()?.focus()
  }
  const generate = () => {
    if (!finishComposition('请先完成输入法组词，再预览。')) return
    setError('')
    const result = validateActivityDraft(draft)
    if (!result.spec) {
      setProblems(result.problems)
      return
    }
    try {
      editScroll.current = formBody.current?.scrollTop ?? 0
      setPreviewError('')
      setCandidate(compileActivity(result.spec))
    } catch (e) {
      setError(e instanceof Error ? e.message : '暂时无法排版，请检查步骤。')
    }
  }
  const adopt = async () => {
    if (saving.current || !writable || previewError || (!candidate && !createdId)) return
    saving.current = true
    setBusy(true)
    setError('')
    try {
      if (createdId) await onOpenCreated(createdId)
      else if (candidate) await onCreate(candidate)
      dismiss(onClose)
    } catch (e) {
      if (e instanceof CreatedDocumentError) onChange({ ...form, createdId: e.createdId })
      else setError(e instanceof Error ? e.message : '暂时无法保存，请重试。')
    } finally {
      saving.current = false
      setBusy(false)
    }
  }
  const issue = (field: string) => problems.find((p) => p.field === field)
  const sourceLineOf = (field: string) => {
    const [section, i, ...path] = field.split('.')
    const step = section === 'steps' ? draft.steps[Number(i)] : undefined
    return step && (sourceLines?.[step.id + '.' + path.join('.')] ?? sourceLines?.[step.id])
  }
  const fieldProps = (field: string) => ({
    'data-field': field,
    'aria-invalid': issue(field) ? true : undefined,
    'aria-describedby': issue(field) ? `activity-error-${field}` : undefined,
  })
  const inline = (field: string) =>
    issue(field) && (
      <span className="activity-inline-error" id={`activity-error-${field}`}>
        {issue(field)!.message}
      </span>
    )
  const field = (name: string, label: string, control: ReactNode) => (
    <div className="activity-field">
      <label className="activity-control">
        {label}
        {control}
      </label>
      {inline(name)}
    </div>
  )
  const targetSelect = (
    id: string,
    value: string,
    current: ActivityStep,
    set: (v: string) => void,
    linear = false,
  ) => (
    <select {...fieldProps(id)} value={value} onChange={(e) => set(e.target.value)}>
      <option value="">请选择去向</option>
      {linear && <option value={NEXT}>按顺序（末步结束）</option>}
      <option value={END}>流程结束</option>
      {draft.steps.map(
        (step, i) =>
          step.id !== current.id && (
            <option key={step.id} value={step.id}>
              {i + 1}. {step.label.trim() || '未命名步骤'}
            </option>
          ),
      )}
    </select>
  )
  const lanes = draft.mode === 'lanes'

  return (
    <div className="modal-backdrop generation-backdrop" data-dialog-scrim={closing ? 'closing' : 'open'}>
      <div
        className="generation-dialog activity-dialog"
        data-dialog-phase={closing ? 'closing' : 'open'}
        inert={closing}
        role="dialog"
        aria-modal="true"
        aria-labelledby="activity-dialog-title"
        ref={root}
        onCompositionStartCapture={() => {
          composing.current = true
        }}
        onCompositionEndCapture={() => {
          composing.current = false
        }}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.nativeEvent.isComposing || e.keyCode === 229 || composing.current) return
          if (e.key === 'Escape') {
            e.preventDefault()
            if (pasteOpen) returnFromPaste()
            else close()
          }
          if (e.key !== 'Tab') return
          const items = [
            ...root.current!.querySelectorAll<HTMLElement>(
              'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [href]',
            ),
          ].filter((el) => el.getClientRects().length)
          if (e.shiftKey && document.activeElement === items[0]) {
            e.preventDefault()
            items.at(-1)?.focus()
          }
          if (!e.shiftKey && document.activeElement === items.at(-1)) {
            e.preventDefault()
            items[0]?.focus()
          }
        }}
      >
        <header className="generation-heading">
          <div>
            <h2 id="activity-dialog-title">活动图起稿</h2>
            <p>
              {pasteOpen ? '从清单提取步骤和分支，核对后填入表单。' : '填写流程步骤，预览后保存为一张新图。'}
            </p>
          </div>
          <button type="button" className="tool" aria-label="关闭活动图起稿" onClick={close} disabled={busy}>
            <X size={18} />
          </button>
        </header>

        {createdId ? (
          <div className="activity-created">
            <h3 ref={previewHeading} tabIndex={-1}>
              新图已保存
            </h3>
            <p>暂时无法打开。可重试打开这张图，也可稍后从图纸库打开。</p>
          </div>
        ) : candidate ? (
          <div className="generation-review activity-review">
            <GenerationPreview candidate={candidate} onError={setPreviewError} />
            <aside className="generation-summary">
              <span className="phase-pill">{lanes ? '泳道活动图' : '普通活动图'}</span>
              <h3 ref={previewHeading} tabIndex={-1}>
                {candidate.document.title}
              </h3>
              <p>
                {draft.steps.length} 个步骤 · {candidate.document.edges.length} 条控制流
              </p>
              {candidate.warnings.length > 0 && (
                <ul>
                  {candidate.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              )}
              <p>保存后可以在画布上调整位置、连线和标注。</p>
            </aside>
          </div>
        ) : pasteOpen ? (
          <ActivityPastePanel
            text={pastedText}
            title={draft.title.trim() || '活动流程'}
            replace={hasSteps}
            error={error}
            onText={(text) => {
              onChange({ ...form, pastedText: text })
              setError('')
            }}
            onBack={returnFromPaste}
            canAct={() => finishComposition('请先完成输入法组词，再处理清单。')}
            onFill={(next, lines) => {
              editScroll.current = 0
              change(next, lines)
              setPasteOpen(false)
              const validation = validateActivityDraft(next)
              if (validation.problems) setProblems(validation.problems)
              else setImportNotice('已填入 ' + next.steps.length + ' 个步骤，请核对后预览活动图。')
            }}
          />
        ) : (
          <div className="generation-form activity-form" ref={formBody}>
            {problems.length > 0 && (
              <div className="activity-errors" role="alert" tabIndex={-1} ref={summary}>
                <strong>请检查 {problems.length} 处内容</strong>
                <ul>
                  {problems.map((problem, i) => (
                    <li key={i}>
                      <button type="button" onClick={() => placeFocus(problem.field)}>
                        {fieldName(problem.field, sourceLineOf(problem.field))}：{problem.message}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="activity-setup">
              {field(
                'title',
                '图纸名称',
                <input
                  id="activity-title"
                  {...fieldProps('title')}
                  value={draft.title}
                  maxLength={ACTIVITY_LIMITS.title}
                  onChange={(e) => change({ ...draft, title: e.target.value })}
                />,
              )}
              {field(
                'mode',
                '排版方式',
                <select
                  {...fieldProps('mode')}
                  value={draft.mode}
                  onChange={(e) => change({ ...draft, mode: e.target.value as ActivityDraft['mode'] })}
                >
                  <option value="plain">普通活动图</option>
                  <option value="lanes">按责任方分泳道</option>
                </select>,
              )}
              <div className="activity-sample">
                <label className="activity-field">
                  课设示例
                  <select
                    value={sample}
                    onChange={(e) => {
                      setSample(e.target.value)
                      setConfirmSample(false)
                    }}
                  >
                    <option value="">选择示例</option>
                    {activitySamples.map((s, i) => (
                      <option value={i} key={s.title}>
                        {s.title}
                      </option>
                    ))}
                  </select>
                </label>
                <button type="button" className="button" disabled={sample === ''} onClick={applySample}>
                  {confirmSample ? '确认替换草稿' : '加载示例'}
                </button>
              </div>
            </div>
            {importNotice && (
              <p className="activity-import-notice" role="status">
                {importNotice}
              </p>
            )}
            {confirmSample && (
              <p role="status" className="activity-inline-error">
                加载示例会替换当前表单。已保存的图纸不受影响。
              </p>
            )}
            {lanes && (
              <section className="activity-section" aria-labelledby="activity-roles-heading">
                <div className="activity-section-bar">
                  <h3 id="activity-roles-heading">责任方</h3>
                  <button
                    type="button"
                    className="button"
                    data-field="roles"
                    disabled={draft.roles.length >= ACTIVITY_LIMITS.roles}
                    onClick={() => {
                      markAdded('.activity-role:last-child')
                      change({ ...draft, roles: [...draft.roles, { id: newId(), name: '' }] })
                      placeFocus(`roles.${draft.roles.length}.name`)
                    }}
                  >
                    <Plus size={15} /> 添加责任方
                  </button>
                </div>
                {inline('roles')}
                <div className="activity-roles">
                  {draft.roles.map((role, i) => (
                    <div className="activity-role" key={role.id}>
                      {field(
                        `roles.${i}.name`,
                        `责任方 ${i + 1}`,
                        <input
                          {...fieldProps(`roles.${i}.name`)}
                          value={role.name}
                          maxLength={ACTIVITY_LIMITS.role}
                          onChange={(e) =>
                            change({
                              ...draft,
                              roles: draft.roles.map((r) =>
                                r.id === role.id ? { ...r, name: e.target.value } : r,
                              ),
                            })
                          }
                        />,
                      )}
                      <button
                        type="button"
                        className="tool"
                        aria-label={`删除责任方 ${i + 1}`}
                        onClick={() => {
                          change({
                            ...draft,
                            roles: draft.roles.filter((r) => r.id !== role.id),
                            steps: draft.steps.map((s) =>
                              s.roleId === role.id ? { ...s, roleId: undefined } : s,
                            ),
                          })
                          placeFocus('roles')
                        }}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            )}
            <section className="activity-section" aria-labelledby="activity-steps">
              <div className="activity-section-bar">
                <h3 tabIndex={-1} id="activity-steps">
                  流程步骤
                </h3>
                <span>
                  {draft.steps.length} / {ACTIVITY_LIMITS.steps}
                </span>
              </div>
              <div className="activity-steps">
                {draft.steps.map((step, i) => {
                  const path = `steps.${i}`
                  return (
                    <fieldset key={step.id} className="activity-step">
                      <legend>
                        第 {i + 1} 步{!i ? ' · 起点' : ''}
                        {sourceLines?.[step.id] && (
                          <span className="activity-original-line">原文第 {sourceLines[step.id]} 行</span>
                        )}
                      </legend>
                      <div className={`activity-step-main${lanes ? ' has-lanes' : ''}`}>
                        {field(
                          path + '.kind',
                          '类型',
                          <select
                            value={step.kind}
                            onChange={(e) => {
                              const { id, label, roleId } = step
                              patchStep(i, () =>
                                e.target.value === 'decision'
                                  ? {
                                      id,
                                      label,
                                      roleId,
                                      kind: 'decision',
                                      branches: [
                                        { guard: '', target: '' },
                                        { guard: '', target: '' },
                                      ],
                                    }
                                  : { id, label, roleId, kind: 'action', next: NEXT },
                              )
                            }}
                          >
                            <option value="action">动作</option>
                            <option value="decision">判断</option>
                          </select>,
                        )}
                        {field(
                          path + '.label',
                          step.kind === 'decision' ? '判断内容' : '步骤名称',
                          <input
                            {...fieldProps(path + '.label')}
                            value={step.label}
                            onChange={(e) => patchStep(i, (s) => ({ ...s, label: e.target.value }))}
                          />,
                        )}
                        {lanes &&
                          field(
                            path + '.roleId',
                            '责任方',
                            <select
                              {...fieldProps(path + '.roleId')}
                              value={step.roleId ?? ''}
                              onChange={(e) =>
                                patchStep(i, (s) => ({ ...s, roleId: e.target.value || undefined }))
                              }
                            >
                              <option value="">请选择责任方</option>
                              {draft.roles.map((r, j) => (
                                <option key={r.id} value={r.id}>
                                  {r.name.trim() || `责任方 ${j + 1}`}
                                </option>
                              ))}
                            </select>,
                          )}
                        {step.kind === 'action' &&
                          field(
                            path + '.next',
                            '下一步',
                            targetSelect(
                              path + '.next',
                              step.next,
                              step,
                              (next) => patchStep(i, () => ({ ...step, next })),
                              true,
                            ),
                          )}
                        <div className="activity-step-tools">
                          <button
                            type="button"
                            className="tool"
                            disabled={i === 0}
                            aria-label={`上移第 ${i + 1} 步`}
                            onClick={() => shiftStep(i, -1)}
                          >
                            <ArrowUp size={15} />
                          </button>
                          <button
                            type="button"
                            className="tool"
                            disabled={i === draft.steps.length - 1}
                            aria-label={`下移第 ${i + 1} 步`}
                            onClick={() => shiftStep(i, 1)}
                          >
                            <ArrowDown size={15} />
                          </button>
                          <button
                            type="button"
                            className="tool"
                            aria-label={`删除第 ${i + 1} 步`}
                            onClick={() => {
                              change(removeActivityStep(draft, step.id))
                              placeFocus(
                                draft.steps.length <= 1
                                  ? 'steps'
                                  : `steps.${Math.min(i, draft.steps.length - 2)}.label`,
                              )
                            }}
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </div>
                      {step.kind === 'decision' && (
                        <div className="activity-branches">
                          {step.branches.map((b, j) => {
                            const key = path + `.branches.${j}`
                            const update = (value: Partial<typeof b>) =>
                              patchStep(i, () => {
                                const branches = [...step.branches] as typeof step.branches
                                branches[j] = { ...b, ...value }
                                return { ...step, branches }
                              })
                            return (
                              <div key={j} className="activity-branch">
                                {field(
                                  key + '.guard',
                                  `条件 ${j + 1}`,
                                  <input
                                    {...fieldProps(key + '.guard')}
                                    value={b.guard}
                                    maxLength={ACTIVITY_LIMITS.guard}
                                    onChange={(e) => update({ guard: e.target.value })}
                                  />,
                                )}
                                {field(
                                  key + '.target',
                                  `分支 ${j + 1} 去向`,
                                  targetSelect(key + '.target', b.target, step, (target) =>
                                    update({ target }),
                                  ),
                                )}
                              </div>
                            )
                          })}
                        </div>
                      )}
                    </fieldset>
                  )
                })}
              </div>
              {inline('steps')}
              <button
                type="button"
                className="button activity-add"
                data-field="steps"
                disabled={draft.steps.length >= ACTIVITY_LIMITS.steps}
                onClick={() => {
                  markAdded('.activity-step:last-child')
                  change({
                    ...draft,
                    steps: [...draft.steps, { id: newId(), kind: 'action', label: '', next: NEXT }],
                  })
                  placeFocus(`steps.${draft.steps.length}.label`)
                }}
              >
                <Plus size={15} /> 添加步骤
              </button>
            </section>
          </div>
        )}
        {!pasteOpen && (
          <footer className="generation-footer activity-footer">
            {error && (
              <p role="alert" className="generation-error">
                {error}
              </p>
            )}
            <div>
              <button
                type="button"
                className="button"
                disabled={busy}
                onClick={
                  candidate && !createdId
                    ? () => {
                        setCandidate(undefined)
                        setError('')
                      }
                    : close
                }
              >
                {candidate && !createdId ? '返回修改' : '关闭'}
              </button>
              {!writable && (candidate || createdId) && <span>此窗口无法写入图纸库。</span>}
              {candidate || createdId ? (
                <button
                  type="button"
                  className="button primary"
                  disabled={busy || !writable || !!previewError}
                  onClick={() => void adopt()}
                >
                  {busy ? '处理中…' : createdId ? '重试打开' : '保存为新图并打开'}
                </button>
              ) : (
                <div className="activity-start-actions">
                  <button
                    type="button"
                    className="button"
                    data-field="paste-launch"
                    onClick={() => {
                      if (!finishComposition('请先完成输入法组词，再粘贴清单。')) return
                      editScroll.current = formBody.current?.scrollTop ?? 0
                      setError('')
                      setPasteOpen(true)
                    }}
                  >
                    <ClipboardList size={15} /> 粘贴流程清单
                  </button>
                  <button type="button" className="button primary" onClick={generate}>
                    预览活动图
                  </button>
                </div>
              )}
            </div>
          </footer>
        )}
      </div>
    </div>
  )
}
