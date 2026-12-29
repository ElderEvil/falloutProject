import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

function workspace(t) {
  const work = mkdtempSync(join(tmpdir(), 'pencil-test-'))
  t.after(() => rmSync(work, { recursive: true, force: true }))
  const run = (...args) =>
    execFileSync(process.execPath, [join(import.meta.dirname, 'run.mjs'), ...args], {
      cwd: work,
      stdio: 'pipe',
    })
  const file = (name) => readFileSync(join(work, name))
  return { work, run, file }
}

test('bug report design survives review and JSX round trip', (t) => {
  const { work, run, file } = workspace(t)
  const scene = join(import.meta.dirname, 'bug-report.mjs')
  run('build', scene, 'draft.fig')
  const draft = file('draft.fig')
  assert.throws(() => run('build', scene, 'draft.fig'), /Choose a new/)
  run('review', 'draft.fig', 'review', '01 Ready to send/Dialog', '02 Connection lost/Dialog')
  assert.deepEqual(file('draft.fig'), draft)
  const diff = JSON.parse(file('review/changes.json'))
  assert.equal(diff.sizeChanged, false)
  assert.ok(diff.changedPixels > 0 && diff.changedBounds.y > diff.height * 0.75)
  run('build', 'review/board.jsx', 'roundtrip.fig')
  execFileSync('openpencil', ['export', 'roundtrip.fig', '-o', 'roundtrip.png'], { cwd: work })
  assert.deepEqual(file('roundtrip.png'), file('review/board.png'))
})

test('saved library keeps master edits, screen overrides and room artwork', (t) => {
  const { work, run, file } = workspace(t)
  run('build', join(import.meta.dirname, 'rooms.mjs'), 'controls.fig')
  const evaluate = (path, code, ...args) =>
    execFileSync('openpencil', ['eval', path, '-c', code, ...args], { cwd: work, encoding: 'utf8' })
  evaluate('controls.fig', `
    const dialog = figma.currentPage.findOne(n => n.type === 'COMPONENT' && n.name === 'Report dialog')
    const title = dialog.findOne(n => n.name === 'Title')
    await figma.loadFontAsync(title.fontName)
    title.characters = 'Report an issue'
    const panel = figma.currentPage.findOne(n => n.type === 'COMPONENT' && n.name === 'Room panel')
    const skill = panel.findOne(n => n.name === 'Skill')
    await figma.loadFontAsync(skill.fontName)
    skill.characters = 'Strength boosts output'
  `, '-o', 'edited.fig')
  const edited = file('edited.fig')
  run('review', 'edited.fig', 'review')
  assert.deepEqual(file('edited.fig'), edited)
  const { instances, detached } = JSON.parse(file('review/bindings.json'))
  assert.deepEqual(detached, [])
  const dialogs = instances.filter(n => n.name === 'Dialog')
  assert.equal(dialogs.length, 2)
  assert.equal(dialogs[0].component, dialogs[1].component)
  const screens = JSON.parse(evaluate('edited.fig', `
    return ['Desktop', 'Mobile'].map(name => {
      const controls = figma.currentPage.findOne(n => n.name === 'Fallout controls')
      const screen = controls.findOne(n => n.name === name)
      const dialog = screen.findOne(n => n.name === 'Dialog')
      const title = dialog.findOne(n => n.name === 'Title')
      const submit = dialog.findOne(n => n.name === 'Submit')
      const value = dialog.findOne(n => n.name === 'Value')
      const outside = dialog.findAll(n => n.type === 'TEXT' &&
        (n.x + n.width > n.parent.width + 1 || n.y + n.height > n.parent.height + 1))
      return [screen.width, screen.height, title.characters, submit.mainComponent.name,
        submit.findOne(n => n.name === 'Label').characters, value.height > 18, outside.length]
    })
  `, '--json'))
  assert.deepEqual(screens, [
    [1280, 720, 'Report an issue', 'State=Default', 'Send report', true, 0],
    [390, 720, 'Report an issue', 'State=Error', 'Try again', true, 0],
  ])

  const rooms = JSON.parse(evaluate('edited.fig', `
    const library = figma.currentPage.findOne(n => n.name === 'Room controls')
    return library.findAll(n => n.name === 'Generator').map(panel => {
      const get = name => panel.findOne(n => n.name === name)
      const art = ['Generator background', 'Mechanic A', 'Mechanic B'].map(name => get(name).fills[0])
      const overflow = panel.findAll(n => n.type === 'TEXT' &&
        (n.x + n.width > n.parent.width + 1 || n.y + n.height > n.parent.height + 1))
      return {
        master: panel.mainComponent.id, skill: get('Skill').characters,
        artwork: art.every(p => p.type === 'IMAGE' && figma.getImageByHash(p.imageHash)),
        overflow: overflow.length, footer: get('Room actions').y,
        state: [panel.parent.width, panel.parent.height, get('Body').mainComponent.name,
          get('Mechanic A').visible, get('Primary').findOne(n => n.name === 'Label').characters,
          panel.parent.findOne(n => n.name === 'Power meter').mainComponent.name]
      }
    })
  `, '--json'))
  assert.equal(new Set(rooms.map(r => r.master)).size, 1)
  assert.equal(new Set(rooms.map(r => r.footer)).size, 1)
  assert.ok(rooms.every(r => r.skill === 'Strength boosts output' && r.artwork && !r.overflow))
  assert.deepEqual(rooms.map(r => r.state), [
    [1280, 720, 'View=Work', true, 'Rush Production', 'Level=Healthy'],
    [390, 720, 'View=Crew', true, 'Rush Production', 'Level=Healthy'],
    [1280, 720, 'View=Empty', false, 'Choose a worker', 'Level=Low'],
    [390, 720, 'View=Empty', false, 'Choose a worker', 'Level=Low'],
  ])
})

test('review detects a deleted numeric token and a detached text range', (t) => {
  const { work, run, file } = workspace(t)
  run('build', join(import.meta.dirname, 'controls.mjs'), 'library.fig')
  execFileSync('openpencil', ['eval', 'library.fig', '-c', `
    const title = figma.currentPage.findOne(n => n.name === 'Library')
    await figma.loadFontAsync(title.fontName)
    title.setRangeFills(0, 2, [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }])
    const variables = await figma.variables.getLocalVariablesAsync()
    variables.find(v => v.name === 'spacing2').remove()
  `, '-o', 'broken.fig'], { cwd: work })
  assert.throws(() => run('review', 'broken.fig', 'review'), /Missing or changed Fallout tokens:.*spacing2/)
  const { detached } = JSON.parse(file('review/bindings.json'))
  assert.ok(detached.some(n => n.name === 'Library' && n.key === 'fills'))
})
