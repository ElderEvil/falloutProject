import { fileURLToPath, URL } from 'node:url'
import { readFileSync } from 'node:fs'

import { defineConfig } from 'vite-plus'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { visualizer } from 'rollup-plugin-visualizer'

// Read version from package.json
const packageJson = JSON.parse(readFileSync('./package.json', 'utf-8'))
const appVersion = packageJson.version

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  lint: {
    options: { typeAware: true, typeCheck: false },
    categories: { correctness: 'error', suspicious: 'warn', perf: 'warn' },
    plugins: ['vue', 'vitest', 'import', 'promise', 'typescript'],
    env: { browser: true, es2021: true },
    globals: { NodeJS: 'readonly' },
    ignorePatterns: ['node_modules', 'dist', '.pnpm-store', '*.config.*'],
    overrides: [
      {
        // A generic parameter on every vi.fn() is noise; the mock's shape comes from its type.
        files: ['tests/**'],
        rules: {
          'vitest/require-mock-type-parameters': 'off',
          // Setup- and assertion-style tests await fixtures in a loop on purpose; the rule targets
          // shipped request paths, not spec helpers.
          'no-await-in-loop': 'off',
          // ~87 existing specs branch on fixture state before asserting. Kept visible as warnings
          // while the suite is migrated, rather than failing the lint gate.
          'vitest/no-conditional-expect': 'warn',
          'vitest/expect-expect': 'warn',
          // Specs share `tsconfig.vitest.json` with vue-tsc, but the linter type-checks them under
          // the app program, where generated `components['schemas'][...]` aliases surface as error
          // types. `pnpm run typecheck` is the authority for those unions. The same misread drives the
          // assertion rules, and specs cast partial fixtures (`as never`) on purpose.
          'typescript/no-redundant-type-constituents': 'off',
          'typescript/no-unsafe-type-assertion': 'off',
          'typescript/no-unnecessary-type-assertion': 'off',
        },
      },
    ],
  },
  fmt: {
    printWidth: 100,
    tabWidth: 2,
    useTabs: false,
    semi: false,
    singleQuote: true,
    trailingComma: 'es5',
    bracketSpacing: true,
    arrowParens: 'always',
    endOfLine: 'lf',
    htmlWhitespaceSensitivity: 'css',
    vueIndentScriptAndStyle: false,
    sortImports: false,
    sortTailwindcss: false,
    sortPackageJson: false,
    // Preserve hand-maintained design-system CSS and generator-owned API types.
    ignorePatterns: ['**/*.css', '**/*.generated.ts'],
  },
  staged: {
    '*.{js,ts,tsx,vue}': [
      'vp lint --fix --no-error-on-unmatched-pattern',
      'vp fmt --no-error-on-unmatched-pattern',
    ],
    '*.{json,md,css,html}': 'vp fmt --no-error-on-unmatched-pattern',
  },
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
  },
  plugins: [
    vue(),
    tailwindcss(),
    mode === 'analyze' &&
      visualizer({
        filename: 'dist/stats.html',
        template: 'treemap',
        gzipSize: true,
        brotliSize: true,
      }),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      '@/core': fileURLToPath(new URL('./src/core', import.meta.url)),
      '@/modules': fileURLToPath(new URL('./src/modules', import.meta.url)),
    },
  },
  server: {
    host: '0.0.0.0',
    allowedHosts: ['localhost', '127.0.0.1', '.local'],
    hmr: {
      protocol: 'ws',
    },
    watch: {
      ignored: ['**/src-tauri/**'],
    },
    proxy: {
      // SQLAdmin is served by FastAPI; AI settings remains a Vue route.
      '^/admin(?:$|/(?!ai-settings))': {
        target: 'http://localhost:8000',
        changeOrigin: true,
      },
      '/api': {
        target: 'http://localhost:8000',
        changeOrigin: true,
      },
      '/static': {
        target: 'http://localhost:8000',
        changeOrigin: true,
      },
    },
  },
  build: {
    target: mode.startsWith('desktop') ? 'safari15' : 'esnext',
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      output: {
        // Perf: do not reintroduce manualChunks here. Grouping core/components/ui
        // and @iconify into named chunks forced them into the initial preload
        // (~211 kB -> ~177 kB gzip once removed; icons 47.9 -> 6.7 kB gzip).

        // Ensure deterministic chunk names for better caching
        chunkFileNames: 'assets/[name]-[hash].js',
        entryFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash].[ext]',
      },
    },
  },
}))
