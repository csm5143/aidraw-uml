import { freeLinePresets, type FreeLinePreset } from '../core/free-lines'
import type { NodeKind, NodePreset, UmlDiagramType } from '../core/model'
import { diagramDefinitions } from '../core/uml'

export type PaletteShape = {
  kind: NodeKind
  name?: string
  mark?: string
  preset?: NodePreset
}

const communicationObjects: PaletteShape[] = [
  { kind: 'communicationParticipant', name: '边界对象', mark: 'B', preset: { label: '«boundary»\n界面' } },
  { kind: 'communicationParticipant', name: '控制对象', mark: 'C', preset: { label: '«control»\n控制器' } },
  { kind: 'communicationParticipant', name: '实体对象', mark: 'E', preset: { label: '«entity»\n业务实体' } },
]

const fragments: PaletteShape[] = [
  { kind: 'fragment', name: '备选片段 alt', mark: 'alt', preset: { operator: 'alt' } },
  { kind: 'fragment', name: '可选片段 opt', mark: 'opt', preset: { operator: 'opt' } },
  { kind: 'fragment', name: '循环片段 loop', mark: 'loop', preset: { operator: 'loop' } },
  { kind: 'fragment', name: '并行片段 par', mark: 'par', preset: { operator: 'par' } },
]

const extraShapes: Partial<Record<UmlDiagramType, PaletteShape[]>> = {
  communication: communicationObjects,
  class: [{ kind: 'class', name: '抽象类', mark: 'A', preset: { label: '新抽象类', abstract: true } }],
  architecture: [
    { kind: 'architectureBox', name: '业务服务单元', mark: 'S', preset: { label: '业务服务' } },
    { kind: 'architectureBox', name: '数据存储单元', mark: 'DB', preset: { label: '数据存储' } },
    { kind: 'architectureBox', name: '外部依赖单元', mark: 'API', preset: { label: '外部服务' } },
  ],
}

const flowchartPresets: Partial<Record<NodeKind, Omit<PaletteShape, 'kind'>>> = {
  flowStart: { name: '开始', preset: { label: '开始' } },
  flowEnd: { name: '结束', preset: { label: '结束' } },
  rectangle: { name: '处理步骤', preset: { label: '处理步骤' } },
  flowDiamond: { name: '条件判断', preset: { label: '条件判断？' } },
  flowConnector: { name: '同页连接点', preset: { label: 'A' } },
  trapezoid: { name: '手工操作', preset: { label: '手工操作' } },
}

export function diagramPaletteShapes(type: UmlDiagramType, includeAnnotations = true): PaletteShape[] {
  const shapes = diagramDefinitions[type].nodes.flatMap((kind) =>
    kind === 'fragment' ? fragments : [{
      kind,
      ...(type === 'flowchart' && flowchartPresets[kind]),
    }],
  )
  const note = ['er', 'dfd', 'functionTree', 'architecture', 'schematic', 'flowchart'].includes(type) ? 'callout' : 'umlNote'
  const annotations: PaletteShape[] = includeAnnotations ? [{ kind: note }] : []
  if (includeAnnotations && !shapes.some(({ kind }) => kind === 'text')) annotations.push({ kind: 'text' })
  return [...shapes, ...(extraShapes[type] ?? []), ...annotations]
}

export const diagramPaletteLines: Partial<Record<UmlDiagramType, FreeLinePreset[]>> = {
  functionTree: freeLinePresets.filter(({ name }) => ['直线', '直角折线'].includes(name)),
  schematic: freeLinePresets,
  architecture: freeLinePresets.filter(({ name }) => ['单箭头', '直角箭头', '虚线箭头'].includes(name)),
}
