import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { isTauri } from '@tauri-apps/api/core'
import { resolveResource } from '@tauri-apps/api/path'
import {
  isPermissionGranted,
  requestPermission,
  sendNotification,
  createChannel,
  onAction,
  Importance,
  Visibility,
} from '@tauri-apps/plugin-notification'
import { openUrl } from '@tauri-apps/plugin-opener'
import { handleStoreError } from '@/core/utils/errorHandler'
import {
  initializeDesktop,
  initializeNativeNotifications,
  notifyNative,
  openExternalUrl,
} from '@/core/utils/desktop'

vi.mock('@tauri-apps/api/core', () => ({ isTauri: vi.fn() }))
vi.mock('@tauri-apps/api/path', () => ({ resolveResource: vi.fn() }))
vi.mock('@tauri-apps/plugin-notification', () => ({
  isPermissionGranted: vi.fn(),
  requestPermission: vi.fn(),
  sendNotification: vi.fn(),
  createChannel: vi.fn(),
  onAction: vi.fn(),
  Importance: { Default: 3 },
  Visibility: { Private: 0 },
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
  const notification = { title: 'Training complete', message: 'Strength increased' }

  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(isTauri).mockReturnValue(true)
    vi.mocked(resolveResource).mockResolvedValue('/resources/notification-icon.png')
    vi.mocked(isPermissionGranted).mockResolvedValue(true)
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  })

  afterEach(() => vi.restoreAllMocks())

  it('delivers a hidden desktop alert when permission is granted', async () => {
    await notifyNative(notification, null, () => true)
    expect(sendNotification).toHaveBeenCalledExactlyOnceWith({
      title: notification.title,
      body: notification.message,
      icon: '/resources/notification-icon.png',
    })
  })

  it('does not send operating-system alerts in the browser or a visible window', async () => {
    vi.mocked(isTauri).mockReturnValue(false)
    await notifyNative(notification, null, () => true)
    vi.mocked(isTauri).mockReturnValue(true)
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    await notifyNative(notification, null, () => true)
    expect(isPermissionGranted).not.toHaveBeenCalled()
    expect(sendNotification).not.toHaveBeenCalled()
  })

  it('respects denied permission without prompting from a background event', async () => {
    vi.mocked(isPermissionGranted).mockResolvedValue(false)
    await notifyNative(notification, null, () => true)
    expect(sendNotification).not.toHaveBeenCalled()
    expect(requestPermission).not.toHaveBeenCalled()
  })

  it.each(['session changed', 'window shown'])(
    'drops delayed delivery after %s',
    async (reason) => {
      let resolvePermission!: (granted: boolean) => void
      const pending = new Promise<boolean>((resolve) => {
        resolvePermission = resolve
      })
      vi.mocked(isPermissionGranted).mockReturnValue(pending)
      let current = true
      const delivery = notifyNative(notification, null, () => current)
      // Let the lazy OS-plugin import reach the pending permission check.
      await vi.waitFor(() => expect(isPermissionGranted).toHaveBeenCalled())
      if (reason === 'session changed') current = false
      else vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
      resolvePermission(true)
      await delivery
      expect(sendNotification).not.toHaveBeenCalled()
    }
  )

  it('logs a failed native delivery without rejecting the bell delivery path', async () => {
    vi.mocked(isPermissionGranted).mockRejectedValue(new Error('OS unavailable'))
    await expect(notifyNative(notification, null, () => true)).resolves.toBeUndefined()
    expect(handleStoreError).toHaveBeenCalled()
  })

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

describe('Android native notifications', () => {
  const notification = { title: 'Expedition complete', message: 'Mara returned' }

  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(isTauri).mockReturnValue(true)
    vi.mocked(isPermissionGranted).mockResolvedValue(true)
    vi.mocked(createChannel).mockResolvedValue()
    vi.mocked(onAction).mockResolvedValue({ unregister: vi.fn() })
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Linux; Android 16; Pong) AppleWebKit/537.36'
    )
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  })

  afterEach(() => vi.restoreAllMocks())

  it('uses the Android channel, icon and route payload', async () => {
    await notifyNative(notification, '/vault/1', () => true)

    expect(sendNotification).toHaveBeenCalledExactlyOnceWith({
      title: notification.title,
      body: notification.message,
      channelId: 'fallout_notifications',
      icon: 'ic_launcher_foreground',
      autoCancel: true,
      extra: { route: '/vault/1' },
    })
    expect(resolveResource).not.toHaveBeenCalled()
  })

  it('creates the channel and routes a notification tap', async () => {
    const route = vi.fn()
    await initializeNativeNotifications(route)

    expect(createChannel).toHaveBeenCalledWith({
      id: 'fallout_notifications',
      name: 'Vault updates',
      description: 'Expeditions, quests and events from your vault',
      importance: Importance.Default,
      visibility: Visibility.Private,
    })
    expect(onAction).toHaveBeenCalledOnce()

    const handler = vi.mocked(onAction).mock.calls[0]?.[0]
    handler?.({
      actionId: 'tap',
      inputValue: null,
      notification: { extra: { route: '/vault/1?dweller=d-1' } },
    } as never)
    expect(route).toHaveBeenCalledWith('/vault/1?dweller=d-1')

    route.mockClear()
    handler?.({ actionId: 'dismiss', inputValue: null, notification: null } as never)
    expect(route).not.toHaveBeenCalled()
  })

  it('prompts for permission before creating the channel', async () => {
    vi.mocked(isPermissionGranted).mockResolvedValue(false)
    await initializeNativeNotifications(vi.fn())
    expect(requestPermission).toHaveBeenCalledOnce()
  })
})
