import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createAxiosMock, createIconifyMock, createRouterMock } from '../../helpers/mocks'
import { enableAutoUnmount, mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import NotificationBell from '@/modules/vault/components/shell/NotificationBell.vue'
import { useIncidentStore } from '@/modules/combat/stores/incident'
import { useEnvoyStore } from '@/modules/envoy/stores/envoy'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useNotificationInboxStore } from '@/modules/vault/stores/notificationInbox'
import { useVaultBoyFeedback } from '@/core/composables/useVaultBoyFeedback'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { useToast } from '@/core/composables/useToast'
import { audioManager } from '@/core/audio/audioManager'
import { isTauri } from '@tauri-apps/api/core'
import { sendNotification } from '@tauri-apps/plugin-notification'
import {
  removePendingReport,
  usePendingReports,
} from '@/modules/exploration/composables/usePendingReports'

/**
 * NotificationBell streams notifications over SSE. These tests drive the real
 * `useSse` with a mocked fetch stream, so the watcher path
 * (`() => sse.value?.event.value ?? null`) is exercised end-to-end: a refactor
 * that drops the optional chaining crashes here instead of in the browser.
 */
vi.mock('@iconify/vue/offline', () =>
  createIconifyMock({
    template: '<span class="icon-mock" :data-icon="icon" data-testid="mock-icon" />',
  })
)
vi.mock('@/core/plugins/axios', () => createAxiosMock())
vi.mock('@tauri-apps/api/core', () => ({ isTauri: vi.fn(() => false) }))
vi.mock('@tauri-apps/api/path', () => ({
  resolveResource: vi.fn(async () => '/resources/notification-icon.png'),
}))
vi.mock('@tauri-apps/plugin-notification', () => ({
  isPermissionGranted: vi.fn(async () => true),
  sendNotification: vi.fn(),
}))
const { mockPush } = vi.hoisted(() => ({ mockPush: vi.fn() }))
vi.mock('vue-router', () => createRouterMock({ push: mockPush }))

import axios from '@/core/plugins/axios'

/** A fetch response whose body streams `chunks` as SSE; `hang` keeps it open. */
function createMockResponse(chunks: string[], { hang = false }: { hang?: boolean } = {}) {
  const encoder = new TextEncoder()
  let cancelPending: (() => void) | null = null
  const reader = {
    read: vi.fn(() => {
      const chunk = chunks.shift()
      if (chunk !== undefined) return Promise.resolve({ done: false, value: encoder.encode(chunk) })
      if (!hang) return Promise.resolve({ done: true, value: undefined })
      return new Promise<{ done: boolean; value?: Uint8Array }>((resolve) => {
        cancelPending = () => resolve({ done: true, value: undefined })
      })
    }),
    cancel: vi.fn(() => {
      cancelPending?.()
      cancelPending = null
      return Promise.resolve(undefined)
    }),
  }
  return { ok: true, body: { getReader: () => reader } }
}

function encodeSse(data: string, event?: string): string {
  return `${event ? `event: ${event}\n` : ''}data: ${data}\n\n`
}

const baseNotification = {
  id: 'n1',
  notification_type: 'level_up',
  title: 'Level Up!',
  message: 'A dweller reached a new level',
  priority: 'normal',
  created_at: '2026-08-11T10:00:00',
  meta_data: {},
}

const notification = (overrides: Record<string, unknown> = {}) => ({
  ...baseNotification,
  ...overrides,
})

const actionableNotification = notification({
  id: 'act-1',
  vault_id: 'vault-1',
  title: 'Actionable Alert',
  message: 'Open the dweller list',
  is_read: false,
})

const informationalNotification = notification({
  id: 'info-1',
  vault_id: null,
  notification_type: 'resource_low',
  title: 'Informational Note',
  message: 'Power reserves are low',
  priority: 'info',
  is_read: false,
  created_at: '2026-08-11T09:00:00',
})

let fetchMock: ReturnType<typeof vi.fn>
const signedIn = (token = 'test-token') => {
  useAuthStore().token = token
}
const toastsWith = (message: string) =>
  useToast().toasts.value.filter((toast) => toast.message === message)
const openBell = async (wrapper: VueWrapper) => {
  await bellButton(wrapper).trigger('click')
  await flushPromises()
}
const markAllRead = async (wrapper: VueWrapper) => {
  await wrapper
    .findAll('button')
    .find((button) => button.text() === 'Mark all read')!
    .trigger('click')
  await flushPromises()
}
const BELL = 'button[aria-haspopup="dialog"]'
const bellButton = (wrapper: VueWrapper) => wrapper.get(BELL)
const bellBadge = (wrapper: VueWrapper) => bellButton(wrapper).text()
const rowText = (wrapper: VueWrapper, id: string) =>
  wrapper.get(`[data-notification-id="${id}"]`).text()
/** The bell lists unread rows only: a read row leaves it. */
const inBell = (wrapper: VueWrapper, id: string) =>
  wrapper.find(`[data-notification-id="${id}"]`).exists()

const rushNotification = (id: string) =>
  notification({
    id,
    vault_id: 'vault-1',
    notification_type: 'rush_succeeded',
    title: 'Rush succeeded',
    message: 'Rush succeeded',
    created_at: '2026-11-01T10:00:00',
  })

/** Sign in, drop stale toasts, then feed one notification through the SSE stream. */
const deliver = async (
  payload: Record<string, unknown>,
  { times = 1, hang = true, attachTo }: { times?: number; hang?: boolean; attachTo?: Element } = {}
) => {
  signedIn()
  useToast().toasts.value = []
  const chunk = encodeSse(JSON.stringify({ notification: payload }), 'notification')
  fetchMock.mockResolvedValue(createMockResponse(Array(times).fill(chunk), { hang }))
  const wrapper = mount(NotificationBell, { attachTo })
  await vi.advanceTimersByTimeAsync(0)
  await flushPromises()
  return wrapper
}

const mockNotificationList = (items: Array<Record<string, unknown>>) => {
  ;(axios.get as ReturnType<typeof vi.fn>).mockImplementation((url: string) => {
    if (url.includes('unread-count')) {
      return Promise.resolve({ data: { count: items.filter((item) => !item.is_read).length } })
    }
    return Promise.resolve({ data: items.map((item) => ({ ...item })) })
  })
}

