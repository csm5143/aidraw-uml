import { compileVectorSvg } from '../persistence/vector-import'
import { avatarArt } from './avatar-art'
import type { AvatarSpec } from './avatar-spec'
import type { Candidate } from './compile'

export function compileAvatar(spec: AvatarSpec, previewId?: string): Candidate {
  const { svg, labels } = avatarArt(spec)
  const document = compileVectorSvg(svg, spec.title)
  if (document.nodes.length !== labels.length) throw Error('头像有图层未能转换，请重试。')
  if (previewId) document.id = previewId
  document.nodes.forEach((node, index) => {
    node.label = labels[index]
  })
  return { document, warnings: [] }
}
