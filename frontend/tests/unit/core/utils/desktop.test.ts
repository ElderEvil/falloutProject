import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { isTauri } from '@tauri-apps/api/core'
import { isPermissionGranted, requestPermission } from '@tauri-apps/plugin-notification'
import { openUrl } from '@tauri-apps/plugin-opener'
import { handleStoreError } from '@/core/utils/errorHandler'
import { initializeDesktop, openExternalUrl } from '@/core/utils/desktop'

vi.mock('@tauri-apps/api/core', () => ({ isTauri: vi.fn() }))
vi.mock('@tauri-apps/plugin-notification', () => ({
  isPermissionGranted: vi.fn(),
  requestPermission: vi.fn(),
}))
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn() }))
vi.mock('@/core/utils/errorHandler', () => ({ handleStoreError: vi.fn() }))

it.each(['csp', 'devCsp'])('allows Iconify requests through the desktop %s', (policy) => {
  const config = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'))
  const sources = config.app.security[policy]['connect-src'].split(' ')
  expect(sources).toContain('https://api.iconify.design')
})

it('keeps the native drop handler off so HTML5 drag and drop works on Windows', () => {
  // With the handler on (the default), Tauri replaces WebView2's drop target
  // and every in-page dragstart/drop is swallowed — only on Windows.
  const config = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'))
  expect(config.app.windows).not.toHaveLength(0)
  for (const window of config.app.windows) expect(window.dragDropEnabled).toBe(false)
})

describe('desktop operating-system boundary', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(isTauri).mockReturnValue(true)
    vi.mocked(isPermissionGranted).mockResolvedValue(true)
  })

  afterEach(() => vi.restoreAllMocks())

  it('opens only HTTP(S) links through the native opener', async () => {
    await openExternalUrl('https://github.com/ElderEvil/falloutProject')
    await openExternalUrl('file:///etc/passwd')
    await openExternalUrl('javascript:alert(1)')
    expect(openUrl).toHaveBeenCalledExactlyOnceWith('https://github.com/ElderEvil/falloutProject')
  })

  it('handles malformed links without an unhandled rejection', async () => {
    await expect(openExternalUrl('not a URL')).resolves.toBeUndefined()
    expect(openUrl).not.toHaveBeenCalled()
    expect(handleStoreError).toHaveBeenCalled()
  })

  it('refuses operating-system drops but keeps dweller drags droppable', async () => {
    const listeners = vi.spyOn(document, 'addEventListener')
    await initializeDesktop()

    const dispatchDrag = (type: string, types: string[]) => {
      const event = new Event(type, { bubbles: true, cancelable: true })
      Object.defineProperty(event, 'dataTransfer', { value: { types } })
      document.dispatchEvent(event)
      return event
    }

    try {
      expect(dispatchDrag('dragover', ['Files']).defaultPrevented).toBe(true)
      expect(dispatchDrag('drop', ['Files']).defaultPrevented).toBe(true)
      expect(dispatchDrag('dragover', ['application/json']).defaultPrevented).toBe(false)
      expect(dispatchDrag('drop', ['application/json']).defaultPrevented).toBe(false)
    } finally {
      for (const [type, listener, options] of listeners.mock.calls) {
        if (type === 'dragover' || type === 'drop')
          document.removeEventListener(type, listener, options)
      }
    }
  })

  it('opens middle-clicked external links in the system browser', async () => {
    const listeners = vi.spyOn(document, 'addEventListener')
    const anchor = document.createElement('a')
    anchor.href = 'https://github.com/ElderEvil/falloutProject'
    document.body.append(anchor)
    try {
      await initializeDesktop()
      const event = new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true })
      anchor.dispatchEvent(event)
      expect(event.defaultPrevented).toBe(true)
      await vi.waitFor(() => expect(openUrl).toHaveBeenCalledExactlyOnceWith(anchor.href))
    } finally {
      anchor.remove()
      for (const [type, listener, options] of listeners.mock.calls) {
        if (type === 'click' || type === 'auxclick')
          document.removeEventListener(type, listener, options)
      }
    }
  })
})