/** Mount the bell and let its boot-time stream and timers settle. */
const settle = async (options: Parameters<typeof mount>[1] = {}) => {
  const wrapper = mount(NotificationBell, options)
  await vi.advanceTimersByTimeAsync(0)
  await flushPromises()
  return wrapper
}

const mountBell = async (items: Array<Record<string, unknown>> = []) => {
  signedIn()
  useToast().toasts.value = []
  fetchMock.mockResolvedValue(createMockResponse([], { hang: true }))
  mockNotificationList(items)
  const wrapper = mount(NotificationBell, { attachTo: document.body })
  await vi.advanceTimersByTimeAsync(0)
  await flushPromises()
  return wrapper
}

const mountAndOpen = async (items: Array<Record<string, unknown>>) => {
  const wrapper = await mountBell(items)
  await openBell(wrapper)
  return wrapper
}

/** An unread-count GET that stays in flight until the returned resolver fires. */
const gatedUnreadCount = () => {
  fetchMock.mockImplementation(async () => createMockResponse([], { hang: true }))
  let finish!: (value: { data: { count: number } }) => void
  let counts = 0
  vi.mocked(axios.get).mockImplementation((url) => {
    if (!String(url).includes('unread-count')) return Promise.resolve({ data: [] })
    if (counts++ > 0) return Promise.resolve({ data: { count: 5 } })
    return new Promise((resolve) => {
      finish = resolve
    })
  })
  return (count: number) => finish({ data: { count } })
}

// Transition removal runs on requestAnimationFrame; step the fake clock so the
// popup has left the DOM before a close is asserted.
const settleClose = async () => {
  await vi.advanceTimersByTimeAsync(100)
  await flushPromises()
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  window.localStorage.clear()
  setActivePinia(createPinia())
  useVaultBoyFeedback().clear()
  vi.mocked(isTauri).mockReturnValue(false)
  vi.mocked(sendNotification).mockClear()
  ;(axios.get as ReturnType<typeof vi.fn>).mockImplementation((url: string) =>
    Promise.resolve({ data: String(url).includes('unread-count') ? { count: 1 } : [] })
  )
  ;(axios.post as ReturnType<typeof vi.fn>).mockResolvedValue({ data: {} })
  ;(axios.patch as ReturnType<typeof vi.fn>).mockResolvedValue({ data: {} })
  fetchMock = vi.fn()
  global.fetch = fetchMock
  mockPush.mockClear()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

enableAutoUnmount(afterEach)
describe('Gradual notification feedback', () => {
  const update = (id: number, notification_type = 'training_complete', meta_data = {}) =>
    notification({
      id: String(id),
      notification_type,
      message: 'Update ' + id,
      meta_data,
      vault_id: 'vault-1',
    })

  async function burst(rows: ReturnType<typeof update>[]) {
    signedIn()
    useVaultStore().activeVaultId = 'vault-1'
    useToast().toasts.value = []
    mockNotificationList([])
    const chunks = rows.map((row) =>
      encodeSse(JSON.stringify({ notification: row }), 'notification')
    )
    fetchMock.mockResolvedValue(createMockResponse([chunks.join('')], { hang: true }))
    return settle()
  }

  it('keeps all 20 rows on reconnect and reserves slots for actions and defeats', async () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    const sound = vi.spyOn(audioManager, 'play').mockImplementation(() => {})
    await mountBell()
    visibility.mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()
    const rows = Array.from({ length: 18 }, (_, i) => update(i, 'objectives_refreshed'))
    rows.push(
      update(18, 'exploration_update', { event: 'tollbooth' }),
      update(19, 'combat_defeat', { combat_zone_match_id: 'match' })
    )
    mockNotificationList(rows.reverse())
    fetchMock.mockResolvedValue(createMockResponse([], { hang: true }))
    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()
    const inbox = useNotificationInboxStore()
    expect(inbox.unreadCount).toBe(20)
    expect(inbox.recentNotifications).toHaveLength(20)
    for (const id of [0, 1, 2, 18, 19]) {
      expect(useToast().toasts.value.at(-1)?.message).toBe('Update ' + id)
      await vi.advanceTimersByTimeAsync(1200)
    }
    expect(sound).toHaveBeenCalledTimes(5)
    const summary = toastsWith('15 more updates')[0]
    summary.action?.run()
    expect(mockPush).toHaveBeenCalledWith('/notifications')
  })

  it('plays a live arrival immediately, skips a read row and spaces the rest', async () => {
    await burst([update(1), update(2), update(3)])
    expect(useToast().toasts.value.map((t) => t.message)).toEqual(['Update 1'])
    useNotificationInboxStore().markReadOnOpen({ id: '2', vault_id: 'vault-1' })
    useToast().error('Click failed')
    expect(toastsWith('Click failed')).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1200)
    expect(toastsWith('Update 2')).toHaveLength(0)
    expect(toastsWith('Update 3')).toHaveLength(1)
  })

  it('queues the other vault’s generic alert behind a live notice', async () => {
    const sound = vi.spyOn(audioManager, 'play').mockImplementation(() => {})
    const other = { ...update(2, 'combat_defeat', { incident_id: 'other' }), vault_id: 'vault-2' }
    await burst([update(1), other, other])
    expect(sound).toHaveBeenCalledExactlyOnceWith('trainingComplete', 'ui')
    await vi.advanceTimersByTimeAsync(2400)
    expect(sound).toHaveBeenCalledTimes(2)
    expect(sound).toHaveBeenLastCalledWith('notification', 'ui')
    expect(toastsWith(other.message)).toHaveLength(0)
  })

  it('paces off-page incident results alongside other live notices', async () => {
    const sound = vi.spyOn(audioManager, 'play').mockImplementation(() => {})
    await burst([update(1), update(2, 'combat_defeat', { incident_id: 'fight' })])
    expect(sound).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1200)
    expect(sound).toHaveBeenLastCalledWith('incidentDefeat', 'sfx')
    expect(sound).toHaveBeenCalledTimes(2)
  })

  it('keeps each training round visible beyond five and announces a zero-XP raid loss', async () => {
    await burst([
      ...Array.from({ length: 6 }, (_, i) => update(i)),
      update(6, 'combat_defeat', { raid_id: 'raid', xp_per_survivor: 0 }),
    ])
    for (let i = 0; i < 7; i++) {
      expect(useToast().toasts.value.at(-1)?.message).toBe('Update ' + i)
      await vi.advanceTimersByTimeAsync(1200)
    }
  })

  it('paces cached off-screen fights in reconnect order', async () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    const sound = vi.spyOn(audioManager, 'play').mockImplementation(() => {})
    await mountBell()
    visibility.mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()
    const store = useIncidentStore()
    store.activeIncidentIds = ['first', 'second']
    for (const id of store.activeIncidentIds) {
      store.incidents.set(id, {
        id,
        vault_id: 'vault-1',
        type: 'fire',
        room_id: id,
        events: [],
      } as never)
    }
    mockNotificationList([
      update(2, 'combat_defeat', { incident_id: 'second' }),
      update(1, 'combat_victory', { incident_id: 'first' }),
    ])
    fetchMock.mockResolvedValue(createMockResponse([], { hang: true }))
    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()
    expect(sound).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1200)
    expect(sound).toHaveBeenLastCalledWith('incidentDefeat', 'sfx')
  })

  it('keeps every action when more than five need answers', async () => {
    const rows = Array.from({ length: 6 }, (_, i) =>
      update(i, 'exploration_update', { event: 'tollbooth' })
    )
    await burst(rows)
    for (const row of rows) {
      expect(useToast().toasts.value.at(-1)).toMatchObject({
        message: row.message,
        action: { label: 'Answer' },
      })
      await vi.advanceTimersByTimeAsync(1200)
    }
  })

  it('sends native alerts while hidden and holds in-app feedback including the incident', async () => {
    vi.mocked(isTauri).mockReturnValue(true)
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    const sound = vi.spyOn(audioManager, 'play').mockImplementation(() => {})
    await burst([update(1), update(2, 'combat_victory', { incident_id: 'fight' })])
    await vi.advanceTimersByTimeAsync(10000)
    expect(sendNotification).toHaveBeenCalledTimes(2)
    expect(sound).not.toHaveBeenCalled()
    expect(useToast().toasts.value).toHaveLength(0)
    expect(useVaultBoyFeedback().current.value).toBeNull()
    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()
    expect(toastsWith('Update 1')).toHaveLength(1)
    expect(sound).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1200)
    expect(sound).toHaveBeenCalledTimes(2)
    expect(sound).toHaveBeenLastCalledWith('incidentVictory', 'sfx')
  })

  it.each(['logout', 'session', 'vault', 'unmount'])(
    'drops queued feedback on %s',
    async (reason) => {
      const wrapper = await burst([update(1), update(2)])
      if (reason === 'logout') useAuthStore().token = null
      if (reason === 'session') useAuthStore().sessionGeneration++
      if (reason === 'vault') useVaultStore().activeVaultId = 'vault-2'
      if (reason === 'unmount') wrapper.unmount()
      await vi.advanceTimersByTimeAsync(1500)
      expect(toastsWith('Update 2')).toHaveLength(0)
    }
  )
})

