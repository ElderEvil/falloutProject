import { describe, expect, it } from 'vite-plus/test'
import { mount } from '@vue/test-utils'
import QuestPlacesPreview from '@/modules/progression/views/QuestPlacesPreview.vue'
import { QUEST_PLACE_PLATES } from '@/modules/progression/models/questPlaces'

describe('QuestPlacesPreview', () => {
  it('shows all six plates with labels, source textures and native dimensions', () => {
    const wrapper = mount(QuestPlacesPreview)
    const images = wrapper.findAll('figure img')
    expect(images).toHaveLength(6)
    for (const [index, plate] of Object.values(QUEST_PLACE_PLATES).entries()) {
      const image = images[index]!
      expect(image.attributes('src')).toBe(plate.image)
      expect(image.attributes('alt')).toBe(plate.alt)
      expect(image.attributes('width')).toBe('283')
      expect(image.attributes('height')).toBe('160')
    }
    for (const plate of Object.values(QUEST_PLACE_PLATES)) {
      expect(wrapper.text()).toContain(plate.label)
      expect(wrapper.text()).toContain(plate.sourceTexture)
    }
  })
})
