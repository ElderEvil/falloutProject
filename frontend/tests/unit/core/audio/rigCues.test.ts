import { describe, expect, it } from 'vite-plus/test'
import { sourceCuesBetween, sourceDuration, sourceEvents } from '@fallout/rigby2d/motion'
import { RIG_AUDIO_CUES, rigCueSound } from '@/core/audio/rigCues'
import { SOUND_MANIFEST } from '@/core/audio/soundManifest'

describe('rig audio cues', () => {
  it('points every authored event at a manifest sound', () => {
    for (const sound of Object.values(RIG_AUDIO_CUES)) {
      expect(SOUND_MANIFEST[sound]).toBeDefined()
    }
  })

  it('resolves mapped work events and ignores other animation audio events', () => {
    expect(rigCueSound({ objectRef: 'AudioObjectEvent_AN_DwellerComputer' })).toBe('workComputer')
    expect(rigCueSound({ objectRef: 'AudioObjectEvent_DwellerWalk' })).toBeUndefined()
    expect(rigCueSound({ objectRef: null })).toBeUndefined()
  })

  it('maps real controller work events with their source timing', () => {
    const hammering = sourceEvents('m', 'work')
    expect(hammering).toHaveLength(1)
    expect(rigCueSound(hammering[0]!)).toBe('workSitHammer')
    const factory = sourceEvents('m', 'workFactoryHammer')
    expect(factory.map((event) => event.time)).toEqual([0.02, 0.15])
    expect(factory.map(rigCueSound)).toEqual(['workHammer', 'workHammer'])
    const computer = sourceEvents('w', 'workComputer')
    expect(computer.map(rigCueSound)).toEqual(['workComputerWoman'])
  })

  it('fires authored cues on the clip timeline and at each loop wrap', () => {
    const duration = sourceDuration('m', 'workFactoryHammer')
    expect(sourceCuesBetween('m', 'workFactoryHammer', 0, 0.02, duration, true)).toHaveLength(1)
    expect(sourceCuesBetween('m', 'workFactoryHammer', 0.02, 0.15, duration)).toHaveLength(1)
    expect(sourceCuesBetween('m', 'workFactoryHammer', 0.15, 0.3, duration)).toHaveLength(0)
    expect(
      sourceCuesBetween('m', 'workFactoryHammer', duration - 0.01, duration + 0.03, duration)
    ).toHaveLength(1)
    expect(
      sourceCuesBetween('m', 'workFactoryHammer', duration - 0.01, duration + 0.2, duration)
    ).toHaveLength(2)
    expect(sourceCuesBetween('m', 'workFactoryHammer', 0, 0, duration, true)).toEqual([])
  })
})
