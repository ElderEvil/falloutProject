import { afterEach, expect, it } from 'vite-plus/test'
import { nextTick } from 'vue'
import { useVisualEffects } from '@/core/composables/useVisualEffects'

// Real storage, unlike useVisualEffects.test.ts: the bug lived in what gets written to it.
afterEach(() => localStorage.clear())

it('turns the living vault on for players whose browser saved the old off default', () => {
  // v3.125.0 shipped the switch off, and reading it wrote that default as if chosen.
  localStorage.setItem('visual-effects:living-vault', 'false')

  expect(useVisualEffects().livingVault.value).toBe(true)
})

it('stores only a choice the player makes, so a later default can still reach them', async () => {
  const { livingVault, toggleLivingVault } = useVisualEffects()
  expect(livingVault.value).toBe(true)
  expect(localStorage.getItem('visual-effects:living-vault-choice')).toBeNull()

  toggleLivingVault()
  await nextTick()
  expect(localStorage.getItem('visual-effects:living-vault-choice')).toBe('false')
  expect(useVisualEffects().livingVault.value).toBe(false)
})

it('walks at normal pace until the player picks one, then keeps that pace', async () => {
  const { livingVaultPace } = useVisualEffects()
  expect(livingVaultPace.value).toBe(1)
  expect(localStorage.getItem('visual-effects:living-vault-pace')).toBeNull()

  livingVaultPace.value = 0.5
  await nextTick()
  expect(useVisualEffects().livingVaultPace.value).toBe(0.5)
})
