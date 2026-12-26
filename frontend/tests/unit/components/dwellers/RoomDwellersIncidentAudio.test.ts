import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { createPinia, getActivePinia, setActivePinia } from 'pinia'
import { defineComponent, nextTick } from 'vue'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { TooltipProvider } from '@/core/components/ui/tooltip'
import RoomDwellers from '@/modules/dwellers/components/RoomDwellers.vue'
import { useIncidentStore } from '@/modules/combat/stores/incident'
import { incidentApi } from '@/modules/combat/api/incident'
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
      setup: () => ({ covered, incident: raid, store: useIncidentStore() }),
      template: `
        <TooltipProvider :delay-duration="0">
          <div class="room-grid" :class="{ 'room-grid--covered': covered }">
            <RoomDwellers room-id="r1" :incident="store.aftermathForRoom('r1') ? null : incident" :aftermath="store.aftermathForRoom('r1')" :room-x="0" :shaft-x="6" />
          </div>
        </TooltipProvider>
      `,
    }),
    { attachTo: document.body, global: { plugins: [getActivePinia()!] } }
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
  vi.unstubAllGlobals()
  vi.useRealTimers()
  localStorage.removeItem('visual-effects:living-vault-choice')
})

describe('RoomDwellers incident audio', () => {
  it.each(['finish', 'unmount'])('keeps the grid fight until %s', async (end) => {
    vi.useFakeTimers()
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(private callback: IntersectionObserverCallback) {}
        observe(target: Element) {
          this.callback(
            [{ target, time: 0, isIntersecting: true } as IntersectionObserverEntry],
            this as never
          )
        }
        disconnect() {}
        unobserve() {}
      }
    )
    const store = useIncidentStore()
    const fight = { ...raid, events: [], vault_id: 'vault' }
    store.incidents.set(raid.id, fight as never)
    store.activeIncidentIds = [raid.id]
    vi.spyOn(incidentApi, 'getIncident').mockResolvedValueOnce({
      ...fight,
      status: 'resolved',
    } as never)
    const room = mountRoom()
    await nextTick()
    await nextTick()
    store.observeResult(raid.id, 'victory', 0, 0)
    await vi.advanceTimersByTimeAsync(500)
    expect(room.findAll('.invader.down')).toHaveLength(2)
    expect(store.hasActiveIncidents).toBe(true)
    if (end === 'unmount') room.unmount()
    else await vi.advanceTimersByTimeAsync(800)
    expect(store.hasActiveIncidents).toBe(false)
    expect(document.querySelector('.invader')).toBeNull()
  })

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
