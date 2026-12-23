import { describe, expect, it } from 'vite-plus/test'
import {
  flyingPetClip,
  flyingPetHover,
  isFlyingPet,
  isFlyingSpecies,
} from '@/modules/pets/models/pet'

describe('flying pet presentation', () => {
  it.each([
    'Trained parrot',
    'Pirate parrot',
    'Vault-Tec parrot',
    'Butch',
    'Polly',
    'Vinnie',
    'Wanderer',
    'Alien Drone',
    ' POLLY ',
  ])('keeps %s airborne even without an image', (name) => {
    expect(isFlyingPet({ name, image_url: null })).toBe(true)
  })

  it.each(['FOS%20Trained%20parrot.png', 'FOS Alien Drone.png'])(
    'recognizes flying breed artwork %s for a named companion',
    (asset) => {
      expect(isFlyingPet({ name: 'Companion', image_url: `/static/pet_images/${asset}` })).toBe(
        true
      )
    }
  )

  it.each(['Dogmeat', 'CX404', 'Rollerbrain', 'Baby Deathclaw', 'Yao Guai Cub'])(
    'keeps %s on the floor',
    (name) => {
      expect(isFlyingPet({ name, image_url: null })).toBe(false)
    }
  )
})

describe('flying pet motion helpers', () => {
  it('recognizes only macaw and drone species as flying', () => {
    expect(isFlyingSpecies('macaw')).toBe(true)
    expect(isFlyingSpecies('drone')).toBe(true)
    for (const species of ['cat', 'dog', 'mini-deathclaw', 'rollerbrain'] as const) {
      expect(isFlyingSpecies(species)).toBe(false)
    }
    expect(isFlyingSpecies(undefined)).toBe(false)
  })

  it('selects flight clips with takeoff and landing transitions', () => {
    for (const species of ['macaw', 'drone'] as const) {
      expect(flyingPetClip(species, 'takeoff')).toBe('Walk_To_Fly')
      expect(flyingPetClip(species, 'landing')).toBe('Fly_To_Walk')
      expect(flyingPetClip(species, 'ground')).toBe('Stand')
      expect(flyingPetClip(species, 'hover')).toBe('Walk_Fly')
    }
    expect(flyingPetClip('macaw', 'hover', true)).toBe('Run_Fly')
    expect(flyingPetClip('drone', 'hover', true)).toBe('Walk_Fly')
    expect(flyingPetClip('dog', 'hover', true)).toBe('Stand')
  })

  it('keeps drones slightly lower while hovering than macaws', () => {
    expect(flyingPetHover('macaw')).toBe(0.4)
    expect(flyingPetHover('drone')).toBe(0.38)
    expect(flyingPetHover(undefined)).toBe(0.4)
  })
})
