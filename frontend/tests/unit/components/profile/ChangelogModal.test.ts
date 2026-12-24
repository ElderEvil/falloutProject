import { afterEach, describe, it, expect, beforeEach, vi } from 'vite-plus/test'
import { createIconifyMock } from '../../helpers/mocks'
import { enableAutoUnmount, mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import ChangelogModal from '@/modules/profile/components/ChangelogModal.vue'

// Mock @iconify/vue
vi.mock('@iconify/vue/offline', () =>
  createIconifyMock({ template: '<div class="mock-icon" :data-icon="icon"></div>' })
)

// Mock changelogService
vi.mock('@/modules/profile/services/changelogService', () => ({
  changelogService: {
    getChangelog: vi.fn().mockResolvedValue([
      {
        version: '2.9.5',
        date_display: '2026-02-07',
        changes: [
          {
            category: 'Added',
            description: 'New feature',
          },
        ],
      },
    ]),
  },
}))

// Mock FormattedChangeDescription component
vi.mock('@/core/components/common/FormattedChangeDescription.vue', () => ({
  default: {
    name: 'FormattedChangeDescription',
    props: ['description'],
    template: '<span>{{ description }}</span>',
  },
}))

enableAutoUnmount(afterEach)

const open = async (lastSeenVersion = '2.9.4', show = true) => {
  const wrapper = mount(ChangelogModal, {
    props: { show, currentVersion: '2.9.5', lastSeenVersion },
    attachTo: document.body,
  })
  await flushPromises()
  return wrapper
}
const dialog = () => document.body.querySelector<HTMLElement>('[role="dialog"]')
const button = (text: string) =>
  [...document.body.querySelectorAll('button')].find((node) => node.textContent?.includes(text))

describe('ChangelogModal', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('lists the new versions and marks the current one as seen', async () => {
    const wrapper = await open()
    expect(dialog()!.textContent).toContain('New feature')
    button('Got it!')!.click()
    expect(wrapper.emitted('markAsSeen')).toEqual([['2.9.5']])
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('has nothing to acknowledge when there are no new versions', async () => {
    await open('2.9.5')
    expect(dialog()!.textContent).toContain('All caught up')
    expect(button('Got it!')).toBeUndefined()
  })

  it('closes without marking the version as seen', async () => {
    const wrapper = await open()
    button('Close')!.click()
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(wrapper.emitted('markAsSeen')).toBeUndefined()
  })

  it('closes on Escape only while shown', async () => {
    const wrapper = await open()
    const escape = () =>
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    escape()
    expect(wrapper.emitted('close')).toHaveLength(1)
    await wrapper.setProps({ show: false })
    await flushPromises()
    escape()
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('renders nothing while hidden', async () => {
    await open('2.9.4', false)
    expect(dialog()).toBeNull()
  })
})
