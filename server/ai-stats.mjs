import { resolve } from 'node:path'
import { readAiMetrics, summarizeAiMetrics } from './ai-telemetry.ts'

const directory = resolve(process.argv[2] ?? 'work/ai-diagnostics')
const rows = await readAiMetrics(directory)
console.log(JSON.stringify(summarizeAiMetrics(rows), null, 2))
