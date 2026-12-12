import { SWIMLANE } from './swimlanes'
import type { DiagramNode } from './model'
import { fitDiamondLabel, verticalLabelRows, wrapLabel } from './text'
import { commonPolygon, isCommonShape } from './common-shapes'
import { listItems, tableLayout } from './common-content'
import { lineDash } from './stroke'
import { inkNodePoints, inkPath } from './freehand'
import { packageContentHeight, packageTabHeight, packageTabWidth, packageTabLabel } from './package-notation'
import { profileAttributeText, profileConstraintLabel } from './profile'
import { erKeyNames } from './er'
import { isDfdBubble, isParallelDfdStore } from './dfd'
import { ARCHITECTURE_LAYER_INSETS } from './containment'
import {
  DEPLOY_DEPTH,
  deploymentHeader,
  deploymentStereotype,
  isDeploymentKind,
  isDeploymentTarget,
} from './deployment'
export function compositePortLabel(n: DiagramNode, inward = false) {
  const border = n.port?.side ?? 'left'
  const side = inward ? { left: 'right', right: 'left', top: 'bottom', bottom: 'top' }[border] : border
  const width = 144
  const size = n.style.fontSize
  const left = side === 'left',
    right = side === 'right'
  const text = wrapLabel(n.label, width, size)
  const lines = text.length
  return {
    x: left ? -7 : right ? n.width + 7 : n.width / 2,
    y: side === 'bottom' ? n.height + 12 : -9 - (lines - 1) * size * 1.4,
    anchor: left ? 'end' : right ? 'start' : 'middle',
    width,
    textWidth: Math.max(
      ...text.map((line) =>
        Array.from(line).reduce((sum, char) => sum + (/^[\x00-\xff]$/.test(char) ? size * 0.58 : size), 0),
      ),
    ),
    lines,
  }
}
export type Part = {
  tag: 'rect' | 'ellipse' | 'circle' | 'path' | 'text'
  attrs: Record<string, string | number>
  text?: string
}
export function memberText(
  m: NonNullable<DiagramNode['classifier']>['attributes'][number],
  operation = false,
) {
  return `${m.visibility} ${m.name}${operation ? `(${m.parameters ?? ''})` : ''}${m.type ? `: ${m.type}` : ''}`
}
export function instanceTitle(n: DiagramNode) {
  return n.instance?.className ? `${n.label ? `${n.label} ` : ''}: ${n.instance.className}` : n.label || ':'
}

export function erColumnText(column: Omit<NonNullable<DiagramNode['erColumns']>[number], 'id'>) {
  const key = erKeyNames[column.key ?? 'none']
  return `${key ? key + '  ' : ''}${column.name}${column.dataType ? '  ' + column.dataType : ''}`
}

function erTableLines(node: DiagramNode) {
  return [node.label, node.erModule || '', ...(node.erColumns ?? []).map(erColumnText)]
    .map((text) => text ? wrapLabel(text, node.width - 24, node.style.fontSize).length : 0)
}

const architectureFont = 'SimSun, Songti SC, Noto Serif CJK SC, serif'
function architectureTitleWidth(node: DiagramNode) {
  return (node.kind === 'architectureLayer' ? ARCHITECTURE_LAYER_INSETS.left : node.width) - 26
}