describe('NotificationBell SSE watcher null-safety', () => {
  let errorSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    // Any watcher getter error surfaces here as a Vue warn.
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  it.each(['vault-1', 'other-vault'])(
    'deduplicates native hidden-window alerts and restricts them to the active vault (%s)',
    async (vaultId) => {
      vi.mocked(isTauri).mockReturnValue(true)
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
      useVaultStore().activeVaultId = 'vault-1'
      const payload = notification({ vault_id: vaultId })

      await deliver(payload, { times: 2 })
      expect(sendNotification).toHaveBeenCalledTimes(vaultId === 'vault-1' ? 1 : 0)
      if (vaultId === 'vault-1')
        expect(sendNotification).toHaveBeenCalledWith({
          title: payload.title,
          body: payload.message,
          icon: '/resources/notification-icon.png',
        })
    }
  )
  it.each(['vault-1', 'other-vault'])(
    'uses the persisted vault selection for a hidden-window alert before hydration (%s)',
    async (vaultId) => {
      vi.mocked(isTauri).mockReturnValue(true)
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
      const vault = useVaultStore()
      vault.activeVaultId = null
      vault.selectedVaultId = 'vault-1'
      await deliver(notification({ vault_id: vaultId }))
      expect(sendNotification).toHaveBeenCalledTimes(vaultId === 'vault-1' ? 1 : 0)
    }
  )
  it.each(['vault-1', 'other-vault'])(
    'animates a birth only for the active vault (%s)',
    async (id) => {
      useVaultStore().activeVaultId = 'vault-1'
      const message = 'A baby was born!'

      await deliver(notification({ notification_type: 'baby_born', vault_id: id, message }))
      if (id === 'vault-1')
        expect(useVaultBoyFeedback().current.value).toMatchObject({
          animation: 'baby',
          vaultId: id,
        })
      else expect(useVaultBoyFeedback().current.value).toBeNull()
      expect(toastsWith(message)).toHaveLength(1)
    }
  )
  it('surfaces a training completion missed while the stream was paused', async () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
    signedIn()
    fetchMock.mockImplementation(() => Promise.resolve(createMockResponse([], { hang: true })))
    await settle()
    useToast().toasts.value = []
    visibility.mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)

    const completed = notification({
      notification_type: 'training_complete',
      message: 'Training finished while away',
      is_read: false,
    })
    vi.mocked(axios.get).mockImplementation(async (url) => ({
      data: String(url).includes('unread-count') ? { count: 1 } : [completed],
    }))
    visibility.mockReturnValue('visible')
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(0)
    await flushPromises()
    const matching = toastsWith('Training finished while away')
    expect(matching).toHaveLength(1)
    expect(matching[0].count).toBe(1)
  })
  it('plays only the generic alert for a duplicated result from another vault', async () => {
    useVaultStore().activeVaultId = 'vault-1'
    const play = vi.spyOn(audioManager, 'play').mockImplementation(() => {})
    await deliver(
      notification({
        vault_id: 'vault-2',
        notification_type: 'combat_victory',
        meta_data: { incident_id: 'other' },
      }),
      { times: 2 }
    )
    expect(play).toHaveBeenCalledExactlyOnceWith('notification', 'ui')
    expect(useToast().toasts.value).toHaveLength(0)
  })

  it('announces a live incident away from the vault without a second generic cue', async () => {
    useVaultStore().activeVaultId = 'vault-1'
    const play = vi.spyOn(audioManager, 'play').mockImplementation(() => {})
    await deliver(
      notification({
        vault_id: 'vault-1',
        notification_type: 'combat_defeat',
        meta_data: { incident_id: 'fight' },
      }),
      { times: 2 }
    )
    expect(play).toHaveBeenCalledExactlyOnceWith('incidentDefeat', 'sfx')
    expect(useToast().toasts.value).toHaveLength(1)
  })

  it('masks the result across a bell reload without delaying Combat Zone', async () => {
    const store = useIncidentStore()
    const release = store.registerPlayback('fight', 'window')
    store.activeIncidentIds = ['fight']
    store.incidents.set('fight', {
      id: 'fight',
      vault_id: 'vault-1',
      type: 'fire',
      room_id: 'room',
      events: [],
    } as never)
    const win = notification({
      vault_id: 'vault-1',
      notification_type: 'combat_victory',
      meta_data: { incident_id: 'fight' },
    })
    const zone = notification({
      id: 'zone',
      notification_type: 'combat_defeat',
      meta_data: { incident_id: 'fight', combat_zone_match_id: 'match' },
    })
    const wrapper = await mountAndOpen([win, zone])
    expect(inBell(wrapper, 'zone')).toBe(true)
    expect(inBell(wrapper, 'n1')).toBe(false)
    expect(useNotificationInboxStore().unreadCount).toBe(1)
    release()
    await flushPromises()
    expect(inBell(wrapper, 'n1')).toBe(true)
    expect(useNotificationInboxStore().unreadCount).toBe(2)
  })

  it('announces a raid defeat away from the relay once across SSE and polling', async () => {
    const payload = notification({
      vault_id: 'vault-1',
      notification_type: 'combat_defeat',
      message: 'Defence lost. +30 XP per survivor.',
      meta_data: { raid_id: 'raid-1', xp_per_survivor: 30 },
    })
    await deliver(payload, { times: 2 })
    expect(toastsWith(payload.message)).toHaveLength(1)
    useEnvoyStore().announceRaid('vault-1', 'raid-1', 'Repeated poll')
    expect(toastsWith('Repeated poll')).toHaveLength(0)
    expect(toastsWith(payload.message)[0].count).toBe(1)
  })

  it('recovers unread raid XP on sign-in without announcing a launch or an old result', async () => {
    const meta = { raid_id: 'raid-2', xp_per_survivor: 60 }
    await mountBell([
      notification({
        id: '1',
        vault_id: 'vault-1',
        notification_type: 'combat_victory',
        message: 'Won 60 XP',
        meta_data: meta,
      }),
      notification({
        id: '2',
        notification_type: 'combat_started',
        message: 'Incoming',
        meta_data: { raid_id: 'raid-3' },
      }),
      notification({
        id: '3',
        vault_id: 'vault-1',
        notification_type: 'combat_defeat',
        message: 'Old',
        is_read: true,
        meta_data: { ...meta, raid_id: 'raid-4' },
      }),
    ])
    expect(toastsWith('Won 60 XP')).toHaveLength(1)
    expect(toastsWith('Incoming')).toHaveLength(0)
    expect(toastsWith('Old')).toHaveLength(0)
  })

  it('announces a vault caps award once across duplicate deliveries', async () => {
    const payload = notification({
      notification_type: 'achievement_unlocked',
      message: 'A wanderer gifted the vault 45 caps before moving on!',
      meta_data: { event_type: 'wanderer', caps: 45 },
    })
    await deliver(payload, { times: 2 })
    expect(toastsWith(payload.message).map((toast) => toast.count)).toEqual([1])
  })

  it('toasts a site discovery once when the transport delivers it twice', async () => {
    const payload = notification({
      notification_type: 'exploration_update',
      message: 'Lucy found Red Rocket. Enter before arriving home.',
      meta_data: { event: 'site_found', exploration_id: 'exp-1', site_id: 'red_rocket' },
    })

    await deliver(payload, { times: 2 })
    const reports = useToast().toasts.value.filter((toast) =>
      toast.message.includes('found Red Rocket')
    )
    expect(reports).toHaveLength(1)
    expect(reports[0].count).toBe(1)
  })
  it('offers the waiting quest once across duplicate deliveries', async () => {
    const payload = notification({
      notification_type: 'quest_complete',
      vault_id: 'vault-1',
      message: 'Enter Wonders of Science to guide the party through the rooms.',
      meta_data: {
        event: 'quest_waiting',
        phase: 'waiting',
        quest_id: 'q1',
        ready_to_claim: false,
      },
    })
    await deliver(payload, { times: 2 })
    const reports = toastsWith(payload.message)
    expect(reports.map((toast) => toast.count)).toEqual([1])
    expect(reports[0].action?.label).toBe('View quest')
    // The rooms are still ahead, so arrival is not celebrated as a finished quest.
    expect(useVaultBoyFeedback().current.value).toBeNull()
    reports[0].action?.run()
    expect(mockPush).toHaveBeenCalledWith('/vault/vault-1/quests')
  })
  it('lets the site discovery toast open the offered site', async () => {
    await deliver(
      notification({
        notification_type: 'exploration_update',
        vault_id: 'vault-1',
        message: 'Lucy found Red Rocket. Enter before the dweller arrives home.',
        meta_data: { event: 'site_found', exploration_id: 'exp-1', site_id: 'red_rocket' },
      })
    )
    const report = useToast().toasts.value.find((toast) =>
      toast.message.includes('found Red Rocket')
    )
    expect(report?.action?.label).toBe('Explore site')

    report?.action?.run()
    expect(mockPush).toHaveBeenCalledWith('/vault/vault-1/exploration/exp-1?siteId=red_rocket')
  })
  it('lets the tollbooth toast open the stopped explorer to answer it', async () => {
    await deliver(
      notification({
        notification_type: 'exploration_update',
        vault_id: 'vault-1',
        message: 'Lucy is stopped at a raider tollbooth: 20 caps to pass.',
        meta_data: { event: 'tollbooth', exploration_id: 'exp-1', booth_id: 'booth-a', toll: 20 },
      })
    )
    const report = useToast().toasts.value.find((toast) => toast.message.includes('tollbooth'))
    expect(report?.variant).toBe('warning')
    expect(report?.action?.label).toBe('Answer')

    report?.action?.run()
    expect(mockPush).toHaveBeenCalledWith('/vault/vault-1/exploration/exp-1')
  })
  it.each([
    ['objective_completed', 'objectiveReady'],
    ['level_up', 'levelUp'],
    ['training_complete', 'trainingComplete'],
    ['radio_new_dweller', 'radioRecruit'],
    ['resource_low', 'resourceLow'],
  ])('plays one %s cue when a notification is delivered twice', async (type, sound) => {
    const play = vi.spyOn(audioManager, 'play').mockImplementation(() => {})

    const wrapper = await deliver(notification({ notification_type: type }), { times: 2 })
    expect(play).toHaveBeenCalledExactlyOnceWith(sound, 'ui')
    await openBell(wrapper)
    expect(wrapper.findAll('[data-notification-id="n1"]')).toHaveLength(1)
  })
  it('does not throw on the watcher getter for a signed-in SSE event', async () => {
    const wrapper = await deliver(baseNotification)
    expect(errorSpy).not.toHaveBeenCalled()
    await openBell(wrapper)
    expect(wrapper.text()).toContain('Level Up!')
    expect(wrapper.text()).toContain('A dweller reached a new level')
  })
  it.each([
    { event: 'child_adopted', toastCount: 1 },
    { event: 'partner', toastCount: 0 },
  ])(
    'announces adoption without toasting other relationship events ($event)',
    async ({ event, toastCount }) => {
      const payload = notification({
        id: 'adopted-child',
        notification_type: 'relationship_formed',
        meta_data: { event },
        message: 'Alice and Bob adopted Lucy.',
        from_dweller_id: 'child-1',
        vault_id: 'vault-1',
      })

      const wrapper = await deliver(payload, { times: 2 })
      const matching = toastsWith(payload.message)
      expect(matching).toHaveLength(toastCount)
      if (toastCount) expect(matching[0].count).toBe(1)
      await openBell(wrapper)
      expect(wrapper.text()).toContain(payload.message)
    }
  )
  it.each(['Training continues', 'Goal reached', 'Training complete'])(
    'shows the %s outcome in both toast and bell',
    async (outcome) => {
      const message = `Strength +1 (6). ${outcome}.`

      const wrapper = await deliver({
        id: 'training-notification',
        vault_id: 'vault-1',
        notification_type: 'training_complete',
        title: `Lucy — ${outcome}`,
        message,
        priority: 'normal',
        created_at: '2026-10-21T12:00:00',
        meta_data: {},
      })
      expect(toastsWith(message)).toHaveLength(1)
      await openBell(wrapper)
      expect(wrapper.text()).toContain(message)
    }
  )

  // One row per notification type: [type, title, message, icon?, meta?].
  type NoticeRow = [
    type: string,
    title: string,
    message: string,
    icon?: string,
    meta?: Record<string, unknown>,
  ]
  it.each<NoticeRow>([
    [
      'hazard_team_joined',
      'Hazard Team Joined',
      'Jane Doe joined the fire team',
      undefined,
      { dweller_id: 'd1', dweller_name: 'Jane Doe', team: 'fire', status: 'active' },
    ],
    [
      'arena_morale_boost',
      'Arena morale boost',
      'Arena show lifted vault morale',
      undefined,
      { room_id: 'arena-1' },
    ],
    [
      'quest_complete',
      'Quest Party Returned',
      "'A Pier into the Future' party has returned! Rewards are ready to claim.",
      'mdi:treasure-chest',
      { quest_id: 'quest-1', quest_title: 'A Pier into the Future', ready_to_claim: true },
    ],
    [
      'location_cleared',
      'Megaton cleared',
      'Megaton has been cleared. It will be ready to loot again soon.',
      'mdi:flag-checkered',
    ],
    [
      'location_ready',
      'Megaton ready',
      'Megaton is ready to be cleared again.',
      'mdi:map-marker-check',
    ],
    [
      'world_event_started',
      'Week of the Raider begins',
      'Week of the Raider begins. Raiders carry their haul with them.',
    ],
    [
      'world_event_completed',
      'Week of the Raider is over',
      'Week of the Raider is over: the shared bounty paid your vault 200 caps.',
    ],
    ['objective_completed', 'Objective Complete', 'Objective complete: Scrap 1 Baseball bat'],
    ['objectives_refreshed', 'Objective Complete', 'Objective complete: Scrap 1 Baseball bat'],
    [
      'storage_item_degraded',
      'Storage maintenance',
      'A stored weapon changed catalog variant',
      'mdi:tools',
    ],
    [
      'storage_item_upgraded',
      'Storage maintenance',
      'A stored weapon changed catalog variant',
      'mdi:arrow-up-bold',
    ],
  ])('announces %s in the toast and the bell', async (type, title, message, icon, meta) => {
    const wrapper = await deliver(
      notification({
        notification_type: type,
        title,
        message,
        meta_data: meta ?? {},
      })
    )
    expect(toastsWith(message)).toHaveLength(1)
    await openBell(wrapper)
    expect(wrapper.text()).toContain(title)
    expect(wrapper.text()).toContain(message)
    if (icon) expect(wrapper.find(`[data-icon="${icon}"]`).exists()).toBe(true)
  })
  it('surfaces an exploration completion off the exploration routes', async () => {
    removePendingReport('exp-1')
    const message = 'Lucy MacLean returned with 120 caps'

    await deliver({
      id: 'n3',
      notification_type: 'exploration_complete',
      title: 'Exploration Complete',
      message,
      vault_id: 'vault-1',
      meta_data: {
        exploration_id: 'exp-1',
        dweller_id: 'd1',
        dweller_name: 'Lucy MacLean',
        rewards: { caps: 120, items: [], experience: 40, distance: 3 },
      },
    })
    expect(toastsWith(message)).toHaveLength(1)
    const { pendingReports } = usePendingReports('vault-1')
    expect(pendingReports.value.some((report) => report.explorationId === 'exp-1')).toBe(true)
  })
  it('does not toast a quest_complete notification that is not ready to claim', async () => {
    const wrapper = await deliver({
      id: 'n5',
      notification_type: 'quest_complete',
      title: 'Quest Party Returned',
      message: "'A Pier into the Future' party has returned! Rewards are ready to claim.",
      priority: 'high',
      created_at: '2026-08-11T12:00:00',
      vault_id: 'vault-1',
      meta_data: {
        quest_id: 'quest-1',
        quest_title: 'A Pier into the Future',
        phase: 'returned',
        ready_to_claim: false,
        vault_id: 'vault-1',
      },
    })

    expect(
      useToast().toasts.value.some((toast) => toast.message.includes('party has returned'))
    ).toBe(false)
    await openBell(wrapper)
    expect(wrapper.text()).toContain('Quest Party Returned')
  })
  // A failed arrival is a quest outcome too (progression red line), so it must not stay bell-only.
  it('toasts a failed quest arrival as a warning', async () => {
    await deliver({
      id: 'n6',
      notification_type: 'quest_complete',
      title: 'Quest Failed',
      message:
        "'Raider Camp': The overpass was occupied. The party is home and the quest can be retried.",
      priority: 'high',
      created_at: '2026-08-11T12:00:00',
      vault_id: 'vault-1',
      meta_data: {
        quest_id: 'quest-1',
        quest_title: 'Raider Camp',
        phase: 'failed',
        ready_to_claim: false,
        vault_id: 'vault-1',
      },
    })

    const toast = useToast().toasts.value.find((entry) => entry.message.includes('Raider Camp'))
    expect(toast?.variant).toBe('warning')
    expect(toast?.message).toContain('The overpass was occupied.')
  })
  it('does not throw on the watcher getter when unauthenticated', async () => {
    fetchMock.mockResolvedValue(createMockResponse([], { hang: true }))
    await settle()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(errorSpy).not.toHaveBeenCalled()
  })
  it('handles a notification event with null payload data without throwing', async () => {
    signedIn()
    fetchMock.mockResolvedValue(
      createMockResponse([encodeSse('null', 'notification')], { hang: true })
    )
    const wrapper = await settle()
    expect(errorSpy).not.toHaveBeenCalled()
    await openBell(wrapper)
    expect(wrapper.text()).toContain("You're all caught up")
  })
  it('handles token change mid-lifecycle (login while mounted) without throwing', async () => {
    fetchMock.mockResolvedValue(
      createMockResponse(
        [encodeSse(JSON.stringify({ notification: baseNotification }), 'notification')],
        { hang: true }
      )
    )

    const wrapper = await settle()
    signedIn()
    await vi.advanceTimersByTimeAsync(0)
    await flushPromises()
    expect(fetchMock).toHaveBeenCalled()
    expect(errorSpy).not.toHaveBeenCalled()
    await openBell(wrapper)
    expect(wrapper.text()).toContain('Level Up!')
  })
})

