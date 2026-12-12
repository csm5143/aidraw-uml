import type { Diagram, DiagramNode } from '../core/model'
import { nodeParts } from '../core/notation'
import { MAX_VECTOR_REGIONS, colorDistance, rgb, sourcePalette, type VectorView } from './vector-edit'

type Region = { ids: string[]; color: string }
export type VectorMap = { view: VectorView; regions: Region[] }

function surface(width: number, height: number, read = false) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: read })
  if (!context) throw Error('当前浏览器无法读取矢量画布。')
  return context
}

// Stacked traces can hide nearly all of a path. Identify the top paint at
// each sample, keeping strokes as occluders rather than recolorable fills.
function sample(nodes: DiagramNode[]) {
  const left = Math.min(...nodes.map((n) => n.x)),
    top = Math.min(...nodes.map((n) => n.y))
  const w = Math.max(...nodes.map((n) => n.x + n.width)) - left
  const h = Math.max(...nodes.map((n) => n.y + n.height)) - top
  const scale = 640 / Math.max(w, h)
  const width = Math.ceil(w * scale),
    height = Math.ceil(h * scale)
  const preview = surface(width, height)
  const mask = surface(width, height, true)
  const owner = new Int16Array(width * height).fill(-1)
  for (const [index, node] of nodes.entries()) {
    const path = node.vectorPath!
    const paint = nodeParts(node)[0].attrs
    const x = (node.x - left) * scale,
      y = (node.y - top) * scale
    const shape = new Path2D(path.d)
    const matrix = new DOMMatrix()
      .translate(x, y)
      .scale((scale * node.width) / path.width, (scale * node.height) / path.height)
      .multiply(new DOMMatrix(path.transform))
    const startX = Math.max(0, Math.floor(x) - 2),
      startY = Math.max(0, Math.floor(y) - 2)
    const dx = Math.min(width - startX, Math.ceil(node.width * scale) + 5)
    const dy = Math.min(height - startY, Math.ceil(node.height * scale) + 5)
    for (const channel of ['fill', 'stroke'] as const) {
      const alpha = Number(paint.opacity) * Number(paint[channel + 'Opacity'])
      if (paint[channel] === 'none' || !alpha || (channel === 'stroke' && !paint.strokeWidth)) continue
      mask.resetTransform()
      mask.clearRect(startX, startY, dx, dy)
      for (const ctx of [preview, mask]) {
        ctx.setTransform(matrix)
        ctx.globalAlpha = ctx === mask ? 1 : alpha
        if (channel === 'fill') {
          ctx.fillStyle = node.style.fill
          ctx.fill(shape, path.fillRule)
        } else {
          ctx.strokeStyle = node.style.stroke
          ctx.lineWidth = Number(paint.strokeWidth)
          ctx.lineCap = path.lineCap
          ctx.lineJoin = path.lineJoin
          ctx.miterLimit = path.miterLimit
          ctx.stroke(shape)
        }
      }
      const pixels = mask.getImageData(startX, startY, dx, dy).data
      for (let row = 0; row < dy; row++)
        for (let col = 0; col < dx; col++)
          if (pixels[(row * dx + col) * 4 + 3] >= 128)
            owner[(startY + row) * width + startX + col] = channel === 'fill' ? index : -1
    }
  }
  return { width, height, preview, owner }
}

