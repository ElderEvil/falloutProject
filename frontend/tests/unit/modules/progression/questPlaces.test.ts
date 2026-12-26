import { describe, expect, it } from 'vite-plus/test'
import { readFileSync } from 'node:fs'
import { QUEST_PLACE_PLATES, getQuestPlace } from '@/modules/progression/models/questPlaces'
import type { VaultQuest } from '@/modules/progression/models/quest'

const webpInfo = (bytes: Buffer) => {
  expect(bytes.toString('ascii', 0, 4)).toBe('RIFF')
  expect(bytes.toString('ascii', 8, 12)).toBe('WEBP')
  const chunk = bytes.toString('ascii', 12, 16)
  if (chunk === 'VP8X') {
    return {
      width: 1 + bytes.readUIntLE(16 + 4, 3),
      height: 1 + bytes.readUIntLE(16 + 7, 3),
      alpha: (bytes[16 + 8]! & 0x10) !== 0,
    }
  }
  if (chunk === 'VP8L') {
    const bits = bytes.readUInt32LE(21)
    return {
      width: (bits & 0x3fff) + 1,
      height: ((bits >> 14) & 0x3fff) + 1,
      alpha: ((bits >> 28) & 1) === 1,
    }
  }
  throw new Error(`unsupported WebP chunk ${chunk}`)
}

describe('quest place plates', () => {
  it('loads the six original APK place plates through explicit place slugs', () => {
    expect(Object.keys(QUEST_PLACE_PLATES)).toEqual([
      'red-rocket',
      'robco',
      'bos',
      'abandoned-house',
      'marketplace',
      'vault',
    ])
    for (const [slug, plate] of Object.entries(QUEST_PLACE_PLATES)) {
      expect(plate.id).toBe(slug)
      expect(plate.width).toBe(283)
      expect(plate.height).toBe(160)
      expect(plate.image).toBe(`/assets/quest-places/${slug}.webp`)
      expect(plate.alt.length).toBeGreaterThan(10)
      expect(plate.sourceTexture).toMatch(/^Quest_/)
    }
  })

  it('ships each lossless 283x160 RGBA plate and matching public manifest entry', () => {
    const manifest = JSON.parse(
      readFileSync('public/assets/quest-places/manifest.json', 'utf8')
    ) as {
      places: Record<
        string,
        {
          label: string
          alt: string
          source_texture: string
          file: string
          width: number
          height: number
        }
      >
    }
    for (const plate of Object.values(QUEST_PLACE_PLATES)) {
      const entry = manifest.places[plate.id]
      expect(entry).toEqual({
        label: plate.label,
        alt: plate.alt,
        source_texture: plate.sourceTexture,
        file: plate.image,
        width: 283,
        height: 160,
      })
      const bytes = readFileSync(`public${plate.image}`)
      expect(webpInfo(bytes)).toEqual({ width: 283, height: 160, alpha: true })
    }
  })

  it('resolves explicit steps and authored single-stage titles', () => {
    const quest = (patch: Partial<VaultQuest>) =>
      ({ title: 'Unmapped', chain_id: null, chain_order: 0, ...patch }) as VaultQuest

    expect(getQuestPlace(quest({ chain_id: 'betrayal_of_steel', chain_order: 2 }))?.id).toBe('bos')
    expect(getQuestPlace(quest({ chain_id: 'climbing_the_ranks', chain_order: 3 }))?.id).toBe(
      'robco'
    )
    expect(getQuestPlace(quest({ chain_id: 'journey_to_vaultopolis', chain_order: 3 }))?.id).toBe(
      'abandoned-house'
    )
    expect(getQuestPlace(quest({ chain_id: 'journey_to_vaultopolis', chain_order: 12 }))?.id).toBe(
      'marketplace'
    )
    expect(getQuestPlace(quest({ chain_id: 'journey_to_vaultopolis', chain_order: 14 }))?.id).toBe(
      'red-rocket'
    )
    expect(getQuestPlace(quest({ title: 'Mall Madness' }))?.id).toBe('marketplace')
    expect(getQuestPlace(quest({ title: "My Brothers' Keeper" }))?.id).toBe('bos')
    expect(getQuestPlace(quest({ title: "Can't Stop the Signal" }))?.id).toBe('abandoned-house')
  })

  it.each([
    ['vault_tec_training', 1, undefined], // no place named
    ['vault_tec_training', 2, 'vault'],
    ['betrayal_of_steel', 4, undefined], // faction only
    ['climbing_the_ranks', 1, undefined], // machine-parts factory
    ['climbing_the_ranks', 4, undefined], // Nuka-Cola plant
    ['betrayal_of_steel', 1, undefined], // raider auction
    ['betrayal_of_steel', 3, undefined], // steel mill
    ['echoes_of_steel', 1, 'vault'], // Vault 450
    ['echoes_of_steel', 3, undefined], // Poseidon Energy offices
    ['echoes_of_steel', 5, 'vault'], // Vault 390
    ['echoes_of_steel', 6, undefined], // Vault-Tec Headquarters
    ['wizard_of_water', 4, undefined], // Vault-Tec offices
    ['journey_to_vaultopolis', 5, undefined], // no place named
    ['horsemen_post_apocalypse_part_2', 3, 'abandoned-house'],
    ['horsemen_post_apocalypse_part_2', 4, undefined], // Vault-Tec Archives
    ['labor_dispute', 4, 'vault'], // Vault 700
    ['no_thanks_for_the_gobbler', 3, 'vault'], // Vault 261
  ])('shows where %s step %i really happens', (chain_id, chain_order, place) => {
    expect(getQuestPlace({ title: 'Any', chain_id, chain_order })?.id).toBe(place)
  })

  it('does not infer a place from a quest title or description', () => {
    expect(
      getQuestPlace({
        title: 'Red Rocket Mystery',
        short_description: 'Visit the Red Rocket and RobCo factory.',
        chain_id: null,
        chain_order: 0,
      } as VaultQuest)
    ).toBeNull()
    expect(
      getQuestPlace({
        title: 'The Red Rocket Reveal!',
        chain_id: 'unmapped_chain',
        chain_order: 14,
      } as VaultQuest)
    ).toBeNull()
  })
})
