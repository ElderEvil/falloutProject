import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

test('bug report design survives review and JSX round trip', (t) => {
  const work = mkdtempSync(join(tmpdir(), 'pencil-test-'))
  t.after(() => rmSync(work, { recursive: true, force: true }))
  const run = (...args) =>
    execFileSync(process.execPath, [join(import.meta.dirname, 'run.mjs'), ...args], {
      cwd: work,
      stdio: 'pipe',
    })
  const file = (name) => readFileSync(join(work, name))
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
