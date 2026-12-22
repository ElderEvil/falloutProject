import { describe, expect, it, vi, beforeEach } from 'vite-plus/test'
import { createAxiosMock } from '../../helpers/mocks'
import { effectScope, ref } from 'vue'
import { setActivePinia, createPinia } from 'pinia'

const { post, get } = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn() }))
vi.mock('@/core/plugins/axios', () => createAxiosMock({ post, get }))
vi.mock('@/core/utils/errorHandler', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/core/utils/errorHandler')>()),
  handleStoreError: () => 'error',
}))

import { useChatMessages } from '@/modules/chat/composables/useChatMessages'

describe('useChatMessages avatar URL', () => {
  it.each([
    [
      'backend static',
      '/static/legendary_dweller_images/FOS_Dw_Butch.png',
      'http://localhost:8000/static/legendary_dweller_images/FOS_Dw_Butch.png',
    ],
    [
      'absolute',
      'https://s3-api.example.com/dweller-images/photo.png',
      'https://s3-api.example.com/dweller-images/photo.png',
    ],
  ])('resolves %s avatar URLs', (_kind, dwellerAvatar, expected) => {
    const { dwellerAvatarUrl } = useChatMessages({
      dwellerId: 'dweller-1',
      dwellerAvatar,
      token: null,
    })

    expect(dwellerAvatarUrl.value).toBe(expected)
  })
})

describe('useChatMessages debug payload', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    post.mockReset()
    post.mockResolvedValue({
      data: {
        response: 'hi',
        dweller_message_id: 'm1',
        debug: { model: 'gpt-5.4-mini', total_tokens: 42 },
      },
    })
  })

  it('requests and captures the debug payload when enabled', async () => {
    const { userMessage, sendMessage, messages } = useChatMessages({
      dwellerId: 'dweller-1',
      token: 'tok',
      debugEnabled: ref(true),
    })
    userMessage.value = 'hello'
    await sendMessage()

    expect(post.mock.calls[0][2].params).toEqual({ debug: true })
    expect(messages.value.at(-1)?.debug?.total_tokens).toBe(42)
  })

  it('omits debug when disabled', async () => {
    post.mockResolvedValue({ data: { response: 'hi', dweller_message_id: 'm1', debug: null } })
    const { userMessage, sendMessage, messages } = useChatMessages({
      dwellerId: 'dweller-1',
      token: 'tok',
      debugEnabled: ref(false),
    })
    userMessage.value = 'hello'
    await sendMessage()

    expect(post.mock.calls[0][2].params).toEqual({ debug: undefined })
    expect(messages.value.at(-1)?.debug).toBeUndefined()
  })

  it('passes the debug flag to the WebSocket send path', async () => {
    const sendMessage = vi.fn()
    const handlers: Record<string, (msg: unknown) => void> = {}
    const chatWs = {
      state: ref('connected'),
      sendMessage,
      on: (event: string, cb: (msg: unknown) => void) => {
        handlers[event] = cb
      },
    }

    const {
      userMessage,
      sendMessage: send,
      messages,
    } = useChatMessages({
      dwellerId: 'dweller-1',
      token: 'tok',
      debugEnabled: ref(true),
      chatWs: chatWs as never,
    })
    userMessage.value = 'hello'
    void send()
    await Promise.resolve()

    expect(sendMessage).toHaveBeenCalledWith('hello', true)

    handlers.done?.({
      response_text: 'hi',
      dweller_message_id: 'm1',
      debug: { model: 'gpt-5.4-mini', total_tokens: 7 },
    })
    expect(messages.value.at(-1)).toMatchObject({
      content: 'hi',
      messageId: 'm1',
      debug: { total_tokens: 7, transport: 'WebSocket' },
    })
    userMessage.value = 'and then?'
    const next = send()
    handlers.token?.({ text: 'next' })
    handlers.done?.({ dweller_message_id: 'm2', response_text: 'next' })
    await next
    expect(messages.value.at(-1)?.debug?.firstTokenMs).toEqual(expect.any(Number))
    expect(messages.value.at(-1)?.debug?.total_tokens).toBeUndefined()
    expect(messages.value[1]?.debug?.total_tokens).toBe(7)
  })

  it('keeps a queued draft intact and re-enables sending after a dropped stream', async () => {
    const chatWs = { state: ref('connected'), on: vi.fn(), sendMessage: vi.fn() }
    const { userMessage, canSend, sendMessage, messages } = useChatMessages({
      dwellerId: 'dweller-1',
      token: 'tok',
      chatWs: chatWs as never,
    })
    userMessage.value = 'hello'
    const pending = sendMessage()
    userMessage.value = 'another question'
    expect(canSend.value).toBe(false)
    await sendMessage()
    expect(chatWs.sendMessage).toHaveBeenCalledTimes(1)
    chatWs.state.value = 'disconnected'
    await pending
    expect(messages.value[0].error).toBe('Connection lost')
    expect(canSend.value).toBe(true)
    expect(userMessage.value).toBe('another question')
  })
})

describe('chat lifecycle', () => {
  const page = Array.from({ length: 100 }, (_, i) => ({
    id: String(i),
    message_text: 'saved',
    created_at: '2026-01-01T12:00:00Z',
  }))
  beforeEach(() => {
    setActivePinia(createPinia())
    get.mockReset()
  })
  it('retains earlier messages if the next page fails', async () => {
    get.mockResolvedValueOnce({ data: page }).mockRejectedValueOnce(new Error('offline'))
    const chat = useChatMessages({ dwellerId: '1', token: 'tok' })
    await chat.loadChatHistory()
    expect(chat.messages.value).toHaveLength(100)
    expect(chat.loadingHistory.value).toBe(false)
  })
  it('does not publish a pending page or request more after disposal', async () => {
    get.mockResolvedValueOnce({ data: page }).mockResolvedValueOnce({ data: [] })
    const scope = effectScope()
    const chat = scope.run(() => useChatMessages({ dwellerId: '1', token: 'tok' }))!
    const load = chat.loadChatHistory()
    scope.stop()
    await load
    expect(get).toHaveBeenCalledTimes(1)
    expect(chat.messages.value).toHaveLength(0)
  })
  it('releases the composer if a connected socket throws during send', async () => {
    const chatWs = {
      state: ref('connected'),
      on: vi.fn(),
      sendMessage: vi.fn(() => {
        throw new Error('closed')
      }),
    }
    const chat = useChatMessages({ dwellerId: '1', token: 'tok', chatWs: chatWs as never })
    chat.userMessage.value = 'first'
    await chat.sendMessage()
    expect(chat.messages.value[0].error).toBeTruthy()
    chat.userMessage.value = 'next'
    expect(chat.canSend.value).toBe(true)
    expect(chat.isTyping.value).toBe(false)
  })
})
