import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'
import { createPinia, setActivePinia } from 'pinia'
import { effectScope, ref } from 'vue'
import { useDoorHold } from '@/modules/combat/composables/useDoorHold'
import { useVaultStore } from '@/modules/vault/stores/vault'

const raid = { start_time: '2026-12-25T12:00:15Z' }
let scope: ReturnType<typeof effectScope>

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-25T12:00:00Z') })
  setActivePinia(createPinia())
  scope = effectScope()
})
afterEach(() => {
  scope.stop()
  vi.useRealTimers()
})

it('counts down to the moment the attackers break in', () => {
  const hold = scope.run(() => useDoorHold(() => raid))!
  expect(hold.value).toBe(15)
  vi.advanceTimersByTime(10_000)
  expect(hold.value).toBe(5)
  vi.advanceTimersByTime(60_000)
  expect(hold.value).toBe(0)
})

it('stands still while the vault is paused', () => {
  useVaultStore().gameState = { is_paused: true, paused_at: '2026-12-25T12:00:03Z' } as never
  const hold = scope.run(() => useDoorHold(() => raid))!
  vi.advanceTimersByTime(60_000)
  expect(hold.value).toBe(12)
})

it.each([5, 60])(
  'keeps its time on resume after %i s until the shifted clock arrives',
  (pausedFor) => {
    const vault = useVaultStore()
    vault.gameState = { is_paused: true, paused_at: '2026-12-25T12:00:00Z' } as never
    const attack = ref(raid)
    const hold = scope.run(() => useDoorHold(() => attack.value))!
    vi.advanceTimersByTime(pausedFor * 1000)

    vault.gameState = { ...vault.gameState, is_paused: false, paused_at: null } as never
    expect(hold.value).toBe(15)

    attack.value = { start_time: new Date(Date.now() + 15_000).toISOString() }
    expect(hold.value).toBe(15)
    vi.advanceTimersByTime(15_000)
    expect(hold.value).toBe(0)
  }
)

it('holds nothing without an attack', () => {
  expect(scope.run(() => useDoorHold(() => undefined))!.value).toBe(0)
})
