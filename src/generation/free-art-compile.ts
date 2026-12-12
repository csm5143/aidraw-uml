import { compileVectorSvg } from '../persistence/vector-import'
import type { Candidate } from './compile'
import { freeArtSvg, type FreeArt } from './free-art'
import { bendPath } from '../core/vector-effects'

// Sample each authored path in the common artboard coordinates, front to back.
// Only solid pixels occlude lower layers. Keep intentional hidden layers editable.
function hiddenLayerWarnings(candidate: Candidate['document']) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 320
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return []
  ctx.scale(0.5, 0.5)
  ctx.lineCap = ctx.lineJoin = 'round'
  const owners = new Uint16Array(canvas.width * canvas.height)
  const hidden = new Map<string, Set<string>>()
  for (let i = candidate.nodes.length - 1; i >= 0; i--) {
    const node = candidate.nodes[i],
      vector = node.vectorPath!
    const path = new Path2D(bendPath(vector.d, vector.effects?.bend))
    ctx.clearRect(0, 0, 640, 640)
    if (node.style.fillVisible) ctx.fill(path)
    if (node.style.borderVisible) {
      ctx.lineWidth = vector.strokeWidth
      ctx.stroke(path)
    }
    const pixels = ctx.getImageData(0, 0, 320, 320).data
    const counts = new Map<number, number>()
    let area = 0,
      visible = 0
    for (let j = 0; j < owners.length; j++) {
      const alpha = pixels[j * 4 + 3]
      if (alpha < 128) continue
      area++
      const owner = owners[j]
      if (!owner) {
        visible++
        if (alpha === 255 && node.style.opacity === 1 && (vector.effects?.gradient?.[3] ?? 1) === 1)
          owners[j] = i + 1
      } else counts.set(owner, (counts.get(owner) ?? 0) + 1)
    }
    if (area < 5 || visible > 0) continue
    const [id, count] = [...counts].sort((a, b) => b[1] - a[1])[0]
    if (count < area / 2) continue
    const cover = candidate.nodes[id - 1].label
    const covered = hidden.get(cover) ?? new Set<string>()
    covered.add(node.label)
    hidden.set(cover, covered)
  }
  return [...hidden].map(
    ([cover, names]) => `「${[...names].join('、')}」在预览中不可见，主要被「${cover}」遮挡。`,
  )
}

export function compileFreeArt(spec: FreeArt, previous?: Candidate): Candidate {
  const document = compileVectorSvg(freeArtSvg(spec, false), spec.title)
  if (document.nodes.length !== spec.layers.length) throw Error('部分轮廓无法绘制，请重试。')
  if (previous) document.id = previous.document.id
  // Inserting a layer must not renumber the unchanged shapes in the preview.
  const remaining = previous?.document.nodes.slice() ?? []
  document.nodes.forEach((node, index) => {
    node.label = spec.layers[index].name
    if (spec.layers[index].effects) node.vectorPath!.effects = structuredClone(spec.layers[index].effects)
    const match = remaining.findIndex(
      (old) => old.label === node.label && old.vectorPath?.d === node.vectorPath?.d,
    )
    if (match >= 0) node.id = remaining.splice(match, 1)[0].id
  })
  return { document, warnings: hiddenLayerWarnings(document) }
}
