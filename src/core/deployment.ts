import type { DiagramNode, NodeKind } from './model'
import { wrapLabel } from './text'

export const deploymentKinds = ['deploymentNode', 'device', 'executionEnvironment', 'artifact'] as const
export const isDeploymentTarget = (kind: NodeKind) =>
  kind === 'deploymentNode' || kind === 'device' || kind === 'executionEnvironment'
export const isDeploymentKind = (kind: NodeKind) => isDeploymentTarget(kind) || kind === 'artifact'
export const canDeployInside = (child: NodeKind, parent: NodeKind) =>
  isDeploymentTarget(parent) &&
  (child === 'artifact' ||
    child === 'executionEnvironment' ||
    (child === 'deploymentNode' && parent !== 'executionEnvironment'))

export const DEPLOY_DEPTH = 12
export const DEPLOY_INSET = 18
export const deploymentStereotype = (kind: NodeKind) =>
  kind === 'device'
    ? '«device»'
    : kind === 'executionEnvironment'
      ? '«executionEnvironment»'
      : kind === 'artifact'
        ? '«artifact»'
        : ''
export const deploymentHeader = (node: Pick<DiagramNode, 'kind' | 'label' | 'width' | 'style'>) => {
  const font = node.style.fontSize
  const nameLines = wrapLabel(node.label, Math.max(20, node.width - DEPLOY_DEPTH - 24), font).length
  const stereotype = deploymentStereotype(node.kind)
  const stereotypeLines = stereotype
    ? wrapLabel(stereotype, Math.max(20, node.width - DEPLOY_DEPTH - 24), font - 2).length
    : 0
  return Math.ceil(
    (node.kind === 'artifact' ? 12 : DEPLOY_DEPTH + 11) +
      nameLines * font * 1.4 +
      stereotypeLines * (font - 2) * 1.4 +
      12,
  )
}
