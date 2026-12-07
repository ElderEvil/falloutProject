import { describe, it, expect } from 'vite-plus/test'
import { parseVaultNumber } from '@/modules/vault/schemas/vault'

describe('parseVaultNumber', () => {
  it.each([
    ['100', 'a string number'],
    [200, 'a numeric value'],
    ['1', 'the minimum as a string'],
    ['999', 'the maximum as a string'],
  ])('parses %s (%s)', (input) => {
    expect(parseVaultNumber(input)).toBe(Number(input))
  })

  it.each(['abc', ''])('throws on the invalid string %j', (input) => {
    expect(() => parseVaultNumber(input)).toThrow('Invalid vault number')
  })

  it.each([
    ['-5', 'Vault number must be at least 1'],
    ['0', 'Vault number must be at least 1'],
    ['1000', 'Vault number must be 999 or less'],
  ])('rejects the out-of-range value %s', (input, message) => {
    expect(() => parseVaultNumber(input)).toThrow(message)
  })

  it('rejects a decimal number as not whole', () => {
    expect(() => parseVaultNumber(100.5)).toThrow('Vault number must be a whole number')
  })

  it('parses a decimal string as an integer (parseInt behavior)', () => {
    // parseInt('100.5') returns 100, which is valid
    expect(parseVaultNumber('100.5')).toBe(100)
  })

  it('parses a valid string with surrounding whitespace', () => {
    expect(parseVaultNumber('  100  ')).toBe(100)
  })
})
