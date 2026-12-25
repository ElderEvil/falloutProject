import { mount } from '@vue/test-utils'
import { expect, it } from 'vite-plus/test'
import VaultEntrance from '@/modules/dwellers/components/VaultEntrance.vue'
import { makeDweller } from '../../../helpers/dwellerFixtures'

const mountQueue = (count: number) =>
  mount(VaultEntrance, {
    props: { waiting: Array.from({ length: count }, (_, i) => makeDweller({ id: `w${i}` })) },
    global: {
      stubs: {
        RoomDwellers: {
          props: ['residents', 'roomId'],
          template: '<i v-for="d in residents" :key="d.id" :data-in="d.room_id === roomId" />',
        },
      },
    },
  })

it('shows the front of the queue and counts everyone else', async () => {
  const entrance = mountQueue(7)
  expect(entrance.findAll('[data-in="true"]')).toHaveLength(5)
  expect(entrance.get('button').text()).toContain('7 waiting')
  expect(entrance.get('button').text()).toContain('+2')
  await entrance.get('button').trigger('click')
  expect(entrance.emitted('more')).toHaveLength(1)
})

it('takes a dropped dweller and says nothing about an empty queue', async () => {
  const entrance = mountQueue(0)
  expect(entrance.find('button').exists()).toBe(false)
  await entrance.trigger('drop')
  expect(entrance.emitted('drop')).toHaveLength(1)
})
