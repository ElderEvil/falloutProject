import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { defineComponent } from 'vue'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouterMock } from '../../helpers/mocks'
import { useHappinessDashboard } from '@/modules/vault/composables/useHappinessDashboard'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import { useIncidentStore } from '@/modules/combat/stores/incident'
import { useVaultStore } from '@/modules/vault/stores/vault'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'

vi.mock('vue-router', () => createRouterMock({ params: { id: 'vault-1' } }))

type DashboardApi = ReturnType<typeof useHappinessDashboard>

let api: DashboardApi

/** The composable needs a component scope for its store subscriptions. */
function mountDashboard(
  dwellers: DwellerShort[] = [],
  options: Omit<Parameters<typeof useHappinessDashboard>[0], 'dwellers'> = {}
) {
  mount(
    defineComponent({
      setup() {
        api = useHappinessDashboard({ dwellers: () => dwellers, ...options })
        return () => null
      },
    })
  )
}

const dweller = (overrides: Partial<DwellerShort> = {}): DwellerShort =>
  ({
    id: 'dweller-1',
    status: 'working',
    health: 100,
    max_health: 100,
    radiation: 0,
    happiness: 80,
    ...overrides,
  }) as DwellerShort

function seedVault(overrides: Record<string, unknown> = {}) {
  useVaultStore().loadedVaults['vault-1'] = {
    id: 'vault-1',
    happiness: 80,
    dweller_count: 4,
    power: 100,
    power_max: 100,
    food: 100,
    food_max: 100,
    water: 100,
    water_max: 100,
    radio_mode: 'off',
    ...overrides,
  } as never
}

describe('useHappinessDashboard', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })

  it('keeps the dashboard null until the vault is loaded', () => {
    mountDashboard([dweller()])

    expect(api.happinessDashboardData.value).toBeNull()
  })

  it('returns the full field set the two views read', () => {
    seedVault()
    mountDashboard([dweller()])

    expect(Object.keys(api.happinessDashboardData.value!).sort()).toEqual(
      [
        'activeIncidentCount',
        'careDwellerCount',
        'distribution',
        'dwellerCount',
        'idleDwellerCount',
        'irradiatedDwellerCount',
        'lowResourceCount',
        'radioHappinessMode',
        'severelyIrradiatedDwellerCount',
        'vaultHappiness',
      ].sort()
    )
  })

  it('derives the vault numbers and population counts without changing them', () => {
    seedVault({ radio_mode: 'happiness' })
    const incidents = useIncidentStore()
    incidents.activeIncidentIds = ['incident-1']
    incidents.incidents.set('incident-1', { id: 'incident-1' } as never)
    mountDashboard([
      dweller({ id: 'a', status: 'idle', happiness: 90 }),
      dweller({ id: 'b', radiation: 20, health: 60, happiness: 60 }),
      dweller({ id: 'c', radiation: 90, max_health: 100, happiness: 30 }),
      dweller({ id: 'd', status: 'dead', radiation: 0, health: 0, happiness: 10 }),
    ])

    expect(api.happinessDashboardData.value).toMatchObject({
      vaultHappiness: 80,
      dwellerCount: 4,
      idleDwellerCount: 1,
      activeIncidentCount: 1,
      radioHappinessMode: true,
      irradiatedDwellerCount: 2,
      severelyIrradiatedDwellerCount: 1,
      careDwellerCount: 2,
    })
    expect(api.happinessDashboardData.value!.distribution).toEqual({
      high: 1,
      medium: 1,
      low: 1,
      critical: 1,
    })
  })

  it('counts a resource as low only below 30% of capacity', () => {
    seedVault({ power: 30, food: 30, water: 30 })
    mountDashboard()

    expect(api.happinessDashboardData.value!.lowResourceCount).toBe(0)

    seedVault({ power: 29, food: 30, water: 30 })
    expect(api.happinessDashboardData.value!.lowResourceCount).toBe(1)

    seedVault({ power: 0, food: 29.9, water: 0 })
    expect(api.happinessDashboardData.value!.lowResourceCount).toBe(3)
  })

  it('uses a supplied distribution instead of re-deriving it', () => {
    seedVault()
    const supplied = { high: 1, medium: 0, low: 0, critical: 0 }
    mountDashboard([dweller({ happiness: 10 })], { distribution: () => supplied })

    expect(api.happinessDashboardData.value!.distribution).toBe(supplied)
  })

  it('distributes recovery supplies once and only with a token', async () => {
    seedVault()
    mountDashboard()
    const medical = useDwellerStore().medical
    const distribute = vi
      .spyOn(medical, 'distributeRecoverySupplies')
      .mockResolvedValue(undefined as never)

    await api.handleTreatIrradiated()
    expect(distribute).not.toHaveBeenCalled()

    const auth = useAuthStore()
    auth.token = 'test-token'

    let release!: () => void
    distribute.mockImplementation(
      () => new Promise<void>((resolve) => (release = resolve)) as never
    )

    const running = api.handleTreatIrradiated()
    expect(api.treatingDwellers.value).toBe(true)

    // A second press while the first is in flight must not fire again.
    await api.handleTreatIrradiated()
    expect(distribute).toHaveBeenCalledTimes(1)
    expect(distribute).toHaveBeenCalledWith('vault-1')

    release()
    await running
    expect(api.treatingDwellers.value).toBe(false)
  })
})
