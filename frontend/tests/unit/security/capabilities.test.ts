import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Tauri validates every capability at build time, whatever the Rust `#[cfg(desktop)]`
 * guards say. A desktop-only plugin permission (the updater, the process plugin) granted
 * to an unscoped capability therefore breaks the Android build with
 * `Permission <plugin>:<perm> not found` — a failure that no web test can see.
 */
const CAPABILITIES_DIR = path.resolve(__dirname, '../../../src-tauri/capabilities')

// Plugin prefixes whose crates are desktop-only dependencies (Cargo.toml puts them under
// cfg(not(any(target_os = "android", target_os = "ios")))).
const DESKTOP_ONLY_PREFIXES = ['updater:', 'process:']

interface Capability {
  identifier?: string
  platforms?: string[]
  permissions?: (string | { identifier: string })[]
}

function readCapabilities(): { file: string; capability: Capability }[] {
  return fs
    .readdirSync(CAPABILITIES_DIR)
    .filter((name) => name.endsWith('.json'))
    .map((name) => ({
      file: name,
      capability: JSON.parse(
        fs.readFileSync(path.join(CAPABILITIES_DIR, name), 'utf8')
      ) as Capability,
    }))
}

function permissionIdentifiers(capability: Capability): string[] {
  return (capability.permissions ?? []).map((entry) =>
    typeof entry === 'string' ? entry : entry.identifier
  )
}

describe('tauri capabilities', () => {
  it('gives every capability a unique identifier', () => {
    const identifiers = readCapabilities().map(({ capability }) => capability.identifier)

    expect(identifiers.every((identifier) => typeof identifier === 'string' && identifier.trim() !== '')).toBe(
      true
    )
    expect(new Set(identifiers).size).toBe(identifiers.length)
  })

  it('scopes desktop-only plugin permissions away from android and ios', () => {
    const offenders = readCapabilities().flatMap(({ file, capability }) => {
      const desktopOnly = permissionIdentifiers(capability).filter((identifier) =>
        DESKTOP_ONLY_PREFIXES.some((prefix) => identifier.startsWith(prefix))
      )
      if (desktopOnly.length === 0) return []

      const platforms = (capability.platforms ?? []).map((platform) => platform.toLowerCase())
      const mobile = platforms.includes('android') || platforms.includes('ios')
      const unscoped = platforms.length === 0
      return unscoped || mobile
        ? [`${file}: ${desktopOnly.join(', ')} (platforms: ${platforms.join(', ') || 'all'})`]
        : []
    })

    expect(offenders, 'desktop-only permissions must live in a platform-scoped capability').toEqual([])
  })
})
