import { layerPath, readFreeArt, type FreeArt } from '../src/generation/free-art'
import { createRequire } from 'node:module'
import svgpath from 'svgpath'
import { bendPath, gradientAxis, shadePath, stamps } from '../src/core/vector-effects'

// Vite's config runner is disposed before the first HTTP request.
const nativeModule = createRequire(import.meta.url)

export type Zoom = [number, number, number]
type Layer = FreeArt['layers'][number]

export function artBounds(layer: Layer) {
  const { Path2D } = nativeModule('@napi-rs/canvas') as typeof import('@napi-rs/canvas')
  return new Path2D(bendPath(layerPath(layer.d), layer.effects?.bend)).computeTightBounds()
}

export function extendContour(layer: Layer, tips: string[]) {
  const { Path2D, PathOp } = nativeModule('@napi-rs/canvas') as typeof import('@napi-rs/canvas')
  const base = new Path2D(svgpath(layerPath(layer.d)).unarc().toString())
  const [l, t, r, b] = base.computeTightBounds()
  const margin = Math.min(52, Math.max(r - l, b - t) * 0.36)
  let shape = new Path2D(base),
    changed = false
  for (const tip of tips) {
    const stroke = new Path2D(tip)
    const [x, y, u, v] = stroke.computeTightBounds()
    if (
      x < Math.max(0, l - margin) ||
      y < Math.max(0, t - margin) ||
      u > Math.min(640, r + margin) ||
      v > Math.min(640, b + margin)
    )
      continue
    // Each tuft must touch the original, never just a previous extension.
    const [a, c, e, f] = new Path2D(stroke).op(base, PathOp.Intersect).computeTightBounds()
    if (e - a < 1 || f - c < 1 || Math.hypot(e - a, f - c) < 0.12 * Math.hypot(u - x, v - y)) continue
    const [i, j, k, h] = new Path2D(stroke).op(base, PathOp.Difference).computeTightBounds()
    if (k - i < 0.5 || h - j < 0.5) continue
    shape = shape.op(stroke, PathOp.Union)
    changed = true
  }
  if (changed) return svgpath(shape.asWinding().toSVGString()).round(2).toString()
}

// Some models use separate open M…H or M…L segments but supply only
// a fill. Recover the intended ink without changing actual filled shapes.
function lineSegments(d: string) {
  let start = true,
    valid = true,
    lines = 0
  svgpath(d)
    .abs()
    .iterate(([op]) => {
      if (op === 'M') start = true
      else if (start && ['L', 'H', 'V'].includes(op)) {
        start = false
        lines++
      } else valid = false
    })
  return valid && lines > 0
}

// Lift a low brim together with the crown and attached decorations. Fit
// the group below the top margin rather than cropping the top of the hat.
function clearBrow(layers: Layer[], view: ReturnType<typeof observeArt>) {
  const brim = layers.findIndex(
    (l) => /帽檐|帽沿|brim/iu.test(l.name) && l.fill !== 'none' && (l.opacity ?? 1) >= 0.85,
  )
  if (brim < 0) return
  const covered = layers.flatMap((p, i) =>
    i < brim &&
    /眉|睫毛|眼白|虹膜|brow|lash|iris/iu.test(p.name) &&
    view.obscuredIds.includes(i + 1) &&
    view.overlaps(brim, i)
      ? [i]
      : [],
  )
  const fringe = layers.flatMap((layer, i) =>
    i < brim &&
    /前发|刘海|bangs|fringe/iu.test(layer.name) &&
    view.obscuredIds.includes(i + 1) &&
    view.overlaps(brim, i)
      ? [i]
      : [],
  )
  if (!covered.length && fringe.length < 2) return
  const hat = layers.flatMap((p, i) => (/帽|头饰|brim|hat\b/iu.test(p.name) ? [i] : []))
  const top = Math.min(...hat.map((i) => view.bounds[i][1]))
  const [left, , right, bottom] = view.bounds[brim]
  const line = Math.min(...covered.map((i) => view.bounds[i][1]))
  const limit = Math.min(
    line - Math.min(40, (bottom - top) * 0.14),
    ...fringe.map((i) => view.bounds[i][1] + (view.bounds[i][3] - view.bounds[i][1]) * 0.46),
  )
  const origin = Math.min(12, top)
  const scale = (limit - origin) / (bottom - top)
  if (!Number.isFinite(scale) || scale < 0.62 || scale > 1 || bottom <= limit) return
  const shift = origin - top * scale
  for (const [i, layer] of layers.entries()) {
    const [l, t, r, b] = view.bounds[i]
    const attached =
      i > brim &&
      l >= left &&
      r <= right &&
      t >= top &&
      b <= bottom &&
      /饰|徽|缎带|蝴蝶结|月牙|星|宝石|feather|badge|bow\b/iu.test(layer.name)
    if (!hat.includes(i) && !attached) continue
    const d = layer.d
    layers[i] = {
      ...layer,
      d:
        typeof d === 'string'
          ? svgpath(d).matrix([1, 0, 0, scale, 0, shift]).round(3).toString()
          : [d[0], d[1] * scale + shift, d[2], d[3] * scale],
    }
  }
}

