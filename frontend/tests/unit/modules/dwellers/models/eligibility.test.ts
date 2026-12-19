import { describe, expect, it } from 'vite-plus/test'
import { eligibleDwellers } from '@/modules/dwellers/models/eligibility'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'

const dweller = (over: Partial<DwellerShort> & { id: string; first_name: string }) =>
  ({
    last_name: 'Smith',
    status: 'idle',
    age_group: 'adult',
    room_id: null,
    level: 1,
    health: 100,
    strength: 5,
    perception: 5,
    endurance: 5,
    charisma: 5,
    intelligence: 5,
    agility: 5,
    luck: 5,
    ...over,
  }) as DwellerShort

describe('eligibleDwellers', () => {
  describe('quest party', () => {
    it('takes idle, working and socializing, and refuses the rest', () => {
      const roster = [
        dweller({ id: '1', first_name: 'Idle' }),
        dweller({ id: '2', first_name: 'Working', status: 'working' }),
        dweller({ id: '3', first_name: 'Social', status: 'resting' }),
        dweller({ id: '4', first_name: 'Questing', status: 'questing' }),
        dweller({ id: '5', first_name: 'Training', status: 'training' }),
      ]

      const { candidates, blocked } = eligibleDwellers(roster, { feature: 'quest-party' })

      expect(candidates.map((d) => d.first_name)).toEqual(['Idle', 'Social', 'Working'])
      expect(blocked.map((b) => [b.dweller.first_name, b.reason])).toEqual([
        ['Questing', 'On a quest'],
        ['Training', 'In training'],
      ])
    })

    it('leaves the roster open at the party level, but marks a full party', () => {
      const roster = [
        dweller({ id: '1', first_name: 'Ann' }),
        dweller({ id: '2', first_name: 'Ben' }),
      ]

      const { candidates, blocked } = eligibleDwellers(roster, {
        feature: 'quest-party',
        slots: 1,
        selected: ['1'],
      })

      expect(candidates.map((d) => d.id)).toEqual(['1'])
      expect(blocked).toEqual([{ dweller: roster[1], reason: 'Party is full' }])
    })
    it('keeps a committed pick offered even when it should be blocked', () => {
      const roster = [
        dweller({ id: '1', first_name: 'Away', status: 'questing' }),
        dweller({ id: '2', first_name: 'Ben' }),
      ]

      const { candidates, blocked } = eligibleDwellers(roster, {
        feature: 'quest-party',
        slots: 1,
        selected: ['1'],
      })

      expect(candidates.map((d) => d.id)).toEqual(['1'])
      expect(blocked[0]!.reason).toBe('Party is full')
    })

    it.each([
      ['one slot left', 3, ['1', '2'], ['1', '2', '3'], 0],
      ['no slot left', 2, ['1', '2'], ['1', '2'], 1],
    ])(
      'draws the capacity line with %s',
      (_case, slots, selected, expectedCandidates, expectedBlocked) => {
        const roster = [
          dweller({ id: '1', first_name: 'Ann' }),
          dweller({ id: '2', first_name: 'Ben' }),
          dweller({ id: '3', first_name: 'Cid' }),
        ]

        const { candidates, blocked } = eligibleDwellers(roster, {
          feature: 'quest-party',
          slots,
          selected,
        })

        expect(candidates.map((d) => d.id)).toEqual(expectedCandidates)
        expect(blocked).toHaveLength(expectedBlocked)
        if (expectedBlocked) expect(blocked[0]!.reason).toBe('Party is full')
      }
    )

    it('drops an id the server did not clear, without inventing a reason for it', () => {
      const roster = [
        dweller({ id: '1', first_name: 'Cleared' }),
        dweller({ id: '2', first_name: 'Uncleared' }),
      ]

      const { candidates, blocked } = eligibleDwellers(roster, {
        feature: 'quest-party',
        eligibleIds: ['1'],
      })

      expect(candidates.map((d) => d.id)).toEqual(['1'])
      expect(blocked).toEqual([])
    })
  })

  describe('room assignment', () => {
    it('keeps adults and elders for work and explains the rest', () => {
      const roster = [
        dweller({ id: '1', first_name: 'Adult' }),
        dweller({ id: '2', first_name: 'Elder', age_group: 'elder' }),
        dweller({ id: '3', first_name: 'Child', age_group: 'child' }),
        dweller({ id: '4', first_name: 'Posted', room_id: 'room-1' }),
        dweller({ id: '5', first_name: 'Away', status: 'exploring' }),
      ]

      const { candidates, blocked } = eligibleDwellers(roster, { feature: 'room-worker' })

      expect(candidates.map((d) => d.first_name)).toEqual(['Adult', 'Elder'])
      expect(blocked.map((b) => b.reason)).toEqual([
        'In the wasteland',
        'Children cannot work a room',
        'Already posted to a room',
      ])
    })

    it('keeps children for apprentice slots only', () => {
      const roster = [
        dweller({ id: '1', first_name: 'Adult' }),
        dweller({ id: '2', first_name: 'Child', age_group: 'child' }),
      ]

      const { candidates, blocked } = eligibleDwellers(roster, { feature: 'room-apprentice' })

      expect(candidates.map((d) => d.first_name)).toEqual(['Child'])
      expect(blocked).toEqual([{ dweller: roster[0], reason: 'Only children can apprentice' }])
    })

    it('says so when the room is full', () => {
      const roster = [dweller({ id: '1', first_name: 'Ann' })]

      const { blocked } = eligibleDwellers(roster, {
        feature: 'room-worker',
        slots: 2,
        occupied: 2,
      })

      expect(blocked[0]!.reason).toBe('Room is full')
    })

    it('counts slots held by the dwellers already posted there', () => {
      const roster = [dweller({ id: '1', first_name: 'Ann' })]

      const { candidates } = eligibleDwellers(roster, {
        feature: 'room-worker',
        slots: 3,
        occupied: 2,
      })

      expect(candidates).toHaveLength(1)
    })
  })

  describe('overseer and departure', () => {
    it('reserves the chair for adults', () => {
      const roster = [
        dweller({ id: '1', first_name: 'Adult' }),
        dweller({ id: '2', first_name: 'Child', age_group: 'child' }),
      ]

      const { candidates, blocked } = eligibleDwellers(roster, { feature: 'overseer' })

      expect(candidates.map((d) => d.first_name)).toEqual(['Adult'])
      expect(blocked[0]!.reason).toBe('Only adults can hold the chair')
    })

    it('keeps the hurt and the young out of the wasteland', () => {
      const roster = [
        dweller({ id: '1', first_name: 'Fit' }),
        dweller({ id: '2', first_name: 'Hurt', health: 0 }),
        dweller({ id: '3', first_name: 'Child', age_group: 'child' }),
      ]

      const { candidates, blocked } = eligibleDwellers(roster, { feature: 'departure' })

      expect(candidates.map((d) => d.first_name)).toEqual(['Fit'])
      expect(blocked.map((b) => b.reason)).toEqual([
        'Children cannot leave the vault',
        'Too badly hurt to travel',
      ])
    })
  })

  describe('ordering', () => {
    it('ranks on the floor first, then the room stat, then level', () => {
      const roster = [
        dweller({ id: '1', first_name: 'Working', status: 'working', strength: 9 }),
        dweller({ id: '2', first_name: 'IdleLow', strength: 2 }),
        dweller({ id: '3', first_name: 'IdleStrong', strength: 8 }),
        dweller({ id: '4', first_name: 'IdleLevel', strength: 2, level: 20 }),
      ]

      const { candidates } = eligibleDwellers(roster, {
        feature: 'room-worker',
        preference: 'strength',
      })

      expect(candidates.map((d) => d.first_name)).toEqual([
        'IdleStrong',
        'IdleLevel',
        'IdleLow',
        'Working',
      ])
    })

    it('does not mutate the roster it was given', () => {
      const roster = [
        dweller({ id: '1', first_name: 'B' }),
        dweller({ id: '2', first_name: 'A', status: 'working' }),
      ]
      const before = roster.map((d) => d.id)

      eligibleDwellers(roster, { feature: 'quest-party' })

      expect(roster.map((d) => d.id)).toEqual(before)
    })

    it('orders the blocked list by name', () => {
      const roster = [
        dweller({ id: '1', first_name: 'Zed', status: 'questing' }),
        dweller({ id: '2', first_name: 'Amy', status: 'dead' }),
      ]

      const { blocked } = eligibleDwellers(roster, { feature: 'quest-party' })

      expect(blocked.map((entry) => entry.dweller.first_name)).toEqual(['Amy', 'Zed'])
    })

    it('ranks a record with no stats instead of failing on it', () => {
      // A partial roster record (stats not loaded) still has to answer yes or no.
      const partial = { id: '1', first_name: 'Bare', last_name: 'Record' } as DwellerShort
      const full = dweller({ id: '2', first_name: 'Full', luck: 3 })

      const { candidates } = eligibleDwellers([partial, full], {
        feature: 'quest-party',
        preference: 'luck',
      })

      expect(candidates.map((d) => d.id)).toEqual(['2', '1'])
    })
  })

  describe('roster surfaces', () => {
    it('keeps children in the assignment pool but not the posted ones', () => {
      const roster = [
        dweller({ id: '1', first_name: 'Adult' }),
        dweller({ id: '2', first_name: 'Child', age_group: 'child' }),
        dweller({ id: '3', first_name: 'Posted', room_id: 'room-1' }),
      ]

      const { candidates, blocked } = eligibleDwellers(roster, {
        feature: 'roster-assignment',
      })

      expect(candidates.map((d) => d.first_name)).toEqual(['Adult', 'Child'])
      expect(blocked).toEqual([{ dweller: roster[2], reason: 'Already posted to a room' }])
    })

    it('never blocks a move for the room someone already sits in', () => {
      const roster = [dweller({ id: '1', first_name: 'Mover', room_id: 'room-1' })]

      const { candidates } = eligibleDwellers(roster, { feature: 'room-move' })

      expect(candidates).toHaveLength(1)
    })

    it('still refuses a move for someone who is away', () => {
      const roster = [dweller({ id: '1', first_name: 'Raider', status: 'raiding' })]

      const { blocked } = eligibleDwellers(roster, { feature: 'room-move' })

      expect(blocked[0]!.reason).toBe('On a raid')
    })
  })

  describe('barbershop', () => {
    const human = { race: 'human' }
    const ghoul = { race: 'ghoul' }
    const synth = (state: string) => ({ race: 'synth', state_of_being: state })

    it('offers adults, elders and non-humans to the barber chair but not the dead or the young', () => {
      const roster = [
        dweller({ id: '1', first_name: 'Adult' }),
        dweller({ id: '2', first_name: 'Elder', age_group: 'elder' }),
        dweller({ id: '3', first_name: 'Ghoul', visual_attributes: ghoul }),
        dweller({ id: '4', first_name: 'Away', status: 'questing' }),
        dweller({ id: '5', first_name: 'Dead', status: 'dead' }),
        dweller({ id: '6', first_name: 'Child', age_group: 'child' }),
      ]

      const { candidates, blocked } = eligibleDwellers(roster, { feature: 'barbershop-barber' })

      expect(candidates.map((d) => d.id)).toEqual(['1', '2', '3', '4'])
      expect(blocked.map((b) => [b.dweller.first_name, b.reason])).toEqual([
        ['Child', 'Only adults can be a barber'],
        ['Dead', 'Dead'],
      ])
    })

    it('keeps the chair human-passing while allowing quiet away statuses', () => {
      const roster = [
        dweller({ id: '1', first_name: 'Human', visual_attributes: human }),
        dweller({ id: '2', first_name: 'Synth', visual_attributes: synth('gen_3') }),
        dweller({ id: '3', first_name: 'GenOne', visual_attributes: synth('gen_1') }),
        dweller({ id: '4', first_name: 'Ghoul', visual_attributes: ghoul }),
        dweller({ id: '5', first_name: 'Dead', status: 'dead' }),
        dweller({ id: '6', first_name: 'Child', age_group: 'child' }),
      ]

      const { candidates, blocked } = eligibleDwellers(roster, { feature: 'barbershop-client' })

      expect(candidates.map((d) => d.first_name)).toEqual(['Human', 'Synth'])
      expect(blocked.map((b) => b.reason)).toEqual([
        'Only adults can be a customer',
        'Dead',
        'Only humans can be a customer',
        'Only humans can be a customer',
      ])
    })
  })

  describe('raids, combat zone and chat', () => {
    it('keeps the raid roster aligned with canDepartToWasteland', () => {
      const roster = [
        dweller({ id: '1', first_name: 'Fit' }),
        dweller({ id: '2', first_name: 'Training', status: 'training' }),
        dweller({ id: '3', first_name: 'Hurt', health: 0 }),
        dweller({ id: '4', first_name: 'Child', age_group: 'child' }),
        dweller({ id: '5', first_name: 'Raiding', status: 'raiding' }),
        dweller({ id: '6', first_name: 'Dead', status: 'dead' }),
      ]

      const { candidates, blocked } = eligibleDwellers(roster, { feature: 'raid-party' })

      expect(candidates.map((d) => d.id)).toEqual(['1', '2'])
      expect(blocked.map((b) => b.reason)).toEqual([
        'Children cannot leave the vault',
        'Dead',
        'Too badly hurt to travel',
        'On a raid',
      ])
    })

    it('offers only idle or working adults to the combat zone', () => {
      const roster = [
        dweller({ id: '1', first_name: 'Idle' }),
        dweller({ id: '2', first_name: 'Working', status: 'working' }),
        dweller({ id: '3', first_name: 'Resting', status: 'resting' }),
        dweller({ id: '4', first_name: 'Child', age_group: 'child' }),
        dweller({ id: '5', first_name: 'Dead', status: 'dead' }),
        dweller({ id: '6', first_name: 'Questing', status: 'questing' }),
      ]

      const { candidates, blocked } = eligibleDwellers(roster, { feature: 'combat-zone' })

      expect(candidates.map((d) => d.first_name)).toEqual(['Idle', 'Working'])
      expect(blocked.map((b) => b.reason)).toEqual([
        'Only adults can fight',
        'Dead',
        'On a quest',
        'Not ready to fight',
      ])
    })

    it('gates the chat exploration command on maturity only', () => {
      const roster = [
        dweller({ id: '1', first_name: 'Adult' }),
        dweller({ id: '2', first_name: 'Hurt', health: 0 }),
        dweller({ id: '3', first_name: 'Child', age_group: 'child' }),
      ]

      const { candidates, blocked } = eligibleDwellers(roster, { feature: 'chat-command' })

      expect(candidates.map((d) => d.first_name)).toEqual(['Adult', 'Hurt'])
      expect(blocked.map((b) => b.reason)).toEqual(['Too young for the wasteland'])
    })
  })
})
