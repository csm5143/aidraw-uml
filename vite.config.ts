import { defineConfig } from 'vitest/config'
import { loadEnv, type Plugin } from 'vite'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, posix } from 'node:path'
import react from '@vitejs/plugin-react'
import { diagramAiApi } from './server/diagram-ai'

function vectorTracerWasm(): Plugin {
  let assetsDir: string
  return {
    name: 'aidraw-vector-tracer-wasm',
    apply: 'build',
    configResolved(config) {
      assetsDir = config.build.assetsDir
    },
    async generateBundle() {
      const entry = createRequire(import.meta.url).resolve('vtracer-browser')
      const binary = 'vtracer_bg.wasm'
      // The published worker resolves the binary beside its own URL at runtime.
      this.emitFile({
        type: 'asset',
        fileName: posix.join(assetsDir, binary),
        source: await readFile(join(dirname(entry), binary)),
      })
    },
  }
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), diagramAiApi(loadEnv(mode, '.', 'AIDRAW_AI_')), vectorTracerWasm()],
  server: {
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.*.local'] },
    watch: { ignored: ['**/work', '**/work/**'] },
  },
  optimizeDeps: { entries: ['index.html', 'tests/**/*.html'], exclude: ['vtracer-browser'] },
  build: {
    rollupOptions: {
      output: {
        manualChunks: { canvas: ['@antv/x6'], react: ['react', 'react-dom'], validation: ['zod'] },
      },
    },
  },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
}))
