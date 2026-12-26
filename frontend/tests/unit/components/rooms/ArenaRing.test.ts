import { afterEach, describe, expect, it } from 'vite-plus/test'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import ArenaRing from '@/modules/rooms/components/ArenaRing.vue'
import VaultActor from '@/modules/dwellers/components/VaultActor.vue'
import type { PlayingCombatAction } from '@/modules/combat/models/playback'
import type { ArenaFighter, ArenaRoomState } from '@/modules/rooms/api/arena'

enableAutoUnmount(afterEach)

const fighter = (id: string, overrides: Partial<ArenaFighter> = {}): ArenaFighter => ({
  id,
  name: id,
  level: 5,
  health: 80,
  max_health: 100,
  power: 10,
  is_creature: false,
  is_robot: false,
  active_skill: {
    name: 'Aimed Shot',
    icon: 'gun-rifle',
    description: 'Extra attack on your next team turn.',
    charge: 100,
    queued: false,
  },
  ...overrides,
})

const state = (
  teamA = [fighter('Alpha'), fighter('Charlie')],
  teamB = [fighter('Bravo'), fighter('Delta')]
): ArenaRoomState => ({
  room_id: 'arena',
  room_name: 'Arena',
  tier: 3,
  mode: 'brawl',
  available_modes: ['duel', 'brawl', 'hunt'],
  fighter_a_id: teamA[0]?.id ?? null,
  fighter_b_id: teamB[0]?.id ?? null,
  team_a: teamA,
  team_b: teamB,
  fighters: [...teamA, ...teamB],
  roster: [],
  fight_ready: true,
  can_start: false,
  fight_started: true,
  match_done: false,
  next_attack_team: 'A',
  countdown_remaining: 0,
  winner_name: null,
  events: [],
})

const render = (
  room = state(),
  {
    pendingSkills = new Set<string>(),
    skillEnabled = true,
    attackingFighterId = null as string | null,
    activeAction = null as PlayingCombatAction | null,
    combatPhase = null as 'prepare' | 'impact' | null,
  } = {}
) =>
  mount(ArenaRing, {
    props: {
      state: room,
      skillEnabled,
      pendingSkills,
      attackingTeam: null,
      attackingFighterId,
      damageNumbers: [],
      activeAction,
      combatPhase,
    },
    attachTo: document.body,
  })

const attackButton = (wrapper: ReturnType<typeof render>, from: string, on: string) =>
  wrapper.get(`button[aria-label="Use Aimed Shot from ${from} on ${on}"]`)

