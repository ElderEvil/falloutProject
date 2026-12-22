import { ref, computed, watch, nextTick, toValue, type MaybeRefOrGetter, type Ref } from 'vue'
import { onKeyStroke } from '@vueuse/core'
import type { useChatWebSocket } from '@/core/composables/useWebSocket'
import { handleStoreError } from '@/core/utils/errorHandler'
import { getStaticImageUrl } from '@/core/utils/image'
import { useSound } from '@/core/composables/useSound'
import { parseUtcMs } from '@/core/utils/time'
import type { ChatMessageDisplay, ChatDebug, MapDiscovery } from '@/modules/chat/models/chat'
import { chatApi, type ChatActionSuggestion } from '../api/chat'

export interface UseChatMessagesOptions {
  dwellerId: string
  dwellerAvatar?: string
  token: Ref<string | null> | string | null
  userImageUrl?: MaybeRefOrGetter<string | undefined>
  chatWs?: ReturnType<typeof useChatWebSocket>
  /** Admin/dev only: request the opt-in debug payload and expose it for the panel. */
  debugEnabled?: MaybeRefOrGetter<boolean>
}

export const normalizeUnlockedPlaces = (places: unknown): MapDiscovery[] =>
  Array.isArray(places)
    ? places
        .filter(
          (place): place is { location_id: string; name: string } =>
            typeof place === 'object' &&
            place !== null &&
            typeof place.location_id === 'string' &&
            typeof place.name === 'string'
        )
        .map((place) => ({ locationId: place.location_id, name: place.name }))
    : []

