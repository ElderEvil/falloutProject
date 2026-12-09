/**
 * Turns a GitHub release body into the plain text the desktop update modal shows.
 *
 * GitHub returns full Markdown. Inline formatting (bold, code, links) is applied
 * by FormattedChangeDescription; this pass removes the block-level syntax that
 * component does not render, so a release body does not reach the player as
 * `## 3.84.1` / `### Bug Fixes` / `[issue 1760](https://…)`.
 */
export function formatReleaseNotes(notes: string): string {
  return notes
    .replace(/\r\n?/g, '\n')
    .replace(/^[ \t]{0,3}#{1,6}[ \t]*/gm, '')
    .replace(/^[ \t]*[-*+][ \t]+/gm, '• ')
    .replace(/\[([^\]]+)\]\([^)\s]+\)/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