describe('Arena ring', () => {
  it('shows equipped pets beside their owners without adding combatants or meters', async () => {
    const withPet = (pet: { name: string; image_url: string }) =>
      state([fighter('Alpha', { pet })], [fighter('Bravo')])
    const wrapper = render(
      withPet({ name: 'CX404', image_url: '/static/pet_images/FOS CX404.png' })
    )
    expect(wrapper.get('img[alt="CX404, Alpha’s pet"]').exists()).toBe(true)
    expect(wrapper.findAll('.ring-fighter')).toHaveLength(2)
    expect(wrapper.findAll('.fighter-meters')).toHaveLength(2)

    await wrapper.get('img[alt="CX404, Alpha’s pet"]').trigger('error')
    await flushPromises()
    expect(wrapper.find('img[alt="CX404, Alpha’s pet"]').exists()).toBe(false)
    expect(wrapper.get('[role="img"][aria-label="CX404, Alpha’s pet"]').exists()).toBe(true)

    await wrapper.setProps({
      state: withPet({
        name: 'American Shorthair',
        image_url: '/static/pet_images/FOS American Shorthair.png',
      }),
    })
    expect(wrapper.get('img[alt="American Shorthair, Alpha’s pet"]').exists()).toBe(true)
    expect(wrapper.find('[aria-label="CX404, Alpha’s pet"]').exists()).toBe(false)
  })

  it('scales dwellers by body size and saved height', () => {
    const mutant = fighter('Alpha', { race: 'super_mutant' })
    const wrapper = mount(ArenaRing, {
      props: {
        state: state([mutant, fighter('Charlie')], [fighter('Bravo'), fighter('Delta')]),
        skillEnabled: true,
        pendingSkills: new Set<string>(),
        attackingTeam: null,
        attackingFighterId: null,
        damageNumbers: [],
        activeAction: null,
        combatPhase: null,
        appearances: new Map([
          ['Alpha', { height: 'tall' }],
          ['Charlie', { height: 'short' }],
          ['Bravo', { height: 'tall' }],
        ]),
      },
    })
    const scales = wrapper
      .findAll<HTMLElement>('.fighter-portrait')
      .map(({ element }) => Number(element.style.getPropertyValue('--dweller-body-scale')))
    expect(scales).toHaveLength(4)
    ;[1.18 * 1.04, 0.96, 1.04, 1].forEach((scale) =>
      expect(scales.some((actual) => Math.abs(actual - scale) < 1e-6)).toBe(true)
    )
  })

  it('anchors dweller portraits at the top so faces remain visible', () => {
    const wrapper = render(
      state(
        [fighter('Alpha', { thumbnail_url: '/static/dwellers/alpha.webp' })],
        [fighter('Bravo')]
      )
    )

    expect(wrapper.get('img[alt="Alpha"]').attributes('style')).toContain(
      'object-position: center top'
    )
  })

  it('floats the health and skill meters above the fighter portrait', () => {
    const wrapper = render(
      state([fighter('Alpha', { thumbnail_url: '/static/dwellers/alpha.webp' })])
    )
    const plate = wrapper.get('.fighter-meters')
    const portrait = wrapper.get('.fighter-portrait')

    expect(plate.element.nextElementSibling).toBe(portrait.element)
    expect(portrait.find('img[alt="Alpha"]').exists()).toBe(true)
    expect(plate.get('[role="progressbar"][aria-label="Alpha HP"]').exists()).toBe(true)
    expect(plate.get('[role="progressbar"][aria-label="Alpha skill charge"]').exists()).toBe(true)
  })

  it.each([
    ['a live attacker', 80, true],
    ['a knocked-out attacker', 0, false],
  ])('animates only the current attacker, never %s', (_label, health, current) => {
    const wrapper = render(
      state([fighter('Alpha', { health })], [fighter('Bravo', { health: 0 })]),
      {
        attackingFighterId: 'Alpha',
      }
    )

    const actors = wrapper.findAll('.ring-fighter')
    expect(actors[0].attributes('aria-current')).toBe(current ? 'true' : undefined)
    expect(actors[1].attributes('aria-current')).toBeUndefined()
  })

  it('places each ready dweller activation on its paired target and emits the attacker ID', async () => {
    const wrapper = render()
    const marker = attackButton(wrapper, 'Alpha', 'Bravo')
    expect(marker.get('[data-skill-icon]').attributes('data-skill-icon')).toBe('gun-rifle')

    await marker.trigger('click')

    expect(wrapper.emitted('skill')).toEqual([['Alpha']])
    expect(wrapper.find('button[aria-label="Use Aimed Shot from Charlie on Delta"]').exists()).toBe(
      true
    )
    expect(wrapper.get('[aria-label="Alpha HP"]').attributes('aria-valuenow')).toBe('80')
  })

  it.each(['uncharged', 'queued', 'pending', 'knocked out', 'countdown', 'finished'])(
    'hides target activation when %s',
    (reason) => {
      const alpha = fighter('Alpha')
      if (reason === 'uncharged') alpha.active_skill!.charge = 99
      if (reason === 'queued') alpha.active_skill!.queued = true
      if (reason === 'knocked out') alpha.health = 0
      const room = state([alpha], [fighter('Bravo', { active_skill: null })])
      if (reason === 'finished') room.match_done = true
      const wrapper = render(room, {
        pendingSkills: new Set(reason === 'pending' ? ['Alpha'] : []),
        skillEnabled: !['countdown', 'finished'].includes(reason),
      })

      expect(wrapper.find('button[aria-label^="Use Aimed Shot from Alpha"]').exists()).toBe(false)
      expect(
        wrapper.get('button[aria-label^="Use Aimed Shot for Alpha"]').attributes('disabled')
      ).toBeDefined()
    }
  )

  it('shares the surviving target after a KO and removes markers immediately while pending', async () => {
    const wrapper = render(state(undefined, [fighter('Bravo', { health: 0 }), fighter('Delta')]))
    expect(wrapper.findAll('button[aria-label$="on Delta"]')).toHaveLength(2)

    await wrapper.setProps({ pendingSkills: new Set(['Alpha']) })

    expect(wrapper.find('button[aria-label^="Use Aimed Shot from Alpha"]').exists()).toBe(false)
    expect(wrapper.find('button[aria-label="Use Aimed Shot from Charlie on Delta"]').exists()).toBe(
      true
    )
  })

  it('shows the animated countdown over the preview and removes it when combat starts', async () => {
    const room = { ...state(), countdown_remaining: 3 }
    const wrapper = render(room, { skillEnabled: false })
    expect(wrapper.get('[role="status"]').text()).toMatch(/STARTING IN\s*3/)

    await wrapper.setProps({ state: { ...room, countdown_remaining: 2 } })
    expect(wrapper.get('.countdown-number').text()).toBe('2')

    await wrapper.setProps({ state: { ...room, countdown_remaining: 0 }, skillEnabled: true })
    expect(wrapper.find('.countdown-number').exists()).toBe(false)
  })

  it('exposes themed skill tooltips with the attacker, skill and target', async () => {
    const wrapper = render()
    await attackButton(wrapper, 'Alpha', 'Bravo').trigger('focus')
    await flushPromises()

    const tooltip = document.body.querySelector('[data-slot="tooltip-content"]')!
    expect(tooltip.textContent).toContain('Alpha · Aimed Shot')
    expect(tooltip.textContent).toContain('Activate skill against Bravo')
    expect(attackButton(wrapper, 'Alpha', 'Bravo').attributes('title')).toBeUndefined()
  })
})

