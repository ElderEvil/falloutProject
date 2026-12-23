import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import DwellerFigure from '@/modules/dwellers/components/DwellerFigure.vue'
import DwellerPortrait from '@/modules/dwellers/components/DwellerPortrait.vue'
import VaultActor from '@/modules/dwellers/components/VaultActor.vue'
import { dwellerRigModel } from '@/modules/dwellers/models/dwellerRig'
import { makeDweller } from '../../helpers/dwellerFixtures'
import type { Dweller, DwellerShort } from '@/modules/dwellers/models/dweller'

vi.mock('@iconify/vue/offline', () => ({
  Icon: { props: ['icon'], template: '<span :data-icon="icon" />' },
}))

enableAutoUnmount(afterEach)

beforeEach(() => {
  setActivePinia(createPinia())
})

const resident = makeDweller({
  id: 'dweller-42',
  first_name: 'Ada',
  last_name: 'Lee',
  gender: 'female',
  rarity: 'common',
  thumbnail_url: '/static/dweller_thumbnails/base/ada.webp',
  outfit_name: 'Lab coat',
  is_pregnant: true,
  visual_attributes: {
    race: 'human',
    skin_tone: 'Tan',
    hair_style: 'Ponytail',
    hair_color: 'brown',
  },
})

const mountFigure = (props: Record<string, unknown> = {}) =>
  mount(DwellerFigure, {
    props: { resident, alt: 'Ada portrait', clip: 'idle', label: 'Ada', ...props },
  })

describe('DwellerFigure', () => {
  it('drives the humanoid rig with the resident look and keeps the portrait fallback', () => {
    const wrapper = mountFigure({ imageClass: 'dweller-portrait size-16' })

    const actor = wrapper.findComponent(VaultActor)
    expect(actor.props('model')).toBe(dwellerRigModel(resident))
    expect(actor.props('appearance')).toEqual(resident.visual_attributes)
    expect(actor.props('outfit')).toBe('Lab coat')
    expect(actor.props('pregnant')).toBe(true)
    expect(actor.props('happiness')).toBe(resident.happiness)
    expect(actor.props('clip')).toBe('idle')
    expect(actor.props('label')).toBe('Ada')

    const portrait = wrapper.findComponent(DwellerPortrait)
    expect(portrait.props('resident')).toBe(resident)
    expect(portrait.props('thumbnailUrl')).toBe(resident.thumbnail_url)
    expect(portrait.props('dead')).toBe(false)
    expect(wrapper.find('img.dweller-portrait').exists()).toBe(true)
  })

  it('keeps the grayscale portrait until the resident is revived', async () => {
    const wrapper = mountFigure()
    expect(wrapper.find('canvas').exists()).toBe(true)
    await wrapper.setProps({ resident: { ...resident, status: 'dead' } })
    expect(wrapper.find('img.dead-portrait-image').exists()).toBe(true)
    expect(wrapper.find('canvas').exists()).toBe(false)
    await wrapper.setProps({ resident })
    expect(wrapper.find('canvas').exists()).toBe(true)
    await wrapper.setProps({ dead: true })
    expect(wrapper.find('canvas').exists()).toBe(false)
  })

  it('keeps roster and detailed explorer weapons aligned and clears unequipped gear', async () => {
    const explorer = { ...resident, is_pregnant: false }
    const weapon = { name: 'Fire hydrant bat', weapon_type: 'melee', weapon_subtype: 'blunt' }
    const wrapper = mountFigure({
      resident: { ...explorer, weapon_type: 'melee', weapon_family: 'fire hydrant bat' },
    })
    const actor = wrapper.getComponent(VaultActor)
    expect(actor.props('weapon')).toBe('hydrant')
    await wrapper.setProps({ resident: { ...explorer, weapon } })
    expect(actor.props('weapon')).toBe('hydrant')
    await wrapper.setProps({ resident: { ...explorer, weapon: null } })
    expect(actor.props('weapon')).toBeUndefined()
  })

  it('keeps a named variant on its family silhouette in the detailed record', () => {
    const wrapper = mountFigure({
      resident: {
        ...resident,
        is_pregnant: false,
        weapon: { name: 'Enhanced Fat Man', weapon_type: 'heavy', weapon_subtype: 'explosive' },
      },
    })
    expect(wrapper.getComponent(VaultActor).props('weapon')).toBe('fatMan')
  })

  it('reads the equipped outfit from a detailed dweller relation', () => {
    const detailed = {
      ...resident,
      outfit: { name: 'Combat armor' },
      is_pregnant: undefined,
    } as unknown as Dweller
    const wrapper = mountFigure({ resident: detailed })

    const actor = wrapper.findComponent(VaultActor)
    expect(actor.props('outfit')).toBe('Combat armor')
    expect(actor.props('pregnant')).toBe(false)
  })

  it('animates non-human residents over their own portrait', () => {
    const ghoul = makeDweller({
      id: 'ghoul-1',
      first_name: 'Ghoul',
      thumbnail_url: '/static/dweller_thumbnails/base/ghoul.webp',
      visual_attributes: { race: 'ghoul', state_of_being: 'sane' },
    }) as DwellerShort
    const wrapper = mountFigure({ resident: ghoul })

    expect(wrapper.findComponent(VaultActor).props('model')).toBe('ghoul-female-sane')
    expect(wrapper.findComponent(DwellerPortrait).exists()).toBe(true)
    expect(wrapper.find('img').exists()).toBe(true)
  })
})
