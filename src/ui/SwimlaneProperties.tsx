import { nodeDiagramType } from '../core/uml'
import { useState } from 'react'
import type { Diagram, DiagramNode } from '../core/model'
import type { EditorEngine } from '../core/editor'
import { NameField, NumberField } from './Fields'
import { laneMinimumWidth } from '../core/swimlanes'

export function SwimlaneProperties({
  node,
  doc,
  engine,
  run,
}: {
  node: DiagramNode
  doc: Diagram
  engine: EditorEngine
  run: (fn: () => unknown) => void
}) {
  const [removing, setRemoving] = useState<string | null>(null)
  if (node.lanes)
    return (
      <section className="property-section swimlane-properties">
        <div className="section-title">
          <h4>责任泳道</h4>
          <button
            className="button"
            disabled={node.locked || node.lanes.length >= 8}
            onClick={() => run(() => engine.editLane(node.id, { add: true }))}
          >
            ＋ 列
          </button>
        </div>
        {node.lanes.map((lane, i) => (
          <div className="lane-property" key={lane.id} data-lane-property={lane.id}>
            <label className="uml-text-property">
              <span>第 {i + 1} 列</span>
              <NameField
                engine={engine}
                label={`第 ${i + 1} 列名称`}
                value={lane.name}
                apply={(name) => engine.editLane(node.id, { id: lane.id, name })}
              />
            </label>
            <NumberField
              engine={engine}
              label={`第 ${i + 1} 列宽度`}
              value={lane.width}
              disabled={node.locked}
              min={laneMinimumWidth(doc, node, lane.id)}
              max={12000 - node.width + lane.width}
              onChange={(width) => engine.editLane(node.id, { id: lane.id, width })}
            />
            <div className="member-actions">
              <button
                className="button"
                disabled={node.locked || i === 0}
                aria-label={`左移第 ${i + 1} 列`}
                onClick={() => run(() => engine.editLane(node.id, { id: lane.id, shift: -1 }))}
              >
                ←
              </button>
              <button
                className="button"
                disabled={node.locked || i === node.lanes!.length - 1}
                aria-label={`右移第 ${i + 1} 列`}
                onClick={() => run(() => engine.editLane(node.id, { id: lane.id, shift: 1 }))}
              >
                →
              </button>
              <button
                className="button danger"
                disabled={node.locked || node.lanes!.length === 1}
                onClick={() => run(() => setRemoving(lane.id))}
              >
                删除列
              </button>
            </div>
            {removing === lane.id && (
              <div className="lane-delete">
                <p>
                  移出 {doc.nodes.filter((n) => n.parentId === node.id && n.laneId === lane.id).length}{' '}
                  个图形，保留位置和连线；删除后请核对重叠。
                </p>
                <button
                  className="button danger"
                  onClick={() =>
                    run(() => {
                      engine.editLane(node.id, { id: lane.id, remove: true })
                      setRemoving(null)
                    })
                  }
                >
                  删除列并保留图形
                </button>
                <button className="button" onClick={() => setRemoving(null)}>
                  取消
                </button>
              </div>
            )}
          </div>
        ))}
      </section>
    )
  if (nodeDiagramType(node.kind) !== 'activity') return null
  return (
    <section className="property-section">
      <h4>所属泳道</h4>
      <select
        aria-label="所属泳道"
        value={node.parentId && node.laneId ? JSON.stringify([node.parentId, node.laneId]) : ''}
        disabled={node.locked}
        onChange={(e) =>
          run(() => {
            if (!e.target.value) engine.setLane(node.id)
            else {
              const [g, l] = JSON.parse(e.target.value) as string[]
              engine.setLane(node.id, g, l)
            }
          })
        }
      >
        <option value="">未归属泳道</option>
        {doc.nodes
          .filter((n) => n.lanes)
          .map((g) => (
            <optgroup key={g.id} label={g.label}>
              {g.lanes!.map((l) => (
                <option key={l.id} value={JSON.stringify([g.id, l.id])}>
                  {l.name}
                </option>
              ))}
            </optgroup>
          ))}
      </select>
    </section>
  )
}
