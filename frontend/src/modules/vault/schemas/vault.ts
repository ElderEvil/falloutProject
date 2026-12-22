/**
 * Vault number validation.
 * Following Fallout lore: Vaults are numbered 1-999.
 */

/** Wizard payload for creating a vault. */
export interface VaultNumberData {
  number: number
  boosted: boolean
  vaultMode: 'standard' | 'survival'
  scenario?: string | null
}

export const MIN_VAULT_NUMBER = 1
export const MAX_VAULT_NUMBER = 999

/**
 * Parse and validate a vault number from string or numeric input.
 * `parseInt` semantics are deliberate: '100.5' reads as 100, as the input field always has.
 */
export function parseVaultNumber(value: string | number): number {
  const parsed = typeof value === 'string' ? parseInt(value, 10) : value
  if (Number.isNaN(parsed)) {
    throw new Error('Invalid vault number')
  }
  if (!Number.isInteger(parsed)) {
    throw new Error('Vault number must be a whole number')
  }
  if (parsed < MIN_VAULT_NUMBER) {
    throw new Error('Vault number must be at least 1')
  }
  if (parsed > MAX_VAULT_NUMBER) {
    throw new Error('Vault number must be 999 or less')
  }
  return parsed
}
