import { X } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import type { Diagram, DiagramType } from '../core/model'
import { bankSample, campusSample } from '../core/samples'
import { diagramDefinitions } from '../core/uml'
import { umlTemplates } from '../core/uml-samples'
import { renderSvg } from '../export/export'
import { useDialogExit } from './useDialogExit'

function samplesFor(type: DiagramType) {
  const choices =
    type === 'usecase'
      ? [
          { title: '校园二手交易平台', note: '学生用户 · 管理员', create: campusSample },
          { title: '银行应用', note: '包含 · 扩展 · 泛化', create: bankSample },
        ]
      : umlTemplates
          .filter((t) => type === 'free' || t.type === type)
          .map((t) => ({ title: t.title, note: diagramDefinitions[t.type].name, create: t.create }))
  return choices.map(({ title, note, create }) => {
    const document = create()
    const thumbnail = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(renderSvg(document).svg)
    return { title, note, document, thumbnail }
  })
}

export function ReferenceDialog({
  view,
  diagramType,
  onLoad,
  onClose,
}: {
  view: 'help' | 'samples'
  diagramType: DiagramType
  onLoad: (document: Diagram, onLoaded: () => void) => void
  onClose: () => void
}) {
  const panel = useRef<HTMLDivElement>(null)
  const pressedBackdrop = useRef(false)
  const { closing, dismiss } = useDialogExit(panel)
  const [samples] = useState(() => (view === 'samples' ? samplesFor(diagramType) : []))
  const close = () => dismiss(onClose)
  useLayoutEffect(() => {
    panel.current?.querySelector('button')?.focus({ preventScroll: true })
  }, [])
  return (
    <div
      className="modal-backdrop"
      data-dialog-scrim={closing ? 'closing' : 'open'}
      onPointerDown={(event) => {
        pressedBackdrop.current = event.button === 0 && event.target === event.currentTarget
        if (pressedBackdrop.current) event.preventDefault()
      }}
      onClick={(event) => {
        if (pressedBackdrop.current && event.target === event.currentTarget) close()
        pressedBackdrop.current = false
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
          event.preventDefault()
          event.stopPropagation()
          close()
        } else if (event.key === 'Tab') {
          const buttons = panel.current?.querySelectorAll('button')
          if (!buttons?.length) return
          const first = buttons[0],
            last = buttons[buttons.length - 1]
          if (document.activeElement === (event.shiftKey ? first : last)) {
            event.preventDefault()
            const next = event.shiftKey ? last : first
            next.focus()
          }
        }
      }}
    >
      <div
        ref={panel}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={view === 'samples' ? '选择示例' : '操作指南'}
        data-dialog-phase={closing ? 'closing' : 'open'}
        inert={closing}
      >
        <button className="modal-close tool" aria-label="关闭对话框" data-close-reference onClick={close}>
          <X size={19} />
        </button>
        {view === 'samples' ? (
          <>
            <span className="eyebrow">START WITH A TEMPLATE</span>
            <h2>从一张清晰的图开始</h2>
            <p>载入后可自由编辑，原图可以通过撤销恢复。</p>
            <div className="sample-options">
              {samples.map((sample) => (
                <button
                  key={sample.title}
                  onClick={() => {
                    if (!closing) onLoad(sample.document, close)
                  }}
                >
                  <div className="actual-template-thumbnail">
                    <img src={sample.thumbnail} alt={sample.title} />
                  </div>
                  <strong>{sample.title}</strong>
                  <small>{sample.note}</small>
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <span className="eyebrow">A LITTLE HELP</span>
            <h2>画布操作指南</h2>
            <div className="help-list">
              {[
                ['添加图形', '点击左侧图形，或拖拽到画布。'],
                ['移动与缩放', '拖动图形调整位置；选中后拖动四角缩放。锁定位置后不能移动或缩放。'],
                [
                  '创建关系',
                  '在左侧点击或拖入 UML 连线后，可拖动两端接到图形。也可在顶部选关系类型，再从图形的连接点拉线。',
                ],
                [
                  '调整连线',
                  '从左侧拖入自由线条。选中后拖动蓝色端点，靠近图形时吸附，拖回空白处时解除连接。按住 Alt 拖动线段可新增折点。',
                ],
                [
                  '系统边界',
                  '在边界内添加的用例自动归属该系统。已有用例可在右侧设置归属。移动系统边界会带动内部用例。',
                ],
                ['画布导航', '滚轮以指针位置为中心缩放。按住鼠标中键拖动画布，或按住空格拖动空白区域。'],
                [
                  '保存与备份',
                  '自动保存到当前浏览器。Ctrl / ⌘ + S 下载可编辑源文件，清理浏览器数据前请先备份。',
                ],
              ].map(([title, description]) => (
                <div key={title}>
                  <strong>{title}</strong>
                  <p>{description}</p>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
