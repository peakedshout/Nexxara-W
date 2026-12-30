import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8080',
        changeOrigin: false,
      },
      '/_bff': {
        target: 'http://127.0.0.1:8080',
        changeOrigin: false,
      },
      '/metrics': {
        target: 'http://127.0.0.1:8080',
        changeOrigin: false,
      },
    },
  },
  build: {
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined
          if (
            id.includes('/node_modules/react/') ||
            id.includes('/node_modules/react-dom/') ||
            id.includes('/node_modules/scheduler/') ||
            id.includes('/node_modules/react-router/')
          ) {
            return 'react-vendor'
          }
          if (id.includes('/node_modules/@xyflow/')) {
            return 'flow-vendor'
          }
          if (id.includes('/node_modules/codemirror/') || id.includes('/node_modules/@codemirror/') || id.includes('/node_modules/@lezer/')) {
            return 'codemirror-vendor'
          }
          if (id.includes('/node_modules/uplot/')) {
            return 'charts-vendor'
          }
          if (id.includes('/node_modules/yaml/')) {
            return 'yaml-vendor'
          }
          if (
            id.includes('/node_modules/@tanstack/') ||
            id.includes('/node_modules/zustand/') ||
            id.includes('/node_modules/cmdk/')
          ) {
            return 'state-vendor'
          }
          return undefined
        },
      },
    },
  },
})
