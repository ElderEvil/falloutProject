/**
 * Rewrites legendary dweller portrait URLs to the restored classic art when the
 * user opts into it. Classic art lives under the `classic/` subfolder of the
 * same static directory, so the `/static/legendary_dweller_images/` prefix that
 * components use to detect legendary portraits still matches.
 */
export const LEGENDARY_PORTRAIT_PREFIX = '/static/legendary_dweller_images/'
export const CLASSIC_LEGENDARY_PORTRAIT_PREFIX = `${LEGENDARY_PORTRAIT_PREFIX}classic/`

export function applyLegendaryArtPreference<T extends string | null | undefined>(
  url: T,
  classic: boolean
): T | string {
  if (!url || !classic) return url
  if (!url.startsWith(LEGENDARY_PORTRAIT_PREFIX)) return url
  // Classic art only exists for base portraits. Keep saved Barbershop variants.
  if (url.slice(LEGENDARY_PORTRAIT_PREFIX.length).includes('/')) return url
  return CLASSIC_LEGENDARY_PORTRAIT_PREFIX + url.slice(LEGENDARY_PORTRAIT_PREFIX.length)
}
