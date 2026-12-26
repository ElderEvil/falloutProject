import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { mount, flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'
import IncidentScene from '@/modules/rooms/components/IncidentScene.vue'
import VaultActor from '@/modules/dwellers/components/VaultActor.vue'
import { vaultPet, vaultPetHeight } from '@/modules/pets/models/pet'
import type { Incident } from '@/modules/combat/models/incident'

// jsdom never evaluates media queries, so the reduced-motion contract is guarded
// at the source level — it is the only way to keep this a11y rule from silently rotting.
import sceneSource from '@/modules/rooms/components/IncidentScene.vue?raw'

const { playSound } = vi.hoisted(() => ({ playSound: vi.fn() }))
vi.mock('@/core/composables/useSound', () => ({ useSound: () => ({ playSound }) }))

const incident = (overrides: Partial<Incident> = {}): Incident =>
  ({
    id: 'incident-1',
    room_id: 'room-1',
    type: 'raider_attack',
    family: 'intrusion',
    objective: 'defeat',
    difficulty: 4,
    progress: { current: 30, target: 100, label: 'Threat' },
    risk: { kind: 'casualties', rooms_affected: 1 },
    response: { label: 'Send' },
    events: [],
    ...overrides,
  }) as Incident

const dweller = (overrides: Record<string, unknown> = {}) => ({
  id: 'd1',
  first_name: 'Alice',
  level: 5,
  health: 90,
  max_health: 100,
  age_group: 'adult',
  room_id: 'room-1',
  status: 'idle',
  combat_power: 42,
  ...overrides,
})

const teamEntry = (
  dwellerId: string,
  overrides: Record<string, unknown> = {}
): Record<string, unknown> => ({
  id: `t-${dwellerId}`,
  team_id: 'team-1',
  dweller_id: dwellerId,
  slot_number: 1,
  status: 'dispatched',
  created_at: null,
  updated_at: null,
  ...overrides,
})

const mountScene = (props: Record<string, unknown> = {}) =>
  mount(IncidentScene, { props: { incident: incident(), dwellers: [], ...props } })

const finalHit = {
  id: 'last',
  kind: 'hit',
  message: 'Final hit',
  data: null,
  action: { actor_id: 'd1', targets: [{ target_id: 'threat', damage: 1 }] },
}

const hazard = (overrides: Record<string, unknown> = {}) =>
  incident({ type: 'fire', family: 'hazard', objective: 'contain', ...overrides })

it.each(['raider_attack', 'deathclaw_attack', 'radroach_infestation'])(
  'turns the still %s artwork toward defenders on the right',
  (type) => {
    const art = (threatSide: 'left' | 'right') =>
      mountScene({ incident: incident({ type } as never), threatSide }).findAll(
        '.threat-row img.-scale-x-100'
      ).length
    expect(art('left')).toBeGreaterThan(0)
    expect(art('right')).toBe(0)
  }
)

describe('Incident action playback', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  it('keeps the incoming approach on its original clock through a resize', async () => {
    vi.useFakeTimers()
    let resize!: ResizeObserverCallback
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: ResizeObserverCallback) {
          resize = callback
        }
        observe() {}
        disconnect() {}
      }
    )
    const wrapper = mountScene({ dwellers: [dweller()] })
    try {
      await nextTick()
      const defender = wrapper.get('.incident-actor').element
      const enemy = wrapper.get('.threat-row > .combatant-motion').element
      const cancel = vi.fn()
      const animate = vi.fn(() => ({ cancel }))
      Object.assign(enemy, { animate })
      let gap = 500
      vi.spyOn(defender, 'getBoundingClientRect').mockImplementation(
        () => new DOMRect(0, 0, 60, 100)
      )
      vi.spyOn(enemy, 'getBoundingClientRect').mockImplementation(
        () => new DOMRect(gap, 0, 60, 100)
      )
      await wrapper.setProps({
        incident: incident({
          events: [
            {
              ...finalHit,
              action: {
                actor_id: 'threat',
                effect: 'strike',
                targets: [{ target_id: 'd1', damage: 10 }],
              },
            },
          ],
        }),
      })
      expect(animate).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(300)
      gap = 250
      resize(
        [{ contentRect: new DOMRect(0, 0, 400, 100) } as ResizeObserverEntry],
        {} as ResizeObserver
      )
      await nextTick()
      expect(cancel).not.toHaveBeenCalled()
      expect(animate).toHaveBeenCalledTimes(1)
    } finally {
      wrapper.unmount()
      vi.unstubAllGlobals()
    }
  })

  it('animates responders individually and changes only the hit target HP at impact', async () => {
    vi.useFakeTimers()
    const wrapper = mountScene({
      dwellers: [dweller({ health: 100 }), dweller({ id: 'd2', first_name: 'Bob', health: 100 })],
    })
    const attack = (id: string, actor: string, target: string, health: number | null = null) => ({
      id,
      kind: 'hit',
      message: 'Hit',
      data: null,
      action: {
        actor_id: actor,
        effect: 'strike' as const,
        skill: null,
        targets: [
          {
            target_id: target,
            damage: 10,
            health_before: health === null ? null : 100,
            health_after: health,
          },
        ],
      },
    })
    await wrapper.setProps({
      incident: incident({
        events: [
          attack('1', 'd1', 'threat'),
          attack('2', 'd2', 'threat'),
          attack('3', 'threat', 'd1', 90),
        ],
      }),
      dwellers: [dweller({ health: 90 }), dweller({ id: 'd2', first_name: 'Bob', health: 100 })],
    })
    const actors = wrapper.findAll('.incident-responder')
    expect(actors[0].attributes('aria-current')).toBe('true')
    expect(actors[1].attributes('aria-current')).toBeUndefined()
    expect(wrapper.text()).not.toContain('Alice: 90')
    expect(wrapper.findAll('.damage-number')).toHaveLength(0)
    expect(playSound).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(150)
    expect(playSound).toHaveBeenCalledExactlyOnceWith('incidentHit', 'sfx')
    expect(wrapper.findAll('.damage-number')).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(200)
    expect(actors[1].attributes('aria-current')).toBe('true')
    await vi.advanceTimersByTimeAsync(499)
    const raiderClips = wrapper
      .findAllComponents(VaultActor)
      .filter((actor) => actor.find('canvas[data-raider]').exists())
      .map((actor) => actor.props('clip'))
    expect(raiderClips.filter((clip) => clip?.startsWith('attack'))).toHaveLength(1)
    expect(wrapper.text()).not.toContain('Alice: 90')
    await vi.advanceTimersByTimeAsync(1)
    expect(wrapper.text()).toContain('Alice: 90 of 100 HP')
    expect(actors[1].text()).not.toContain('-10')
    wrapper.unmount()
  })

  describe('melee positions', () => {
    type Move = { el: Element; frames: Keyframe[]; id?: string }
    const moves: Move[] = []
    const strike = (id: string) => ({
      ...finalHit,
      id,
      action: {
        ...finalHit.action,
        effect: 'strike',
        targets: [{ target_id: 'threat', damage: 9 }],
      },
    })
    const lefts = { '[data-species]': 40, '.threat-row > *': 500, '[data-defender]': 100 }

    beforeEach(() => {
      vi.useFakeTimers()
      moves.length = 0
      Object.assign(Element.prototype, {
        animate(this: Element, frames: Keyframe[], options: KeyframeAnimationOptions) {
          moves.push({ el: this, frames, id: options.id })
          return { cancel: vi.fn() }
        },
      })
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
        this: Element
      ) {
        const left = Object.entries(lefts).find(([name]) => this.matches(name))?.[1]
        return new DOMRect(left ?? 0, 0, 60, 100)
      })
    })
    afterEach(() => {
      vi.restoreAllMocks()
      Reflect.deleteProperty(Element.prototype, 'animate')
    })

    it('keeps a pet on the same spot after its second attack', async () => {
      const pet = {
        id: 'p1',
        name: 'Siamese',
        image_url: '/static/pets/FOS Siamese.png',
        pet_type: 'cat',
      }
      const wrapper = mountScene({ dwellers: [dweller({ pet })] })
      const x = (frame: Keyframe) => Number(/\(([-\d.]+)px/.exec(String(frame.transform))?.[1] ?? 0)
      const rest = async (ids: string[]) => {
        moves.length = 0
        await wrapper.setProps({ incident: incident({ events: ids.map(strike) }) })
        await nextTick()
        const own = moves.filter(({ el }) => el.matches('[data-species]'))
        expect(own.length).toBeGreaterThan(0)
        await vi.advanceTimersByTimeAsync(5000)
        // The hold, the run and the strike all add up to where the pet comes to rest.
        return own.reduce((sum, { frames }) => sum + x(frames.at(-1)!), 0)
      }
      const first = await rest(['1'])
      expect(first).toBeGreaterThan(0)
      expect(await rest(['1', '2'])).toBeCloseTo(first)
      wrapper.unmount()
    })

    it('starts a returning responder from home', async () => {
      const both = [dweller(), dweller({ id: 'd2', first_name: 'Bob' })]
      const wrapper = mountScene({ dwellers: both })
      await wrapper.setProps({ incident: incident({ events: [strike('1')] }) })
      await vi.advanceTimersByTimeAsync(5000)
      expect(moves.some(({ frames }) => /^[1-9]/.test(String(frames.at(-1)?.translate)))).toBe(true)
      await wrapper.setProps({ dwellers: [both[1]] })
      await nextTick()
      moves.length = 0
      await wrapper.setProps({ dwellers: both })
      await nextTick()
      const cell = wrapper.get('[data-defender="d1"]').element.parentElement
      expect(moves.filter(({ el }) => el === cell)).toEqual([])
      wrapper.unmount()
    })
  })

  it('finishes only after the final resolved attack recovers', async () => {
    vi.useFakeTimers()
    const wrapper = mountScene({ dwellers: [dweller()] })
    await wrapper.setProps({
      incident: incident({ status: 'resolved', events: [finalHit] }),
    })
    expect(wrapper.emitted('playbackComplete')).toBeUndefined()
    await vi.advanceTimersByTimeAsync(350)
    expect(wrapper.emitted('playbackComplete')).toEqual([['incident-1']])
    wrapper.unmount()
  })

  it('keeps returning responders available for their final attacks', async () => {
    vi.useFakeTimers()
    const wrapper = mountScene({ dwellers: [dweller()] })
    // Helpers can return to their posting before the final journal refresh arrives.
    await wrapper.setProps({ dwellers: [] })
    expect(wrapper.text()).not.toContain('Alice')
    await wrapper.setProps({
      incident: incident({ status: 'resolved', events: [finalHit] }),
    })
    expect(wrapper.text()).toContain('Alice')
    expect(wrapper.get('.incident-responder').attributes('aria-current')).toBe('true')
    await vi.advanceTimersByTimeAsync(350)
    expect(wrapper.emitted('playbackComplete')).toEqual([['incident-1']])
    wrapper.unmount()
  })
})

