import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }

export default defineConfig({
  plugins: [react()],
  define: {
    'import.meta.env.VITE_APP_VERSION': JSON.stringify(pkg.version),
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: '127.0.0.1',
    watch: {
      ignored: [
        '**/.cargo/**',
        '**/.rustup/**',
        '**/.pnpm-store/**',
        '**/src-tauri/target/**',
        '**/demo/**',
      ],
    },
  },
  envPrefix: ['VITE_', 'TAURI_'],
})
