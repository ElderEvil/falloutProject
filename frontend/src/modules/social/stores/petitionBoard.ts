import { ref, watch } from 'vue'
import { defineStore } from 'pinia'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { petitionApi } from '../api/petition'
import { overseerApi } from '../api/overseer'
import type { Overseer, PetitionBoard } from '../models/petition'

export const usePetitionBoardStore = defineStore('petitionBoard', () => {
  const authStore = useAuthStore()
  // The board is shared: the Tensions tab renders it, a dweller pane seats or recalls and
  // both must see the new capacity without a second request.
  const board = ref<PetitionBoard | null>(null)
  const boardVaultId = ref<string | null>(null)
  /** One seat change at a time; disables both the header's and the pane's action. */
  const acting = ref(false)
  // Only the newest read may publish: a response for a previous vault or session is dropped.
  let loadVersion = 0

  function reset(): void {
    loadVersion++
    board.value = null
    boardVaultId.value = null
    acting.value = false
  }

  watch(() => authStore.sessionGeneration, reset, { flush: 'sync' })

  /** The board only for the vault that asked, so a switch never shows the previous seat. */
  function boardFor(vaultId: string): PetitionBoard | null {
    return boardVaultId.value === vaultId ? board.value : null
  }

  async function fetchBoard(vaultId: string): Promise<boolean> {
    if (!vaultId) return false
    const version = ++loadVersion
    const session = authStore.sessionGeneration
    try {
      const updated = await petitionApi.getBoard(vaultId)
      if (version !== loadVersion || session !== authStore.sessionGeneration) return false
      board.value = updated
      boardVaultId.value = vaultId
      return true
    } catch {
      // A failed read must not take the board down; the next poll retries.
      return false
    }
  }

  /**
   * Seat a dweller, then re-read the board so capacity and the header move together.
   * Mutation failures propagate: the caller owns the toast copy.
   */
  async function appoint(vaultId: string, dwellerId: string): Promise<Overseer> {
    acting.value = true
    try {
      const seated = await overseerApi.appoint(vaultId, dwellerId)
      await fetchBoard(vaultId)
      return seated
    } finally {
      acting.value = false
    }
  }

  /** Clear the chair, then re-read the board. Failures propagate like `appoint`. */
  async function recall(vaultId: string): Promise<void> {
    acting.value = true
    try {
      await overseerApi.recall(vaultId)
      await fetchBoard(vaultId)
    } finally {
      acting.value = false
    }
  }

  return { board, acting, boardFor, fetchBoard, appoint, recall, reset }
})
