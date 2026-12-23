import { describe, expect, it } from 'vite-plus/test'
import { mount } from '@vue/test-utils'
import CombatEffect from '@/modules/combat/components/CombatEffect.vue'
import type { CombatEffect as CombatEffectKey } from '@/modules/combat/models/playback'

const newEffects = [
  ['chop', 'path[d^="M52 3Q36"]'],
  ['ripper', 'path[d^="M14 68"]'],
  ['gauss', 'circle[r="14"]'],
  ['railway', 'path[d^="M94 50"]'],
  ['dart', 'path[d^="M96 50"]'],
  ['discharge', 'circle[r="15"]'],
  ['arc', 'path[d^="M4 90"]'],
  ['missile', 'path[d^="M2 50H24"]'],
] as const satisfies ReadonlyArray<readonly [CombatEffectKey, string]>

describe('CombatEffect family shapes', () => {
  it.each(newEffects)('renders the dedicated %s impact shape', (effect, marker) => {
    const wrapper = mount(CombatEffect, { props: { effect } })
    expect(wrapper.attributes('aria-hidden')).toBe('true')
    expect(wrapper.find(marker).exists()).toBe(true)
  })

  it('uses the chopping skill shape for pickaxe Crushing Blow', () => {
    const wrapper = mount(CombatEffect, { props: { effect: 'chop', skill: true } })
    expect(wrapper.find('path[d^="M52 96Q34 58"]').exists()).toBe(true)
  })

  it.each([
    ['gauss', 'circle[cx="60"]'],
    ['discharge', 'circle[cx="60"]'],
    ['railway', 'path[d="M45 38h18v24H45m18-12h12"]'],
    ['dart', 'path[d="M45 38h18v24H45m18-12h12"]'],
    ['arc', 'path[d="M45 38h18v24H45m18-12h12"]'],
    ['missile', 'path[d="M45 38h18v24H45m18-12h12"]'],
  ] as const)('keeps the %s preparation cue', (effect, marker) => {
    const wrapper = mount(CombatEffect, { props: { effect, preparing: true } })
    expect(wrapper.find(marker).exists()).toBe(true)
  })
})
