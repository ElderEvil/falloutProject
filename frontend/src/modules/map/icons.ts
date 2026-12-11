import { addCollection, type IconifyJSON } from '@iconify/vue/offline'
import collection from '@/core/icons/fallout-map.json'

/**
 * Register the map's marker art with the offline icon registry.
 *
 * Imported by the map route, so ~53 kB of glyph data rides in the map chunk instead of the
 * boot payload that `loadOfflineIcons` pays for. The offline registry never fetches, so a
 * missing glyph still fails the subset test rather than reaching iconify.design.
 */
let registered = false

export function registerMapIcons(): void {
  if (registered) return
  addCollection(collection as IconifyJSON)
  registered = true
}
