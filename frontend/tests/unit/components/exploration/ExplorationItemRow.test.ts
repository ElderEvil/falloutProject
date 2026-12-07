import { describe, expect, it, vi } from 'vite-plus/test'
import { createIconifyMock } from '../../helpers/mocks'
import { mount } from '@vue/test-utils'
import ExplorationItemRow from '@/modules/exploration/components/ExplorationItemRow.vue'
import type { LootItem } from '@/modules/exploration/stores/exploration'

vi.mock('@iconify/vue/offline', () => createIconifyMock())

const loot = (patch: Partial<LootItem> = {}): LootItem => ({
  item_name: 'Hunting rifle',
  quantity: 1,
  rarity: 'Common',
  found_at: '2026-01-01T00:00:00Z',
  ...patch,
})

const mountRow = (patch: Partial<LootItem> = {}) =>
  mount(ExplorationItemRow, { props: { item: loot(patch) } })

describe('ExplorationItemRow', () => {
  it('names the item type beside the rarity, so a row is identifiable before it is sold', () => {
    const wrapper = mountRow({ item_type: 'weapon' })

    expect(wrapper.get('.item-type').text()).toBe('Weapon')
    expect(wrapper.get('.item-meta').text()).toContain('Common')
    expect(wrapper.get('.item-meta').text()).toContain('x1')
  })

  it('renders no type chip for a legacy entry that predates item_type', () => {
    expect(mountRow().find('.item-type').exists()).toBe(false)
  })
})
