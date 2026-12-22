import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { creatureFraming, creatureHeight, creatureTextureUrl } from '@fallout/rigby2d/creatures'

const animateRig = vi.hoisted(() => vi.fn(() => vi.fn()))
vi.mock('@fallout/rigby2d/renderer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@fallout/rigby2d/renderer')>()
  return { ...actual, animateRig }
})

import { animateVaultActor } from '@/modules/dwellers/models/vaultRenderer'

const canvas = () => document.createElement('canvas')

describe('animateVaultActor creature rigs', () => {
  beforeEach(() => {
    animateRig.mockClear()
  })

  it('drives an extracted creature rig against the existing artwork URL', () => {
    const target = canvas()
    const state = () => ({ clip: 'attack', speed: 1 })
    animateVaultActor(target, 'feral-ghoul', state)

    expect(animateRig).toHaveBeenCalledTimes(1)
    const [passedCanvas, rig, passedState] = animateRig.mock.calls[0]!
    expect(passedCanvas).toBe(target)
    expect(passedState).toBe(state)
    expect(rig.pages).toEqual([])
    expect(rig.height).toBe(creatureHeight('feral-ghoul'))
    expect(rig.framing).toEqual(creatureFraming('feral-ghoul'))
    expect(rig.images).toEqual({
      'creature-feral-ghoul': creatureTextureUrl('feral-ghoul'),
    })
    expect(rig.skeleton.animations.map((entry: { name: string }) => entry.name)).toEqual(
      expect.arrayContaining(['idle', 'attack', 'hit', 'death'])
    )
  })

  it('leaves generated creatures without an APK rig on the existing fallback path', () => {
    expect(animateVaultActor(canvas(), 'glowing-ghoul', () => ({ clip: 'idle', speed: 1 }))).toBe(
      undefined
    )
    expect(animateRig).not.toHaveBeenCalled()
  })
})

it('resolves a generic preset id directly for mapped ordinary dwellers', () => {
  animateVaultActor(canvas(), 'cleric-male', () => ({ clip: 'idle', speed: 1 }))
  expect(animateRig).toHaveBeenCalledTimes(1)
  expect(animateRig.mock.lastCall?.[1].skeleton.skin).toBe('cleric-male')
})

it.each([
  ['Liam Binet', 'liam-binet'],
  ['Cait', 'cait'],
  ['The Ghoul (New Vegas)', 'the-ghoul-new-vegas'],
  ['Rex Chessman', 'cleric-male'],
  ['Frank Blitzer', 'sports-fan-male'],
  ['Victoria Watts', 'quest-victoria-watts'],
] as const)('wires the extracted preset %s into the modular rig', (name, id) => {
  animateVaultActor(canvas(), name, () => ({ clip: 'idle', speed: 1 }))
  expect(animateRig).toHaveBeenCalledTimes(1)
  expect(animateRig.mock.lastCall?.[1].skeleton.skin).toBe(id)
})

it.each([
  ['Sarah Lyons', true, 1.1, 2],
  ['Piper', true, 1, 2],
  ['Sarah Lyons', false, 1, 1],
] as const)(
  'frames %s in arena=%s without changing vault sprites',
  (name, arena, scale, resolution) => {
    animateVaultActor(
      canvas(),
      name,
      () => ({ clip: 'idle', speed: 1 }),
      undefined,
      undefined,
      undefined,
      arena
    )
    expect(animateRig.mock.lastCall?.[1]).toMatchObject({ displayScale: scale, resolution })
  }
)
