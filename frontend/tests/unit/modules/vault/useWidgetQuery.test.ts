import { describe, expect, it, vi } from 'vite-plus/test'
import { flushPromises } from '@vue/test-utils'
import { effectScope, ref } from 'vue'
import { useWidgetQuery } from '@/modules/vault/composables/useWidgetQuery'

function deferred<T>() {
  let resolve: (value: T) => void = () => {}
  let reject: (reason: unknown) => void = () => {}
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function setup<T>(fetchImpl: () => Promise<T>) {
  const open = ref(false)
  const scopeId = ref('vault-a')
  const scope = effectScope()
  const query = scope.run(() =>
    useWidgetQuery<T>({
      isOpen: () => open.value,
      scope: () => scopeId.value,
      fetch: fetchImpl,
    })
  )!
  return { open, scopeId, query, stop: () => scope.stop() }
}

describe('useWidgetQuery', () => {
  it('stays quiet until the panel opens, then loads once', async () => {
    const fetch = vi.fn().mockResolvedValue('ledger')
    const { open, query } = setup(fetch)

    await flushPromises()
    expect(fetch).not.toHaveBeenCalled()

    open.value = true
    await flushPromises()

    expect(fetch).toHaveBeenCalledTimes(1)
    expect(query.data.value).toBe('ledger')
    expect(query.showSkeleton.value).toBe(false)
  })

  it('drops an answer for the previous scope even if the panel closed first', async () => {
    const pending = deferred<string>()
    const fetch = vi.fn(() => pending.promise)
    const { open, scopeId, query } = setup(fetch)

    open.value = true
    await flushPromises()
    expect(fetch).toHaveBeenCalledTimes(1)

    // The regression: nothing replaces the request, so only the scope change can void it.
    open.value = false
    scopeId.value = 'vault-b'
    await flushPromises()

    pending.resolve('vault-a ledger')
    await flushPromises()

    expect(query.data.value).toBeNull()
    expect(query.loading.value).toBe(false)
  })

  it('keeps the previous answer visible while a refetch is in flight', async () => {
    const fetch = vi.fn().mockResolvedValueOnce('first')
    const { open, query } = setup(fetch)

    open.value = true
    await flushPromises()
    const second = deferred<string>()
    fetch.mockImplementationOnce(() => second.promise)

    void query.load()
    await flushPromises()

    expect(query.data.value).toBe('first')
    expect(query.showSkeleton.value).toBe(false)

    second.resolve('second')
    await flushPromises()
    expect(query.data.value).toBe('second')
  })

  it('surfaces the failure message and recovers on retry', async () => {
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new Error('backend down'))
      .mockResolvedValueOnce('recovered')
    const { open, query } = setup(fetch)

    open.value = true
    await flushPromises()
    expect(query.error.value).toBe('backend down')
    expect(query.data.value).toBeNull()

    await query.load()
    await flushPromises()
    expect(query.error.value).toBeNull()
    expect(query.data.value).toBe('recovered')
  })

  it('ignores a stale answer that lands after a newer one', async () => {
    const first = deferred<string>()
    const second = deferred<string>()
    const fetch = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const { open, query } = setup(fetch)

    open.value = true
    await flushPromises()
    void query.load()
    await flushPromises()

    second.resolve('newer')
    await flushPromises()
    first.resolve('older')
    await flushPromises()

    expect(query.data.value).toBe('newer')
  })
})
