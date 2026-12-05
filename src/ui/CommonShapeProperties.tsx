import type { RefObject } from 'react'
import type { EditorEngine } from '../core/editor'
import type { DiagramNode } from '../core/model'
import { tableLimits, webLink } from '../core/common-content'
import { NameField } from './Fields'

export function LinkProperties({ node, engine }: { node: DiagramNode; engine: EditorEngine }) {
  const href = node.href ? webLink(node.href) : undefined
  return (
    <section className="property-section common-link-fields">
      <h4>链接地址</h4>
      <NameField
        engine={engine}
        label="链接地址"
        rows={1}
        maxLength={2048}
        value={node.href ?? ''}
        apply={(value) => {
          const url = webLink(value)
          if (value.trim() && !url) throw Error('请输入完整的 HTTP 或 HTTPS 网址')
          engine.updateNode(node.id, { href: url }, '修改链接地址')
        }}
      />
      {href && (
        <a href={href} target="_blank" rel="noopener noreferrer">
          打开链接
        </a>
      )}
    </section>
  )
}

export function GridTableProperties({
  node,
  engine,
  run,
  firstCell,
}: {
  node: DiagramNode
  engine: EditorEngine
  run: (fn: () => unknown) => void
  firstCell: RefObject<HTMLTextAreaElement | null>
}) {
  const cells = node.tableCells!
  const columns = cells[0].length
  const save = (edit: (rows: string[][]) => string[][]) => {
    const current = engine.getSnapshot().document.nodes.find(({ id }) => id === node.id)?.tableCells
    if (current) engine.updateNode(node.id, { tableCells: edit(current) }, '编辑表格')
  }
  return (
    <section className="property-section">
      <h4>表格内容</h4>
      <div
        className="common-table-cells"
        style={{ gridTemplateColumns: `repeat(${columns}, minmax(60px, 1fr))` }}
      >
        {cells.flatMap((row, rowIndex) =>
          row.map((value, columnIndex) => (
            <NameField
              key={`${rowIndex}-${columnIndex}`}
              engine={engine}
              label={`第 ${rowIndex + 1} 行第 ${columnIndex + 1} 列`}
              rows={1}
              maxLength={tableLimits.cellLength}
              nameRef={rowIndex === 0 && columnIndex === 0 ? firstCell : undefined}
              value={value}
              apply={(next) =>
                save((current) =>
                  current.map((row, i) =>
                    i === rowIndex
                      ? row.map((cell, j) => (j === columnIndex ? next.replace(/[\r\n]+/g, ' ') : cell))
                      : row,
                  ),
                )
              }
            />
          )),
        )}
      </div>
      <div className="common-table-actions">
        <button
          className="button quiet"
          type="button"
          disabled={cells.length >= tableLimits.rows}
          onClick={() => run(() => save((rows) => [...rows, rows[0].map(() => '')]))}
        >
          添加行
        </button>
        <button
          className="button quiet"
          type="button"
          disabled={cells.length <= 1}
          onClick={() => run(() => save((rows) => rows.slice(0, -1)))}
        >
          删除末行
        </button>
        <button
          className="button quiet"
          type="button"
          disabled={columns >= tableLimits.columns}
          onClick={() => run(() => save((rows) => rows.map((row) => [...row, ''])))}
        >
          添加列
        </button>
        <button
          className="button quiet"
          type="button"
          disabled={columns <= 1}
          onClick={() => run(() => save((rows) => rows.map((row) => row.slice(0, -1))))}
        >
          删除末列
        </button>
      </div>
    </section>
  )
}