function cluster(
  nodes: DiagramNode[],
  owner: Int16Array,
  width: number,
  selected: Set<string>,
  prompt: string,
) {
  const colors = nodes.map((n) => rgb(n.style.fill))
  const palette = sourcePalette(prompt)
  const areas = nodes.map(() => 0)
  const neighbors = nodes.map(() => new Map<number, number>())
  function touch(a: number, b: number) {
    if (a < 0 || b < 0 || a === b) return
    neighbors[a].set(b, (neighbors[a].get(b) ?? 0) + 1)
    neighbors[b].set(a, (neighbors[b].get(a) ?? 0) + 1)
  }
  for (const [i, a] of owner.entries()) {
    if (a < 0) continue
    areas[a]++
    if (i % width) touch(a, owner[i - 1])
    if (i >= width) touch(a, owner[i - width])
  }
  const sorted = nodes
    .map((_, i) => i)
    .filter(
      (i) => areas[i] && (!selected.size || selected.has(nodes[i].id)) && (!palette || palette(colors[i])),
    )
    .sort((a, b) => areas[b] - areas[a])
  const group = new Map<number, number>()
  for (const i of sorted) {
    let best = i,
      score = 0
    for (const [other, border] of neighbors[i]) {
      const root = group.get(other)
      if (root === undefined) continue
      if (border < Math.sqrt(areas[i]) * 0.6) continue
      const distance = Math.hypot(...colors[root].map((v, k) => v - colors[i][k]))
      const chromatic = (c: number[]) => Math.max(...c) - Math.min(...c) > 45 && Math.max(...c) > 125
      const sameTone = chromatic(colors[root]) && chromatic(colors[i])
      if (distance > (sameTone ? 99 : areas[i] < 160 ? 42 : 30)) continue
      const weight = border / (distance + 8)
      if (weight > score) {
        score = weight
        best = root
      }
    }
    group.set(i, best)
  }
  const members = new Map<number, number[]>()
  for (const [i, key] of group) {
    if (!members.has(key)) members.set(key, [])
    members.get(key)!.push(i)
  }
  const minimum = Math.min(260, (areas[sorted[0]] ?? 0) / 400)
  const visible = [...members.values()].filter((g) => selected.size || areas[g[0]] >= minimum)
  // Attach small flecks only to a nearby, similarly painted region.
  if (!selected.size)
    for (const indices of members.values()) {
      const i = indices[0]
      if (areas[i] >= minimum) continue
      let best: number[] | undefined,
        score = 0
      for (const [other, border] of neighbors[i]) {
        const root = group.get(other)
        if (root === undefined || areas[root] < minimum) continue
        const distance = Math.hypot(...colors[other].map((v, k) => v - colors[i][k]))
        const weight = border / (distance + 8)
        if (distance < 70 && weight > score) {
          score = weight
          best = members.get(root)
        }
      }
      best?.push(...indices)
    }
  // A thin outline can interrupt a small patch of continuous shading.
  // Join only close fragments with near-identical paint, before showing the model.
  const joined: number[][] = []
  const gap =
    0.02 *
    Math.max(
      Math.max(...nodes.map((n) => n.x + n.width)) - Math.min(...nodes.map((n) => n.x)),
      Math.max(...nodes.map((n) => n.y + n.height)) - Math.min(...nodes.map((n) => n.y)),
    )
  for (const indices of visible) {
    const i = indices[0]
    const a = nodes[i]
    const partner =
      areas[i] < minimum * 3 &&
      joined.find(([j]) => {
        const b = nodes[j]
        return (
          areas[j] < minimum * 12 &&
          colorDistance(a.style.fill, b.style.fill) < 12 &&
          Math.max(a.x - b.x - b.width, b.x - a.x - a.width, a.y - b.y - b.height, b.y - a.y - a.height) < gap
        )
      })
    if (partner) partner.push(...indices)
    else joined.push(indices)
  }
  if (selected.size && joined.length > MAX_VECTOR_REGIONS)
    throw Error('选中的独立色块过多，请缩小选区后分次换色。')
  return joined.slice(0, MAX_VECTOR_REGIONS)
}

export function mapVectorRegions(doc: Diagram, prompt: string, selection: string[] = []): VectorMap {
  const nodes = doc.nodes.filter((n) => n.vectorPath)
  if (!nodes.length) throw Error('请先导入可编辑的矢量图片。')
  const { width, height, preview, owner } = sample(nodes)
  const groups = cluster(nodes, owner, width, new Set(selection), prompt)
  if (!groups.length) throw Error('找不到可见的填色，请选中有填色的矢量路径。')
  const cols = Math.min(6, Math.ceil(Math.sqrt(groups.length)))
  const tile = Math.min(288, Math.floor(1056 / cols))
  const sheet = surface(tile * cols, tile * Math.ceil(groups.length / cols))
  const overlay = surface(width, height)
  sheet.fillStyle = '#ffffff'
  sheet.fillRect(0, 0, sheet.canvas.width, sheet.canvas.height)
  const size = (tile - 10) / Math.max(width, height)
  const areas: VectorView['areas'] = []
  const regions = groups.map((indices, k) => {
    const x = (k % cols) * tile,
      y = Math.floor(k / cols) * tile
    const pixels = overlay.createImageData(width, height)
    const set = new Set(indices)
    let l = width,
      r = 0,
      t = height,
      b = 0
    for (let p = 0; p < owner.length; p++) {
      if (!set.has(owner[p])) continue
      l = Math.min(l, p % width)
      r = Math.max(r, p % width)
      t = Math.min(t, Math.floor(p / width))
      b = Math.max(b, Math.floor(p / width))
      pixels.data[p * 4] = 250
      pixels.data[p * 4 + 3] = 255
    }
    const percent = (value: number) => Math.round(value * 100)
    areas.push({
      color: nodes[indices[0]].style.fill,
      box: [percent(l / width), percent(t / height), percent(r / width), percent(b / height)],
    })
    overlay.putImageData(pixels, 0, 0)
    for (const ctx of [preview, overlay])
      sheet.drawImage(
        ctx.canvas,
        x + (tile - width * size) / 2,
        y + (tile - height * size) / 2,
        width * size,
        height * size,
      )
    sheet.fillStyle = '#121832'
    sheet.fillRect(x, y, 32, 25)
    sheet.fillStyle = 'white'
    sheet.font = 'bold 19px sans-serif'
    sheet.fillText(String(k + 1), x + 5, y + 20)
    return { ids: indices.map((i) => nodes[i].id), color: nodes[indices[0]].style.fill }
  })
  const png = (ctx: CanvasRenderingContext2D) => ctx.canvas.toDataURL().split(',')[1]
  return { regions, view: { image: png(preview), sheet: png(sheet), areas } }
}
