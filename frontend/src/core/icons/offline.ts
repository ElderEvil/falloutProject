import { addCollection } from '@iconify/vue/offline'

import type { IconifyJSON } from '@iconify/vue/offline'

type Subset = Record<string, Omit<IconifyJSON, 'prefix'>>

/** Register glyph data with iconify storage so `<Icon>` resolves it locally. */
export function registerOfflineIcons(subset: Subset): void {
  for (const [prefix, collection] of Object.entries(subset)) {
    addCollection({ prefix, ...collection })
  }
}

/**
 * Load and register the icon subset that ships with the app.
 *
 * Imported dynamically from `main.ts` so ~39 kB of glyph data stays off the FCP/LCP critical
 * path (`scripts/check-bundle-budget.mjs`); `main.ts` awaits it before mount so nothing renders a
 * placeholder. Every icon import targets `@iconify/vue/offline`, whose `Icon` never reaches
 * `api.iconify.design` — a name missing from the subset fails the subset test instead of silently
 * going to the network. Regenerate the subset with `pnpm run icons:subset`.
 */
export async function loadOfflineIcons(): Promise<void> {
  const { default: subset } = await import('./offline-icons.json')
  registerOfflineIcons(subset as Subset)
}
