import { isTauri } from '@tauri-apps/api/core'
import { handleStoreError } from '@/core/utils/errorHandler'

export const isDesktop = () => isTauri()

/**
 * True only on a real desktop shell. Android and iOS are Tauri too, but neither one has
 * the desktop plugin set (the updater is a desktop-only dependency), so anything that
 * talks to those plugins must gate on this instead of `isDesktop`.
 */
export const isDesktopShell = () =>
  isTauri() && !/\b(?:Android|iPhone|iPad|iPod)\b/i.test(navigator.userAgent)

/** Android is a Tauri target with the notification plugin, but not the desktop shell. */
export const isAndroid = () => isTauri() && /\bAndroid\b/i.test(navigator.userAgent)

/** One channel keeps the player's Android notification controls meaningful. */
export const ANDROID_NOTIFICATION_CHANNEL = 'fallout_notifications'

export async function openExternalUrl(url: string): Promise<void> {
  try {
    if (!['http:', 'https:'].includes(new URL(url).protocol)) return
    if (isDesktop()) {
      const { openUrl } = await import('@tauri-apps/plugin-opener')
      await openUrl(url)
    } else {
      window.open(url, '_blank', 'noopener,noreferrer')
    }
  } catch (error) {
    handleStoreError(error, 'Unable to open external link')
  }
}

export async function notifyNative(
  notification: { title: string; message: string },
  route: string | null,
  ownsSession: () => boolean
): Promise<void> {
  if (!isDesktop() || document.visibilityState !== 'hidden' || !ownsSession()) return
  try {
    const { isPermissionGranted, sendNotification } =
      await import('@tauri-apps/plugin-notification')
    if (!(await isPermissionGranted())) return
    const extra = route ? { extra: { route } } : {}
    if (isAndroid()) {
      // Android resolves the icon from res/drawable; the desktop resource path is not usable there.
      sendNotification({
        title: notification.title,
        body: notification.message,
        channelId: ANDROID_NOTIFICATION_CHANNEL,
        icon: 'ic_launcher_foreground',
        autoCancel: true,
        ...extra,
      })
      return
    }
    const { resolveResource } = await import('@tauri-apps/api/path')
    const icon = await resolveResource('notification-icon.png')
    if (document.visibilityState !== 'hidden' || !ownsSession()) return
    sendNotification({ title: notification.title, body: notification.message, icon, ...extra })
  } catch (error) {
    // OS delivery is optional; the existing bell/toast delivery must keep working.
    handleStoreError(error, 'Unable to send a native notification', false)
  }
}

/** Android setup: permission, one channel, and tap-to-route. Desktop has its own initializer. */
export async function initializeNativeNotifications(
  onRoute: (route: string) => void
): Promise<void> {
  if (!isAndroid()) return
  try {
    const {
      isPermissionGranted,
      requestPermission,
      createChannel,
      onAction,
      Importance,
      Visibility,
    } = await import('@tauri-apps/plugin-notification')
    if (!(await isPermissionGranted())) await requestPermission()
    await createChannel({
      id: ANDROID_NOTIFICATION_CHANNEL,
      name: 'Vault updates',
      description: 'Expeditions, quests and events from your vault',
      importance: Importance.Default,
      visibility: Visibility.Private,
    })
    await onAction((event) => {
      if (event.actionId !== 'tap') return
      const route = event.notification?.extra?.route
      if (typeof route === 'string' && route.startsWith('/')) onRoute(route)
    })
  } catch (error) {
    handleStoreError(error, 'Unable to initialize Android notifications', false)
  }
}

/** Payload type every in-page dweller drag writes; see the vault drop zones. */
const DWELLER_DRAG_TYPE = 'application/json'

/**
 * Dropping an OS file or a foreign URL onto the webview navigates it away from
 * the app. The Tauri shell used to register a native drop handler that
 * swallowed those, but the window now runs with `dragDropEnabled: false` (its
 * handler broke HTML5 drag and drop on Windows), so the page has to refuse them.
 * Dweller drags stay untouched so their drop zones keep working.
 */
const swallowForeignDrops = (event: DragEvent) => {
  if (!event.dataTransfer?.types.includes(DWELLER_DRAG_TYPE)) event.preventDefault()
}

export async function initializeDesktop(): Promise<void> {
  if (!isDesktop()) return
  const openExternalLink = (event: MouseEvent) => {
    if (
      event.defaultPrevented ||
      ![0, 1].includes(event.button) ||
      !(event.target instanceof Element)
    )
      return
    const anchor = event.target.closest('a[href]')
    if (!(anchor instanceof HTMLAnchorElement) || anchor.hasAttribute('download')) return
    const url = new URL(anchor.href)
    if (!['http:', 'https:'].includes(url.protocol) || url.origin === window.location.origin) return
    event.preventDefault()
    void openExternalUrl(url.href)
  }
  document.addEventListener('click', openExternalLink)
  document.addEventListener('auxclick', openExternalLink)
  document.addEventListener('dragover', swallowForeignDrops)
  document.addEventListener('drop', swallowForeignDrops)
  try {
    const { isPermissionGranted, requestPermission } =
      await import('@tauri-apps/plugin-notification')
    if (!(await isPermissionGranted())) await requestPermission()
  } catch (error) {
    handleStoreError(error, 'Unable to initialize desktop notifications', false)
  }
}
