import { describe, expect, it } from 'vite-plus/test'
import { formatReleaseNotes } from '@/core/utils/releaseNotes'

describe('formatReleaseNotes', () => {
  it('strips ATX heading markers', () => {
    expect(formatReleaseNotes('## 3.84.1 (2026-12-09)\n\n### Bug Fixes')).toBe(
      '3.84.1 (2026-12-09)\n\nBug Fixes'
    )
  })

  it('turns list markers into bullets and keeps inline bold for the renderer', () => {
    expect(formatReleaseNotes('* **release:** resolve the manifest URL')).toBe(
      '• **release:** resolve the manifest URL'
    )
  })

  it('reduces Markdown links to their label', () => {
    expect(
      formatReleaseNotes('fixed ([#1760](https://github.com/ElderEvil/falloutProject/issues/1760))')
    ).toBe('fixed (#1760)')
  })

  it('normalizes line endings, collapses extra blank lines and trims', () => {
    expect(formatReleaseNotes('\r\n\n\nhello\n\n\n\nworld\n\n')).toBe('hello\n\nworld')
  })

  it('leaves plain text unchanged', () => {
    expect(formatReleaseNotes('Nothing to see here.')).toBe('Nothing to see here.')
  })
})
