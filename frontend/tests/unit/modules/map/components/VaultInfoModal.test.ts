import { describe, expect, it, vi } from 'vite-plus/test'
import { createIconifyMock } from '../../../helpers/mocks'
import { mount, type VueWrapper } from '@vue/test-utils'
import VaultInfoModal from '@/modules/map/components/VaultInfoModal.vue'
import type { PlayerVaultMarkerRead } from '@/modules/map/models/map'

vi.mock('@iconify/vue/offline', () => createIconifyMock())

function marker(overrides: Partial<PlayerVaultMarkerRead> = {}): PlayerVaultMarkerRead {
  return {
    vault_id: 'vault-2',
    number: 88,
    coord_x: 12,
    coord_y: 30,
    owner_username: 'kat',
    is_mine: false,
    raidable: true,
    ...overrides,
  } as PlayerVaultMarkerRead
}

// The dialog shell is another module's contract; this panel only owns its slot content.
const mountPanel = (props: Record<string, unknown> = {}) =>
  mount(VaultInfoModal, {
    props: { open: true, vault: null, ...props },
    global: {
      stubs: {
        TerminalModal: {
          name: 'TerminalModal',
          props: ['open', 'title'],
          template: '<section><slot /><slot name="footer" /></section>',
        },
      },
    },
  })

function button(wrapper: VueWrapper, label: string) {
  const match = wrapper.findAll('button').find((candidate) => candidate.text().includes(label))
  expect(match, `button containing ${label}`).toBeTruthy()
  return match!
}

describe('VaultInfoModal radio navigation', () => {
  it("opens the relay at another player's vault number", async () => {
    const wrapper = mountPanel({ marker: marker(), raidsEnabled: true })

    await button(wrapper, 'Open Radio Relay').trigger('click')

    expect(wrapper.emitted('radio')).toEqual([[88]])
  })

  it('hides the relay link without diplomacy and on your own vault', () => {
    for (const props of [
      { marker: marker(), raidsEnabled: false },
      { marker: marker({ is_mine: true }), raidsEnabled: true },
    ]) {
      const wrapper = mountPanel(props)
      expect(wrapper.text()).not.toContain('Open Radio Relay')
    }
  })
})
