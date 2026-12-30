import setup from './src-tauri/tauri.conf.json' with { type: 'json' }
import { uiVersion } from './scripts/desktop/ui-version.ts'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { Features } from 'lightningcss'
import { browserCompatibility } from './build/browser-compatibility.ts'

export default defineConfig({
  publicDir: false,
  define: {
    __UI_VERSION__: JSON.stringify(process.env.UI_VERSION ?? uiVersion()),
    __SETUP_VERSION__: JSON.stringify(setup.version),
  },
  plugins: [
    react(),
    tailwindcss(),
    browserCompatibility(setup.bundle.windows.minimumWebview2Version),
  ],
  css: { lightningcss: { exclude: Features.LightDark } },
  server: {
    host: '127.0.0.1',
    port: 14231,
    strictPort: true,
    watch: {
      ignored: ['**/target/**', '**/artifacts/**', '**/local-assets/**', '**/.tools/**'],
    },
  },
  preview: { host: '127.0.0.1', port: 14232, strictPort: true },
})
