import { afterEach, describe, expect, it } from 'vite-plus/test'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/core/components/ui/dialog'
import { isOverlayBlocking } from '@/core/composables/useBlockingOverlay'

const Host = {
  components: { Dialog, DialogContent, DialogDescription, DialogTitle },
  props: ['open'],
  template: `<Dialog :open="open"><DialogContent>
    <DialogTitle>Vitals history</DialogTitle><DialogDescription>Power</DialogDescription>
  </DialogContent></Dialog>`,
}

describe('Dialog', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('owns the player’s attention for as long as it is open', async () => {
    const wrapper = mount(Host, { props: { open: false }, attachTo: document.body })
    expect(isOverlayBlocking.value).toBe(false)

    await wrapper.setProps({ open: true })
    await nextTick()
    expect(isOverlayBlocking.value).toBe(true)

    await wrapper.setProps({ open: false })
    await nextTick()
    expect(isOverlayBlocking.value).toBe(false)
    wrapper.unmount()
  })

  it('releases attention when its page goes away while open', async () => {
    const wrapper = mount(Host, { props: { open: true }, attachTo: document.body })
    await nextTick()
    expect(isOverlayBlocking.value).toBe(true)
    wrapper.unmount()
    expect(isOverlayBlocking.value).toBe(false)
  })
})
