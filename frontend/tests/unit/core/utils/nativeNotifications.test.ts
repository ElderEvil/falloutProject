import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isTauri } from '@tauri-apps/api/core'
import { resolveResource } from '@tauri-apps/api/path'
import {
  createChannel,
  Importance,
  isPermissionGranted,
  requestPermission,
  sendNotification,
  Visibility,
} from '@tauri-apps/plugin-notification'
import { handleStoreError } from '@/core/utils/errorHandler'
import { initializeNativeNotifications, notifyNative } from '@/core/utils/nativeNotifications'

vi.mock('@tauri-apps/api/core', () => ({ isTauri: vi.fn() }))
vi.mock('@tauri-apps/api/path', () => ({ resolveResource: vi.fn() }))
vi.mock('@tauri-apps/plugin-notification', () => ({
  isPermissionGranted: vi.fn(),
  requestPermission: vi.fn(),
  sendNotification: vi.fn(),
  createChannel: vi.fn(),
  Importance: { Default: 3 },
  Visibility: { Private: 0 },
}))
vi.mock('@/core/utils/errorHandler', () => ({ handleStoreError: vi.fn() }))

const notification = { title: 'Training complete', message: 'Strength increased' }

describe('native notification delivery', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(isTauri).mockReturnValue(true)
    vi.mocked(resolveResource).mockResolvedValue('/resources/notification-icon.png')
    vi.mocked(isPermissionGranted).mockResolvedValue(true)
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  })

  afterEach(() => vi.restoreAllMocks())

  it('delivers a hidden desktop alert when permission is granted', async () => {
    await notifyNative(notification, () => true)
    expect(sendNotification).toHaveBeenCalledExactlyOnceWith({
      title: notification.title,
      body: notification.message,
      icon: '/resources/notification-icon.png',
    })
  })

  it('does not send operating-system alerts in the browser or a visible window', async () => {
    vi.mocked(isTauri).mockReturnValue(false)
    await notifyNative(notification, () => true)
    vi.mocked(isTauri).mockReturnValue(true)
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    await notifyNative(notification, () => true)
    expect(isPermissionGranted).not.toHaveBeenCalled()
    expect(sendNotification).not.toHaveBeenCalled()
  })

  it('respects denied permission without prompting from a background event', async () => {
    vi.mocked(isPermissionGranted).mockResolvedValue(false)
    await notifyNative(notification, () => true)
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
      const delivery = notifyNative(notification, () => current)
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
    await expect(notifyNative(notification, () => true)).resolves.toBeUndefined()
    expect(handleStoreError).toHaveBeenCalled()
  })
})

describe('Android native notifications', () => {
  const androidNotification = { title: 'Expedition complete', message: 'Mara returned' }

  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(isTauri).mockReturnValue(true)
    vi.mocked(isPermissionGranted).mockResolvedValue(true)
    vi.mocked(createChannel).mockResolvedValue()
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (Linux; Android 16; Pong) AppleWebKit/537.36'
    )
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  })

  afterEach(() => vi.restoreAllMocks())

  it('uses the Android channel and icon', async () => {
    await notifyNative(androidNotification, () => true)

    expect(sendNotification).toHaveBeenCalledExactlyOnceWith({
      title: androidNotification.title,
      body: androidNotification.message,
      channelId: 'fallout_notifications',
      icon: 'ic_launcher_foreground',
      autoCancel: true,
    })
    expect(resolveResource).not.toHaveBeenCalled()
  })

  it('creates the Android channel', async () => {
    await initializeNativeNotifications()

    expect(createChannel).toHaveBeenCalledWith({
      id: 'fallout_notifications',
      name: 'Vault updates',
      description: 'Expeditions, quests and events from your vault',
      importance: Importance.Default,
      visibility: Visibility.Private,
    })
  })

  it.each(['session changed', 'window shown'])(
    'drops delayed Android delivery after %s',
    async (reason) => {
      let resolvePermission!: (granted: boolean) => void
      const pending = new Promise<boolean>((resolve) => {
        resolvePermission = resolve
      })
      vi.mocked(isPermissionGranted).mockReturnValue(pending)
      let current = true
      const delivery = notifyNative(androidNotification, () => current)
      await vi.waitFor(() => expect(isPermissionGranted).toHaveBeenCalled())
      if (reason === 'session changed') current = false
      else vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
      resolvePermission(true)
      await delivery
      expect(sendNotification).not.toHaveBeenCalled()
    }
  )

  it('logs a failed channel setup', async () => {
    vi.mocked(isPermissionGranted).mockRejectedValue(new Error('denied'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await initializeNativeNotifications()
    expect(warn).toHaveBeenCalled()
  })

  it('prompts for permission before creating the channel', async () => {
    vi.mocked(isPermissionGranted).mockResolvedValue(false)
    await initializeNativeNotifications()
    expect(requestPermission).toHaveBeenCalledOnce()
  })
})
