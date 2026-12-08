import type { NodeKind, UmlDiagramType } from './model'

export const standardLibraries = {
  general: {
    name: '通用',
    nodes: [
      'rectangle',
      'roundedRectangle',
      'ellipse',
      'flowDiamond',
      'circle',
      'text',
      'document',
      'database',
      'documentStack',
      'server',
      'browserWindow',
      'queue',
      'triangle',
      'flowData',
      'umlNote',
      'groupFrame',
      'terminator',
      'trapezoid',
      'textbox',
      'cloud',
      'callout',
      'titledFrame',
      'step',
      'stickyNote',
      'hyperlink',
      'bulletList',
      'gridTable',
    ],
    lines: ['直线', '单箭头', '双箭头', '虚线箭头', '直角折线'],
  },
  basic: {
    name: '基本',
    nodes: [
      'rectangle',
      'roundedRectangle',
      'ellipse',
      'circle',
      'triangle',
      'flowDiamond',
      'pentagon',
      'hexagon',
      'octagon',
      'star',
      'trapezoid',
      'cloud',
    ],
    lines: [],
  },
  arrows: { name: '箭头与连线', nodes: ['blockArrow', 'step'], lines: 'all' },
  flowchartSymbols: {
    name: '流程图符号',
    nodes: [
      'terminator',
      'rectangle',
      'flowDiamond',
      'flowData',
      'subprocess',
      'manualInput',
      'preparation',
      'delay',
      'document',
      'database',
      'offPage',
    ],
    lines: ['单箭头', '直角箭头'],
  },
  annotations: {
    name: '文本与标注',
    nodes: [
      'text',
      'textbox',
      'stickyNote',
      'umlNote',
      'callout',
      'hyperlink',
      'bulletList',
      'gridTable',
      'groupFrame',
      'titledFrame',
    ],
    lines: [],
  },
} satisfies Record<string, { name: string; nodes: NodeKind[]; lines: string[] | 'all' }>

export const diagramFamilies = [
  { label: '需求与行为', types: ['usecase', 'flowchart', 'activity', 'sequence', 'state', 'communication'] },
  {
    label: '结构与架构',
    types: [
      'functionTree',
      'architecture',
      'schematic',
      'class',
      'object',
      'component',
      'deployment',
      'composite',
      'package',
      'profile',
    ],
  },
  { label: '数据建模', types: ['er', 'dfd'] },
] satisfies { label: string; types: UmlDiagramType[] }[]

export type StandardLibrary = keyof typeof standardLibraries
export type LibraryId = 'current' | StandardLibrary | UmlDiagramType
export const standardIds = Object.keys(standardLibraries) as StandardLibrary[]
export const isStandardLibrary = (id: LibraryId): id is StandardLibrary =>
  Object.hasOwn(standardLibraries, id)
export const defaultLibraries: LibraryId[] = ['current', 'general']
export const libraryIds: LibraryId[] = [
  'current',
  ...standardIds,
  ...diagramFamilies.flatMap(({ types }) => types),
]

export function readLibrarySelection(value: unknown): LibraryId[] {
  if (!Array.isArray(value)) return defaultLibraries
  const known = libraryIds.filter((id) => value.includes(id))
  return known.length || !value.length ? known : defaultLibraries
}
