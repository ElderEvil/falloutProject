import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, nextTick } from 'vue'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { TooltipProvider } from '@/core/components/ui/tooltip'
import RoomDwellers from '@/modules/dwellers/components/RoomDwellers.vue'
import { useDwellerFilterStore } from '@/modules/dwellers/stores/dwellerFilter'
import { makeDweller } from '../../helpers/dwellerFixtures'

const { playSound } = vi.hoisted(() => ({ playSound: vi.fn() }))
vi.mock('@/core/composables/useSound', () => ({ useSound: () => ({ playSound }) }))
vi.mock('@iconify/vue/offline', () => ({
  Icon: { props: ['icon'], template: '<span :data-icon="icon" />' },
}))
const draw = vi.fn()
vi.mock('@/modules/dwellers/utils/roomEffects', () => ({
  flightMs: 160,
  roomStrike: vi.fn(() => draw),
}))

enableAutoUnmount(afterEach)

const alice = makeDweller({
  id: 'd1',
  room_id: 'r1',
  first_name: 'Alice',
  last_name: 'Smith',
  level: 3,
  apprentice_stat: null,
})

const raid = {
  id: 'i1',
  type: 'raider_attack',
  room_id: 'r1',
  status: 'active',
  difficulty: 6,
  progress: { current: 0, target: 90, label: '' },
  rooms_affected: [],
  enemies_defeated: 0,
  unclaimed_loot: [],
}

function mountRoom(covered = false) {
  return mount(
    defineComponent({
      components: { RoomDwellers, TooltipProvider },
      setup: () => ({ covered, incident: raid }),
      template: `
        <TooltipProvider :delay-duration="0">
          <div class="room-grid" :class="{ 'room-grid--covered': covered }">
            <RoomDwellers room-id="r1" :incident="incident" :room-x="0" :shaft-x="6" />
          </div>
        </TooltipProvider>
      `,
    }),
    { attachTo: document.body }
  )
}

beforeEach(() => {
  setActivePinia(createPinia())
  useDwellerFilterStore().dwellers = [alice] as never
  playSound.mockReset()
  draw.mockReset()
  localStorage.setItem('visual-effects:living-vault-choice', 'true')
})

afterEach(() => {
  vi.useRealTimers()
  localStorage.removeItem('visual-effects:living-vault-choice')
})

describe('RoomDwellers incident audio', () => {
  it('plays the impact cue once when a visible grid skirmish lands', async () => {
    vi.useFakeTimers()
    const room = mountRoom()
    await nextTick()
    vi.spyOn(room.get('canvas.room-effects').element, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(20, 20, 200, 100)
    )

    await vi.advanceTimersByTimeAsync(1056)
    expect(playSound).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(64)
    await nextTick()

    expect(playSound).toHaveBeenCalledExactlyOnceWith('incidentHit', 'sfx')
  })

  it('keeps offscreen grid skirmishes quiet', async () => {
    vi.useFakeTimers()
    const room = mountRoom()
    await nextTick()
    const canvas = room.get('canvas.room-effects').element
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, -120, 200, 100))
    await vi.advanceTimersByTimeAsync(1120)
    expect(playSound).not.toHaveBeenCalled()
  })

  it('keeps the covered grid behind an open incident modal quiet', async () => {
    vi.useFakeTimers()
    const room = mountRoom(true)
    await nextTick()
    vi.spyOn(room.get('canvas.room-effects').element, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(20, 20, 200, 100)
    )

    await vi.advanceTimersByTimeAsync(1120)
    await nextTick()

    expect(playSound).not.toHaveBeenCalled()
  })
})
