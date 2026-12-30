import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { build, normalizePath, type Plugin } from 'vite'

const entry = fileURLToPath(new URL('../src/browser-compatibility.ts', import.meta.url))
const watchedFiles = [
  entry,
  fileURLToPath(new URL('../src/i18n/browser-compatibility/messages.json', import.meta.url)),
].map(normalizePath)

async function browserCompatibilityScript(mode: string, dev: boolean, chromiumMajor: number) {
  const result = await build({
    configFile: false,
    mode,
    publicDir: false,
    logLevel: 'silent',
    define: {
      'import.meta.env.DEV': JSON.stringify(dev),
      __MIN_CHROMIUM_MAJOR__: JSON.stringify(chromiumMajor),
    },
    build: {
      write: false,
      target: 'es2015',
      modulePreload: false,
      rolldownOptions: {
        input: entry,
        output: { format: 'iife' },
      },
    },
  })
  if (Array.isArray(result) || !('output' in result))
    throw new Error('Expected a single browser compatibility bundle')
  const script = result.output.find((item) => item.type === 'chunk' && item.isEntry)
  if (!script || script.type !== 'chunk') throw new Error('Missing browser compatibility entry')
  return script.code
}

export function browserCompatibility(minimumWebview2Version: string): Plugin {
  const chromiumMajor = Number(minimumWebview2Version.split('.')[0])
  let mode: string
  let dev: boolean
  let base: string
  let assetsDir: string
  let scriptPath = '@browser-compatibility.js'
  let script: Promise<string> | undefined
  const getScript = () => (script ??= browserCompatibilityScript(mode, dev, chromiumMajor))
  return {
    name: 'browser-compatibility',
    configResolved(config) {
      mode = config.mode
      dev = config.command === 'serve'
      base = config.base
      assetsDir = config.build.assetsDir
    },
    async buildStart() {
      if (dev) return
      const source = await getScript()
      const hash = createHash('sha256').update(source).digest('hex').slice(0, 8)
      scriptPath = `${assetsDir}/browser-compatibility-${hash}.js`
      this.emitFile({ type: 'asset', fileName: scriptPath, source })
    },
    configureServer(server) {
      server.watcher.add(watchedFiles)
      server.middlewares.use(base + scriptPath, (request, response, next) => {
        if (request.method !== 'GET') {
          response.writeHead(405).end()
          return
        }
        void getScript()
          .then((source) => {
            response
              .writeHead(200, {
                'Content-Type': 'text/javascript; charset=utf-8',
                'Cache-Control': 'no-cache',
              })
              .end(source)
          })
          .catch(next)
      })
    },
    handleHotUpdate({ file, server }) {
      if (!watchedFiles.includes(normalizePath(file))) return
      script = undefined
      server.ws.send({ type: 'full-reload' })
      return []
    },
    transformIndexHtml: {
      order: 'post',
      handler() {
        return [
          {
            tag: 'script',
            attrs: { src: base + scriptPath, defer: true },
            injectTo: 'head-prepend',
          },
        ]
      },
    },
  }
}
