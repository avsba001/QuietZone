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
      entry: process.env.QUIETZONE_BUILD_TREE ? 'frontend/tree.ts' : 'frontend/main.ts',
      formats: ['es'],
      fileName: () => process.env.QUIETZONE_BUILD_TREE ? 'tree-ui.mjs' : 'room-ui.mjs',
      cssFileName: process.env.QUIETZONE_BUILD_TREE ? 'tree-ui' : 'room-ui'
    }
  }
})
