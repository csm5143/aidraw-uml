import type { Diagram, DiagramNode, DiagramType, NodeKind, Point } from './model'
import { absolutePosition } from './positions'
import { isGroupingFrame, isSchematicShape } from './common-shapes'
import {
  canDeployInside,
  DEPLOY_DEPTH,
  DEPLOY_INSET,
  deploymentHeader,
  isDeploymentKind,
  isDeploymentTarget,
} from './deployment'
import { PACKAGE_INSET, packageTabHeight } from './package-notation'
import { isCompositeOwner, placeCompositePort } from './composite'

const isComponentMember = (kind: NodeKind) => kind === 'component' || kind === 'interface'
export const ARCHITECTURE_LAYER_INSETS = { left: 168, right: 20, top: 18, bottom: 18 }
export const containmentLabel = (kind: NodeKind) =>
  kind === 'architectureBox'
    ? '所属架构层'
    : kind === 'compositePort'
    ? '所属边框'
    : kind === 'compositePart'
      ? '所属外框'
      : kind === 'profileStereotype'
        ? '所属轮廓包'
        : kind === 'package'
          ? '所属包'
          : isComponentMember(kind)
            ? '所属分组'
            : '部署归属'
export const isNestedKind = (kind: NodeKind, type?: DiagramType) =>
  (type === 'schematic' && isSchematicShape(kind)) ||
  kind === 'compositePart' ||
  kind === 'compositePort' ||
  kind === 'package' ||
  kind === 'profileStereotype' ||
  kind === 'architectureBox' ||
  isDeploymentKind(kind) ||
  isComponentMember(kind)
export const isNestedContainer = (kind: NodeKind) =>
  isCompositeOwner(kind) ||
  kind === 'package' ||
  kind === 'profileFrame' ||
  isGroupingFrame(kind) ||
  kind === 'architectureLayer' ||
  isDeploymentTarget(kind)
export const canContain = (child: NodeKind, parent: NodeKind, type?: DiagramType) =>
  (child === 'compositePart' && parent === 'compositeFrame') ||
  (child === 'compositePort' && isCompositeOwner(parent)) ||
  (child === 'package' && parent === 'package') ||
  (child === 'profileStereotype' && parent === 'profileFrame') ||
  (isGroupingFrame(parent) && (isComponentMember(child) || (type === 'schematic' && isSchematicShape(child)))) ||
  (child === 'architectureBox' && parent === 'architectureLayer') ||
  canDeployInside(child, parent)

export const containerInsets = (parent: DiagramNode) => {
  if (parent.kind === 'architectureLayer') return ARCHITECTURE_LAYER_INSETS
  if (parent.kind === 'compositeFrame') return { left: 52, right: 52, top: 60, bottom: 48 }
  if (parent.kind === 'compositePart') return { left: 0, right: 0, top: 0, bottom: 0 }
  if (isGroupingFrame(parent.kind)) return { left: 20, right: 20, top: 40, bottom: 20 }
  if (parent.kind === 'package' || parent.kind === 'profileFrame')
    return {
      left: PACKAGE_INSET,
      right: PACKAGE_INSET,
      top: packageTabHeight(parent) + PACKAGE_INSET,
      bottom: PACKAGE_INSET,
    }
  return {
    left: DEPLOY_INSET,
    right: DEPLOY_DEPTH + DEPLOY_INSET,
    top: deploymentHeader(parent),
    bottom: DEPLOY_INSET,
  }
}
export function fitsContainer(node: DiagramNode, parent: DiagramNode, point: Point = node) {
  if (node.kind === 'compositePort') return isCompositeOwner(parent.kind)
  const pad = containerInsets(parent)
  return (
    point.x >= pad.left - 0.001 &&
    point.y >= pad.top - 0.001 &&
    point.x + node.width <= parent.width - pad.right + 0.001 &&
    point.y + node.height <= parent.height - pad.bottom + 0.001
  )
}

export function assertStereotypeGrowthFits(doc: Diagram, node: DiagramNode, height: number) {
  if (node.kind !== 'profileStereotype' || !node.parentId) return
  const parent = doc.nodes.find((entry) => entry.id === node.parentId)
  if (!parent || !fitsContainer({ ...node, height }, parent))
    throw Error('轮廓包内高度不足，请先扩大轮廓包。')
  if (
    doc.nodes.some(
      (sibling) =>
        sibling.parentId === node.parentId &&
        sibling.id !== node.id &&
        node.x < sibling.x + sibling.width &&
        node.x + node.width > sibling.x &&
        sibling.y < node.y + height &&
        sibling.y + sibling.height > node.y + node.height,
    )
  )
    throw Error('构造型下方空间不足，请先移开相邻的构造型。')
}

