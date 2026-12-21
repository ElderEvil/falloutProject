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
