import type { Outfit } from '@/modules/combat/models/equipment'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createToastMock } from '../helpers/mocks'
import { createPinia, setActivePinia } from 'pinia'
import * as equipmentService from '@/modules/combat/services/equipment'
import { useEquipmentStore } from '@/modules/combat/stores/equipment'
import { useDwellerFilterStore } from '@/modules/dwellers/stores/dwellerFilter'
import { useVaultStore } from '@/modules/vault/stores/vault'

vi.mock('@/modules/combat/services/equipment')

const toastMock = createToastMock()
vi.mock('@/core/composables/useToast', () => ({
  useToast: () => toastMock,
}))

const backendError = (detail: string) => ({ response: { status: 400, data: { detail } } })

type Store = ReturnType<typeof useEquipmentStore>

describe('equipment store error feedback', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it.each([
    [
      'equipping a weapon',
      equipmentService.equipWeapon,
      (store: Store) => store.equipWeapon('d1', 'w1'),
      'Weapon is broken',
      'Failed to equip weapon: Weapon is broken',
    ],
    [
      'unequipping a weapon',
      equipmentService.unequipWeapon,
      (store: Store) => store.unequipWeapon('w1'),
      'Weapon is locked',
      'Failed to unequip weapon: Weapon is locked',
    ],
    [
      'equipping an outfit',
      equipmentService.equipOutfit,
      (store: Store) => store.equipOutfit('d1', 'o1'),
      'Outfit is torn',
      'Failed to equip outfit: Outfit is torn',
    ],
    [
      'unequipping an outfit',
      equipmentService.unequipOutfit,
      (store: Store) => store.unequipOutfit('o1'),
      'Outfit is locked',
      'Failed to unequip outfit: Outfit is locked',
    ],
  ] as [string, () => unknown, (store: Store) => Promise<unknown>, string, string][])(
    'emits one toast with the backend detail when %s fails',
    async (_, service, trigger, detail, message) => {
      const store = useEquipmentStore()
      vi.mocked(service).mockRejectedValueOnce(backendError(detail))

      const result = await trigger(store)

      expect(result).toBeNull()
      expect(toastMock.error).toHaveBeenCalledTimes(1)
      expect(toastMock.error).toHaveBeenCalledWith(message)
      expect(toastMock.success).not.toHaveBeenCalled()
    }
  )

  it('clears the equipped slot on a bodyless success without waiting for roster reads', async () => {
    const store = useEquipmentStore()
    useVaultStore().activeVaultId = 'vault-a'
    const filter = useDwellerFilterStore()
    const weapon = { id: 'w1', dweller_id: 'd1' }
    filter.detailedDwellers.d1 = { id: 'd1', weapon } as never
    store.weapons = [weapon] as never
    let finish!: () => void
    vi.spyOn(filter, 'refreshDwellerProjections').mockReturnValue(
      new Promise<void>((resolve) => {
        finish = resolve
      })
    )
    vi.mocked(equipmentService.unequipWeapon).mockResolvedValueOnce(undefined)
    const pending = store.unequipWeapon('w1', 'd1')
    await vi.waitFor(() => expect(filter.detailedDwellers.d1?.weapon).toBeNull())
    expect(store.getAvailableWeapons()).toEqual([{ id: 'w1', dweller_id: null }])
    expect(await pending).toBe(true)
    finish()
  })

  it('suppresses success when switching vaults during roster refresh', async () => {
    const store = useEquipmentStore()
    useVaultStore().activeVaultId = 'vault-a'
    vi.spyOn(useDwellerFilterStore(), 'refreshDwellerProjections').mockImplementation(async () => {
      useVaultStore().activeVaultId = 'vault-b'
    })
    vi.mocked(equipmentService.equipOutfit).mockResolvedValueOnce({
      id: 'o1',
      name: 'Lab coat',
      dweller_id: 'd1',
    } as Outfit)
    expect(await store.equipOutfit('d1', 'o1')).toBeNull()
    expect(toastMock.success).not.toHaveBeenCalled()
  })

  it('refreshes dweller projections after equipping an outfit so rooms update immediately', async () => {
    const store = useEquipmentStore()
    useVaultStore().activeVaultId = 'vault-a'
    const filters = useDwellerFilterStore()
    const refresh = vi.spyOn(filters, 'refreshDwellerProjections').mockResolvedValue(undefined)
    vi.mocked(equipmentService.equipOutfit).mockResolvedValueOnce({
      id: 'o1',
      name: 'Lab coat',
      dweller_id: 'd1',
    } as Outfit)

    await store.equipOutfit('d1', 'o1')

    expect(refresh).toHaveBeenCalledWith('vault-a')
    refresh.mockRestore()
  })
})
