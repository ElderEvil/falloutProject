import { mount, flushPromises } from '@vue/test-utils'
import { expect, it, vi } from 'vite-plus/test'
import { createPinia, setActivePinia } from 'pinia'
import IncidentCare from '@/modules/rooms/components/IncidentCare.vue'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useDwellerFilterStore } from '@/modules/dwellers/stores/dwellerFilter'
import { useDwellerMedicalStore } from '@/modules/dwellers/stores/dwellerMedical'
import * as vault from '@/modules/vault/stores/vault'

it('reconciles a completed transfer but stops treatment when the room closes', async () => {
  setActivePinia(createPinia())
  useAuthStore().token = 'test'
  vault.useVaultStore().activeVaultId = 'v1'
  const refresh = vi.spyOn(vault, 'invalidateVaultProjections').mockResolvedValue()
  const filter = useDwellerFilterStore()
  const medical = useDwellerMedicalStore()
  const target = {
    id: 'd1',
    room_id: 'r1',
    age_group: 'adult',
    health: 25,
    max_health: 100,
    radiation: 65,
    radaway: 0,
  } as const
  filter.detailedDwellers.d1 = { ...target } as never
  vi.spyOn(filter, 'fetchDwellerDetails').mockResolvedValue(filter.detailedDwellers.d1!)
  const transfer = Promise.withResolvers<Awaited<ReturnType<typeof medical.issueMedicalSupply>>>()
  const issue = vi.spyOn(medical, 'issueMedicalSupply').mockReturnValue(transfer.promise)
  const use = vi.spyOn(medical, 'useRadaway').mockResolvedValue(null)
  const wrapper = mount(IncidentCare, {
    props: { target: target as never, vaultId: 'v1', roomId: 'r1', ceiling: 35 },
  })
  await wrapper.get('[aria-label^="Use RadAway"]').trigger('click')
  await flushPromises()
  expect(issue).toHaveBeenCalledOnce()
  wrapper.unmount()
  transfer.resolve({
    vault_stimpaks: 0,
    vault_radaways: 1,
    dweller_stimpaks: 0,
    dweller_radaways: 1,
  })
  await flushPromises()
  expect(use).not.toHaveBeenCalled()
  expect(refresh).toHaveBeenCalledWith('v1')
  expect(filter.detailedDwellers.d1?.radaway).toBe(1)
})
