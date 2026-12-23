import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { createIconifyMock } from '../../../helpers/mocks'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import RaidDefencePreview from '@/modules/envoy/components/RaidDefencePreview.vue'
import VaultActor from '@/modules/dwellers/components/VaultActor.vue'
import { makeDweller } from '../../../helpers/dwellerFixtures'
import { useDwellerFilterStore } from '@/modules/dwellers/stores/dwellerFilter'
import { useEnvoyStore } from '@/modules/envoy/stores/envoy'

const api = vi.hoisted(() => ({
  defence: vi.fn(),
}))

vi.mock('@iconify/vue/offline', () => createIconifyMock())
vi.mock('@/modules/envoy/services/envoyService', () => ({ envoyService: api }))

describe('RaidDefencePreview', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    api.defence.mockReset()
  })

  it('shows each door guard with an idle rig and keeps their power', async () => {
    api.defence.mockResolvedValue({
      room_name: 'Vault Door',
      guards: [
        { dweller_id: 'guard-1', name: 'Ada', power: 24 },
        { dweller_id: 'guard-2', name: 'Bo', power: 18 },
      ],
      total_power: 42,
    })
    useEnvoyStore().stateVaultId = 'vault-1'
    const wrapper = mount(RaidDefencePreview)
    await flushPromises()

    expect(wrapper.findAll('[data-guard-actor]')).toHaveLength(2)
    const actors = wrapper.findAllComponents(VaultActor)
    expect(actors).toHaveLength(2)
    expect(actors.map((actor) => actor.props('clip'))).toEqual(['idle', 'idle'])
    expect(actors.every((actor) => typeof actor.props('model') === 'string')).toBe(true)
    expect(wrapper.text()).toContain('Ada')
    expect(wrapper.text()).toContain('24 power')
    const roster = useDwellerFilterStore()
    roster.allDwellers = [
      makeDweller({
        id: 'guard-2',
        first_name: 'Bo',
        outfit_name: 'Combat armor',
        weapon_type: 'gun',
        weapon_subtype: 'rifle',
        weapon_family: 'sniper rifle',
      }),
    ]
    await flushPromises()
    const guards = wrapper.findAllComponents(VaultActor)
    expect(guards[0]!.props('weapon')).toBeUndefined()
    expect(guards[1]!.props('weapon')).toBe('sniperRifle')
    expect(guards[1]!.props('outfit')).toBe('Combat armor')
    expect(api.defence).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })
})
