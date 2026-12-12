import { z } from 'zod'
import { vectorEffects } from './vector-effects'

export const SVG_PATH_LIMIT = 120_000
export const SVG_NUMBER = /[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/gi
const pathCharacters = /^[Mm][MmLlHhVvCcSsQqTtAaZz0-9Ee+.,\s-]*$/

export const svgPathData = z
  .string()
  .min(1)
  .max(SVG_PATH_LIMIT)
  .regex(pathCharacters)
  .refine((value) => [...value.matchAll(SVG_NUMBER)].every(([n]) => Math.abs(Number(n)) <= 100_000))

const unit = z.number().min(0).max(1)
const size = z.number().min(1).max(12_000)

export const vectorPathSchema = z
  .object({
    d: svgPathData,
    effects: vectorEffects.optional(),
    transform: z.tuple([
      z.number().min(-1000).max(1000),
      z.number().min(-1000).max(1000),
      z.number().min(-1000).max(1000),
      z.number().min(-1000).max(1000),
      z.number().min(-100_000).max(100_000),
      z.number().min(-100_000).max(100_000),
    ]),
    width: size,
    height: size,
    fillRule: z.enum(['nonzero', 'evenodd']).default('nonzero'),
    fillOpacity: unit.default(1),
    strokeOpacity: unit.default(1),
    strokeWidth: z.number().min(0).max(256).default(1),
    lineCap: z.enum(['butt', 'round', 'square']).default('butt'),
    lineJoin: z.enum(['miter', 'round', 'bevel']).default('miter'),
    miterLimit: z.number().min(1).max(32).default(4),
  })
  .strict()
