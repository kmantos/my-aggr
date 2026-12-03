import vue from '@vitejs/plugin-vue2'
import gitprocess from 'child_process'
import path from 'path'
import { defineConfig, loadEnv } from 'vite'
import monacoEditorPlugin from 'vite-plugin-monaco-editor'
import svgLoader from 'vite-svg-loader'
import coinIcons from './vite.coin-icons'

let date

if (typeof gitprocess === 'function') {
  date = new Date(
    gitprocess
      .execSync('git log -1 --date=format:"%Y/%m/%d %T" --format="%ad"')
      .toString()
  )
} else {
  date = new Date()
}

process.env.VITE_APP_VERSION = require('./package.json').version
process.env.VITE_APP_BUILD_DATE =
  date.getDate() +
  ' ' +
  date.toLocaleString('en-US', { month: 'short' }).toLowerCase()

// unique per deploy (commit sha on GitHub Actions), published in version.json
// so running pages can detect a new version (see src/utils/updateChecker.ts)
process.env.VITE_APP_BUILD_ID = (
  process.env.GITHUB_SHA || Date.now().toString(36)
).slice(0, 12)

process.env.VITE_APP_EXCHANGES = [
  'ASTER',
  'BINANCE_FUTURES',
  'BINANCE_US',
  'KRAKEN',
  'HTX',
  'BINANCE',
  'BITFINEX',
  'BITSTAMP',
  'COINBASE',
  'OKX',
  'POLONIEX',
  'DERIBIT',
  'BYBIT',
  'PHEMEX',
  'MEXC', // spot + futures (single connector)
  'KUCOIN',
  'BITGET',
  'BITUNIX',
  'GATE',
  'WEEX',
  'WEEX_FUTURES',
  'CRYPTOCOM',
  'BITMART',
  'HYPERLIQUID'
]

export default defineConfig(({ mode, command }) => {
  const env = {
    ...process.env,
    ...loadEnv(mode, process.cwd(), '')
  }

  const processEnvValues = {
    'process.env': Object.entries(env).reduce((prev, [key, val]) => {
      if (key.startsWith('VITE_') || key === 'NODE_ENV') {
        return {
          ...prev,
          [key]: val
        }
      }
      return prev
    }, {})
  }

  return {
    define: {
      ...processEnvValues
    },
    base: mode === 'github' ? env.VITE_APP_BASE_PATH : '/',
    plugins: [
      vue(),
      svgLoader({
        defaultImport: 'url' // 👈
      }),
      // script editor: base worker + typescript (javascript checks and
      // suggestions); no html / css / json workers
      monacoEditorPlugin.default({
        languageWorkers: ['editorWorkerService', 'typescript']
      }),
      coinIcons(),
      {
        name: 'version-json',
        apply: 'build',
        generateBundle() {
          this.emitFile({
            type: 'asset',
            fileName: 'version.json',
            source: JSON.stringify({ build: process.env.VITE_APP_BUILD_ID })
          })
        }
      }
    ],
    // esbuild minifies (much faster than terser), console.* removed in builds
    esbuild: command === 'build' ? { drop: ['console', 'debugger'] } : {},
    build: {
      minify: 'esbuild',
      rollupOptions: {
        output: {
          // content hashes: every changed file gets a new name on each
          // deploy, so browsers never reuse a stale cached copy
          entryFileNames: `[name].[hash].js`,
          chunkFileNames: `[name].[hash].js`,
          assetFileNames: `[name].[hash].[ext]`
        }
      }
    },
    server: {
      port: 8080,
      host: '0.0.0.0'
    },
    resolve: {
      alias: [
        {
          find: '@',
          replacement: path.resolve(__dirname, 'src')
        }
      ]
    },
    css: {
      devSourcemap: true,
      preprocessorOptions: {
        scss: {
          additionalData: `@import "@/assets/sass/variables.scss";`
        }
      }
    }
  }
})
