import { describe, expect, it, vi } from 'vitest'
import { persistPreferences, readPreferences } from '../persistence/preferences'
import { EditorEngine } from '../core/editor'
import { emptyDiagram } from '../core/model'
import { decodeDocument } from '../core/migrations'
import { diagramDefinitions, umlDiagramTypes } from '../core/uml'
import { renderSvg } from '../export/export'
import { diagramPaletteLines, diagramPaletteShapes } from './diagram-palette'
import { diagramFamilies, readLibrarySelection, standardLibraries } from '../core/palette-libraries'

describe('diagram palettes', () => {
  it('restores old preferences, keeps an empty selection and ignores retired or duplicated libraries', () => {
    expect(readLibrarySelection(undefined)).toEqual(['current', 'general'])
    expect(readLibrarySelection([])).toEqual([])
    expect(readLibrarySelection(['unused', 'basic', 'er', 'basic'])).toEqual(['basic', 'er'])
    expect(new Set(diagramFamilies.flatMap(({ types }) => types))).toEqual(new Set(umlDiagramTypes))
  })

  it('preserves the earlier flowchart symbols library independently of the new diagram library', () => {
    const values = new Map([['aidraw-workspace-preferences', JSON.stringify({ shapeLibraries: ['flowchart'] })]])
    vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value) })
    try {
      expect(readPreferences().shapeLibraries).toEqual(['flowchartSymbols'])
      persistPreferences({ ...readPreferences(), shapeLibraries: ['flowchartSymbols', 'flowchart'] })
      expect(readPreferences().shapeLibraries).toEqual(['flowchartSymbols', 'flowchart'])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('saves and exports every shape in the basic library', () => {
    const engine = new EditorEngine(emptyDiagram('free'))
    standardLibraries.basic.nodes.forEach((kind, i) => engine.addNode(kind, { x: i * 200, y: 40 }, 'free'))
    const doc = decodeDocument(engine.getSnapshot().document)
    expect(doc.nodes.map((node) => node.kind)).toEqual(standardLibraries.basic.nodes)
    expect(renderSvg(doc).svg).toContain('五角星')
  })
  it.each(umlDiagramTypes)('creates every item provided by the %s palette on its own diagram', (type) => {
    const engine = new EditorEngine(emptyDiagram(type))
    const shapes = diagramPaletteShapes(type)
    for (const [index, { kind, preset }] of shapes.entries()) {
      engine.addNode(kind, { x: index * 850, y: 80 }, type, kind === 'compositePort', preset)
    }
    for (const [index, line] of (diagramPaletteLines[type] ?? []).entries()) {
      engine.addFreeLine({ x: 80, y: 800 + index * 60 }, { x: 240, y: 825 + index * 60 }, line)
    }
    const relations = diagramDefinitions[type].relations.filter((kind) => kind !== 'freeLine')
    for (const [index, kind] of relations.entries()) {
      engine.addPendingRelation({ x: 80, y: 1120 + index * 90 }, { x: 230, y: 1120 + index * 90 }, kind)
    }
    const doc = decodeDocument(engine.getSnapshot().document)
    expect(doc.diagramType).toBe(type)
    expect(doc.nodes.map(({ kind }) => kind)).toEqual(shapes.map(({ kind }) => kind))
    expect(doc.edges.flatMap(({ pendingRelation }) => pendingRelation ?? [])).toEqual(relations)
    for (const kind of diagramDefinitions[type].nodes)
      expect(shapes.some((node) => node.kind === kind)).toBe(true)
    expect(renderSvg(doc).svg).not.toMatch(/NaN|undefined/)
    if (type === 'sequence') {
      expect(doc.nodes.flatMap(({ fragment }) => fragment?.operator ?? [])).toEqual([
        'alt',
        'opt',
        'loop',
        'par',
      ])
    }
    if (type === 'class') expect(doc.nodes.some(({ classifier }) => classifier?.abstract)).toBe(true)
  })

  it('connects an activity action through a data object without changing the diagram type', () => {
    const engine = new EditorEngine(emptyDiagram('activity'))
    const nodes = (['action', 'activityObject', 'action'] as const).map((kind, index) => {
      engine.addNode(kind, { x: index * 200, y: 0 }, 'activity')
      return engine.getSnapshot().selection[0]
    })
    expect(() => engine.connect(nodes[0], nodes[1], 'controlFlow')).toThrow()
    engine.connect(nodes[0], nodes[1], 'objectFlow')
    engine.connect(nodes[1], nodes[2], 'objectFlow')
    const doc = decodeDocument(engine.getSnapshot().document)
    expect(doc.diagramType).toBe('activity')
    expect(doc.edges.map(({ kind }) => kind)).toEqual(['objectFlow', 'objectFlow'])
  })

  it('supports a communication actor and numbered replies on one connection', () => {
    const engine = new EditorEngine(emptyDiagram())
    engine.addNode('actor', { x: 20, y: 0 }, 'communication')
    const actor = engine.getSnapshot().selection[0]
    engine.addNode('communicationParticipant', { x: 240, y: 0 }, 'communication')
    engine.connect(actor, engine.getSnapshot().selection[0], 'communicationLink')
    const link = engine.getSnapshot().selection[0]
    engine.addCommunicationMessage(link)
    const [{ messages }] = engine.getSnapshot().document.edges
    engine.updateEdge(link, {
      messages: [{ ...messages![0], direction: 'reverse', kind: 'reply', label: '返回清单' }],
    })
    const doc = decodeDocument(engine.getSnapshot().document)
    expect(doc.diagramType).toBe('communication')
    expect(renderSvg(doc).svg).toContain('← 1: 返回清单')
  })
})
