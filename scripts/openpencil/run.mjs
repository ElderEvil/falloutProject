import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  copyFileSync,
  constants,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [command, input, output, from, to] = process.argv.slice(2)
if (
  !['build', 'review'].includes(command) ||
  !input ||
  !output ||
  Boolean(from) !== Boolean(to) ||
  (command === 'build' && from)
) {
  throw new Error(
    'Usage: node scripts/openpencil/run.mjs build scene.mjs out.fig | review source.fig new-folder [from to]'
  )
}
const cli = (...args) => execFileSync('openpencil', args, { encoding: 'utf8', maxBuffer: 16e6 })
const json = (...args) => JSON.parse(cli(...args, '--json'))
const css = readFileSync(new URL('../../frontend/src/assets/tailwind.css', import.meta.url), 'utf8')
const tokenName = (key) => key.replace(/-(\w)/g, (_, c) => c.toUpperCase())
const palette = new Map()
for (const [, key, hex] of css.matchAll(
  /--color-([\w-]+):\s*(?:var\(--[\w-]+,\s*)?(#[\da-fA-F]{6})\)?;/g
)) {
  const name = tokenName(key)
  if (!palette.has(name)) palette.set(name, hex.toLowerCase())
}

async function source() {
  if (input.endsWith('.jsx')) return readFileSync(input, 'utf8')
  if (!input.endsWith('.mjs')) throw new Error('Choose a scene module or exported design JSX')
  const { default: jsx, tokens } = await import(pathToFileURL(resolve(input)))
  const colors = Object.fromEntries(
    tokens.map((key) => {
      const name = tokenName(key)
      if (!palette.has(name)) throw new Error('Missing CSS color: ' + key)
      return [name, palette.get(name)]
    })
  )
  return 'const ui = defineVars("Fallout", ' + JSON.stringify(colors) + ')\nreturn ' + jsx
}

async function build() {
  if (existsSync(output) || !output.endsWith('.fig')) throw new Error('Choose a new .fig path')
  const jsx = await source()
  const work = mkdtempSync(join(tmpdir(), 'pencil-'))
  try {
    // Headless render needs a document. Replace the sole imported placeholder.
    const seed = join(work, 'seed.fig')
    const html = join(work, 'seed.html')
    writeFileSync(html, '<div></div>')
    cli('import', html, '--pageName', 'Fallout', '-o', seed)
    const [placeholder] = json('tree', seed, '--depth', '1').children
    const args = {
      replace_id: placeholder.id,
      jsx,
    }
    const fig = join(work, 'design.fig')
    cli('tool', 'call', 'render', seed, '--args-file', write(work, 'args.json', args), '-o', fig)
    const info = json('info', fig)
    if (!info.types.TEXT) throw new Error('Expected editable text')
    mkdirSync(resolve(output, '..'), { recursive: true })
    copyFileSync(fig, output, constants.COPYFILE_EXCL)
    console.log(output, info.totalNodes, 'layers', info.fonts)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

function write(dir, name, data) {
  const file = join(dir, name)
  writeFileSync(file, JSON.stringify(data, null, 2) + '\n')
  return file
}

if (command === 'build') await build()

// Review the saved document, including manual edits, without running its authoring module.
function review() {
  const info = json('info', input)
  const tree = json('tree', input, '--depth', '3')
  if (info.pages.length !== 1 || tree.children.length !== 1) {
    throw new Error('Expected one page with one board. Export the board to a separate .fig first.')
  }
  const board = tree.children[0]
  const variables = json('variables', input)
  const kit = variables.collections.find((c) => c.name === 'Fallout')
  const colors = variables.variables.filter((v) => v.collectionId === kit?.id && v.type === 'COLOR')
  const drift = colors.filter(
    (v) => !palette.has(v.name) || palette.get(v.name) !== v.value.toLowerCase()
  )
  mkdirSync(resolve(output, '..'), { recursive: true })
  mkdirSync(output)
  const lint = json('lint', input)
  const accessibility = json('lint', input, '--preset', 'accessibility')
  write(output, 'lint.json', { lint, accessibility })
  write(output, 'tree.json', tree)
  write(output, 'variables.json', variables)
  for (const format of ['png', 'jsx']) {
    cli('export', input, '--node', board.id, '-o', join(output, 'board.' + format), '-f', format)
  }
  console.log(
    info.totalNodes,
    'layers;',
    colors.length,
    'Fallout colors;',
    lint.infoCount,
    'lint notes'
  )
  for (const result of [lint, accessibility]) {
    for (const m of result.messages.filter((m) => m.severity !== 'info'))
      console.warn(m.nodeName, m.message)
    if (result.errorCount) process.exitCode = 1
  }
  if (!info.types.TEXT) throw new Error('Board contains no editable text')
  if (!colors.length || drift.length) {
    console.error(
      'Missing or changed Fallout colors:',
      drift.map((v) => v.name)
    )
    process.exitCode = 1
  }
  if (from && to) {
    const at = (path) =>
      path.split('/').reduce((parent, name) => {
        const matches = parent.children?.filter((c) => c.name === name)
        if (matches?.length !== 1) throw new Error('Expected one layer at ' + path)
        return matches[0]
      }, board).id
    const diff = json(
      'diff',
      'visual',
      input,
      '--from',
      at(from),
      '--to',
      at(to),
      '-o',
      join(output, 'changes.png')
    )
    write(output, 'changes.json', diff)
    console.log('Changed pixels:', diff.changedPixels, diff.changedBounds)
    if (diff.sizeChanged) throw new Error('Compared frames have different sizes')
  }
}

if (command === 'review') review()