// Restore an explicitly requested subject hidden underneath adjacent
// background fills. Do not cross a foreground layer or an intentional mask.
function restoreBehindBackground(base: FreeArt, view: ReturnType<typeof observeArt>, prompt: string) {
  if (/遮|盖住|挡|隐藏|躲|藏|剪影遮|hidden|occlud|behind|eclipse/iu.test(prompt)) return
  const background = /背景|底色|天空|底面|光晕|日晕|月晕|sky|background|halo/iu
  for (const id of view.obscuredIds) {
    const layer = base.layers[id - 1]
    if (
      layer.name.length < 2 ||
      background.test(layer.name) ||
      !prompt.toLowerCase().includes(layer.name.toLowerCase())
    )
      continue
    let end = id
    while (end < base.layers.length && background.test(base.layers[end].name)) end++
    if (end === id) continue
    const layers = base.layers.slice()
    layers.splice(id - 1, 1)
    layers.splice(end - 1, 0, layer)
    const spec = { ...base, layers },
      after = observeArt(spec)
    if (
      !after.obscuredIds.includes(end) &&
      after.hidden.length < view.hidden.length &&
      localImprovement(view, after)
    )
      return { spec, view: after }
  }
}

export function prepareArt(base: FreeArt, prompt: string) {
  const first = observeArt(base)
  const layers = base.layers.slice()
  const allowEyes =
    !/遮眼|遮住.*[眉眼]|遮挡.*[眉眼]|挡住.*[眉眼]|盖住.*[眉眼]|[遮盖挡].*刘海|压低帽|单眼|独眼|蒙眼|闭眼|眼罩|covered eye|eye patch|closed eyes/iu.test(
      prompt,
    )
  const eyes = layers.flatMap((p, i) =>
    /眼白|眼睛|[左右]眼$|虹膜|瞳孔|iris|pupil|eyeball/iu.test(p.name) ? [i] : [],
  )
  if (allowEyes && eyes.length) clearBrow(layers, first)
  for (const [i, layer] of layers.entries()) {
    if (typeof layer.d !== 'string') continue
    if (layer.fill !== 'none' && (!layer.stroke || layer.stroke === 'none') && lineSegments(layer.d)) {
      layers[i] = { ...layer, stroke: layer.fill, fill: 'none', width: layer.width || 3 }
      continue
    }
    // Only shorten a foreground fringe when a real eye layer is hidden.
    // Keep its roots fixed, and leave intentional eye-covering styles alone.
    if (
      allowEyes &&
      eyes.length &&
      layer.fill !== 'none' &&
      (layer.opacity ?? 1) >= 0.85 &&
      /前发|刘海|bangs|fringe/iu.test(layer.name)
    ) {
      const [l, t, r, b] = first.bounds[i]
      const overlap = eyes.filter(
        (j) => j < i && first.bounds[j][0] < r && first.bounds[j][2] > l && first.bounds[j][1] < b,
      )
      if (!overlap.some((j) => first.overlaps(i, j))) continue
      const end = Math.min(...overlap.map((j) => first.bounds[j][1])) - 8
      if (end <= t + (b - t) * 0.35 || end >= b) continue
      const scale = (end - t) / (b - t)
      layers[i] = {
        ...layer,
        d: svgpath(layer.d)
          .matrix([1, 0, 0, scale, 0, t * (1 - scale)])
          .round(3)
          .toString(),
      }
    }
  }
  if (
    first.gaps > 32 &&
    /满版|铺满|全幅|full.bleed/iu.test(prompt) &&
    !/透明|镂空|transparent/iu.test(prompt)
  ) {
    const [l, t, r, b] = first.bounds[0]
    const sky = layers[0]
    if (
      l <= 0 &&
      t <= 0 &&
      r >= 640 &&
      b >= 120 &&
      b < 640 &&
      (sky.opacity ?? 1) === 1 &&
      sky.fill !== 'none' &&
      /底色|背景|天空|底面|sky|background/iu.test(sky.name) &&
      layers.length < 160
    )
      layers.unshift({ name: '背景衬底', fill: sky.fill, d: 'M0 0H640V640H0Z' })
  }
  if (layers.length === base.layers.length && layers.every((p, i) => p === base.layers[i]))
    return restoreBehindBackground(base, first, prompt) ?? { spec: base, view: first }
  const spec = readFreeArt({ ...base, layers })
  const view = observeArt(spec)
  const padded = layers.length > base.layers.length
  if (
    view.gaps > first.gaps + 32 ||
    view.obscuredIds.some((id) => !(padded && id === 1) && !first.obscuredIds.includes(padded ? id - 1 : id))
  )
    return { spec: base, view: first }
  return restoreBehindBackground(spec, view, prompt) ?? { spec, view }
}

