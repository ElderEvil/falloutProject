import { createPinia, setActivePinia } from 'pinia'
import { useDwellerFilterStore } from '@/modules/dwellers/stores/dwellerFilter'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'
import { mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import RewardItemCard from '@/core/components/common/RewardItemCard.vue'
import DwellerPortrait from '@/modules/dwellers/components/DwellerPortrait.vue'
import ObjectiveCompleteModal from '@/modules/progression/components/ObjectiveCompleteModal.vue'
import type { Objective } from '@/modules/progression/models/objective'

const router = vi.hoisted(() => ({ push: vi.fn() }))
vi.mock('vue-router', () => ({ useRouter: () => router }))

const objective = (reward: string): Objective => ({
  id: 'housing',
  vault_id: 'vault-1',
  challenge: 'Build a Living Quarters',
  progress: 1,
  total: 1,
  reward,
  is_completed: true,
  category: 'starter',
  created_at: '',
})

const mountModal = (reward: string) =>
  mount(ObjectiveCompleteModal, {
    props: { objective: objective(reward), show: true },
    global: {
      stubs: { TerminalModal: { template: '<div><slot /><slot name="footer" /></div>' } },
    },
  })

describe('ObjectiveCompleteModal handoff', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('opens the issued ID and shows its roster portrait even with a namesake', async () => {
    const wrapper = mountModal('dweller:Juno Pike')
    await wrapper.setProps({
      objective: { ...objective('dweller:Juno Pike'), recruited_dweller_id: 'new' },
    })
    const recruit = {
      first_name: 'Juno',
      last_name: 'Pike',
      strength: 2,
      perception: 4,
      endurance: 3,
      charisma: 2,
      intelligence: 2,
      agility: 3,
      luck: 5,
      thumbnail_url: '/juno.png',
    }
    useDwellerFilterStore().allDwellers = [
      { ...recruit, id: 'other', thumbnail_url: '/other.png' },
      { ...recruit, id: 'new' },
    ] as DwellerShort[]
    await wrapper.vm.$nextTick()
    expect(wrapper.getComponent(DwellerPortrait).props('thumbnailUrl')).toBe('/juno.png')
    expect(wrapper.text()).toContain('Luck 5')
    await wrapper.get('button.confirm').trigger('click')
    expect(router.push).toHaveBeenCalledWith('/vault/vault-1/dwellers/new')
  })

  it.each(['dweller', 'DWELLER', 'DwElLeR'])(
    'celebrates a %s reward and links to the actual vault roster',
    async (prefix) => {
      const wrapper = mountModal(`${prefix}:Wanderer`)
      const card = wrapper.getComponent(RewardItemCard)

      expect(card.props('kind')).toBe('dweller')
      expect(card.props('name')).toBe('Wanderer')
      expect(wrapper.findComponent(DwellerPortrait).exists()).toBe(true)
      expect(wrapper.find('img').exists()).toBe(false)
      expect(wrapper.text()).toContain('Wanderer has joined your vault')

      await wrapper.get('button.confirm').trigger('click')
      expect(wrapper.emitted('confirm')).toHaveLength(1)
      expect(router.push).toHaveBeenCalledWith('/vault/vault-1/dwellers')
      expect(wrapper.get('button.confirm').text()).toContain('View dwellers')
    }
  )

  it('renders an ordinary reward as a currency tile and closes without navigation', async () => {
    const wrapper = mountModal('50 caps')
    const card = wrapper.getComponent(RewardItemCard)

    expect(card.props('kind')).toBe('currency')
    expect(card.props('name')).toBe('50 caps')
    // Caps rewards show the caps icon (matching the navbar/resource bar), not the gift glyph.
    expect(card.props('icon')).toBe('mdi:coins')
    expect(wrapper.find('.reward-card').exists()).toBe(false)

    await wrapper.get('button.cancel').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(router.push).not.toHaveBeenCalled()

    await wrapper.get('button.confirm').trigger('click')
    expect(wrapper.emitted('confirm')).toHaveLength(1)
    expect(router.push).not.toHaveBeenCalled()
  })

  it.each(['weapon', 'WEAPON', 'WeApOn'])(
    'reveals %s equipment with its item name and rarity',
    (prefix) => {
      const wrapper = mountModal(`${prefix}:rare:Hardened shotgun`)
      const card = wrapper.getComponent(RewardItemCard)

      expect(card.props()).toMatchObject({
        kind: 'item',
        name: 'Hardened shotgun',
        rarity: 'rare',
        itemType: 'weapon',
      })
      expect(card.text()).toContain('Hardened shotgun')
      expect(card.text()).toContain('rare')
      expect(wrapper.text()).not.toContain('weapon:rare:')
    }
  )
})
