export const strokePatterns = ['solid', 'dashed', 'longDash', 'dashDot', 'dotted', 'wideDots'] as const
export type StrokePattern = (typeof strokePatterns)[number]

const dashes: Partial<Record<StrokePattern, string>> = {
  dashed: '6 4',
  longDash: '12 7',
  dashDot: '9 4 1 4',
  dotted: '1 4',
  wideDots: '1 8',
}

export function lineDash(pattern: StrokePattern = 'solid') {
  return dashes[pattern]
}

export const lineEndpoints = [
  'none',
  'open',
  'solid',
  'hollowTriangle',
  'diamond',
  'filledDiamond',
  'circle',
  'filledCircle',
  'square',
  'bar',
] as const
export type LineEndpoint = (typeof lineEndpoints)[number]

// The tip is at x=0. SVG end markers mirror this path; X6 mirrors its own end markers.
export const endpointShapes: Record<
  Exclude<LineEndpoint, 'none'>,
  {
    path: string
    fill: 'none' | 'stroke' | 'background'
  }
> = {
  open: { path: 'M8 -4 L0 0 L8 4', fill: 'none' },
  solid: { path: 'M0 0 L8 -4 V4 Z', fill: 'stroke' },
  hollowTriangle: { path: 'M0 0 L10 -5 V5 Z', fill: 'background' },
  diamond: { path: 'M0 0 L5 -4 L10 0 L5 4 Z', fill: 'background' },
  filledDiamond: { path: 'M0 0 L5 -4 L10 0 L5 4 Z', fill: 'stroke' },
  circle: { path: 'M0 0 A3.5 3.5 0 1 0 7 0 A3.5 3.5 0 1 0 0 0 Z', fill: 'background' },
  filledCircle: { path: 'M0 0 A3.5 3.5 0 1 0 7 0 A3.5 3.5 0 1 0 0 0 Z', fill: 'stroke' },
  square: { path: 'M0 -3.5 H7 V3.5 H0 Z', fill: 'background' },
  bar: { path: 'M1 -4 V4', fill: 'none' },
}
