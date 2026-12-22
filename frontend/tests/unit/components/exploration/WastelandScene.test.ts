import { describe, expect, it } from 'vite-plus/test'
import { mount } from '@vue/test-utils'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import WastelandScene from '@/modules/exploration/components/WastelandScene.vue'
import { WASTELAND_SCENES, widestSceneImage } from '@/modules/exploration/models/wastelandScenes'

const props = {
  scene: 'desert_highway' as const,
  heading: "Lucy's wasteland journey",
  dwellerName: 'Lucy',
}

describe('Wasteland scenes', () => {
  it('shows the equipped companion in the encounter briefing and removes it when unequipped', async () => {
    const wrapper = mount(WastelandScene, {
      props: {
        ...props,
        pet: { name: 'CX404', image_url: '/static/pet_images/FOS CX404.png' },
      },
    })
    expect(wrapper.get('img[alt="CX404, Lucy’s pet"]').exists()).toBe(true)
    await wrapper.setProps({ pet: null })
    expect(wrapper.find('.combat-pet').exists()).toBe(false)
    wrapper.unmount()
  })

  it('offers responsive images with reserved dimensions and an accessible caption', () => {
    const wrapper = mount(WastelandScene, { props })
    const image = wrapper.get('img')
    expect(image.attributes('width')).toBe('1280')
    expect(image.attributes('height')).toBe('720')
    expect(image.attributes('srcset')).toContain('640w')
    expect(image.attributes('srcset')).toContain('1280w')
    expect(wrapper.get('figcaption').text()).toContain("Lucy's wasteland journey")
    expect(wrapper.get('[role="group"]').attributes('aria-label')).toBe('Lucy on expedition')
  })

  it('crops the single landscape artwork for the encounter frame', () => {
    const image = mount(WastelandScene, {
      props: { ...props, scene: 'supermarket_interior', frame: 'encounter' },
    }).get('img')
    expect(image.attributes()).toMatchObject({
      width: '1280',
      height: '720',
      alt: 'Abandoned supermarket',
    })
    expect(image.attributes('src')).toContain('supermarket-interior-landscape')
  })

  it('keeps the scene and explorer readable when artwork fails, and retries a changed scene', async () => {
    const wrapper = mount(WastelandScene, { props })
    await wrapper.get('img').trigger('error')
    expect(wrapper.find('figure').exists()).toBe(true)
    expect(wrapper.get('[role="img"]').attributes('aria-label')).toBe('Desert highway')
    expect(wrapper.get('figcaption').text()).toContain('Lucy')
    await wrapper.setProps({ scene: 'subway_station' })
    expect(wrapper.get('img').attributes('alt')).toBe('Subway station')
  })

  it('reserves the encounter frame and actor for a site without authored artwork', () => {
    const wrapper = mount(WastelandScene, { props: { ...props, scene: null, frame: 'encounter' } })
    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.get('[role="img"]').attributes('aria-label')).toBe(props.heading)
    expect(wrapper.get('[role="group"]').exists()).toBe(true)
  })

  it('chooses the widest variant independent of manifest order and handles a single image', () => {
    const variants = WASTELAND_SCENES.desert_highway.landscape.variants
    expect(widestSceneImage([...variants].reverse())?.width).toBe(1280)
    expect(widestSceneImage([variants[0]!])?.width).toBe(640)
    expect(widestSceneImage([])).toBeUndefined()
  })

  it('ships every responsive variant as a content-addressed WebP within its asset budget', () => {
    for (const scene of Object.values(WASTELAND_SCENES)) {
      for (const variant of scene.landscape.variants) {
        const bytes = readFileSync(`public${variant.src}`)
        const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 16)
        expect(variant.src).toContain(`-${hash}.webp`)
        expect(bytes.toString('ascii', 8, 12)).toBe('WEBP')
        expect(bytes.length).toBeLessThan(200000)
      }
    }
  })
})

it('uses a mapped generic dweller rig when supplied', () => {
  const wrapper = mount(WastelandScene, {
    props: {
      ...props,
      dwellerModel: 'cleric-male',
      dwellerOutfitName: 'Combat armor',
      dwellerWeapon: 'laserRifle',
    },
    global: {
      stubs: {
        VaultActor: {
          props: ['model', 'outfit', 'weapon'],
          template:
            '<div data-test="actor" :data-model="model" :data-outfit="outfit" :data-weapon="weapon" />',
        },
      },
    },
  })
  const actor = wrapper.get('[data-test="actor"]')
  expect(actor.attributes('data-model')).toBe('cleric-male')
  expect(actor.attributes('data-outfit')).toBe('Combat armor')
  expect(actor.attributes('data-weapon')).toBe('laserRifle')
})
