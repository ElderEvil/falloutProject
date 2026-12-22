import { isTauri } from '@tauri-apps/api/core'
import { handleStoreError } from '@/core/utils/errorHandler'

/** One channel keeps the player's Android notification controls meaningful. */
export const ANDROID_NOTIFICATION_CHANNEL = 'fallout_notifications'

const isAndroid = () => isTauri() && /\bAndroid\b/i.test(navigator.userAgent)

/**
 * Send a native notification from a backgrounded window. Android uses the plugin's
 * `res/drawable` icon; desktop keeps the bundled resource icon.
 */
export async function notifyNative(
  notification: { title: string; message: string },
  ownsSession: () => boolean
): Promise<void> {
  if (!isTauri() || document.visibilityState !== 'hidden' || !ownsSession()) return
  try {
    const { isPermissionGranted, sendNotification } =
      await import('@tauri-apps/plugin-notification')
    if (!(await isPermissionGranted())) return
    // The permission check is async: a session change or a foregrounded window
    // during it must cancel Android delivery too.
    if (document.visibilityState !== 'hidden' || !ownsSession()) return
    if (isAndroid()) {
      sendNotification({
        title: notification.title,
        body: notification.message,
        channelId: ANDROID_NOTIFICATION_CHANNEL,
        icon: 'ic_launcher_foreground',
        autoCancel: true,
      })
      return
    }
    const { resolveResource } = await import('@tauri-apps/api/path')
    const icon = await resolveResource('notification-icon.png')
    if (document.visibilityState !== 'hidden' || !ownsSession()) return
    sendNotification({ title: notification.title, body: notification.message, icon })
  } catch (error) {
    // OS delivery is optional; the existing bell/toast delivery must keep working.
    handleStoreError(error, 'Unable to send a native notification', false)
  }
}

/** Android setup: permission and one stable channel. Desktop has its own initializer. */
export async function initializeNativeNotifications(): Promise<void> {
  if (!isAndroid()) return
  try {
    const { isPermissionGranted, requestPermission, createChannel, Importance, Visibility } =
      await import('@tauri-apps/plugin-notification')
    if (!(await isPermissionGranted())) await requestPermission()
    await createChannel({
      id: ANDROID_NOTIFICATION_CHANNEL,
      name: 'Vault updates',
      description: 'Expeditions, quests and events from your vault',
      importance: Importance.Default,
      visibility: Visibility.Private,
    })
  } catch (error) {
    console.warn('Unable to initialize Android notifications', error)
  }
}
