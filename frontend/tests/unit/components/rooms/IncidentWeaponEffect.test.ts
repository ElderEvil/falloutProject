import { describe, expect, it } from 'vite-plus/test'
import { mount } from '@vue/test-utils'
import IncidentWeaponEffect from '@/modules/rooms/components/IncidentWeaponEffect.vue'
import type { CombatEffect } from '@/modules/combat/models/playback'

const boxed = (left: number, width = 20, height = 20) => {
  const node = document.createElement('div')
  node.getBoundingClientRect = () => new DOMRect(left, 20, width, height)
  return node
}

const mountEffect = (effect: CombatEffect) =>
  mount(IncidentWeaponEffect, {
    props: {
      lanes: boxed(0, 300, 200),
      actor: boxed(10),
      target: boxed(120),
      effect,
      incoming: false,
      still: true,
    },
  })

describe('IncidentWeaponEffect family shapes', () => {
  it.each([
    ['chop', 'path[d^="M-8 -32"]'],
    ['ripper', 'path[d^="M-24 -10"]'],
    ['gauss', 'circle[r="5"][fill="none"]'],
    ['railway', 'path[d="M-15 -5 -1 0 -15 5 -9 0Z"]'],
    ['dart', 'path[d="M-10 -3 2 0 -10 3 -6 0Z"]'],
    ['discharge', 'path[d^="M-18 -10"]'],
    ['arc', 'path[stroke-dasharray="5 5"]'],
    ['missile', 'path[d="M-24 -5 -4 0 -24 5 -14 0Z"]'],
  ] as const)('renders the %s incident shape', (effect, marker) => {
    const wrapper = mountEffect(effect)
    expect(wrapper.get('svg').attributes('data-impact')).toBe(effect)
    expect(wrapper.find(marker).exists()).toBe(true)
  })

  it('fires toward a threat on the left', () => {
    const wrapper = mount(IncidentWeaponEffect, {
      props: {
        lanes: boxed(0, 300, 200),
        actor: boxed(120),
        target: boxed(10),
        effect: 'shot',
        incoming: false,
        mirrored: true,
        still: true,
      },
    })
    expect(wrapper.get('svg > g').attributes('transform')).toContain('scale(-0.5 0.5)')
  })

  it('starts the Fat Man trail and shell at the tracked muzzle', () => {
    const arc = mountEffect('arc')
    const shell = arc.get('circle[r="4"]')
    expect(shell.attributes('cy')).toBe('0')
    expect(arc.get('path[stroke-dasharray="5 5"]').attributes('d')).toContain(
      `M${shell.attributes('cx')} 0Q`
    )
  })

  it('keeps the shared blast payload on arc and missile targets', () => {
    for (const effect of ['arc', 'missile'] as const) {
      const wrapper = mountEffect(effect)
      expect(wrapper.find('path[d^="M-32 -16"]').exists()).toBe(true)
    }
  })
})
