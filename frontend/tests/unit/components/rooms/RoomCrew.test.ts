import { describe, expect, it, vi } from 'vite-plus/test'
import { mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import RoomCrew from '@/modules/rooms/components/RoomCrew.vue'

vi.mock('@/core/composables/useGameBalance', async () => {
  const { ref } = await import('vue')
  return {
    useGameBalance: () => ({
      juniorWorkerOutput: ref(0.4),
      training: ref({
        base_duration_seconds: 3600,
        per_level_increase_seconds: 1800,
        tier_1_multiplier: 1,
        tier_2_multiplier: 0.75,
        tier_3_multiplier: 0.6,
      }),
    }),
  }
})

const person = (id: string, first_name: string, extra: Record<string, unknown> = {}) => ({
  id,
  first_name,
  last_name: 'Doe',
  level: 3,
  strength: 6,
  status: 'working',
  age_group: 'adult',
  ...extra,
})
const kid = person('kid', 'Billy', {
  strength: 3,
  age_group: 'teen',
  apprentice_stat: 'strength',
  apprentice_started_at: new Date().toISOString(),
})
const mountCrew = (dwellers: unknown[], props: Record<string, unknown> = {}) =>
  mount(RoomCrew, {
    props: {
      room: { id: 'r1', name: 'Power Generator', ability: 'STRENGTH', tier: 1 },
      dwellers,
      capacity: 2,
      noun: 'worker',
      takesApprentice: true,
      ...props,
    } as never,
    global: { plugins: [createPinia()] },
  })

describe('RoomCrew', () => {
  it('opens a person from the row and removes them without opening', async () => {
    const wrapper = mountCrew([person('ada', 'Ada')])
    const row = wrapper.get('.dweller-list-row')
    expect(row.text()).toContain('Strength 6')

    await row.trigger('click')
    expect(wrapper.emitted('view')).toEqual([['ada']])

    const remove = wrapper.get('[aria-label="Remove Ada Doe from Power Generator"]')
    await remove.trigger('keydown', { key: 'Enter' })
    await remove.trigger('click')
    expect(wrapper.emitted('unassign')).toEqual([['ada']])
    expect(wrapper.emitted('view')).toHaveLength(1)
  })

  it('offers only the spots that are free', async () => {
    const wrapper = mountCrew([person('ada', 'Ada')])
    const add = (text: string) => wrapper.findAll('button').find((b) => b.text().includes(text))
    await add('Add a worker · 1 free')!.trigger('click')
    await add('Add an apprentice')!.trigger('click')
    expect(wrapper.emitted('assign')).toEqual([['worker'], ['apprentice']])

    await wrapper.setProps({
      dwellers: [person('ada', 'Ada'), person('bo', 'Bo'), kid] as never,
    })
    expect(add('Add a')).toBeUndefined()
  })

  it('explains the apprentice spot, then what its apprentice is learning', async () => {
    const wrapper = mountCrew([])
    expect(wrapper.text()).toContain('Nobody is here yet.')
    expect(wrapper.text()).toContain('Apprentice spot (optional)')
    expect(wrapper.text()).toContain('take a worker spot')

    await wrapper.setProps({ dwellers: [kid] as never })
    expect(wrapper.text()).toContain('Billy is learning Strength')
    expect(wrapper.text()).toContain('and adds 40% of a worker’s output.')
    expect(wrapper.text()).toMatch(/3 → 4 · 2h 30m left/)

    await wrapper.setProps({ takesApprentice: false, dwellers: [] })
    expect(wrapper.text()).not.toContain('Apprentice spot')
  })
})
