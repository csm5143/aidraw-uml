import { defineConfig } from 'vitest/config'
import { loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { diagramAiApi } from './server/diagram-ai'

export default defineConfig(({ mode }) => ({
  plugins: [react(), diagramAiApi(loadEnv(mode, '.', 'AIDRAW_AI_'))],
  server: {
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.*.local'] },
    watch: { ignored: ['**/work', '**/work/**'] },
  },
  optimizeDeps: { entries: ['index.html', 'tests/**/*.html'] },
  build: {
    rollupOptions: {
      output: {
        manualChunks: { canvas: ['@antv/x6'], react: ['react', 'react-dom'], validation: ['zod'] },
      },
    },
  },
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
}))
