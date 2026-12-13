import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  base: '/lab/',
  build: {
    outDir: 'lab',
    emptyOutDir: false,
    lib: {
      entry: 'frontend/tree.ts',
      formats: ['es'],
      fileName: () => 'tree-ui.mjs',
      cssFileName: 'tree-ui'
    }
  }
})