export function hasAncestor(doc: Diagram, ancestor: string, child: DiagramNode) {
  const seen = new Set<string>()
  for (
    let parent = child.parentId;
    parent && !seen.has(parent);
    parent = doc.nodes.find((n) => n.id === parent)?.parentId
  ) {
    if (parent === ancestor) return true
    seen.add(parent)
  }
  return false
}
export const canAssignContainer = (doc: Diagram, node: DiagramNode, parent: DiagramNode) =>
  node.id !== parent.id && canContain(node.kind, parent.kind, doc.diagramType) && !hasAncestor(doc, node.id, parent)

export function dropNestedNode(doc: Diagram, node: DiagramNode, preferred?: string) {
  if (!isNestedKind(node.kind, doc.diagramType) || node.locked) return
  const point = absolutePosition(node, doc.nodes)
  if (node.kind === 'compositePort') return placeCompositePort(doc, node, point, preferred)
  const candidates = doc.nodes.flatMap((parent) => {
    if (!canAssignContainer(doc, node, parent)) return []
    const p = absolutePosition(parent, doc.nodes)
    const relative = { x: point.x - p.x, y: point.y - p.y }
    return fitsContainer(node, parent, relative) ? [{ parent, relative }] : []
  })
  const smallest = candidates.sort(
    (a, b) => a.parent.width * a.parent.height - b.parent.width * b.parent.height,
  )[0]
  if (node.kind === 'compositePart') {
    const frames = doc.nodes.filter((parent) => parent.kind === 'compositeFrame')
    const parent =
      smallest?.parent.id ?? node.parentId ?? preferred ?? (frames.length === 1 ? frames[0].id : undefined)
    if (!parent) throw Error('请先添加外框，再把部件放到框内。')
    delete node.parentId
    Object.assign(node, point)
    assignContainer(doc, node.id, parent)
    return
  }
  if (node.kind === 'profileStereotype' && (smallest || preferred) && !node.parentId) {
    assignContainer(doc, node.id, smallest?.parent.id ?? preferred)
    return
  }
  if (smallest) {
    node.parentId = smallest.parent.id
    Object.assign(node, smallest.relative)
  } else {
    delete node.parentId
    Object.assign(node, point)
  }
}

export function assignContainer(doc: Diagram, id: string, parentId?: string) {
  const node = doc.nodes.find((n) => n.id === id)
  if (!node || !isNestedKind(node.kind, doc.diagramType)) throw Error('请选择可分组的图元。')
  if (node.parentId === parentId) return
  if (node.locked) throw Error('请先解除图形的位置锁定。')
  const point = absolutePosition(node, doc.nodes)
  if (!parentId) {
    if (node.parentId && node.kind === 'package') {
      const roots = doc.nodes.filter((n) => n.kind === 'package' && !n.parentId && n.id !== node.id)
      const clear = (x: number) =>
        roots.every(
          (n) =>
            x >= n.x + n.width + 24 ||
            x + node.width + 24 <= n.x ||
            point.y >= n.y + n.height + 24 ||
            point.y + node.height + 24 <= n.y,
        )
      const x = roots
        .map((n) => n.x + n.width + 32)
        .sort((a, b) => a - b)
        .find((x) => x >= point.x && clear(x))
      if (x !== undefined && x + node.width <= 100000) point.x = x
      else throw Error('外层画布空间不足，请手动拖出这个包。')
    }
    delete node.parentId
    Object.assign(node, point)
    return
  }
  const parent = doc.nodes.find((n) => n.id === parentId)
  if (!parent || !canAssignContainer(doc, node, parent)) throw Error('此图形不能放入所选容器。')
  if (node.kind === 'compositePort') {
    node.parentId = parent.id
    placeCompositePort(doc, node, point, parent.id)
    return
  }
  const origin = absolutePosition(parent, doc.nodes)
  const occupied = doc.nodes.filter((n) => n.id !== id && n.parentId === parentId && !n.port)
  const clear = (p: Point) =>
    fitsContainer(node, parent, p) &&
    occupied.every(
      (n) =>
        p.x >= n.x + n.width + 12 ||
        p.x + node.width + 12 <= n.x ||
        p.y >= n.y + n.height + 12 ||
        p.y + node.height + 12 <= n.y,
    )
  let next = { x: point.x - origin.x, y: point.y - origin.y }
  if (!clear(next)) {
    const pad = containerInsets(parent)
    const xs = [pad.left, ...occupied.map((n) => n.x + n.width + 16)].sort((a, b) => a - b)
    const ys = [pad.top, ...occupied.map((n) => n.y + n.height + 16)].sort((a, b) => a - b)
    const slot = ys.flatMap((y) => xs.map((x) => ({ x, y }))).find(clear)
    if (!slot)
      throw Error(
        parent.kind === 'package'
          ? '包内空间不足，请先放大父包。'
          : isGroupingFrame(parent.kind)
            ? '分组内空间不足，请先放大分组框。'
            : parent.kind === 'compositeFrame'
              ? '外框空间不足，请先放大外框。'
              : parent.kind === 'profileFrame'
                ? '轮廓包内空间不足，请先放大轮廓包。'
                : '部署节点内空间不足，请先放大目标节点。',
      )
    next = slot
  }
  node.parentId = parent.id
  Object.assign(node, next)
}
