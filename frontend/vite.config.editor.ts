import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite-plus'

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url))
let generating = false

export default defineConfig({
  root: path('./editor'),
  server: {
    host: '127.0.0.1',
    port: 5187,
    strictPort: true,
    cors: false,
    fs: { allow: [path('./')] },
  },
  resolve: {
    alias: {
      '../dev/terrainAtlasFixture.json': path('./editor/fixture.ts'),
      '@': path('./src'),
    },
  },
  plugins: [
    vue(),
    tailwindcss(),
    {
      name: 'terrain-generator',
      configureServer(server) {
        server.middlewares.use('/generate', async (req, res) => {
          // Local editor only. Never accept command names, file paths or raw blueprints.
          const seed = new URL(req.url ?? '/', 'http://localhost').searchParams.get('seed') ?? ''
          if (
            req.method !== 'POST' ||
            req.headers['x-world-editor'] !== '1' ||
            !/^[\w.-]{1,64}$/.test(seed)
          ) {
            res.writeHead(400).end('Use 1–64 letters, numbers, dots, dashes or underscores.')
            return
          }
          if (generating) {
            res.writeHead(409).end('A world is already generating.')
            return
          }
          generating = true
          try {
            const { stdout } = await promisify(execFile)(
              'uv',
              [
                'run',
                '--project',
                'packages/terrain-atlas',
                'python',
                'scripts/export_terrain_prototype.py',
                '--stdout',
                '--seed=' + seed,
              ],
              { cwd: path('../'), maxBuffer: 4000000, timeout: 120000 }
            )
            res.setHeader('Content-Type', 'application/json')
            res.end(stdout)
          } catch (error) {
            console.error(error)
            res
              .writeHead(500)
              .end('Generation failed. Check the editor terminal and try another seed.')
          } finally {
            generating = false
          }
        })
      },
    },
  ],
})