function architectureText(node: DiagramNode) {
  const [title, ...detail] = node.label.split('\n')
  const width = architectureTitleWidth(node)
  const size = node.style.fontSize
  const description = detail.join('\n')
  const detailSize = Math.max(10, size - 3)
  const titleHeight = wrapLabel(title, width, size).length * size * 1.4
  const detailHeight = description ? wrapLabel(description, width, detailSize).length * detailSize * 1.4 : 0
  const gap = detailHeight ? 7 : 0
  return { title, description, width, detailSize, titleHeight, detailHeight, gap }
}
export function nodeParts(n: DiagramNode, containsItems = false, portInward = false): Part[] {
  if (n.vectorPath) {
    const path = n.vectorPath
    return [{
      tag: 'path',
      attrs: {
        d: path.d,
        transform: `scale(${n.width / path.width} ${n.height / path.height}) matrix(${path.transform.join(' ')})`,
        fill: n.style.fillVisible === false ? 'none' : n.style.fill,
        fillRule: path.fillRule,
        fillOpacity: path.fillOpacity,
        stroke: n.style.borderVisible === false ? 'none' : n.style.stroke,
        strokeWidth: n.style.strokeWidth ?? path.strokeWidth,
        strokeOpacity: path.strokeOpacity,
        strokeLinecap: path.lineCap,
        strokeLinejoin: path.lineJoin,
        strokeMiterlimit: path.miterLimit,
        opacity: n.style.opacity ?? 1,
      },
    }]
  }
  if (n.ink) {
    const width = n.ink.nib?.width ?? n.style.strokeWidth ?? 3
    const { d, filled } = inkPath(inkNodePoints(n), width, n.ink.brush,n.ink.nib?.kind)
    return [
      {
        tag: 'path',
        attrs: {
          d,
          fill: filled ? n.style.stroke : 'none',
          stroke: filled ? 'none' : n.style.stroke,
          strokeWidth: width,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          opacity: n.style.opacity ?? 1,
          class: 'aidraw-ink',
        },
      },
    ]
  }
  const { strokeWidth, opacity, textColor, bold, italic, borderPattern, borderVisible } = n.style
  return notationParts(n, containsItems, portInward).map((part) => {
    const attrs = part.attrs
    if (part.tag === 'text') {
      if (textColor) attrs.fill = textColor
      if (bold) attrs.fontWeight = 700
      if (italic) attrs.fontStyle = 'italic'
    } else if (attrs.stroke && attrs.stroke !== 'none') {
      if (borderVisible === false) attrs.stroke = 'none'
      if (strokeWidth !== undefined) attrs.strokeWidth = strokeWidth
      if (borderPattern !== undefined && (!attrs.strokeDasharray || n.kind === 'groupFrame'))
        attrs.strokeDasharray = lineDash(borderPattern) ?? 'none'
    }
    if (opacity !== undefined) attrs.opacity = opacity
    return part
  })
}

