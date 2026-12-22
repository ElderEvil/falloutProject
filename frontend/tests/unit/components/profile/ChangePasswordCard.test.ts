import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createIconifyMock } from '../../helpers/mocks'
import { ApiError } from '@/core/utils/api'

const changePassword = vi.hoisted(() => vi.fn())

vi.mock('@/modules/profile/services/accountService', () => ({ changePassword }))
vi.mock('@iconify/vue/offline', () => createIconifyMock())

import ChangePasswordCard from '@/modules/profile/components/ChangePasswordCard.vue'
import { useAuthStore } from '@/modules/auth/stores/auth'

function mountCard() {
  return mount(ChangePasswordCard)
}

async function fill(wrapper: ReturnType<typeof mountCard>, values: [string, string, string]) {
  const [current, next, confirm] = values
  await wrapper.get('#current-password').setValue(current)
  await wrapper.get('#new-password').setValue(next)
  await wrapper.get('#confirm-password').setValue(confirm)
}

describe('ChangePasswordCard', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
    vi.clearAllMocks()
    useAuthStore().user = {
      id: 'user-1',
      username: 'Overseer',
      email: 'overseer@vault.com',
      has_password: true,
    } as never
  })

  it('submits the current and new password and reports the signed-out sessions', async () => {
    changePassword.mockResolvedValue({ msg: 'Password changed successfully' })
    const wrapper = mountCard()

    await fill(wrapper, ['old-password', 'new-password-1', 'new-password-1'])
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(changePassword).toHaveBeenCalledWith({
      current_password: 'old-password',
      new_password: 'new-password-1',
    })
    expect(wrapper.text()).toContain('Password changed successfully')
    expect(wrapper.text()).toContain(
      'Every device, this one included, signs out when its session next refreshes'
    )
    expect(wrapper.text()).not.toContain('Other sessions were signed out')
    expect((wrapper.get('#current-password').element as HTMLInputElement).value).toBe('')
  })

  it('keeps the submit disabled until the passwords match the backend minimum', async () => {
    const wrapper = mountCard()

    await fill(wrapper, ['old-password', 'short', 'short'])
    expect(wrapper.get('form button').attributes('disabled')).toBeDefined()

    await fill(wrapper, ['old-password', 'new-password-1', 'different-password'])
    expect(wrapper.text()).toContain('Passwords do not match.')
    expect(wrapper.get('form button').attributes('disabled')).toBeDefined()

    await fill(wrapper, ['old-password', 'new-password-1', 'new-password-1'])
    expect(wrapper.get('form button').attributes('disabled')).toBeUndefined()
    expect(changePassword).not.toHaveBeenCalled()
  })

  it('renders the server detail inline when the change is rejected', async () => {
    changePassword.mockRejectedValue(new ApiError({ status: 400, detail: 'Incorrect password' }))
    const wrapper = mountCard()

    await fill(wrapper, ['wrong-password', 'new-password-1', 'new-password-1'])
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toContain('Incorrect password')
    expect(wrapper.text()).not.toContain('Other sessions were signed out')
  })

  it('points password-less accounts at the reset flow instead of a form', () => {
    useAuthStore().user = { id: 'user-1', has_password: false } as never
    const wrapper = mountCard()

    expect(wrapper.find('form').exists()).toBe(false)
    expect(wrapper.text()).toContain('password reset flow')
  })
})
