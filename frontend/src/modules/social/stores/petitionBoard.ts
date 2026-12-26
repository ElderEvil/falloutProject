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
  /** One seat change at a time; only the change that claimed it may release it. */
  const acting = ref(false)
  /** A dweller just moved into the Overseer's Office: the chair is offered, never taken silently. */
  const seatOffer = ref<{ vaultId: string; dwellerId: string; name: string } | null>(null)
  /** The vault whose last read failed, so a pane can offer a retry instead of staying blank. */
  const failedVaultId = ref<string | null>(null)
  // Only the newest read may publish: a response for a previous vault or session is dropped.
  let loadVersion = 0
  // The vault the store is currently pointed at. A mutation that resolves after a switch
  // must not fetch or publish the vault the pane has already left.
  let targetVaultId: string | null = null
  let changeSeq = 0
  let actingOwner = 0

  function reset(): void {
    loadVersion++
    board.value = null
    boardVaultId.value = null
    failedVaultId.value = null
    seatOffer.value = null
    targetVaultId = null
    actingOwner = 0
    acting.value = false
  }

  watch(() => authStore.sessionGeneration, reset, { flush: 'sync' })

  /** The board only for the vault that asked, so a switch never shows the previous seat. */
  function boardFor(vaultId: string): PetitionBoard | null {
    return boardVaultId.value === vaultId ? board.value : null
  }

  /** Whether the current vault's read failed and never produced a board. */
  function boardFailedFor(vaultId: string): boolean {
    return failedVaultId.value === vaultId
  }

  async function fetchBoard(vaultId: string): Promise<boolean> {
    if (!vaultId) return false
    targetVaultId = vaultId
    const version = ++loadVersion
    const session = authStore.sessionGeneration
    try {
      const updated = await petitionApi.getBoard(vaultId)
      if (version !== loadVersion || session !== authStore.sessionGeneration) return false
      board.value = updated
      boardVaultId.value = vaultId
      failedVaultId.value = null
      return true
    } catch {
      // A failed read must not take the board down; the pane retries on the failure it exposes.
      if (version === loadVersion && session === authStore.sessionGeneration) {
        failedVaultId.value = vaultId
      }
      return false
    }
  }

  /** A mutation only refreshes the board while its vault and session are still current. */
  function stillCurrent(vaultId: string, session: number): boolean {
    return targetVaultId === vaultId && session === authStore.sessionGeneration
  }

  /**
   * Refresh a loaded board only while its vault is the one the store is currently on.
   * An event for a cached other vault must not bump the load version and discard the
   * in-flight read for the vault the pane is actually showing.
   */
  function refreshIfCurrent(vaultId: string): void {
    if (!vaultId || !stillCurrent(vaultId, authStore.sessionGeneration)) return
    if (boardFor(vaultId)) void fetchBoard(vaultId)
  }

  /** Offer the chair to a dweller dropped into the Office; it is never seated without a yes. */
  function offerSeat(vaultId: string, dwellerId: string, name: string): void {
    if (!vaultId) return
    seatOffer.value = { vaultId, dwellerId, name }
  }

  /** Dismiss the offer, whether it was accepted elsewhere or declined. */
  function dismissSeatOffer(): void {
    seatOffer.value = null
  }

  /**
   * Seat a dweller, then re-read the board so capacity and the header move together.
   * Mutation failures propagate: the caller owns the toast copy.
   */
  async function appoint(vaultId: string, dwellerId: string): Promise<Overseer> {
    targetVaultId = vaultId
    const session = authStore.sessionGeneration
    const owner = ++changeSeq
    actingOwner = owner
    acting.value = true
    try {
      const seated = await overseerApi.appoint(vaultId, dwellerId)
      // Only the offer this appointment answered may be cleared; a newer one belongs to someone else.
      const pending = seatOffer.value
      if (pending?.vaultId === vaultId && pending.dwellerId === dwellerId) seatOffer.value = null
      if (stillCurrent(vaultId, session)) await fetchBoard(vaultId)
      return seated
    } finally {
      // A newer change owns the flag; an older one must not clear it.
      if (actingOwner === owner) acting.value = false
    }
  }

  /** Give today's order and show the desk the server answered with. Failures propagate like `appoint`. */
  async function issueOrder(vaultId: string, orderKey: string, overseerId: string): Promise<void> {
    targetVaultId = vaultId
    const version = ++loadVersion
    const session = authStore.sessionGeneration
    const owner = ++changeSeq
    actingOwner = owner
    acting.value = true
    try {
      const orders = await overseerApi.issueOrder(vaultId, orderKey, overseerId)
      if (!stillCurrent(vaultId, session)) return
      const current = boardFor(vaultId)
      if (current && version === loadVersion) board.value = { ...current, orders }
      // A read that overlapped the order may predate it or outrank it; a fresh one settles which.
      else await fetchBoard(vaultId)
    } catch (error) {
      // A refusal means the board was stale.
      if (stillCurrent(vaultId, session)) await fetchBoard(vaultId)
      throw error
    } finally {
      if (actingOwner === owner) acting.value = false
    }
  }

  /** Clear the chair, then re-read the board. Failures propagate like `appoint`. */
  async function recall(vaultId: string): Promise<void> {
    targetVaultId = vaultId
    const session = authStore.sessionGeneration
    const owner = ++changeSeq
    actingOwner = owner
    acting.value = true
    try {
      await overseerApi.recall(vaultId)
      if (stillCurrent(vaultId, session)) await fetchBoard(vaultId)
    } finally {
      if (actingOwner === owner) acting.value = false
    }
  }

  return {
    board,
    acting,
    seatOffer,
    boardFor,
    boardFailedFor,
    fetchBoard,
    refreshIfCurrent,
    offerSeat,
    dismissSeatOffer,
    appoint,
    recall,
    issueOrder,
    reset,
  }
})
