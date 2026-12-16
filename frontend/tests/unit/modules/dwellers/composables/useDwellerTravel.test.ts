import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'
import { mount } from '@vue/test-utils'
import { defineComponent, nextTick, ref } from 'vue'
import { useDwellerTravel } from '@/modules/dwellers/composables/useDwellerTravel'

const roster = ref([
  { id: 'amy', room_id: 'kitchen' },
  { id: 'bob', room_id: 'kitchen' },
])
const enabled = ref(true)
let landed: () => void
let animate: ReturnType<typeof vi.fn>

// Two room cards, each listing its dwellers the way RoomDwellers tags them.
const Grid = defineComponent({
  setup() {
    useDwellerTravel(roster, enabled)
    return { roster }
  },
  template: `<div>
    <section v-for="room in ['kitchen', 'diner']" :key="room" :data-room="room">
      <div v-for="d in roster.filter((x) => x.room_id === room)" :key="d.id" :data-dweller-id="d.id">
        <img class="avatar-image" />
      </div>
    </section>
  </div>`,
})

const ghosts = () => document.body.querySelectorAll('[aria-hidden="true"]')

beforeEach(() => {
  roster.value = [
    { id: 'amy', room_id: 'kitchen' },
    { id: 'bob', room_id: 'kitchen' },
  ]
  enabled.value = true
  animate = vi.fn(
    () => ({ finished: new Promise<void>((resolve) => (landed = resolve)) }) as unknown as Animation
  )
  HTMLElement.prototype.animate = animate as unknown as HTMLElement['animate']
})

afterEach(() => {
  document.body.innerHTML = ''
})

it('walks a copy of the avatar to the new room and reveals the real one when it lands', async () => {
  const wrapper = mount(Grid, { attachTo: document.body })
  roster.value = [
    { id: 'amy', room_id: 'diner' },
    { id: 'bob', room_id: 'kitchen' },
  ]
  await nextTick()
  await nextTick()

  expect(ghosts()).toHaveLength(1)
  const arrived = wrapper.get('[data-room="diner"] [data-dweller-id="amy"]').element as HTMLElement
  expect(arrived.style.visibility).toBe('hidden')

  landed()
  await new Promise((resolve) => setTimeout(resolve))
  expect(ghosts()).toHaveLength(0)
  expect(arrived.style.visibility).toBe('')
})

it('stays still when the prototype is off, and on the first roster load', async () => {
  enabled.value = false
  mount(Grid, { attachTo: document.body })
  roster.value = [
    { id: 'amy', room_id: 'diner' },
    { id: 'bob', room_id: 'kitchen' },
  ]
  await nextTick()
  await nextTick()

  expect(ghosts()).toHaveLength(0)
  expect(animate).not.toHaveBeenCalled()
})
