import { defineStore } from 'pinia'
import { onScopeDispose, watch } from 'vue'
import { useDocumentVisibility } from '@vueuse/core'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useVaultStore } from './vault'

interface Feedback {
  run: () => void
  priority: boolean
  incidentId?: string
  unread?: () => boolean
  summarize?: (count: number) => void
}

// Shared with incident playback so a hidden fight and its bell animation use one slot.
export const useNotificationFeedbackStore = defineStore('notificationFeedback', () => {
  const auth = useAuthStore()
  const vault = useVaultStore()
  const visibility = useDocumentVisibility()
  let pending: Feedback[] = []
  let timer: ReturnType<typeof setTimeout> | undefined
  let shown = 0

  function clear() {
    clearTimeout(timer)
    timer = undefined
    pending = []
    shown = 0
  }

  function next() {
    if (timer !== undefined) return
    pending = pending.filter((item) => item.unread?.() !== false)
    if (!pending.length) {
      shown = 0
      return
    }
    if (document.visibilityState === 'hidden') return
    // Reserve the last slots for actions and losses, preserving arrival order
    // among the selected rows. Even an all-priority burst must stay actionable.
    const priority = pending.filter((item) => item.priority)
    const item = shown + priority.length >= 5 ? priority[0] : pending[0]
    timer = setTimeout(() => {
      timer = undefined
      next()
    }, 1200)
    if (!item) {
      pending[0].summarize?.(pending.length)
      pending = []
      shown = 0
      return
    }
    pending.splice(pending.indexOf(item), 1)
    shown++
    item.run()
  }

  function pendingFight(id: string) {
    return pending.find((entry) => entry.incidentId === id)
  }

  function enqueue(item: Feedback) {
    const fight = item.incidentId && pendingFight(item.incidentId)
    if (fight) {
      const announce = fight.run
      fight.run = () => {
        announce()
        item.run()
      }
      fight.unread = item.unread
      fight.priority = item.priority
      fight.summarize = item.summarize
      return
    }
    pending.push(item)
    // Let the whole reconnect page register before selecting the first row.
    if (pending.length === 1) queueMicrotask(next)
  }

  watch(visibility, next)
  watch(
    [() => auth.sessionGeneration, () => auth.user?.id ?? auth.token, () => vault.currentVaultId],
    clear,
    { flush: 'sync' }
  )
  onScopeDispose(clear)
  return { enqueue, clear, pendingFight }
})
