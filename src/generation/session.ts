import type { Diagram } from '../core/model'
import type { EditorEngine } from '../core/editor'
import type { Candidate } from './compile'

export type Baseline = { id: string; revision: number }
export const baselineOf = (document: Diagram): Baseline => ({ id: document.id, revision: document.revision })
export const matchesBaseline = (document: Diagram, baseline: Baseline) =>
  document.id === baseline.id && document.revision === baseline.revision

export function applyCandidate(engine: EditorEngine, candidate: Candidate, baseline: Baseline) {
  // Flushing can change revision; compare only afterwards and never overwrite that edit.
  engine.flushEdit()
  if (!matchesBaseline(engine.getSnapshot().document, baseline))
    throw new Error('当前图已更新，请先以当前版本重新确认预览')
  engine.replace(candidate.document, '应用结构排版图')
}
