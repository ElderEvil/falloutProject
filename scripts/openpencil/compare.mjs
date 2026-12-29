import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const [input, output] = process.argv.slice(2)
if (!input || !output) throw new Error('Usage: node compare.mjs library.fig new-folder')

// Read the saved instances, including manual overrides. Never execute the scene source.
const screens = JSON.parse(execFileSync('openpencil', ['eval', input, '-c', `
  const groups = figma.currentPage.findAll(n => n.name === 'Screens' && n.parent.name === 'Fallout controls')
  if (groups.length !== 1) throw new Error('Expected one Fallout controls / Screens frame')
  return ['Desktop', 'Mobile'].map(name => {
    const frames = groups[0].children.filter(n => n.name === name)
    if (frames.length !== 1) throw new Error('Expected one ' + name + ' frame')
    const frame = frames[0]
    const dialog = frame.children.find(n => n.name === 'Dialog')
    const draft = dialog.findOne(n => n.name === 'Value' && n.type === 'TEXT')?.characters
    return { name, draft, dialog: { width: dialog.width, height: dialog.height }, id: frame.id, width: frame.width, height: frame.height }
  })
`, '--json'], { encoding: 'utf8' }))

mkdirSync(resolve(output, '..'), { recursive: true })
mkdirSync(output)
const env = { ...process.env, PW_SKIP_BACKEND: '1', PENCIL_OUTPUT: resolve(output) }
for (const { name, draft, id, width, height } of screens) {
  if (!draft?.trim() || draft.length > 4000 || width !== (name === 'Desktop' ? 1280 : 390) || height !== 720)
    throw new Error('Check the ' + name + ' viewport and report text')
  env['PENCIL_' + name.toUpperCase()] = draft
  execFileSync('openpencil', ['export', input, '--node', id, '-o', join(output, name + '-design.png')])
}

execFileSync('pnpm', [
  'exec', 'playwright', 'test', 'tests/e2e/bug-reports.spec.ts', '--project=chromium',
  '--grep', 'report dialog keyboard flow', '--reporter=list', '--retries=0',
], { cwd: new URL('../../frontend/', import.meta.url), env, stdio: 'inherit' })

function image(name, kind, width, height) {
  const png = readFileSync(join(output, name + '-' + kind + '.png'))
  if (png.readUInt32BE(16) !== width || png.readUInt32BE(20) !== height)
    throw new Error('Unexpected PNG dimensions for ' + name + ' ' + kind)
  return `<img alt="${name} ${kind}" src="data:image/png;base64,${png.toString('base64')}">`
}

function size(box) {
  return Math.round(box.width) + ' × ' + Math.round(box.height)
}

const sections = screens.map(({ name, width, height, dialog }) => {
  const vue = JSON.parse(readFileSync(join(output, name + '-dialog.json'), 'utf8'))
  return `
<section style="max-width:${width}px">
  <h2>${name === 'Desktop' ? 'Focused draft' : 'Retry after a failed send'} <small>${width} × ${height}</small></h2>
  <label><span>OpenPencil <small>${size(dialog)}</small></span><input aria-label="${name} comparison" type="range" value="50"
    oninput="this.closest('section').style.setProperty('--split',this.value+'%')"><span>Vue <small>${size(vue)}</small></span></label>
  <div>${image(name, 'vue', width, height)}${image(name, 'design', width, height)}</div>
</section>`
}).join('')
const report = join(output, 'index.html')
writeFileSync(report, `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Bug reporter · Design review</title>
<style>
body{background:#101512;color:#eef5ed;font:16px/1.5 system-ui;margin:3vw auto;width:94%;max-width:1280px}
h1,h2{margin-bottom:4px}small{font:14px monospace;color:#abd4b2}
section{margin:36px auto;--split:50%}label{display:flex;gap:12px;align-items:center;margin:14px 0}
@media(max-width:600px){label{display:grid;grid-template-columns:1fr auto;gap:4px}input{grid-row:2;grid-column:1/-1;width:100%}label small{display:block}}
input{flex:1;min-width:0;accent-color:#81ed9b}div{position:relative;overflow:hidden;border-radius:8px}
img{display:block;width:100%}img+img{position:absolute;inset:0;clip-path:inset(0 calc(100% - var(--split)) 0 0)}
div:after{content:"";position:absolute;inset:0 auto 0 var(--split);border-left:2px solid #81ed9b}
</style>
<h1>Bug reporter</h1>
<p>Move the slider or use the arrow keys. The design is on the left and the live Vue capture is on the right.</p>
<p>Compare wrapping, focus and action placement. The proposal reserves error space and uses a fixed-width retry button. Vue keeps the Send report label and shows the server message after failure.</p>
${sections}</html>`)
console.log(report)
