import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { createIconifyMock } from '../../helpers/mocks'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import type { MountingOptions, VueWrapper } from '@vue/test-utils'
import { Dialog } from '@/core/components/ui/dialog'
import TerminalModal from '@/core/components/common/TerminalModal.vue'
import { isOverlayBlocking } from '@/core/composables/useBlockingOverlay'

// TerminalModal registers global overlay state; leaving mounts alive would leak
// an open registration into later assertions.
enableAutoUnmount(afterEach)

vi.mock('@iconify/vue/offline', () => createIconifyMock())

const { routerPush } = vi.hoisted(() => ({ routerPush: vi.fn() }))
vi.mock('vue-router', () => ({ useRouter: () => ({ push: routerPush }) }))

type ModalProps = InstanceType<typeof TerminalModal>['$props']
type MountOptions = Omit<MountingOptions<typeof TerminalModal>, 'props' | 'slots'>

/** Mounts the modal open by default; callers override the props a case needs. */
const mountModal = (
  props: Partial<ModalProps> = {},
  slots: Record<string, string> = {},
  options: MountOptions = {}
) =>
  mount(TerminalModal, {
    ...options,
    props: { open: true, ...props } as ModalProps,
    slots,
    global: { stubs: { Teleport: { template: '<div><slot /></div>' } } },
  })

describe('TerminalModal', () => {
  beforeEach(() => {
    routerPush.mockClear()
  })

  it('renders the title, icon, default content and header-extra slot', () => {
    const wrapper = mountModal(
      { title: 'Test Modal', icon: 'mdi:test' },
      {
        default: '<p class="body-copy">Body</p>',
        'header-extra': '<span class="extra-slot">Extra</span>',
      }
    )

    expect(wrapper.text()).toContain('Test Modal')
    expect(wrapper.find('.body-copy').exists()).toBe(true)
    expect(wrapper.find('.extra-slot').exists()).toBe(true)
    expect(wrapper.find('.icon-mock').attributes('data-icon')).toBe('mdi:test')
  })

  it('renders a full-page action next to the close control and navigates', async () => {
    const to = { name: 'DwellerChatPage', params: { id: 'dweller-1' } }
    const wrapper = mountModal({ fullscreenTo: to })

    await wrapper.get('button[aria-label="Open full page"]').trigger('click')

    expect(wrapper.emitted('fullscreen')).toHaveLength(1)
    expect(routerPush).toHaveBeenCalledWith(to)
  })

  it('renders a custom title slot instead of the title prop', () => {
    const wrapper = mountModal(
      { title: 'Ignored' },
      { title: '<span class="custom-title">Custom</span>' }
    )

    expect(wrapper.find('.custom-title').text()).toBe('Custom')
    expect(wrapper.text()).not.toContain('Ignored')
  })

  it('explains the full-page action with a themed tooltip on keyboard focus', async () => {
    const wrapper = mountModal({ fullscreenTo: '/dwellers/one', fullscreenLabel: 'Open dweller' })
    const button = wrapper.get('button[aria-label="Open dweller"]')

    expect(button.attributes('title')).toBeUndefined()
    await button.trigger('focus')
    await flushPromises()

    expect(wrapper.get('[role="tooltip"]').text()).toBe('Open dweller')
  })

  it('omits the footer when no footer slot is provided', () => {
    const wrapper = mountModal()

    expect(wrapper.find('[data-slot="dialog-footer"]').exists()).toBe(false)
  })

  it('renders footer slot content inside the dialog footer', () => {
    const wrapper = mountModal({}, { footer: '<button class="footer-action">Go</button>' })

    const footer = wrapper.find('[data-slot="dialog-footer"]')
    expect(footer.exists()).toBe(true)
    expect(footer.find('.footer-action').exists()).toBe(true)
  })

  it('hides the footer when showFooter is false', () => {
    const wrapper = mountModal(
      { showFooter: false },
      { footer: '<button class="footer-action">Go</button>' }
    )

    expect(wrapper.find('[data-slot="dialog-footer"]').exists()).toBe(false)
  })

  it('maps size and maxHeight props onto the dialog content classes', () => {
    const wrapper = mountModal({ size: 'xl', maxHeight: '65' })
    const classes = wrapper.get('[data-slot="dialog-content"]').attributes('class') ?? ''

    expect(classes).toContain('max-w-xl')
    expect(classes).toContain('sm:max-w-xl')
    expect(classes).toContain('max-h-[65vh]')
  })

  it('defaults to the md/75 canonical variant', () => {
    const wrapper = mountModal()
    const classes = wrapper.get('[data-slot="dialog-content"]').attributes('class') ?? ''

    expect(classes).toContain('max-w-md')
    expect(classes).toContain('max-h-[75vh]')
    expect(classes).toContain('crt-screen')
    expect(classes).toContain('border-theme-primary')
  })

  it('emits update:open and close when the dialog closes', () => {
    const wrapper = mountModal()

    wrapper.findComponent(Dialog).vm.$emit('update:open', false)

    expect(wrapper.emitted('update:open')).toEqual([[false]])
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('emits update:open but not close when the dialog opens', () => {
    const wrapper = mountModal({ open: false })

    wrapper.findComponent(Dialog).vm.$emit('update:open', true)

    expect(wrapper.emitted('update:open')).toEqual([[true]])
    expect(wrapper.emitted('close')).toBeUndefined()
  })

  it.each([
    [
      'Escape',
      () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
    ],
    [
      'the header close button',
      (wrapper: VueWrapper) => wrapper.get('[data-slot="dialog-close"]').trigger('click'),
    ],
  ])('closes on %s', async (_label, close) => {
    const wrapper = mountModal()

    await close(wrapper)
    await flushPromises()

    expect(wrapper.emitted('update:open')).toEqual([[false]])
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('closes on backdrop pointer down', async () => {
    const wrapper = mountModal({}, {}, { attachTo: document.body })

    await new Promise((resolve) => setTimeout(resolve, 0))
    wrapper.get('[data-slot="dialog-overlay"]').element.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        button: 0,
        pointerType: 'mouse',
        isPrimary: true,
      })
    )
    await flushPromises()

    expect(wrapper.emitted('update:open')).toEqual([[false]])
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('registers as a blocking overlay while open and releases when closed', async () => {
    // The spotlight guide reads this signal instead of sniffing [role="dialog"].
    expect(isOverlayBlocking.value).toBe(false)

    const wrapper = mountModal({ open: true })
    expect(isOverlayBlocking.value).toBe(true)

    await wrapper.setProps({ open: false })
    expect(isOverlayBlocking.value).toBe(false)

    wrapper.unmount()
  })

  it('releases its overlay registration on unmount', () => {
    const wrapper = mountModal({ open: true })
    expect(isOverlayBlocking.value).toBe(true)

    wrapper.unmount()
    expect(isOverlayBlocking.value).toBe(false)
  })
})