// Bake intersections into editable paths. The editor does not need clipPath
// support, and the original silhouette remains untouched.
export function clipDetail(parent: Layer, child: Layer): Layer | undefined {
  if (parent.fill === 'none' || child.fill === 'none') return
  const { Path2D, PathOp } = nativeModule('@napi-rs/canvas') as typeof import('@napi-rs/canvas')
  // Skia converts elliptical arcs into hundreds of tiny quadratic segments
  // when serializing boolean results. Use compact cubic equivalents instead.
  const contour = (p: Layer) => new Path2D(svgpath(layerPath(p.d)).unarc().toString())
  const shape = contour(child)
  const boundary = contour({ ...parent, d: bendPath(layerPath(parent.d), parent.effects?.bend) })
  const clipped = shape.op(boundary, PathOp.Intersect).asWinding()
  const [l, t, r, b] = clipped.computeTightBounds()
  if (r - l < 0.5 || b - t < 0.5) return
  return { name: child.name, fill: child.fill, opacity: child.opacity, d: clipped.toSVGString() }
}

// Rasterize only the validated drawing returned for this request. Never inspect
// the user's workspace, imported assets, chat history or the editor window.
export function observeArt(spec: FreeArt) {
  const { createCanvas, Path2D } = nativeModule('@napi-rs/canvas') as typeof import('@napi-rs/canvas')
  const size = 448
  const canvas = createCanvas(size, size)
  const ctx = canvas.getContext('2d')
  const maskSize = 320
  const mask = createCanvas(maskSize, maskSize).getContext('2d')
  ctx.scale(size / 640, size / 640)
  mask.scale(maskSize / 640, maskSize / 640)
  ctx.lineJoin = ctx.lineCap = mask.lineJoin = mask.lineCap = 'round'
  const shapes = spec.layers.map((layer) => bendPath(layerPath(layer.d), layer.effects?.bend))
  const paths = shapes.map((d) => new Path2D(d))
  const effects = spec.layers.map(({ effects: fx }, i) => ({
    shadow: fx?.shade ? new Path2D(shadePath(shapes[i], fx.shade)) : undefined,
    marks: fx?.pattern ? new Path2D(stamps(shapes[i], fx.pattern)) : undefined,
  }))
  function overlaps(foreground: number, subject: number, fraction = 0.22) {
    // Measure the real overlap, not the bounding boxes of curved locks.
    const c = createCanvas(96, 96).getContext('2d')
    const [l, t, r, b] = bounds[subject]
    if (r <= l || b <= t) return false
    c.scale(96 / (r - l), 96 / (b - t))
    c.translate(-l, -t)
    c.fill(paths[subject])
    const alpha = () => c.getImageData(0, 0, 96, 96).data.reduce((n, x, k) => n + (k % 4 === 3 ? x : 0), 0)
    const total = alpha()
    c.globalCompositeOperation = 'destination-out'
    c.fill(paths[foreground])
    return total > 0 && alpha() < total * (1 - fraction)
  }
  const bounds = paths.map((path) => path.computeTightBounds().map(Math.round))
  function paint(i: number, c: typeof ctx) {
    const layer = spec.layers[i],
      path = paths[i]
    // As in the browser preview, test coverage of the full shape even for
    // translucent highlights. Only opaque layers can conceal lower layers.
    c.globalAlpha = c === mask ? 1 : (layer.opacity ?? 1)
    const fx = layer.effects
    const gradient = c !== mask && fx?.gradient
    const filled = layer.fill !== 'none'
    if (filled) {
      if (gradient) {
        const [l, t, r, b] = path.computeTightBounds()
        const [type, color, angle, opacity] = gradient
        const { x1, y1, x2, y2 } = gradientAxis(angle)
        c.save()
        c.clip(path)
        c.translate(l, t)
        c.scale(Math.max(0.001, r - l), Math.max(0.001, b - t))
        const grad =
          type === 'radial'
            ? c.createRadialGradient(0.5, 0.5, 0, 0.5, 0.5, 0.65)
            : c.createLinearGradient(x1, y1, x2, y2)
        grad.addColorStop(0, layer.fill)
        grad.addColorStop(
          1,
          color +
            Math.round(opacity * 255)
              .toString(16)
              .padStart(2, '0'),
        )
        c.fillStyle = grad
        c.fillRect(0, 0, 1, 1)
        c.restore()
      } else {
        c.fillStyle = layer.fill
        c.fill(path)
      }
    }
    if (layer.stroke && layer.stroke !== 'none' && layer.width !== 0) {
      c.strokeStyle = layer.stroke
      c.lineWidth = layer.width ?? 2
      c.stroke(path)
    }
    if (c !== mask && fx) {
      const { shadow, marks } = effects[i]
      c.save()
      if (filled) c.clip(path)
      if (shadow && fx.shade && filled) {
        c.fillStyle = fx.shade[0]
        c.globalAlpha = (layer.opacity ?? 1) * fx.shade[3]
        c.fill(shadow, 'evenodd')
      }
      if (marks && fx.pattern) {
        c.globalAlpha = layer.opacity ?? 1
        c.fillStyle = fx.pattern[0]
        c.fill(marks)
      }
      c.restore()
    }
  }
  for (let i = 0; i < paths.length; i++) paint(i, ctx)
  const covered = new Uint8Array(maskSize * maskSize)
  const front = new Uint8Array(covered.length)
  const sameColour = new Uint32Array(paths.length)
  const paints = spec.layers.map((l) =>
    l.fill !== 'none' && !l.effects?.gradient && (!l.stroke || l.stroke === 'none') && (l.opacity ?? 1) === 1
      ? l.fill.toLowerCase()
      : '',
  )
  const index: string[] = []
  const hidden: string[] = []
  const visible: number[] = []
  const square = new Uint16Array(maskSize * maskSize)
  const regions: { target: Zoom; priority: number }[] = []
  const obscuredIds: number[] = []
  let outside = 0
  for (let i = paths.length - 1; i >= 0; i--) {
    const layer = spec.layers[i]
    const box = bounds[i]
    mask.clearRect(0, 0, 640, 640)
    paint(i, mask)
    const pixels = mask.getImageData(0, 0, maskSize, maskSize).data
    let total = 0,
      shown = 0
    let side = 0,
      at = 0
    for (let k = 0; k < covered.length; k++) {
      const alpha = pixels[k * 4 + 3]
      square[k] = 0
      if (alpha < 128) continue
      total++
      if (!covered[k]) {
        shown++
        // Largest visible inscribed square. A bounding-box centre often lands
        // on a face or foreground object rather than the requested surface.
        square[k] =
          k < maskSize || k % maskSize === 0
            ? 1
            : 1 + Math.min(square[k - 1], square[k - maskSize], square[k - maskSize - 1])
        if (square[k] > side) {
          side = square[k]
          at = k
        }
      }
      // Use the same edge threshold for both masks so coincident paths
      // cannot pass the safety check via their antialiasing fringe.
      if (front[k]) {
        const above = front[k] - 1
        if (paints[i] && paints[i] === paints[above]) sameColour[above]++
        front[k] = 0
      } else if (!covered[k] && paints[i]) front[k] = i + 1
      if ((layer.opacity ?? 1) === 1 && (layer.effects?.gradient?.[3] ?? 1) === 1) covered[k] = 1
    }
    if (!total && (box[2] < 0 || box[3] < 0 || box[0] > 640 || box[1] > 640)) outside++
    const obscured = total >= 4 && shown / total < 0.05
    if (obscured) {
      hidden.push(layer.name)
      obscuredIds.push(i + 1)
    }
    const extent = Math.max(box[2] - box[0], box[3] - box[1])
    if (total >= 4 && extent < 350)
      regions.push({
        target: [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2, extent * 1.6],
        priority: (obscured ? 4 : 0) + (1 - shown / total) * 2 + Math.min(1, extent / 48),
      })
    visible[i] = shown
    const surface =
      side >= 8 && shown < total * 0.72 && extent < 600
        ? '@' + (((at % maskSize) + 1) * 2 - side) + ',' + ((Math.floor(at / maskSize) + 1) * 2 - side)
        : ''
    const note = obscured ? '近全遮挡' : surface
    index[i] = [i + 1, layer.name, ...box, layer.fill === 'none' ? layer.stroke : layer.fill, note]
      .join(' ')
      .trim()
  }
  sameColour.forEach((n, i) => {
    if (n >= 12 && n > visible[i] * 0.6) index[i] += ' 大部分与底层同色'
  })
  const pixels = ctx.getImageData(0, 0, size, size).data
  let gaps = 0
  for (let i = 3; i < pixels.length; i += 4) if (pixels[i] < 80) gaps++
  function magnify(requested: Zoom[]) {
    // Render both crops from paths at their own scale, never resample the thumbnail.
    const crops: number[][] = []
    const fallback = regions.sort((a, b) => b.priority - a.priority).map((r) => r.target)
    const defaults: Zoom[] = [
      [320, 190, 192],
      [320, 450, 192],
    ]
    for (const [cx, cy, span] of [...requested, ...fallback, ...defaults]) {
      const width = Math.round(Math.min(208, Math.max(96, span)))
      const start = (center: number) => Math.round(Math.min(640 - width, Math.max(0, center - width / 2)))
      const x = start(cx),
        y = start(cy)
      if (
        crops.some(
          ([l, t, r, b]) =>
            Math.hypot(x + width / 2 - (l + r) / 2, y + width / 2 - (t + b) / 2) <
            Math.min(width, r - l) * 0.55,
        )
      )
        continue
      crops.push([x, y, x + width, y + width])
      if (crops.length === 2) break
    }
    const sheet = createCanvas(776, 520)
    const c = sheet.getContext('2d')
    c.lineJoin = c.lineCap = 'round'
    function draw(x: number, y: number, size: number, [l, t, r]: number[]) {
      c.save()
      c.beginPath()
      c.rect(x, y, size, size)
      c.clip()
      c.translate(x, y)
      c.scale(size / (r - l), size / (r - l))
      c.translate(-l, -t)
      for (let i = 0; i < paths.length; i++) paint(i, c)
      c.restore()
    }
    draw(0, 4, 512, [0, 0, 640])
    crops.forEach((box, i) => draw(520, i * 264, 256, box))
    return { png: sheet.toDataURL('image/png'), crops }
  }
  // Probe the true edge rather than the rectangular extent. Return a
  // vertical shift only if several adjacent points have a nearby support.
  function contactOffset(index: number, supports: number[], direction: 1 | -1, depth: number) {
    const [l, t, r, b] = bounds[index]
    if (r <= l || b <= t || !supports.length) return
    const samples: number[] = []
    const probe = createCanvas(1, 1).getContext('2d')
    for (let step = 0; step < 13; step++) {
      const x = l + ((r - l) * (step + 1)) / 14
      let y = direction > 0 ? b - 1 : t + 1
      while (y >= t && y <= b && !probe.isPointInPath(paths[index], x, y)) y -= direction * 2
      if (y < t || y > b) continue
      for (let delta = 0; delta <= depth; delta += 2) {
        if (!supports.some((j) => probe.isPointInPath(paths[j], x, y + delta * direction))) continue
        samples.push(delta)
        break
      }
    }
    if (samples.length < 3) return
    samples.sort((a, b) => a - b)
    const gap = samples[2]
    if (gap > 2) return direction * (gap + 5)
  }
  // Thin curved marks need to fit along their length, not just at the ends.
  function fitMark(index: number, parent: number) {
    const [l, t, r, b] = bounds[index]
    if (r - l < 16 || b - t > (r - l) * 0.65 || r - l > 500) return 0
    const probe = createCanvas(1, 1).getContext('2d')
    const points: number[][] = []
    probe.lineWidth = Math.max(3, spec.layers[index].width ?? 1)
    for (let i = 0; i < 12; i++) {
      const x = l + ((r - l) * (i + 0.5)) / 12
      for (let y = t; y <= b + 1; y += 2) {
        if (probe.isPointInStroke(paths[index], x, y)) {
          points.push([x, y])
          break
        }
      }
    }
    if (points.length < 9) return 0
    for (let k = 0; k <= 50; k += 2) {
      for (const dy of [-k, k]) {
        if (
          points.filter(([x, y]) => probe.isPointInPath(paths[parent], x, y + dy)).length >=
          points.length * 0.92
        )
          return dy
      }
    }
    return 0
  }
  return {
    fitMark,
    contactOffset,
    png: canvas.toDataURL('image/png'),
    index: index.join('\n'),
    bounds,
    visible,
    hidden,
    obscuredIds,
    outside,
    pixels,
    gaps,
    magnify,
    overlaps,
  }
}

type View = ReturnType<typeof observeArt>
export function localImprovement(before: View, after: View) {
  if (after.outside > before.outside || (before.gaps === 0 && after.gaps > 32)) return false
  const existing = [...before.hidden]
  for (const name of after.hidden) {
    const index = existing.indexOf(name)
    if (index < 0) return false
    existing.splice(index, 1)
  }
  let changed = 0
  for (let i = 0; i < before.pixels.length; i += 4) {
    for (let j = i; j < i + 4; j++)
      if (Math.abs(before.pixels[j] - after.pixels[j]) > 12) {
        changed++
        break
      }
  }
  return changed > 0 && changed <= (before.pixels.length / 4) * 0.24
}