describe('NotificationBell popup accessibility', () => {
  it('constrains the popup to the viewport and wires the bell/popup ARIA', async () => {
    const wrapper = await mountBell([informationalNotification])
    const bell = bellButton(wrapper)

    expect(bell.attributes('aria-expanded')).toBe('false')
    expect(bell.attributes('aria-controls')).toBe('notifications-popup')
    await openBell(wrapper)
    const popup = wrapper.get('[role="dialog"]')
    expect(popup.attributes('id')).toBe('notifications-popup')
    expect(popup.attributes('aria-label')).toBe('Notifications')
    // jsdom has no CSS pipeline, so the viewport clamp is asserted on the class attr.
    expect(popup.attributes('class')).toMatch(/w-\[min\(24rem,calc\(100vw_-_1rem\)\)\]/)
    expect(popup.attributes('class')).not.toMatch(/(^|\s)w-96(\s|$)/)
    expect(wrapper.get('.notification-backdrop').attributes('aria-hidden')).toBe('true')
    expect(bell.attributes('aria-expanded')).toBe('true')
    await bell.trigger('click')
    await settleClose()
    expect(bell.attributes('aria-expanded')).toBe('false')
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
  })
  it.each(['Escape', 'backdrop'] as const)(
    'closes on %s and returns focus to the bell',
    async (how) => {
      const wrapper = await mountAndOpen([informationalNotification])
      expect(document.activeElement).toBe(wrapper.get('[role="dialog"]').element)
      if (how === 'Escape') window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      else await wrapper.get('.notification-backdrop').trigger('click')
      await settleClose()
      expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
      expect(document.activeElement).toBe(bellButton(wrapper).element)
    }
  )
  it('refreshes its unread count when a message is marked read in the full inbox', async () => {
    const items = [{ ...informationalNotification }]
    const wrapper = await mountBell(items)
    vi.mocked(axios.patch).mockImplementation(() => {
      items[0]!.is_read = true
      return Promise.resolve({ data: {} })
    })
    await useNotificationInboxStore().markRead('info-1')
    await flushPromises()
    expect(wrapper.findAll('span').some((span) => span.text() === '1')).toBe(false)
    await openBell(wrapper)
    expect(inBell(wrapper, 'info-1')).toBe(false)
  })
  it('loads the twenty most recent notifications across all vaults', async () => {
    useVaultStore().activeVaultId = 'vault-1'
    await mountBell([informationalNotification])
    expect(axios.get).toHaveBeenCalledWith(
      '/api/v1/notifications/',
      expect.objectContaining({ params: expect.objectContaining({ limit: 20 }) })
    )
    const listCall = vi
      .mocked(axios.get)
      .mock.calls.find(([url]) => url === '/api/v1/notifications/')
    expect(listCall?.[1]?.params?.vault_id).toBeUndefined()
    // Read rows leave the bell; the full history lives on the notifications page.
    expect(listCall?.[1]?.params?.is_read).toBe(false)
  })
  it('renders rows owned by the inbox store without fetching a second list', async () => {
    signedIn()
    fetchMock.mockResolvedValue(createMockResponse([], { hang: true }))
    vi.mocked(axios.get).mockImplementation((url) =>
      String(url).includes('unread-count')
        ? Promise.resolve({ data: { count: 1 } })
        : Promise.resolve({ data: [] })
    )
    useNotificationInboxStore().receiveNotification({
      ...notification({
        id: 'store-owned',
        vault_id: 'vault-1',
        from_dweller_id: null,
        title: 'Store owned',
        message: 'The inbox store owns this row',
        is_read: false,
        is_dismissed: false,
        user_id: 'user-1',
        read_at: null,
      }),
    })
    const wrapper = await settle()
    const listRequests = () =>
      vi.mocked(axios.get).mock.calls.filter(([url]) => url === '/api/v1/notifications/')
    const before = listRequests().length

    await openBell(wrapper)
    expect(listRequests()).toHaveLength(before)
    expect(rowText(wrapper, 'store-owned')).toContain('Store owned')
  })
  it('marks notifications across all vaults read and clears the badge', async () => {
    useVaultStore().activeVaultId = 'vault-1'
    const items = [{ ...actionableNotification }, { ...informationalNotification }]
    const wrapper = await mountAndOpen(items)
    vi.mocked(axios.post).mockImplementation((url) => {
      if (url === '/api/v1/notifications/mark-all-read') {
        for (const item of items) item.is_read = true
      }
      return Promise.resolve({ data: {} })
    })

    await markAllRead(wrapper)
    expect(axios.post).toHaveBeenCalledOnce()
    const [url, body, config] = vi.mocked(axios.post).mock.calls[0]
    expect(url).toBe('/api/v1/notifications/mark-all-read')
    expect(body).toEqual({})
    expect(config?.params?.vault_id).toBeUndefined()
    expect(inBell(wrapper, 'act-1')).toBe(false)
    expect(inBell(wrapper, 'info-1')).toBe(false)
    expect(bellBadge(wrapper)).toBe('')
  })
  it('guards the unread count across session changes', async () => {
    const auth = useAuthStore()
    auth.token = 'previous-session'
    auth.user = { id: 'same-account' } as NonNullable<typeof auth.user>
    const finish = gatedUnreadCount()
    const wrapper = mount(NotificationBell)
    await flushPromises()

    // A logout discards the in-flight count...
    auth.token = null
    await flushPromises()
    finish(9)
    await flushPromises()
    expect(bellBadge(wrapper)).toBe('')
    auth.token = 'refreshed-token'
    await vi.advanceTimersByTimeAsync(0)
    await flushPromises()
    expect(auth.user?.id).toBe('same-account')
    expect(bellBadge(wrapper)).toBe('5')
  })
  it('reloads the initial unread count when the same account rotates its token', async () => {
    const auth = useAuthStore()
    auth.token = 'initial-token'
    auth.user = { id: 'same-account' } as NonNullable<typeof auth.user>
    const finish = gatedUnreadCount()
    const wrapper = mount(NotificationBell)

    // No logout in between: the token rotates for the same account while a count is in flight,
    // so the stale response must lose to the reloaded count rather than win by arriving last.
    auth.token = 'refreshed-token'
    await vi.advanceTimersByTimeAsync(0)
    await flushPromises()
    finish(9)
    await flushPromises()
    expect(auth.user?.id).toBe('same-account')
    expect(bellBadge(wrapper)).toBe('5')
  })
  it.each([false, true])(
    'scopes pending mark-all results to the same account (%s)',
    async (sameAccount) => {
      const wrapper = await mountAndOpen([{ ...informationalNotification }])
      const auth = useAuthStore()
      auth.user = { id: 'initial-account' } as NonNullable<typeof auth.user>
      let finish!: (value: { data: object }) => void
      vi.mocked(axios.post).mockReturnValueOnce(
        new Promise((resolve) => {
          finish = resolve
        })
      )

      await markAllRead(wrapper)
      expect(axios.post).toHaveBeenCalledOnce()
      const nextNotification = notification({
        ...informationalNotification,
        id: 'next-account-notification',
        title: 'Next account alert',
      })
      mockNotificationList([nextNotification])
      fetchMock.mockImplementation(async () =>
        createMockResponse(
          [encodeSse(JSON.stringify({ notification: nextNotification }), 'notification')],
          { hang: true }
        )
      )
      auth.user = {
        id: sameAccount ? 'initial-account' : 'next-account',
      } as NonNullable<typeof auth.user>
      auth.token = 'next-account-token'
      await vi.advanceTimersByTimeAsync(0)
      await flushPromises()
      expect(inBell(wrapper, 'next-account-notification')).toBe(true)
      expect(bellBadge(wrapper)).toBe('1')
      if (sameAccount) mockNotificationList([{ ...nextNotification, is_read: true }])
      finish({ data: {} })
      await flushPromises()
      expect(inBell(wrapper, 'next-account-notification')).toBe(!sameAccount)
      expect(bellBadge(wrapper)).toBe(sameAccount ? '' : '1')
    }
  )
  it.each(['single', 'all'])(
    'updates retained bell rows after a %s read with separate server objects',
    async (action) => {
      const server = Array.from({ length: 20 }, (_, i) => ({
        ...actionableNotification,
        id: `older-${i + 1}`,
        title: `Older ${i + 1}`,
      }))
      const newest = { ...actionableNotification, id: 'newest', title: 'Newest' }
      signedIn('signed-in')
      vi.mocked(axios.get).mockImplementation(async (url) => ({
        data: String(url).includes('unread-count')
          ? { count: server.filter((item) => !item.is_read).length }
          : server.slice(0, 20).map((item) => ({ ...item })),
      }))
      vi.mocked(axios.patch).mockImplementation(async () => {
        server.find((item) => item.id === 'older-20')!.is_read = true
        return { data: {} }
      })
      vi.mocked(axios.post).mockImplementation(async () => {
        for (const item of server) item.is_read = true
        return { data: {} }
      })
      fetchMock.mockResolvedValue(
        createMockResponse([encodeSse(JSON.stringify({ notification: newest }), 'notification')], {
          hang: true,
        })
      )
      const wrapper = await settle()
      server.unshift(newest)
      await openBell(wrapper)
      expect(wrapper.findAll('[data-notification-id]')).toHaveLength(21)
      expect(inBell(wrapper, 'older-20')).toBe(true)

      if (action === 'all') await markAllRead(wrapper)
      else {
        await wrapper.get('[data-notification-id="older-20"]').trigger('click')
        await flushPromises()
        await openBell(wrapper)
      }
      expect(inBell(wrapper, 'older-20')).toBe(false)
    }
  )
  it('replaces a folded level-up row instead of counting a second unread', async () => {
    const first = { ...actionableNotification, id: 'lvl-1', title: 'Amy Leveled Up!' }
    const digest = { ...actionableNotification, id: 'lvl-2', title: '2 dwellers leveled up' }
    signedIn()
    mockNotificationList([])
    fetchMock.mockResolvedValue(
      createMockResponse(
        [
          encodeSse(JSON.stringify({ notification: first }), 'notification'),
          encodeSse(JSON.stringify({ notification: digest, supersedes: 'lvl-1' }), 'notification'),
        ],
        { hang: true }
      )
    )
    const arrivals = vi.spyOn(useNotificationInboxStore(), 'noteUnreadArrival')
    const wrapper = await settle()
    await openBell(wrapper)

    expect(inBell(wrapper, 'lvl-1')).toBe(false)
    expect(rowText(wrapper, 'lvl-2')).toContain('2 dwellers leveled up')
    expect(arrivals).toHaveBeenCalledOnce()
  })
  it('renders actionable notifications as buttons and informational ones as content', async () => {
    const wrapper = await mountAndOpen([actionableNotification, informationalNotification])

    const actionableRow = wrapper.get('[data-notification-id="act-1"]')
    expect(actionableRow.element.tagName).toBe('BUTTON')
    expect(actionableRow.attributes('type')).toBe('button')
    expect(actionableRow.find('[data-icon="mdi:chevron-right"]').exists()).toBe(true)
    const informationalRow = wrapper.get('[data-notification-id="info-1"]')
    expect(informationalRow.element.tagName).toBe('DIV')
    expect(informationalRow.attributes('type')).toBeUndefined()
    expect(informationalRow.text()).toContain('Informational Note')
    expect(informationalRow.find('[data-icon="mdi:chevron-right"]').exists()).toBe(false)
    await informationalRow.trigger('click')
    await flushPromises()
    expect(axios.patch).not.toHaveBeenCalled()
    expect(wrapper.find('[role="dialog"]').exists()).toBe(true)
    await actionableRow.trigger('click')
    await settleClose()
    expect(axios.patch).toHaveBeenCalledWith('/api/v1/notifications/act-1/read', {})
    expect(mockPush).toHaveBeenCalledWith('/vault/vault-1/dwellers')
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    expect(document.activeElement).toBe(bellButton(wrapper).element)
  })
  it('navigates and closes while the read request is still pending', async () => {
    const wrapper = await mountAndOpen([{ ...actionableNotification }])
    let resolvePatch!: (value: { data: object }) => void
    let settled = false
    vi.mocked(axios.patch).mockReturnValueOnce(
      new Promise((resolve) => {
        resolvePatch = (value) => {
          settled = true
          resolve(value)
        }
      })
    )

    await wrapper.get('[data-notification-id="act-1"]').trigger('click')
    await settleClose()
    expect(mockPush).toHaveBeenCalledWith('/vault/vault-1/dwellers')
    expect(settled).toBe(false)
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    expect(axios.patch).toHaveBeenCalledWith('/api/v1/notifications/act-1/read', {})
    expect(bellBadge(wrapper)).toBe('')
    resolvePatch({ data: {} })
    await flushPromises()
  })
  it('renders the unread badge in the default theme color', async () => {
    const wrapper = await mountBell([informationalNotification])
    expect(bellButton(wrapper).attributes('aria-label')).toBe('Notifications 1 unread')
    const badge = wrapper.findAll('span').find((span) => span.text() === '1')
    // jsdom has no CSS pipeline: the translucent danger wash is unreadable on
    // the dark CRT shell, so the contrast requirement is pinned on the class attr.
    const badgeClass = badge?.attributes('class') ?? ''
    expect(badgeClass).toMatch(/(^|\s)bg-theme-primary(\s|$)/)
    expect(badgeClass).not.toMatch(/bg-danger\/20/)
    expect(badgeClass).toMatch(/(^|\s)text-black(\s|$)/)
  })
  it('drops a delayed rush notification scheduled under a previous session', async () => {
    const auth = useAuthStore()
    signedIn()
    auth.user = { id: 'user-a' } as NonNullable<typeof auth.user>
    useVaultStore().activeVaultId = 'vault-1'
    mockNotificationList([])
    const message = 'Rush succeeded'
    await deliver(rushNotification('rush-1'), { attachTo: document.body })

    auth.user = { id: 'user-b' } as NonNullable<typeof auth.user>
    await vi.advanceTimersByTimeAsync(3000)
    await flushPromises()
    expect(
      useNotificationInboxStore().recentNotifications.some((item) => item.id === 'rush-1')
    ).toBe(false)
    expect(toastsWith(message)).toHaveLength(0)
  })
  it('keeps the immediate rush row and cancels its delayed toast on unmount', async () => {
    mockNotificationList([])
    useVaultStore().activeVaultId = 'vault-1'
    const wrapper = await deliver(rushNotification('rush-2'), { attachTo: document.body })
    expect(useNotificationInboxStore().recentNotifications[0]?.id).toBe('rush-2')
    wrapper.unmount()
    await vi.advanceTimersByTimeAsync(3000)
    await flushPromises()
    expect(toastsWith('Rush succeeded')).toHaveLength(0)
  })
})

describe('NotificationBell election result', () => {
  it('toasts an election result', async () => {
    const message = 'Nora is elected Overseer with 4 of 7 votes.'

    await deliver(
      notification({
        notification_type: 'overseer_elected',
        vault_id: 'vault-a',
        title: 'Election results',
        message,
      })
    )

    expect(toastsWith(message)).toHaveLength(1)
  })
})
