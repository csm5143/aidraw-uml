import { readFreeArt, type FreeArt } from '../src/generation/free-art'
import { localImprovement, observeArt } from './free-art-view'

// Use the final stack, after all operations indexed by layer number have
// completed. Only adjust objects with an identifiable support and a small gap.
export function finishArt(base: FreeArt, prompt: string) {
  if (/悬浮|悬空|分解图|漂浮|故意遮|隐藏|抽象|floating|exploded view|abstract/iu.test(prompt)) return base
  const { layers } = base
  const indices = (pattern: RegExp) =>
    layers.flatMap((p, i) => (pattern.test(p.name) && p.fill !== 'none' ? [i] : []))
  const ground = indices(/岸|地面|土地|土坡|草地|雪地|沙地|\bground\b|shore|bank\b/iu).filter(
    (i) => !/树|松|杉|柏|tree|pine|高光|亮边|纹/iu.test(layers[i].name),
  )
  const bodies = indices(/躯干|身躯|.身$|身体|torso|\bbody\b/iu).filter(
    (i) => !/亮|光|暗|纹|影|·/u.test(layers[i].name),
  )
  const trees = indices(/树|松|杉|柏|tree|pine/iu).filter(
    (i) => !/高光|阴影|枝|叶|亮|纹|针|·/u.test(layers[i].name),
  )
  const belly = indices(/腹部|肚皮|肚子|belly/iu).filter((i) => !/纹|亮|光|暗|·/u.test(layers[i].name))
  const accessories = indices(/围巾|领结|领带|胸针|徽章|发卡|发夹|月牙|吊坠|scarf|brooch|badge|pendant/iu)
  const fins = indices(/腹鳍|胸鳍|flipper|pectoral fin/iu)
  if (
    !(trees.length && ground.length) &&
    !((belly.length || fins.length) && bodies.length) &&
    !accessories.length
  )
    return base
  const view = observeArt(base)
  const moves: { move: number[]; dx: number; dy: number }[] = []
  const moved = new Set<number>()
  function attach(index: number, targets: number[], direction: 1 | -1, range: number, accent: RegExp) {
    const [l, t, r, b] = view.bounds[index]
    if (b - t < 30 || view.obscuredIds.includes(index + 1) || moved.has(index) || moves.length >= 8) return
    const nearby = targets.filter((j) => {
      const [x, y, u, v] = view.bounds[j]
      return x < r && l < u && y < b + range && t - range < v && j !== index
    })
    const dy = view.contactOffset(index, nearby, direction, range)
    if (!dy || t + dy < 0 || b + dy > 640) return
    const move = [index + 1]
    for (let i = index + 1; i < layers.length && accent.test(layers[i].name); i++) {
      const [x, y, u, v] = view.bounds[i]
      if (moved.has(i) || x < l - 12 || u > r + 12 || y + dy < 0 || v + dy > 640) break
      const mark = layers[i]
      const correction =
        mark.stroke && mark.stroke !== 'none' && /纹|缝|线|stripe|seam/iu.test(mark.name)
          ? view.fitMark(i, index)
          : 0
      if (correction && dy + correction) {
        moves.push({ move: [i + 1], dx: 0, dy: dy + correction })
        moved.add(i)
      } else if (!correction) move.push(i + 1)
    }
    moves.push({ move, dx: 0, dy })
    move.forEach((id) => moved.add(id - 1))
  }
  for (const i of trees) attach(i, ground, 1, 64, /高光|暗部|亮部|针叶|树影|纹|highlight/iu)
  for (const i of belly) attach(i, bodies, -1, 38, /腹|肚|belly/iu)
  for (const i of fins) attach(i, bodies, -1, 54, /高光|暗部|亮部|鳍纹|highlight/iu)
  let next = base
  if (moves.length) {
    const candidate = readFreeArt({ edits: moves }, base)
    if (candidate.layers.length === layers.length && localImprovement(view, observeArt(candidate)))
      next = candidate
  }

  // Lift a buried accessory only over clothing, or over an overlapping
  // finishing highlight. Never raise it over the face or an unrelated item.
  if (!accessories.length || /遮住|盖住|藏在|塞进|挡住|tucked|covered/iu.test(prompt)) return next
  const lift = new Map<number, number>()
  for (const i of accessories.slice(0, 16)) {
    const hidden = view.obscuredIds.includes(i + 1)
    for (let j = layers.length - 1; j > i; j--) {
      if (
        !(
          /高光|亮边|highlight/iu.test(layers[j].name) ||
          (hidden && /衣领|肩胸|衣服|外套|上衣|衣纹|coat|collar|shirt/iu.test(layers[j].name))
        )
      )
        continue
      if (accessories.includes(j) || !view.overlaps(j, i, hidden ? 0.02 : 0.22)) continue
      if (
        layers
          .slice(i + 1, j)
          .some(
            (l, k) => /眼白|眼睛|鼻子|脸|面部|face|eye\b/iu.test(l.name) && view.overlaps(i, i + k + 1, 0.01),
          )
      )
        continue
      lift.set(i, j)
      break
    }
  }
  if (!lift.size) return next
  const stack = next.layers.flatMap((p, i) =>
    lift.has(i) ? [] : [p, ...Array.from(lift, ([a, b]) => (b === i ? [next.layers[a]] : [])).flat()],
  )
  const candidate = readFreeArt({ ...next, layers: stack })
  const after = observeArt(candidate)
  if (!localImprovement(observeArt(next), after)) return next
  if ([...lift.keys()].some((i) => after.visible[stack.indexOf(next.layers[i])] <= view.visible[i]))
    return next
  return candidate
}