export function useChatMessages(options: UseChatMessagesOptions) {
  const messages = ref<ChatMessageDisplay[]>([])
  const userMessage = ref('')
  const chatMessages = ref<HTMLElement | null>(null)
  const isTyping = ref(false)
  const pending = ref(false)
  const loadingHistory = ref(false)
  let streamStarted: number | undefined
  let firstTokenMs: number | undefined

  // Streaming state: the dweller message being built from token events, and
  // the resolver that settles sendMessage once the stream completes.
  let streamingIndex: number | null = null
  let sendResolver: (() => void) | null = null

  // Chat feedback sounds: a single-message append is a live receive (sends are
  // covered by the per-keystroke typewriter); bulk appends are history loads
  // and stay silent. The sync flush lets loadChatHistory suppress the watcher
  // while it replaces the whole list.
  const { playSound } = useSound()
  let suppressMessageSound = false
  watch(
    () => messages.value.length,
    (newLen, oldLen) => {
      if (suppressMessageSound || newLen - oldLen !== 1) return
      const last = messages.value[newLen - 1]
      if (last?.type === 'dweller') playSound('messageReceive')
    },
    { flush: 'sync' }
  )

  const userAvatar = computed(() => toValue(options.userImageUrl) ?? null)
  const dwellerAvatarUrl = computed(() => getStaticImageUrl(options.dwellerAvatar))

  const canSend = computed(
    () => !pending.value && !loadingHistory.value && userMessage.value.trim().length > 0
  )

  const markUserMessageFailed = (error?: string) => {
    const lastMsg = messages.value[messages.value.length - 1]
    if (lastMsg && lastMsg.type === 'user') {
      lastMsg.error = error
    }
  }

  if (options.chatWs) {
    options.chatWs.on('token', (msg: any) => {
      if (streamStarted !== undefined && firstTokenMs === undefined && msg.text) {
        firstTokenMs = Math.round(performance.now() - streamStarted)
      }
      if (streamingIndex === null) {
        messages.value.push({
          type: 'dweller',
          content: '',
          timestamp: new Date(),
        })
        streamingIndex = messages.value.length - 1
      }
      const streamingMsg = messages.value[streamingIndex]
      if (streamingMsg) {
        streamingMsg.content = msg.replace
          ? (msg.text ?? '')
          : streamingMsg.content + (msg.text ?? '')
      }
    })

    const finishStream = () => {
      streamingIndex = null
      streamStarted = undefined
      firstTokenMs = undefined
      isTyping.value = false
      pending.value = false
      sendResolver?.()
      sendResolver = null
    }

    options.chatWs.on('done', (msg) => {
      // Some responses arrive in a single done frame without any token frames.
      const streamed = streamingIndex === null ? undefined : messages.value[streamingIndex]
      const reply: ChatMessageDisplay = {
        type: 'dweller',
        content: msg.response_text || streamed?.content || '',
        timestamp: streamed?.timestamp ?? new Date(),
        messageId: msg.dweller_message_id,
        happinessImpact: msg.happiness_impact ?? null,
        actionSuggestion: toDisplayAction(msg.action_suggestion),
        unlockedPlaces: normalizeUnlockedPlaces(msg.unlocked_places),
        debug:
          streamStarted === undefined
            ? undefined
            : {
                ...msg.debug,
                transport: 'WebSocket',
                elapsedMs: Math.round(performance.now() - streamStarted),
                firstTokenMs,
              },
      }
      if (streamingIndex !== null) messages.value[streamingIndex] = reply
      else if (reply.content) messages.value.push(reply)
      finishStream()
    })

    const failStream = (detail: string) => {
      if (streamingIndex !== null) {
        const streamingMsg = messages.value[streamingIndex]
        if (streamingMsg && streamingMsg.type === 'dweller') {
          streamingMsg.error = detail
        }
      } else {
        markUserMessageFailed(detail)
      }
      finishStream()
    }
    options.chatWs.on('error', (msg) => failStream(msg.detail || 'Failed to send'))
    watch(
      () => options.chatWs?.state.value,
      (state) => {
        if (sendResolver && (state === 'disconnected' || state === 'error'))
          failStream('Connection lost')
      }
    )
  }

  const loadChatHistory = async () => {
    loadingHistory.value = true
    try {
      // The API returns oldest first. Read through the last page before following live replies.
      const limit = 100
      const response = await chatApi.getHistory(options.dwellerId, { offset: 0, limit })
      let more = response.length === limit
      while (more) {
        // Each offset depends on the previous page size.
        // eslint-disable-next-line no-await-in-loop
        const page = await chatApi.getHistory(options.dwellerId, { offset: response.length, limit })
        more = page.length === limit
        if (more && page.at(-1)?.id === response.at(-1)?.id) throw new Error('Repeated chat page')
        response.push(...page)
      }

      const history = response.map((msg): ChatMessageDisplay => ({
        type: msg.from_user_id ? 'user' : 'dweller',
        content: msg.transcription || msg.message_text,
        fromHistory: true,
        messageId: msg.id || undefined,
        timestamp: new Date(parseUtcMs(msg.created_at)),
        audioUrl: msg.audio_url || undefined,
        audioDuration: msg.audio_duration ?? undefined,
        happinessImpact:
          msg.happiness_delta !== null && msg.happiness_delta !== undefined
            ? {
                delta: msg.happiness_delta,
                reason_text: msg.happiness_reason || '',
              }
            : undefined,
      }))

      suppressMessageSound = true
      messages.value = history
      // History replaced the list; re-arm the sound watcher afterwards.
      suppressMessageSound = false
    } catch (error) {
      handleStoreError(error, 'Error loading chat history')
    } finally {
      loadingHistory.value = false
    }
  }

  /** Wire actions the chat UI renders; request_exit has no display model yet. */
  const toDisplayAction = (
    action: ChatActionSuggestion | null | undefined
  ): ChatMessageDisplay['actionSuggestion'] =>
    action && action.action_type !== 'request_exit' ? action : null

  /** Appends a dweller reply from either the text or voice chat response shape. */
  const appendDwellerResponse = (
    data: {
      response?: string
      dweller_response?: string
      dweller_message_id: string
      dweller_audio_url?: string | null
      happiness_impact?: ChatMessageDisplay['happinessImpact'] | null
      unlocked_places?: unknown
      action_suggestion?: ChatActionSuggestion | null
      debug?: ChatDebug | null
    },
    started?: number
  ) =>
    messages.value.push({
      type: 'dweller',
      content: data.response ?? data.dweller_response ?? '',
      messageId: data.dweller_message_id,
      timestamp: new Date(),
      audioUrl: data.dweller_audio_url || undefined,
      happinessImpact: data.happiness_impact || null,
      unlockedPlaces: normalizeUnlockedPlaces(data.unlocked_places),
      actionSuggestion: toDisplayAction(data.action_suggestion),
      debug:
        started === undefined
          ? undefined
          : {
              ...data.debug,
              transport: 'HTTP',
              elapsedMs: Math.round(performance.now() - started),
            },
    })

  const sendMessage = async () => {
    if (canSend.value) {
      // Sending implies wanting to see the reply even if the reader had scrolled up.
      search.value = null
      isNearBottom.value = true
      const isWsConnected = options.chatWs?.state.value === 'connected'
      const messageToSend = userMessage.value
      const started = toValue(options.debugEnabled) ? performance.now() : undefined
      pending.value = true
      userMessage.value = ''

      messages.value.push({
        type: 'user',
        content: messageToSend,
        timestamp: new Date(),
      })
      isTyping.value = true

      if (isWsConnected && options.chatWs) {
        streamStarted = started
        options.chatWs.sendMessage(messageToSend, started !== undefined)
        await new Promise<void>((resolve) => {
          sendResolver = resolve
        })
        return
      }

      try {
        const response = await chatApi.sendMessage(options.dwellerId, messageToSend, {
          debug: started !== undefined,
        })
        appendDwellerResponse(response, started)
      } catch (error) {
        const reason = handleStoreError(error, 'Error sending message')
        markUserMessageFailed(reason)
      } finally {
        pending.value = false
        isTyping.value = false
      }
    }
  }

  const retryMessage = (index: number) => {
    const message = messages.value[index]
    if (pending.value || !message?.error || message.type !== 'user') return

    userMessage.value = message.content
    messages.value.splice(index, 1)
    void sendMessage()
  }

  const chatInputRef = ref<HTMLInputElement | null>(null)

  onKeyStroke(
    'Enter',
    (e) => {
      if (!e.shiftKey) {
        e.preventDefault()
        void sendMessage()
      }
      // Shift+Enter allows newline (default behavior)
    },
    { target: chatInputRef }
  )

  // Find the latest actionable suggestion (most recent dweller message with a valid action)
  const latestActionSuggestionIndex = computed(() => {
    for (let i = messages.value.length - 1; i >= 0; i--) {
      const msg = messages.value[i]
      if (
        msg.type === 'dweller' &&
        msg.actionSuggestion &&
        msg.actionSuggestion.action_type !== 'no_action'
      ) {
        return i
      }
    }
    return -1
  })

  const dismissAction = (messageIndex: number) => {
    const msg = messages.value[messageIndex]
    if (msg) {
      msg.actionSuggestion = null
    }
  }

  // Get happiness impact color based on delta
  const getHappinessColor = (delta: number): string => {
    if (delta > 0) return 'text-success'
    if (delta < 0) return 'text-danger'
    return 'text-muted-foreground'
  }

  // Get happiness icon based on delta
  const getHappinessIcon = (delta: number): string => {
    if (delta > 0) return 'mdi:emoticon-happy'
    if (delta < 0) return 'mdi:emoticon-sad'
    return 'mdi:emoticon-neutral'
  }

  // Auto-scroll: follow new messages only while the reader is already near the
  // bottom; a manual scroll-up into history must not be dragged back down
  // (issue #620). The scroll listener keeps that judgement current.
  const isNearBottom = ref(true)
  const search = ref<string | null>(null)
  const cursor = ref(0)
  const matches = computed(() => {
    const term = search.value?.trim().toLocaleLowerCase()
    if (!term) return []
    return messages.value.flatMap((message, index) =>
      message.content.toLocaleLowerCase().includes(term) ? [index] : []
    )
  })
  watch(search, () => {
    cursor.value = Math.max(0, matches.value.length - 1)
  })
  watch(matches, (rows) => {
    if (cursor.value >= rows.length) cursor.value = Math.max(0, rows.length - 1)
  })
  const activeMatch = computed(() => matches.value[cursor.value])
  function stepMatch(step: number) {
    const count = matches.value.length
    if (count) cursor.value = (cursor.value + step + count) % count
  }
  watch(
    activeMatch,
    (index) => {
      if (index !== undefined)
        chatMessages.value
          ?.querySelector('[aria-current="true"]')
          ?.scrollIntoView?.({ block: 'center' })
    },
    { flush: 'post' }
  )

  function jumpToLatest() {
    search.value = null
    isNearBottom.value = true
    const el = chatMessages.value
    if (el) el.scrollTop = el.scrollHeight
  }

  const handleMessagesScroll = () => {
    const el = chatMessages.value
    if (el) isNearBottom.value = el.scrollHeight - el.scrollTop - el.clientHeight < 80
  }
  watch(
    messages,
    async () => {
      await nextTick()
      const el = chatMessages.value
      if (el && isNearBottom.value && activeMatch.value === undefined) {
        el.scrollTop = el.scrollHeight
      }
    },
    { deep: true }
  )

  return {
    // State
    messages,
    userMessage,
    chatMessages,
    chatInputRef,
    isTyping,
    userAvatar,
    dwellerAvatarUrl,
    canSend,
    latestActionSuggestionIndex,
    loadingHistory,
    isNearBottom,
    jumpToLatest,
    search,
    cursor,
    matches,
    activeMatch,
    stepMatch,
    handleMessagesScroll,
    appendDwellerResponse,

    // Methods
    loadChatHistory,
    sendMessage,
    retryMessage,
    dismissAction,
    getHappinessColor,
    getHappinessIcon,
  }
}
