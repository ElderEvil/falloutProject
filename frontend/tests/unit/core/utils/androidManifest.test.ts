import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const MANIFEST = 'src-tauri/gen/android/app/src/main/AndroidManifest.xml'

/**
 * Manifest XML with comment blocks removed: a commented-out tag must not count as declared.
 *
 * Scanned rather than regex-stripped: a `<!--…-->` regex is flagged as incomplete
 * sanitization (and defeats itself on nested cases), while this walks the tags exactly.
 */
function activeManifest(xml: string): string {
  let result = ''
  let index = 0
  for (;;) {
    const start = xml.indexOf('<!--', index)
    if (start === -1) return result + xml.slice(index)
    const end = xml.indexOf('-->', start + 4)
    result += xml.slice(index, start)
    if (end === -1) return result
    index = end + 3
  }
}

describe('Android microphone wiring', () => {
  it('declares the permissions the webview asks for', () => {
    // Dweller voice chat records through getUserMedia. Chromium opens no audio device
    // unless BOTH are granted: "Requires MODIFY_AUDIO_SETTINGS and RECORD_AUDIO. No
    // audio device will be available for recording". An undeclared permission is denied
    // without a prompt, so recording failed silently.
    //
    // The runtime request lives in RustWebChromeClient.kt, which `tauri android init`
    // generates and the repo gitignores, so it cannot be asserted from a unit test here.
    const manifest = activeManifest(readFileSync(MANIFEST, 'utf8'))
    expect(manifest).toContain('<uses-permission android:name="android.permission.RECORD_AUDIO" />')
    expect(manifest).toContain(
      '<uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />'
    )
  })
})
