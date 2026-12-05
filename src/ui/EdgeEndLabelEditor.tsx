import { useLayoutEffect, useRef } from 'react'
import type { CanvasAdapter, EdgeEndEdit } from '../canvas/adapter'
import type { EditorEngine } from '../core/editor'
import { parseErCardinality } from '../core/er'
import type { DiagramEdge } from '../core/model'
import { NameField } from './Fields'

export function EdgeEndLabelEditor({
  edit,
  edge,
  canvas,
  engine,
  onFinish,
}: {
  edit: EdgeEndEdit
  edge: DiagramEdge
  canvas: CanvasAdapter
  engine: EditorEngine
  onFinish: () => void
}) {
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const cardinality = edit.field.endsWith('Multiplicity')
  const label = (edit.field.startsWith('source') ? '起点' : '终点') + (cardinality ? '基数' : '文字')
  useLayoutEffect(() => {
    const element = box.current!
    const paper = element.parentElement!
    const graph = canvas.graph
    const place = () => {
      const bounds = paper.getBoundingClientRect()
      const point = graph.localToClient(edit.point)
      element.style.left =
        Math.max(
          4,
          Math.min(bounds.width - element.offsetWidth - 4, point.x - bounds.left - element.offsetWidth / 2),
        ) + 'px'
      element.style.top =
        Math.max(4, Math.min(bounds.height - element.offsetHeight - 4, point.y - bounds.top - 16)) + 'px'
    }
    place()
    input.current?.focus({ preventScroll: true })
    input.current?.select()
    const observer = new ResizeObserver(place)
    observer.observe(paper)
    observer.observe(element)
    graph.on('scale', place)
    graph.on('translate', place)
    return () => {
      observer.disconnect()
      graph.off('scale', place)
      graph.off('translate', place)
    }
  }, [canvas, edit])
  return (
    <div
      ref={box}
      className="canvas-label-editor edge-end-label-editor"
      onContextMenu={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === 'Escape') event.stopPropagation()
      }}
    >
      <NameField
        engine={engine}
        label={label}
        value={edge[edit.field] ?? ''}
        rows={1}
        nameRef={input}
        maxLength={cardinality ? 40 : 100}
        onFinish={onFinish}
        apply={(text) => {
          const value = cardinality ? parseErCardinality(text, edge.kind) : text.trim() || undefined
          engine.updateEdge(edge.id, { [edit.field]: value }, '编辑连线端点标注')
        }}
      />
    </div>
  )
}
