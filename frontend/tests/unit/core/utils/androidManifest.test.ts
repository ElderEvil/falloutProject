import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const MANIFEST = 'src-tauri/gen/android/app/src/main/AndroidManifest.xml'
const CHROME_CLIENT =
  'src-tauri/gen/android/app/src/main/java/tech/evillab/fallout/generated/RustWebChromeClient.kt'

describe('Android microphone wiring', () => {
  it('declares the permission the webview asks for', () => {
    // Dweller voice chat records through getUserMedia. The generated chrome client maps
    // RESOURCE_AUDIO_CAPTURE to RECORD_AUDIO and requests it at runtime; an undeclared
    // permission is denied instantly and without a prompt, so recording failed silently.
    // Both halves are asserted because `tauri android init` can regenerate either file.
    expect(readFileSync(CHROME_CLIENT, 'utf8')).toContain('Manifest.permission.RECORD_AUDIO')
    expect(readFileSync(CHROME_CLIENT, 'utf8')).toContain(
      'Manifest.permission.MODIFY_AUDIO_SETTINGS'
    )
    expect(readFileSync(MANIFEST, 'utf8')).toContain(
      '<uses-permission android:name="android.permission.RECORD_AUDIO" />'
    )
    // Chromium captures audio only when both are granted: "Requires MODIFY_AUDIO_SETTINGS
    // and RECORD_AUDIO. No audio device will be available for recording".
    expect(readFileSync(MANIFEST, 'utf8')).toContain(
      '<uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />'
    )
  })
})
