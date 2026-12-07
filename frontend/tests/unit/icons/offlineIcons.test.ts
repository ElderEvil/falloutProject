import { describe, expect, it, vi } from 'vite-plus/test'
import { mount } from '@vue/test-utils'
import { Icon } from '@iconify/vue/offline'

import subset from '@/core/icons/offline-icons.json'
import { registerOfflineIcons } from '@/core/icons/offline'
// @ts-expect-error - the generator is a plain ESM build script with no type declarations
import { buildIconSubset, collectUsedIcons, serializeSubset } from '../../../scripts/icon-subset.mjs'

describe('offline icon subset', () => {
  it('is up to date with the icon names referenced in src', () => {
    expect(serializeSubset(buildIconSubset())).toBe(`${JSON.stringify(subset, null, 2)}\n`)
  })

  it('renders every referenced icon from bundled data, never the network', () => {
    registerOfflineIcons(subset as never)
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'))

    const broken: string[] = []
    for (const [prefix, names] of collectUsedIcons()) {
      for (const name of names) {
        const wrapper = mount(Icon, { props: { icon: `${prefix}:${name}` } })
        const svg = wrapper.find('svg')
        // An unresolved name renders an empty 16x16 loading placeholder, so assert real geometry.
        const resolved = svg.exists() && svg.attributes('viewBox') !== '0 0 16 16'
        const hasShape = wrapper.find('path, line, circle, rect, polyline, polygon').exists()
        if (!resolved || !hasShape) broken.push(`${prefix}:${name}`)
        wrapper.unmount()
      }
    }

    expect(broken).toEqual([])
    expect(fetchSpy).not.toHaveBeenCalled()
    fetchSpy.mockRestore()
  })
})
