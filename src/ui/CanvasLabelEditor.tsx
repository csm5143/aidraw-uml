import { useLayoutEffect, useRef } from 'react'
import type { CanvasAdapter } from '../canvas/adapter'
import { isGroupingFrame } from '../core/common-shapes'
import type { EditorEngine } from '../core/editor'
import { worldPosition, type DiagramNode } from '../core/model'
import { symbolKinds } from '../core/uml'
import { NameField } from './Fields'

export function canEditCanvasLabel(node: DiagramNode) {
  return (
    !node.lanes &&
    !node.fragment &&
    !node.tableCells &&
    !node.vectorPath &&
    (!symbolKinds.has(node.kind) ||
      node.kind === 'decision' ||
      node.kind === 'merge' ||
      node.kind === 'choice')
  )
}

export function CanvasLabelEditor({
  node,
  canvas,
  engine,
  onFinish,
}: {
  node: DiagramNode
  canvas: CanvasAdapter
  engine: EditorEngine
  onFinish: () => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const { graph } = canvas
  const { id, kind, width, height, style } = node
  const position = worldPosition(node, engine.getSnapshot().document.nodes)
  const vertical = kind === 'functionModule' && !node.functionTextHorizontal
  useLayoutEffect(() => {
    const element = box.current
    const paper = element?.parentElement
    if (!element || !paper) return
    const view = graph.findViewByCell(id)?.container
    view?.classList.add('canvas-label-being-edited')
    const ink = view?.querySelector('text')?.getAttribute('fill') ?? style.textColor
    if (ink) element.style.setProperty('--label-editor-ink', ink)
    else element.style.removeProperty('--label-editor-ink')
    const place = () => {
      const zoom = graph.zoom()
      const bounds = paper.getBoundingClientRect()
      const center = graph.localToClient({
        x: position.x + width / 2,
        y:
          position.y +
          (kind === 'actor'
            ? height - 12
            : kind === 'boundary' || isGroupingFrame(kind)
              ? Math.min(22, height / 2)
              : height / 2),
      })
      const boxWidth = Math.max(
        1,
        Math.min(bounds.width - 12, Math.max(vertical ? 38 : 104, Math.min(width * zoom - 8, 360))),
      )
      const boxHeight = Math.max(
        1,
        Math.min(
          bounds.height - 12,
          vertical ? Math.max(80, height * zoom - 12) : Math.max(42, Math.min(height * zoom - 8, 128)),
        ),
      )
      Object.assign(element.style, {
        left:
          Math.max(6, Math.min(bounds.width - boxWidth - 6, center.x - bounds.left - boxWidth / 2)) + 'px',
        top:
          Math.max(6, Math.min(bounds.height - boxHeight - 6, center.y - bounds.top - boxHeight / 2)) + 'px',
        width: boxWidth + 'px',
      })
      element.style.setProperty('--label-editor-height', boxHeight + 'px')
      element.style.setProperty(
        '--label-editor-font',
        Math.max(14, Math.min(30, style.fontSize * zoom)) + 'px',
      )
    }
    place()
    graph.on('scale', place)
    graph.on('translate', place)
    graph.on('resize', place)
    const observer = new ResizeObserver(place)
    observer.observe(paper)
    return () => {
      view?.classList.remove('canvas-label-being-edited')
      observer.disconnect()
      graph.off('scale', place)
      graph.off('translate', place)
      graph.off('resize', place)
    }
  }, [graph, id, kind, width, height, position.x, position.y, style.fontSize, style.textColor, style.stroke, vertical])
  useLayoutEffect(() => {
    input.current?.focus({ preventScroll: true })
    input.current?.select()
  }, [])
  return (
    <div
      ref={box}
      className="canvas-label-editor node-label-editor"
      data-vertical={vertical || undefined}
      style={{ fontWeight: style.bold ? 700 : undefined, fontStyle: style.italic ? 'italic' : undefined }}
      onContextMenu={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === 'Escape') event.stopPropagation()
      }}
    >
      <NameField
        engine={engine}
        nameRef={input}
        label="图形文字"
        value={node.label}
        apply={(value) => engine.updateNode(id, { label: value.replace(/\r\n?/g, '\n') }, '编辑图形文字')}
        onFinish={onFinish}
      />
    </div>
  )
}