function notationParts(n: DiagramNode, containsItems: boolean, portInward: boolean): Part[] {
  const w = n.width,
    h = n.height,
    f = n.style.fontSize,
    stroke = n.style.stroke,
    fill = n.style.fillVisible === false ? 'none' : n.style.fill,
    base = { stroke, strokeWidth: 1.4, fill },
    parts: Part[] = []
  const rect = (
    x: number,
    y: number,
    width: number,
    height: number,
    extra: Record<string, string | number> = {},
  ) => parts.push({ tag: 'rect', attrs: { x, y, width, height, ...base, ...extra } })
  const path = (d: string, extra: Record<string, string | number> = {}) =>
    parts.push({ tag: 'path', attrs: { d, ...base, ...extra } })
  const txt = (
    value: string,
    x: number,
    y: number,
    width: number,
    extra: Record<string, string | number> = {},
    size = f,
  ) => {
    wrapLabel(value, Math.max(20, width), size).forEach((line, i) =>
      parts.push({
        tag: 'text',
        attrs: {
          x,
          y: y + i * size * 1.4,
          fill: stroke,
          fontSize: size,
          fontFamily: 'Microsoft YaHei, PingFang SC, sans-serif',
          textAnchor: 'start',
          dominantBaseline: 'central',
          ...extra,
        },
        text: line,
      }),
    )
  }
  const circle = (r: number, extra: Record<string, string | number> = {}) =>
    parts.push({
      tag: 'ellipse',
      attrs: { cx: w / 2, cy: h / 2, rx: w / 2 - r, ry: h / 2 - r, ...base, ...extra },
    })
  if (n.kind === 'functionRoot' || n.kind === 'functionModule') {
    rect(0, 0, w, h)
    const vertical = n.kind === 'functionModule' && !n.functionTextHorizontal
    const width = w - 16
    const lines = vertical ? verticalLabelRows(n.label) : wrapLabel(n.label, width, f)
    txt(lines.join('\n'), w / 2, h / 2 - (lines.length - 1) * f * 0.7, width, {
      textAnchor: 'middle',
      fontFamily: architectureFont,
    })
    return parts
  }
  if (n.kind === 'architectureLayer' || n.kind === 'architectureBox') {
    rect(0, 0, w, h)
    const { title, description, width, detailSize, titleHeight, detailHeight, gap } = architectureText(n)
    const top = (h - titleHeight - detailHeight - gap) / 2
    const x = n.kind === 'architectureLayer' ? ARCHITECTURE_LAYER_INSETS.left / 2 : w / 2
    const style = { textAnchor: 'middle', fontFamily: architectureFont }
    txt(title, x, top + f * 0.7, width, style)
    if (description) txt(description, x, top + titleHeight + gap + detailSize * 0.7, width, style, detailSize)
    return parts
  }
  if (n.kind === 'dfdExternal' || n.kind === 'dfdProcess' || n.kind === 'dfdStore') {
    const code = n.dfdNumber
    if (isDfdBubble(n)) {
      circle(0)
      const width = w * 0.78
      const lines = wrapLabel(n.label, width, f).length
      const step = f * 1.4
      const top = h / 2 - ((lines - 1 + Number(!!code)) * step) / 2
      if (code) txt(code, w / 2, top, width, { textAnchor: 'middle' })
      txt(n.label, w / 2, top + (code ? step : 0), width, { textAnchor: 'middle' })
    } else if (n.kind === 'dfdProcess') {
      rect(0, 0, w, h, { rx: 12 })
      const compact = n.dfdNotation === 'coursework'
      const header = code && !compact ? Math.min(h / 2, f + 14) : 0
      const lines = wrapLabel(n.label, w - 24, f).length
      const top = h / 2 - ((lines - 1 + Number(!!code)) * f * 1.4) / 2
      if (code) {
        if (header) path(`M0 ${header}H${w}`, { fill: 'none' })
        txt(code, w / 2, compact ? top : header / 2, w - 20, { textAnchor: 'middle' })
      }
      const y = compact && code ? top + f * 1.4 : (h + header) / 2 - (lines - 1) * f * 0.7
      txt(n.label, w / 2, y, w - 24, { textAnchor: 'middle' })
    } else if (isParallelDfdStore(n)) {
      rect(0, 0, w, h, { stroke: 'none' })
      path(`M0 0H${w}M0 ${h}H${w}`, { fill: 'none' })
      const label = code ? `${code}　${n.label}` : n.label
      const lines = wrapLabel(label, w - 20, f).length
      txt(label, w / 2, h / 2 - (lines - 1) * f * 0.7, w - 20, { textAnchor: 'middle' })
    } else if (n.kind === 'dfdStore') {
      rect(0, 0, w, h, { stroke: 'none' })
      path(`M${w} 0H0V${h}H${w}`, { fill: 'none' })
      const divider = code ? Math.min(w * 0.36, Math.max(42, code.length * f * 0.72 + 16)) : 0
      if (code) {
        path(`M${divider} 0V${h}`, { fill: 'none' })
        txt(code, divider / 2, h / 2, divider - 8, { textAnchor: 'middle' })
      }
      const lines = wrapLabel(n.label, w - divider - 18, f).length
      txt(n.label, (w + divider) / 2, h / 2 - (lines - 1) * f * 0.7, w - divider - 18, { textAnchor: 'middle' })
    } else {
      rect(0, 0, w, h)
      const lines = wrapLabel(n.label, w - 24, f).length
      const center = n.dfdBoundaryProcess ? h / 2 + f * 0.7 : h / 2
      if (n.dfdBoundaryProcess) txt('父图加工', w / 2, center - lines * f * 0.7 - f * 0.7, w - 24, { textAnchor: 'middle', fontSize: f - 2 })
      txt(n.label, w / 2, center - (lines - 1) * f * 0.7, w - 24, { textAnchor: 'middle' })
    }
    return parts
  }
  if (n.kind === 'erTable') {
    const [titleLines, moduleLines, ...columnLines] = erTableLines(n)
    const line = f * 1.4
    rect(0, 0, w, h)
    txt(n.label, w / 2, 14, w - 24, { textAnchor: 'middle', fontWeight: 700 })
    if (n.erModule) txt(n.erModule, w / 2, 14 + titleLines * line, w - 24, { textAnchor: 'middle' })
    let y = 14 + (titleLines + moduleLines) * line
    if (n.erColumns?.length) path(`M0 ${y - 3}H${w}`, { fill: 'none' })
    y += 11
    n.erColumns?.forEach((column, index) => {
      txt(erColumnText(column), 12, y, w - 24)
      y += columnLines[index] * line
    })
    return parts
  }
  if (n.kind === 'erEntity' || n.kind === 'erAttribute' || n.kind === 'erRelationship') {
    if (n.kind === 'erAttribute') circle(0)
    else if (n.kind === 'erRelationship') path(`M${w / 2} 0 L${w} ${h / 2} L${w / 2} ${h} L0 ${h / 2}Z`)
    else rect(0, 0, w, h)
    const label = n.kind === 'erAttribute' && n.erKey === 'fk' ? `FK  ${n.label}` : n.label
    const labelWidth = w * (n.kind === 'erRelationship' ? 0.55 : n.kind === 'erAttribute' ? 0.75 : 0.86)
    const lines = wrapLabel(label, labelWidth, f).length
    const y = h / 2 - (lines - 1) * f * 0.7
    txt(label, w / 2, y, labelWidth, {
      textAnchor: 'middle',
      ...(n.erKey === 'pk' || n.erKey === 'pk-fk' ? { textDecoration: 'underline' } : {}),
    })
    return parts
  }
  if (n.kind === 'text') {
    txt(n.label, 5, f / 2 + 4, w - 10)
    return parts
  }
  if (n.kind === 'textbox') {
    const [title, ...body] = n.label.split('\n')
    const size = f + 4
    const titleHeight = wrapLabel(title, Math.max(20, w - 24), size).length * size * 1.4
    rect(0, 0, w, h, { rx: 6 })
    txt(title, 12, 12 + size / 2, w - 24, { fontWeight: 600 }, size)
    if (body.length) txt(body.join('\n'), 12, 16 + titleHeight + f / 2, w - 24)
    return parts
  }
  if (n.kind === 'hyperlink') {
    const width = Math.max(20, w - 16)
    txt(n.label, 8, f / 2 + 6, width, { fill: '#235ca6', textDecoration: 'underline' })
    return parts
  }
  if (n.kind === 'stickyNote') {
    rect(0, 0, w, h, { rx: 4 })
    txt(n.label, 12, f / 2 + 10, w - 24)
    return parts
  }
  if (n.kind === 'bulletList') {
    let y = f / 2 + 8
    for (const value of listItems(n.label)) {
      txt('•', 8, y, 20)
      txt(value, 24, y, w - 34)
      y += wrapLabel(value, Math.max(20, w - 34), f).length * f * 1.4 + 2
    }
    return parts
  }
  if (n.kind === 'gridTable') {
    const layout = tableLayout(n)
    const extra = Math.max(0, h - layout.height) / layout.rows.length
    rect(0, 0, w, h)
    let y = 0
    layout.rows.forEach((row, index) => {
      if (index) path(`M0 ${y} H${w}`, { fill: 'none' })
      row.forEach((value, column) => {
        const x = column * layout.columnWidth
        if (!index && column) path(`M${x} 0 V${h}`, { fill: 'none' })
        if (value) txt(value, x + 8, y + f / 2 + 6, layout.columnWidth - 16, index ? {} : { fontWeight: 600 })
      })
      y += layout.heights[index] + extra
    })
    return parts
  }
  if (n.kind === 'titledFrame') {
    rect(0, 0, w, h, { fill: 'none' })
    path(`M0 ${Math.min(32, h / 2)} H${w}`, { fill: 'none' })
    txt(n.label, 12, 16, w - 24, { fontWeight: 600 })
    return parts
  }
  if (isCommonShape(n.kind)) {
    const polygon = commonPolygon(n.kind)
    if (n.kind === 'database') {
      path(
        `M0 ${h * 0.18} A${w / 2} ${h * 0.18} 0 0 1 ${w} ${h * 0.18} V${h * 0.82} A${w / 2} ${h * 0.18} 0 0 1 0 ${h * 0.82} Z`,
      )
      path(`M0 ${h * 0.18} A${w / 2} ${h * 0.18} 0 0 0 ${w} ${h * 0.18}`, { fill: 'none' })
    } else if (n.kind === 'documentStack') {
      const sheet = (x: number, y: number) => {
        const right = x + w * 0.86, fold = Math.min(16, h * 0.2), bottom = y + h * 0.82
        path(`M${x} ${y} H${right - fold} L${right} ${y + fold} V${bottom} H${x} Z`)
        path(`M${right - fold} ${y} V${y + fold} H${right}`, { fill: 'none' })
      }
      sheet(w * 0.14, 0)
      sheet(w * 0.07, h * 0.09)
      sheet(0, h * 0.18)
    } else if (n.kind === 'server') {
      rect(0, 0, w, h, { rx: 4 })
      for (const y of [0.095, 0.255]) {
        rect(w * 0.065, h * y, w * 0.87, h * 0.12, { rx: 2, fill: 'none' })
        path(`M${w * 0.69} ${h * (y + 0.06)} h${w * 0.14}`, { fill: 'none' })
        parts.push({
          tag: 'circle', attrs: { cx: w * 0.14, cy: h * (y + 0.06), r: 1.7, fill: stroke, stroke: 'none' },
        })
      }
    } else if (n.kind === 'browserWindow') {
      rect(0, 0, w, h, { rx: 8 })
      const top = h * 0.26
      path(`M0 ${top} H${w}`, { fill: 'none' })
      for (const x of [0.08, 0.13, 0.18]) parts.push({
        tag: 'circle', attrs: { cx: w * x, cy: top / 2, r: 2.2, fill: stroke, stroke: 'none' },
      })
      rect(w * 0.27, top * 0.26, w * 0.61, top * 0.48, { rx: 3, fill: 'none' })
    } else if (n.kind === 'queue') {
      rect(0, 0, w, h, { rx: 6 })
      path(`M0 ${h * 0.33} H${w} M${w / 3} 0 V${h * 0.33} M${w * 2 / 3} 0 V${h * 0.33}`, { fill: 'none' })
    } else if (n.kind === 'delay') {
      path(`M0 0 H${w * 0.69} A${w * 0.31} ${h / 2} 0 0 1 ${w * 0.69} ${h} H0 Z`)
    } else if (polygon) {
      path(polygon.map(([x, y], i) => `${i ? 'L' : 'M'}${x * w} ${y * h}`).join(' ') + ' Z')
      if (n.kind === 'umlNote') path(`M${w * 0.88} 0 V${h * 0.22} H${w}`, { fill: 'none' })
    } else if (n.kind === 'ellipse' || n.kind === 'circle' || n.kind === 'flowConnector') {
      circle(0)
    } else if (n.kind === 'flowDiamond') {
      path(`M${w / 2} 0 L${w} ${h / 2} L${w / 2} ${h} L0 ${h / 2} Z`)
    } else {
      rect(0, 0, w, h, {
        rx: ['terminator', 'flowStart', 'flowEnd'].includes(n.kind) ? Math.min(w, h) / 2 : n.kind === 'roundedRectangle' ? 12 : 0,
        ...(n.kind === 'groupFrame' ? { fill: 'none', strokeDasharray: '7 5' } : {}),
      })
      if (n.kind === 'subprocess') path(`M${w * 0.12} 0 V${h} M${w * 0.88} 0 V${h}`, { fill: 'none' })
    }
    const labelWidth =
      w * (n.kind === 'star' ? 0.39 : n.kind === 'triangle' || n.kind === 'blockArrow' ? 0.54 : n.kind === 'flowDiamond' ? 0.57 : 0.74)
    const labelX = n.kind === 'blockArrow' ? w * 0.35 : n.kind === 'documentStack' ? w * 0.43 : w / 2
    const lines = wrapLabel(n.label, labelWidth, f)
    const labelY =
      n.kind === 'callout' ? h * 0.39 :
      n.kind === 'groupFrame' ? 16 : h * (n.kind === 'triangle' ? 0.69 :
        n.kind === 'server' ? 0.71 : ['browserWindow', 'queue'].includes(n.kind) ? 0.66 :
          n.kind === 'documentStack' || n.kind === 'database' ? 0.57 : 0.5)
    txt(n.label, labelX, labelY - (lines.length - 1) * f * 0.7, labelWidth, { textAnchor: 'middle' })
    return parts
  }
  if (n.lanes) {
    rect(0, 0, w, h, { fill: 'none' })
    rect(0, 0, w, SWIMLANE.header, { fill: fill === '#ffffff' ? '#f7f6fc' : fill, stroke: 'none' })
    path(`M 0 ${SWIMLANE.header} H ${w}`, { fill: 'none' })
    let x = 0
    for (const [i, lane] of n.lanes.entries()) {
      if (i) path(`M ${x} 0 V ${h}`, { fill: 'none' })
      const lines = wrapLabel(lane.name, lane.width - 32, f)
      lines.forEach((line, j) =>
        parts.push({
          tag: 'text',
          attrs: {
            x: x + lane.width / 2,
            y: SWIMLANE.header / 2 + (j - (lines.length - 1) / 2) * f * 1.4,
            fill: stroke,
            fontSize: f,
            fontFamily: 'Microsoft YaHei, PingFang SC, sans-serif',
            textAnchor: 'middle',
            dominantBaseline: 'central',
            fontWeight: 600,
          },
          text: line,
        }),
      )
      x += lane.width
    }
    return parts
  }
  if (n.kind === 'package' || n.kind === 'profileFrame') {
    const tabW = packageTabWidth(w),
      tabH = packageTabHeight(n)
    path(`M0 0 H${tabW} V${tabH} H${w} V${h} H0 Z`)
    path(`M0 ${tabH} H${tabW}`, { fill: 'none' })
    const inTab = containsItems || n.kind === 'profileFrame'
    const label = packageTabLabel(n)
    const labelWidth = inTab ? tabW - 18 : w - 24
    const lines = wrapLabel(label, Math.max(20, labelWidth), f)
    const middle = inTab ? tabH / 2 : tabH + (h - tabH) / 2
    txt(label, inTab ? 9 : w / 2, middle - (lines.length - 1) * f * 0.7, labelWidth, {
      textAnchor: inTab ? 'start' : 'middle',
      fontWeight: 600,
    })
    return parts
  }
  if (n.stereotype || n.kind === 'profileMetaclass') {
    rect(0, 0, w, h)
    const labelWidth = Math.max(20, w - 20)
    const tag = n.stereotype ? '«stereotype»' : '«Metaclass»'
    const lineHeight = f * 1.4
    const tagSize = Math.max(1, f - 1)
    txt(tag, w / 2, f + 3, labelWidth, { textAnchor: 'middle' }, tagSize)
    const nameY = f + 7 + wrapLabel(tag, labelWidth, tagSize).length * tagSize * 1.4
    txt(n.label, w / 2, nameY, labelWidth, { textAnchor: 'middle', fontWeight: 600 })
    let y = nameY + (wrapLabel(n.label, labelWidth, f).length - 0.5) * lineHeight + 8
    for (const lines of [
      n.stereotype?.attributes.map(profileAttributeText) ?? [],
      n.stereotype?.constraints.map(({ text }) => profileConstraintLabel(text)) ?? [],
    ]) {
      if (!lines.length) continue
      path(`M 0 ${y} H ${w}`, { fill: 'none' })
      y += f + 5
      for (const line of lines) {
        txt(line, 10, y, labelWidth)
        y += wrapLabel(line, labelWidth, f).length * lineHeight + 5
      }
    }
    return parts
  }
  if (isDeploymentKind(n.kind)) {
    const d = DEPLOY_DEPTH
    const target = isDeploymentTarget(n.kind)
    if (target) {
      path(`M0 ${d} L${d} 0 H${w} V${h - d} L${w - d} ${h} H0 Z`)
      path(`M0 ${d} H${w - d} L${w} 0 M${w - d} ${d} V${h}`, { fill: 'none' })
    } else {
      rect(0, 0, w, h)
    }
    const labelWidth = Math.max(20, w - d - 24)
    const stereotype = deploymentStereotype(n.kind)
    const x = (w - (target ? d : 0)) / 2
    const start = target ? d + 11 : 12
    const size = f - 2
    if (stereotype) txt(stereotype, x, start + size / 2, labelWidth, { textAnchor: 'middle' }, size)
    const extra = stereotype ? wrapLabel(stereotype, labelWidth, size).length * size * 1.4 : 0
    txt(n.label, x, start + extra + f / 2, labelWidth, { textAnchor: 'middle', fontWeight: 600 })
    return parts
  }
  if (n.kind === 'compositeFrame') {
    rect(0, 0, w, h)
    txt('«component»', 14, 15, w - 28, { fontSize: f - 2 })
    txt(n.label, 14, 33, w - 28, { fontWeight: 600 })
    return parts
  }
  if (n.kind === 'compositePart') {
    rect(0, 0, w, h)
    const title = n.partType ? `${n.label ? n.label + ' ' : ''}: ${n.partType}` : n.label
    const lines = wrapLabel(title, w - 20, f).length
    txt(title, w / 2, h / 2 - (lines - 1) * f * 0.7, w - 20, { textAnchor: 'middle' })
    return parts
  }
  if (n.port) {
    rect(0, 0, w, h)
    const label = compositePortLabel(n, portInward)
    txt(n.label, label.x, label.y, label.width, { textAnchor: label.anchor })
    return parts
  }
  if (n.kind === 'component') {
    rect(0, 0, w, h)
    const x = w - 25
    rect(x, 9, 16, 18, { fill: 'none' })
    rect(x - 3, 12, 7, 4)
    rect(x - 3, 20, 7, 4)
    const labelWidth = w - 24
    const lines = wrapLabel(n.label, labelWidth, f)
    const firstY = 30 + (h - 30 - (lines.length - 1) * f * 1.4) / 2
    txt(n.label, w / 2, firstY, labelWidth, { textAnchor: 'middle' })
    return parts
  }
  if (n.instance) {
    rect(0, 0, w, h)
    const title = instanceTitle(n)
    const header = Math.max(36, wrapLabel(title, w - 20, f).length * f * 1.4 + 15)
    txt(title, w / 2, 20, w - 20, { textAnchor: 'middle', textDecoration: 'underline' })
    if (n.instance.slots.length) {
      path(`M 0 ${header} H ${w}`, { fill: 'none' })
      let y = header + 15
      for (const { name, value } of n.instance.slots) {
        const line = `${name} = ${value}`
        txt(line, 10, y, w - 20)
        y += wrapLabel(line, w - 20, f).length * f * 1.4 + 4
      }
    }
    return parts
  }
  if (n.kind === 'communicationParticipant' || n.kind === 'activityObject') {
    rect(0, 0, w, h)
    const lines = wrapLabel(n.label, w - 20, f)
    txt(n.label, w / 2, h / 2 - (lines.length - 1) * f * 0.7, w - 20, { textAnchor: 'middle' })
    return parts
  }
  if (n.classifier) {
    rect(0, 0, w, h)
    const titleLines = wrapLabel(n.label, w - 20, f).length
    const header = Math.max(40, titleLines * f * 1.4 + 16) + (n.kind === 'interface' ? 20 : 0)
    if (n.kind === 'interface')
      txt('«interface»', w / 2, 16, w - 20, { textAnchor: 'middle', fontSize: f - 1 })
    txt(n.label, w / 2, n.kind === 'interface' ? 38 : 22, w - 20, {
      textAnchor: 'middle',
      fontWeight: 600,
      ...(n.classifier.abstract ? { fontStyle: 'italic' } : {}),
    })
    if (n.classifier.attributes.length || n.classifier.operations.length)
      path(`M 0 ${header} H ${w}`, { fill: 'none' })
    let y = header + Math.max(17, f)
    for (const m of n.classifier.attributes) {
      const value = memberText(m)
      txt(value, 10, y, w - 20, { ...(m.static ? { textDecoration: 'underline' } : {}) })
      y += Math.max(1, wrapLabel(value, w - 20, f).length) * f * 1.4 + 5
    }
    if (n.classifier.attributes.length && n.classifier.operations.length) {
      y = Math.max(y, header + 34)
      path(`M 0 ${y} H ${w}`, { fill: 'none' })
      y += Math.max(18, f)
    }
    for (const m of n.classifier.operations) {
      const value = memberText(m, true)
      txt(value, 10, y, w - 20, {
        ...(m.static ? { textDecoration: 'underline' } : {}),
        ...(m.abstract ? { fontStyle: 'italic' } : {}),
      })
      y += Math.max(1, wrapLabel(value, w - 20, f).length) * f * 1.4 + 5
    }
    return parts
  }
  if (['initial', 'stateInitial'].includes(n.kind)) {
    circle(1, { fill: stroke })
    return parts
  }
  if (['activityFinal', 'stateFinal'].includes(n.kind)) {
    circle(1)
    circle(Math.min(w, h) * 0.22, { fill: stroke })
    return parts
  }
  if (n.kind === 'flowFinal') {
    circle(1)
    path(
      `M ${w * 0.25} ${h * 0.25} L ${w * 0.75} ${h * 0.75} M ${w * 0.75} ${h * 0.25} L ${w * 0.25} ${h * 0.75}`,
      { fill: 'none' },
    )
    return parts
  }
  if (['decision', 'merge', 'choice'].includes(n.kind)) {
    path(`M ${w / 2} 0 L ${w} ${h / 2} L ${w / 2} ${h} L 0 ${h / 2} Z`)
    if (n.label) {
      const { lines, fontSize, lineHeight } = fitDiamondLabel(n)
      if (lines.length)
        txt(lines.join('\n'), w / 2, h / 2 - (lines.length - 1) * lineHeight / 2, w, { textAnchor: 'middle' }, fontSize)
    }
    return parts
  }
  if (['fork', 'join'].includes(n.kind)) {
    rect(0, 0, w, h, { fill: stroke, rx: 2 })
    return parts
  }
  if (n.kind === 'lifeline') {
    path(`M ${w / 2} 50 V ${h}`, { fill: 'none', strokeDasharray: '6 5' })
    rect(0, 0, w, 50)
    txt(n.label, w / 2, 25, w - 16, { textAnchor: 'middle' })
    for (const a of n.activations ?? []) rect(w / 2 - 7, a.start, 14, a.end - a.start, { fill: '#ffffff' })
    return parts
  }
  if (n.fragment) {
    rect(0, 0, w, h, { fill: 'none' })
    path('M 0 30 H 62 L 76 16 V 0', { fill: 'none' })
    txt(n.fragment.operator, 10, 16, 50, { fontWeight: 600 })
    txt(`[${n.fragment.guard}]`, 88, 19, w - 100)
    if (['alt', 'par'].includes(n.fragment.operator)) {
      path(`M 0 ${n.fragment.divider} H ${w}`, { fill: 'none', strokeDasharray: '6 4' })
      txt(`[${n.fragment.elseGuard}]`, 10, n.fragment.divider + 20, w - 20)
    }
    return parts
  }
  rect(0, 0, w, h, { rx: n.kind === 'state' ? 12 : 16 })
  if (n.behavior && Object.values(n.behavior).some(Boolean)) {
    txt(n.label, w / 2, 23, w - 20, { textAnchor: 'middle', fontWeight: 600 })
    const header = Math.max(44, wrapLabel(n.label, w - 20, f).length * f * 1.4 + 16)
    path(`M 0 ${header} H ${w}`, { fill: 'none' })
    let y = header + 18
    for (const k of ['entry', 'do', 'exit'] as const) {
      if (n.behavior[k]) {
        const value = `${k} / ${n.behavior[k]}`
        txt(value, 10, y, w - 20)
        y += wrapLabel(value, w - 20, f).length * f * 1.4 + 5
      }
    }
  } else {
    const lines = wrapLabel(n.label, w - 24, f)
    txt(n.label, w / 2, h / 2 - (lines.length - 1) * f * 0.7, w - 24, { textAnchor: 'middle' })
  }
  return parts
}
export function contentSize(n: DiagramNode) {
  if (n.kind === 'gridTable') {
    const { width, height } = tableLayout(n)
    return { width, height }
  }
  if (n.kind === 'bulletList') {
    const items = listItems(n.label)
    const lines = items.reduce((sum, item) => sum + wrapLabel(item, Math.max(20, n.width - 34), n.style.fontSize).length, 0)
    return { width: n.width, height: Math.ceil(lines * n.style.fontSize * 1.4 + items.length * 2 + 14) }
  }
  if (n.kind === 'hyperlink' || n.kind === 'stickyNote' || n.kind === 'callout') {
    const width = Math.max(20, n.width - (n.kind === 'hyperlink' ? 16 : 24))
    const lines = wrapLabel(n.label, width, n.style.fontSize).length
    const height = lines * n.style.fontSize * 1.4 + 16
    return { width: n.width, height: Math.ceil(n.kind === 'callout' ? height / 0.78 : height) }
  }
  if (n.kind === 'architectureLayer' || n.kind === 'architectureBox') {
    const { titleHeight, detailHeight, gap } = architectureText(n)
    return { width: n.width, height: Math.ceil(titleHeight + detailHeight + gap + 26) }
  }
  if (n.kind === 'erTable')
    return { width: n.width, height: Math.ceil(Math.max(58, 36 + erTableLines(n).reduce((a, b) => a + b, 0) * n.style.fontSize * 1.4)) }
  if (n.kind === 'compositePart' || n.kind === 'compositeFrame') {
    const text = n.partType ? `${n.label} : ${n.partType}` : n.label
    const lines = wrapLabel(text, n.width - (n.kind === 'compositeFrame' ? 28 : 20), n.style.fontSize).length
    return {
      width: n.width,
      height: Math.ceil(lines * n.style.fontSize * 1.4 + (n.kind === 'compositeFrame' ? 36 : 20)),
    }
  }
  if (n.kind === 'package') return { width: n.width, height: packageContentHeight(n) }
  if (n.kind === 'profileFrame') return { width: n.width, height: packageTabHeight(n) + 34 }
  if (isDeploymentKind(n.kind)) return { width: n.width, height: deploymentHeader(n) }
  if (n.kind === 'component')
    return {
      width: n.width,
      height: Math.max(
        56,
        Math.ceil(
          42 +
            wrapLabel(n.label, Math.max(20, n.width - 24), n.style.fontSize).length * n.style.fontSize * 1.4,
        ),
      ),
    }
  const proposed = { ...n, height: 12000 },
    parts = nodeParts(proposed),
    bottom = Math.max(
      70,
      ...parts.filter((p) => p.tag === 'text').map((p) => Number(p.attrs.y) + n.style.fontSize + 10),
    )
  if (n.instance || n.stereotype || n.kind === 'profileMetaclass')
    return { width: n.width, height: Math.ceil(bottom) }
  if (n.classifier || (n.behavior && Object.values(n.behavior).some(Boolean))) {
    const separator = n.classifier
      ? Math.max(
          0,
          ...parts
            .filter((p) => p.tag === 'path')
            .map((p) => Number(/^M 0 ([\d.]+) H/.exec(String(p.attrs.d))?.[1] ?? 0)),
        ) + 32
      : 0
    return { width: Math.max(140, n.width), height: Math.ceil(Math.max(bottom, separator)) }
  }
  return { width: n.width, height: n.height }
}
export const xmlEscape = (s: string) =>
  s.replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]!)
export function partsSvg(parts: Part[]) {
  return parts
    .map(
      (p) =>
        `<${p.tag} ${Object.entries(p.attrs)
          .map(([k, v]) => `${k.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())}="${xmlEscape(String(v))}"`)
          .join(' ')}>${p.text === undefined ? '' : xmlEscape(p.text)}</${p.tag}>`,
    )
    .join('')
}