describe('IncidentScene', () => {
  it('shows only the dwellers stationed in the incident room', () => {
    const wrapper = mountScene({
      dwellers: [
        dweller({ id: 'd1', first_name: 'Alice', room_id: 'room-1' }),
        dweller({ id: 'd2', first_name: 'Bob', room_id: 'room-9' }),
      ],
    })

    expect(wrapper.text()).toContain('Alice')
    expect(wrapper.text()).not.toContain('Bob')
  })

  it('states when no responders are assigned', () => {
    expect(mountScene().text()).toContain('No responders assigned')
  })

  it.each([
    ['the responders strike', { damage_to_threat: 12 }, 'combat-lunge-right'],
    ['the threat strikes back', { damage_to_dwellers: 7 }, 'combat-lunge-left'],
  ])('lunges and flashes when %s', async (_label, data, lungeClass) => {
    const wrapper = mountScene({ dwellers: [dweller()] })

    await wrapper.setProps({
      incident: incident({ events: [{ id: 'e1', kind: 'round', message: 'Round.', data }] }),
    })
    await flushPromises()
    await nextTick()

    expect(wrapper.find(`.${lungeClass}`).exists()).toBe(true)
    expect(wrapper.find('.combat-impact').exists()).toBe(true)
    wrapper.unmount()
  })

  it('sums the latest round of per-attack hits for the floating damage', () => {
    const wrapper = mountScene({
      dwellers: [dweller()],
      incident: incident({
        events: [
          { id: 'e1', kind: 'turn', message: 'Responders attack', data: null },
          {
            id: 'e2',
            kind: 'hit',
            message: 'Raider hits Alice for 3',
            data: { damage_to_dwellers: 3 },
          },
          {
            id: 'e3',
            kind: 'hit',
            message: 'Raider hits Alice for 4',
            data: { damage_to_dwellers: 4 },
          },
        ],
      }),
    })

    expect(wrapper.find('.floating-effect').text()).toBe('-7')
  })

  it('renders the remaining threat count for a defeat objective', () => {
    const wrapper = mountScene({
      incident: incident({ progress: { current: 30, target: 100, label: 'Threat' } }),
    })

    expect(wrapper.text()).toContain('THREAT')
    expect(wrapper.text()).toContain('70 remaining')
    expect(wrapper.text()).not.toContain('ROOM HAZARD')
  })

  it('renders containment instead of an enemy row for a hazard objective', () => {
    const wrapper = mountScene({ incident: hazard() })

    expect(wrapper.text()).toContain('ROOM HAZARD')
    expect(wrapper.text()).not.toContain('remaining')
  })

  it('reports how many rooms the incident affects', () => {
    const wrapper = mountScene({
      incident: hazard({ risk: { kind: 'spread', rooms_affected: 3 } }),
    })

    expect(wrapper.text()).toContain('3 rooms affected')
  })

  it('paints the room backdrop when an image is available', () => {
    const backdrop = mountScene({ roomImageUrl: 'https://cdn.test/room.png' }).find(
      '.scene-backdrop'
    )

    expect(backdrop.exists()).toBe(true)
    expect(backdrop.attributes('src')).toBe('https://cdn.test/room.png')
  })

  it('falls back to grid art on detail-scene failure and hides a failed fallback', async () => {
    const wrapper = mountScene({ roomImageUrl: '/arena.webp', fallbackImageUrl: '/grid.png' })
    await wrapper.find('.scene-backdrop').trigger('error')
    expect(wrapper.find('.scene-backdrop').attributes('src')).toBe('/grid.png')
    await wrapper.find('.scene-backdrop').trigger('error')
    expect(wrapper.find('.scene-backdrop').exists()).toBe(false)
    await wrapper.setProps({ roomImageUrl: '/another.webp' })
    expect(wrapper.find('.scene-backdrop').attributes('src')).toBe('/another.webp')
  })

  it('burns an environmental flame cluster for a fire hazard', () => {
    const wrapper = mountScene({ incident: hazard() })

    const fire = wrapper.find('.hazard-fire')
    expect(fire.exists()).toBe(true)
    expect(fire.attributes('aria-hidden')).toBe('true')
    expect(wrapper.findAll('.hazard-flame')).toHaveLength(3)
    expect(wrapper.find('.hazard-icon').exists()).toBe(false)
  })

  it.each([
    ['raider_attack', 'Raider', '/raider_images/variants/', false],
    ['synth_raid', 'Synth', '/raider_images/variants/synth.webp', false],
    ['deathclaw_attack', 'Deathclaw', '/assembled/deathclaw.webp', true],
  ])('renders %s artwork with the right threat scale', (type, alt, src, scaled) => {
    const threat = mountScene({ incident: incident({ type }) }).get(`img[alt="${alt}"]`)

    expect(threat.attributes('src')).toContain(src)
    // Only creatures get the extra threat scale; humanoids keep the dweller frame.
    expect((threat.element.parentElement?.className ?? '').includes('sm:scale-125')).toBe(scaled)
  })

  it('uses creature artwork for a non-fire containment incident', () => {
    const wrapper = mountScene({
      incident: incident({
        type: 'radroach_infestation',
        family: 'infestation',
        objective: 'contain',
      }),
    })

    expect(wrapper.find('.hazard-flame').exists()).toBe(false)
    expect(wrapper.get('img[alt="Radroach"]').attributes('src')).toContain(
      '/assembled/radroach.webp'
    )
  })

  it('shows an equipped pet with the shared ground shadow', () => {
    const wrapper = mountScene({
      dwellers: [dweller({ pet: { name: 'Dogmeat', image_url: '/pet.png' } })],
    })

    const pet = wrapper.find('.combat-pet')
    expect(pet.exists()).toBe(true)
    expect(pet.find('img').attributes('src')).toContain('/pet.png')
    expect(pet.find('.actor-ground-shadow').exists()).toBe(true)
  })

  it.each(['Siamese', 'Mini Deathclaw', 'German Shepherd'])(
    'draws a %s in a fight at its room size',
    (name) => {
      const wrapper = mountScene({
        dwellers: [dweller({ pet: { name, image_url: '/pet.png' } })],
      })
      const pet = wrapper.get<HTMLElement>('[data-species]')
      const height = parseFloat(pet.element.style.getPropertyValue('--pet-height'))
      expect(height).toBeCloseTo(vaultPetHeight(vaultPet({ name, image_url: null })!.species) * 100)
    }
  )

  it('plays the resolution cue when an active scene finishes', async () => {
    const wrapper = mountScene({ incident: incident({ status: 'active' }), dwellers: [dweller()] })
    await wrapper.setProps({ incident: incident({ status: 'resolved' }) })

    expect(playSound).toHaveBeenCalledWith('incidentVictory', 'sfx')
    wrapper.unmount()
  })

  it('does not show helpers who moved out of the incident room', () => {
    const wrapper = mountScene({
      dwellers: [dweller({ room_id: 'room-9' })],
      team: [teamEntry('d1')],
    })

    expect(wrapper.text()).not.toContain('Alice')
    expect(wrapper.text()).not.toContain('DISPATCHED')
  })

  it('keeps room occupants visible even with an empty helper roster', () => {
    const wrapper = mountScene({ dwellers: [dweller()], team: [] })

    expect(wrapper.text()).not.toContain('No responders assigned')
    expect(wrapper.text()).toContain('Alice')
    expect(wrapper.text()).not.toContain('RESIDENT')
  })

  it('stops the flame animation under prefers-reduced-motion', () => {
    expect(sceneSource).toMatch(
      /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\.flame-outer,\s*\.flame-inner \{\s*animation: none;/
    )
  })

  it('shows only the responder name when they are unhurt', () => {
    const wrapper = mountScene({ dwellers: [dweller({ level: 12, health: 100 })] })

    expect(wrapper.get('.dweller-name-badge').text()).toBe('Alice')
    expect(wrapper.text()).not.toContain('POW')
    expect(wrapper.text()).not.toContain('Lv 12')
    expect(wrapper.find('.dweller-health').exists()).toBe(false)
  })

  it('adds a compact health bar to the name badge when a responder is hurt', () => {
    const wrapper = mountScene({ dwellers: [dweller({ health: 40 })] })

    expect(wrapper.get('.dweller-health-fill').attributes('style')).toContain('width: 40%')
    expect(wrapper.text()).toContain('Alice: 40 of 100 HP')
  })
})

describe('Incident room preview', () => {
  it('uses real responder artwork under the name badge, anchored to the lane floor', () => {
    const wrapper = mountScene({
      dwellers: [dweller({ thumbnail_url: '/static/portraits/alice.png' })],
    })

    expect(wrapper.get('img[alt="Alice"]').attributes('src')).toContain(
      '/static/portraits/alice.png'
    )
    expect(wrapper.get('.dweller-name-badge').text()).toBe('Alice')
    expect(wrapper.get('.incident-dweller-portrait').attributes('style')).toContain(
      'object-position: center bottom'
    )
    expect(wrapper.find('[role="progressbar"][aria-label="Alice health"]').exists()).toBe(false)
  })

  it('shows creature artwork instead of repeated threat glyphs', () => {
    const wrapper = mountScene({ incident: incident({ type: 'deathclaw_attack' }) })

    expect(wrapper.get('img[alt="Deathclaw"]').attributes('src')).toContain(
      '/assembled/deathclaw.webp'
    )
    expect(wrapper.text()).toContain('70 remaining')
  })

  it('retains a dispatched responder when their dweller data has not loaded', () => {
    const wrapper = mountScene({ team: [teamEntry('missing', { slot_number: 2 })] })

    expect(wrapper.text()).toContain('Responder 2')
    expect(wrapper.text()).not.toContain('DISPATCHED')
    expect(wrapper.text()).not.toContain('No responders assigned')
  })

  it('caps the lane at six readable fighters and reports the hidden helpers', () => {
    const dwellers = Array.from({ length: 8 }, (_, index) =>
      dweller({ id: `d${index}`, first_name: `Defender${index}` })
    )
    const wrapper = mountScene({ dwellers })

    expect(wrapper.findAll('.incident-responder')).toHaveLength(6)
    expect(wrapper.text()).toContain('RESPONDERS · 8')
    const overflow = wrapper.get('.incident-overflow')
    expect(overflow.text()).toBe('+2')
    expect(overflow.attributes('aria-label')).toContain('Defender6')
    expect(overflow.attributes('aria-label')).toContain('Defender7')
  })

  it('scales a large dweller with the same body ratio as the room preview', () => {
    const wrapper = mountScene({
      dwellers: [
        dweller({
          thumbnail_url: '/static/portraits/mutant.png',
          visual_attributes: { race: 'super_mutant' },
        }),
      ],
    })

    expect(wrapper.get('.incident-actor').attributes('style')).toContain(
      '--dweller-body-scale: 1.18'
    )
  })
})

it('animates the raider threat with a raider rig while keeping fallback artwork', () => {
  const wrapper = mountScene({ incident: incident({ type: 'raider_attack' }) })

  expect(wrapper.find('canvas[data-raider]').exists()).toBe(true)
  expect(wrapper.get('img[alt="Raider"]').attributes('src')).toContain('/raider_images/variants/')
})

it('drives creature threats with their extracted rig and keeps the static image fallback', () => {
  const wrapper = mountScene({ incident: incident({ type: 'deathclaw_attack' }) })

  expect(wrapper.find('canvas[data-creature="deathclaw"]').exists()).toBe(true)
  expect(wrapper.get('img[alt="Deathclaw"]').attributes('src')).toContain(
    '/assembled/deathclaw.webp'
  )
  expect(
    wrapper
      .findAllComponents(VaultActor)
      .find((actor) => actor.props('model') === 'deathclaw')
      ?.props('clip')
  ).toBe('idle')
})

it('settles a resolved creature incident on its death pose', () => {
  const wrapper = mountScene({
    incident: incident({
      type: 'deathclaw_attack',
      status: 'resolved',
      progress: { current: 100, target: 100, label: 'Threat' },
    }),
  })
  const clip = wrapper
    .findAllComponents(VaultActor)
    .find((actor) => actor.props('model') === 'deathclaw')
    ?.props('clip')
  expect(['death', 'death2', 'bossDeath']).toContain(clip)
})

it.each([
  ['gun', 'rifle', 'sniper rifle', 'sniperRifle'],
  ['energy', 'rifle', null, 'laserRifle'],
  ['melee', null, null, 'bat'],
  [null, null, null, 'none'],
])(
  'equips a legendary responder with %s / %s / %s',
  (weapon_type, weapon_subtype, weapon_family, weapon) => {
    const wrapper = mountScene({
      dwellers: [
        dweller({
          rarity: 'legendary',
          first_name: 'Piper',
          weapon_type,
          weapon_subtype,
          weapon_family,
        }),
      ],
    })
    expect(wrapper.get('.incident-responder').getComponent(VaultActor).props('weapon')).toBe(weapon)
  }
)

it('passes the responder’s equipped outfit to their rig', () => {
  const wrapper = mountScene({
    dwellers: [dweller({ outfit_name: 'Lab coat' })],
  })
  expect(wrapper.getComponent(VaultActor).props('outfit')).toBe('Lab coat')
})

it('does not draw weapons for a fire', () => {
  const wrapper = mountScene({
    incident: hazard(),
    dwellers: [dweller({ rarity: 'legendary', weapon_type: 'gun' })],
  })
  expect(wrapper.getComponent(VaultActor).props('weapon')).toBeUndefined()
  expect(wrapper.getComponent(VaultActor).props('clip')).toBe('incidentExtinguish')
})

it.each(['child', 'teen'])('shows a fleeing %s outside the response team', (age_group) => {
  const wrapper = mountScene({
    dwellers: [
      dweller({ age_group, weapon_type: 'gun' }),
      dweller({ id: 'away', age_group, room_id: 'other' }),
    ],
  })
  expect(wrapper.text()).toContain('RESPONDERS · 0')
  expect(wrapper.find('[data-defender]').exists()).toBe(false)
  const youth = wrapper.get('[data-evacuee="d1"]').getComponent(VaultActor)
  expect(youth.props('clip')).toBe('incidentChildRun')
  expect(youth.props('facing')).toBe('left')
  expect(youth.props('weapon')).toBeUndefined()
  expect(wrapper.findAll('[data-evacuee]')).toHaveLength(1)
})

it('keeps the six responder lanes available even if a teen comes first in the roster', () => {
  const crew = Array.from({ length: 6 }, (_, i) => dweller({ id: 'adult-' + i }))
  const scene = mountScene({ dwellers: [dweller({ age_group: 'teen' }), ...crew] })
  expect(scene.findAll('[data-defender]')).toHaveLength(6)
  expect(scene.find('[data-evacuee]').exists()).toBe(false)
  expect(scene.text()).toContain('RESPONDERS · 6')
})

it('plays the panic sprint for a pregnant responder without holding a weapon', () => {
  const hazardScene = mountScene({
    incident: hazard(),
    dwellers: [dweller({ is_pregnant: true, weapon_type: 'gun' })],
  })
  expect(hazardScene.getComponent(VaultActor).props('pregnant')).toBe(true)
  expect(hazardScene.getComponent(VaultActor).props('clip')).toBe('incidentPregnantRun')
  expect(hazardScene.getComponent(VaultActor).props('weapon')).toBeUndefined()

  const raidScene = mountScene({
    dwellers: [dweller({ is_pregnant: true, weapon_type: 'gun' })],
  })
  expect(raidScene.getComponent(VaultActor).props('clip')).toBe('incidentPregnantRun')
  expect(raidScene.getComponent(VaultActor).props('weapon')).toBeUndefined()
})

it('holds the fallen pose without a weapon when a responder reaches zero HP', async () => {
  vi.useFakeTimers()
  try {
    const wrapper = mountScene({
      dwellers: [dweller({ health: 100, max_health: 100, weapon_type: 'gun' })],
    })
    expect(wrapper.getComponent(VaultActor).props('clip')).toBe('idle')
    await wrapper.setProps({
      incident: incident({
        events: [
          {
            id: 'fatal-hit',
            kind: 'hit',
            message: 'Fatal hit',
            data: null,
            action: {
              actor_id: 'threat',
              effect: 'strike',
              skill: null,
              targets: [
                {
                  target_id: 'd1',
                  damage: 100,
                  health_before: 100,
                  health_after: 0,
                },
              ],
            },
          },
        ],
      }),
    })
    await vi.advanceTimersByTimeAsync(150)
    await nextTick()
    const actor = wrapper.getComponent(VaultActor)
    expect(actor.props('clip')).toBe('deathWasteland')
    expect(actor.props('weapon')).toBeUndefined()
    await vi.advanceTimersByTimeAsync(400)
    await nextTick()
    expect(wrapper.getComponent(VaultActor).props('clip')).toBe('deathWasteland')
  } finally {
    vi.useRealTimers()
  }
})

it('shows a pregnant responder’s real strike and weapon when she participates', async () => {
  const wrapper = mountScene({
    dwellers: [dweller({ is_pregnant: true, weapon_type: 'gun' })],
  })
  await wrapper.setProps({
    incident: incident({
      events: [
        {
          id: 'preg-hit',
          kind: 'hit',
          message: 'Hit',
          data: null,
          action: {
            actor_id: 'd1',
            effect: 'shot',
            skill: null,
            targets: [{ target_id: 'threat', damage: 10 }],
          },
        },
      ],
    }),
  })
  expect(wrapper.getComponent(VaultActor).props('clip')).toBe('attack')
  expect(wrapper.getComponent(VaultActor).props('weapon')).toBe('pistol')
})

it('lines up three identical synths that shoot with the gun they carry', async () => {
  vi.useFakeTimers()
  const shot = {
    id: 'shot-1',
    kind: 'hit',
    message: 'Synth hits Alice for 3',
    data: null,
    action: {
      actor_id: 'threat',
      effect: 'shot',
      skill: null,
      targets: [{ target_id: 'd1', damage: 3, health_before: 100, health_after: 97 }],
    },
  }
  const raid = (events: unknown[]) =>
    incident({
      type: 'synth_raid',
      progress: { current: 0, target: 8, label: 'Synths neutralized' },
      events,
    } as never)
  const wrapper = mountScene({ dwellers: [dweller()], incident: raid([]) })
  const actors = () =>
    wrapper
      .findAllComponents(VaultActor)
      .filter((actor) => actor.find('canvas[data-raider]').exists())
  expect(actors()).toHaveLength(3)
  for (const actor of actors())
    expect({ 'synth-pistol': 'institutePistol', 'synth-rifle': 'laserRifle' }).toHaveProperty(
      actor.find('canvas').attributes('data-raider')!,
      actor.props('weapon')
    )
  await wrapper.setProps({ incident: raid([shot]) })
  await vi.advanceTimersByTimeAsync(150)
  const firing = actors().filter((actor) => actor.props('clip')?.startsWith('attack'))
  expect(firing).toHaveLength(1)
  expect(firing[0].props('clip')).toBe(
    firing[0].props('weapon') === 'laserRifle' ? 'attackRifle' : 'attackGun'
  )
  wrapper.unmount()
  vi.useRealTimers()
})

it('caps raiders at three and removes defeated enemies without replacing the survivors', async () => {
  const wave = (current: number) =>
    incident({ progress: { current, target: 6, label: 'Enemies defeated' } })
  const wrapper = mountScene({ incident: wave(0) })
  const variants = () =>
    wrapper.findAll('canvas[data-raider]').map((c) => c.attributes('data-raider'))
  const initial = variants()
  expect(initial).toHaveLength(3)
  expect(new Set(initial).size).toBe(3)
  expect(wrapper.text()).toContain('6 remaining')
  expect(wrapper.findAll('img[alt="Raider"]')).toHaveLength(3)
  for (const current of [4, 5, 6]) {
    await wrapper.setProps({ incident: wave(current) })
    expect(variants()).toEqual(initial.slice(current - 3))
  }
})

describe('IncidentScene people', () => {
  it('opens the details of a dweller caught in the fight', async () => {
    const wrapper = mountScene({ dwellers: [dweller()], team: [teamEntry('d1')] })
    await wrapper.get('button[aria-label="Open Alice"]').trigger('click')
    expect(wrapper.emitted('viewDweller')).toEqual([['d1']])
  })
})