it('renders raider creatures through the shared raider rig with fallback artwork', () => {
  const raider = fighter('raider#0', {
    name: 'Raider',
    is_creature: true,
    active_skill: null,
  })
  const wrapper = render(state([fighter('Alpha')], [raider]))

  expect(wrapper.find('canvas[data-raider]').exists()).toBe(true)
  expect(wrapper.get('img[alt="Raider"]').attributes('src')).toContain('/raider_images/variants/')
})

it('renders rigged creatures with their fallback artwork and leaves generated creatures static', () => {
  const deathclaw = fighter('deathclaw', {
    name: 'Deathclaw',
    is_creature: true,
    active_skill: null,
  })
  const bloatfly = fighter('bloatfly', {
    name: 'Bloatfly',
    is_creature: true,
    active_skill: null,
  })
  const wrapper = render(state([fighter('Alpha')], [deathclaw, bloatfly]))

  expect(wrapper.find('canvas[data-creature="deathclaw"]').exists()).toBe(true)
  expect(wrapper.get('img[alt="Deathclaw"]').attributes('src')).toContain(
    '/assembled/deathclaw.webp'
  )
  expect(wrapper.find('canvas[data-creature="bloatfly"]').exists()).toBe(false)
  expect(wrapper.get('img[alt="Bloatfly"]').exists()).toBe(true)
})

it('cycles creature attack clips and holds dead or powered-down creature poses', () => {
  const claw = fighter('deathclaw', {
    name: 'Deathclaw',
    is_creature: true,
    active_skill: null,
  })
  const attack: PlayingCombatAction = {
    id: '1',
    message: '',
    strike: 3,
    action: {
      actor_id: 'deathclaw',
      actor_body: 'beast',
      effect: 'strike',
      targets: [{ target_id: 'Alpha', damage: 4, body: 'human' }],
    },
  }
  const attacking = render(state([fighter('Alpha')], [claw]), {
    activeAction: attack,
    combatPhase: 'prepare',
    attackingFighterId: 'deathclaw',
  })
  const actorClip = (wrapper: ReturnType<typeof render>, model: string) =>
    wrapper
      .findAllComponents(VaultActor)
      .find((actor) => actor.props('model') === model)
      ?.props('clip')
  expect(actorClip(attacking, 'deathclaw')).toBe('attack3')

  const dead = render(
    state(
      [fighter('Alpha')],
      [fighter('deathclaw', { is_creature: true, active_skill: null, health: 0 })]
    )
  )
  expect(['death', 'death2', 'bossDeath']).toContain(actorClip(dead, 'deathclaw'))

  const handy = fighter('training-mr-handy', {
    name: 'Mr. Handy',
    is_creature: false,
    is_robot: true,
    active_skill: null,
  })
  const ready = state([fighter('Alpha')], [handy])
  ready.countdown_remaining = 4
  expect(actorClip(render(ready), 'mr-handy')).toBe('turnOn')

  const securitron = fighter('training-securitron', {
    name: 'Securitron',
    is_creature: false,
    is_robot: true,
    active_skill: null,
  })
  const finished = state([fighter('Alpha')], [{ ...securitron, health: 0 }])
  finished.match_done = true
  expect(actorClip(render(finished), 'securitron')).toBe('turnOff')
})

it('keeps a resident’s saved appearance in the ring without styling opponents', async () => {
  const wrapper = render(state([fighter('Ada', { gender: 'female' })], [fighter('Bob')]))
  const traits = { skin_tone: 'Ebony', hair_style: 'Curly Hair', hair_color: 'black' }
  await wrapper.setProps({ appearances: new Map([['Ada', traits]]) })
  const actors = wrapper.findAllComponents({ name: 'VaultActor' })
  expect(actors[0]!.props()).toMatchObject({ model: 'soldier-female', appearance: traits })
  expect(actors[1]!.props('appearance')).toBeUndefined()
})

it('offers no person details where the fighters are not ours to open', () => {
  expect(render().find('button[aria-label^="Open "]').exists()).toBe(false)
})
