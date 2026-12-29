import { defineStore } from 'pinia'
import { nextTick, ref } from 'vue'
import * as managementApi from '../api/management'
import type { components } from '@/core/types/api.generated'
import { isMature, type Dweller, type DwellerShort } from '../models/dweller'
import { exclusionReason } from '../models/eligibility'
import { handleStoreError } from '@/core/utils/errorHandler'
import { audioManager } from '@/core/audio/audioManager'
import { useToast } from '@/core/composables/useToast'
import { useGaryMode } from '@/core/composables/useGaryMode'
import { useDwellerFilterStore } from './dwellerFilter'
import { useRoomStore } from '@/modules/rooms/stores/room'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { getLineage, type LineageResponse } from '../services/lineageService'
import { isOverseersOffice } from '@/modules/rooms/models/roomParts'
import { useAuthStore } from '@/modules/auth/stores/auth'

type AutoAssignResponse = components['schemas']['AutoAssignResponse']
type AutoAssignAgeGroup = components['schemas']['AgeGroupEnum']

export const useDwellerManagementStore = defineStore('dwellerManagement', () => {
  const toast = useToast()
  const filterStore = useDwellerFilterStore()
  const authStore = useAuthStore()
  const roomStore = useRoomStore()
  const assignmentMutations = new Map<string, { sequence: number; pending: number }>()
  const confirmedAssignments = new Map<
    string,
    {
      roomId: string | null
      status: Dweller['status'] | undefined
      apprenticeStat?: DwellerShort['apprentice_stat']
    }
  >()
  let confirmedSession: string | null = null
  /** Dwellers whose refused move is being undone in this tick, so the vault does not animate it. */
  const revertedMoves = new Set<string>()

  const lineage = ref<LineageResponse | null>(null)
  const isLoadingLineage = ref(false)
  let lineageRequestSeq = 0

  function beginAssignmentMutation(dwellerId: string): number {
    const mutation = assignmentMutations.get(dwellerId) ?? { sequence: 0, pending: 0 }
    mutation.sequence += 1
    mutation.pending += 1
    filterStore.trackRoomMove(dwellerId, true)
    assignmentMutations.set(dwellerId, mutation)
    return mutation.sequence
  }

  function finishAssignmentMutation(dwellerId: string): void {
    const mutation = assignmentMutations.get(dwellerId)
    if (!mutation) return
    mutation.pending -= 1
    if (mutation.pending > 0) return
    filterStore.trackRoomMove(dwellerId, false)
    assignmentMutations.delete(dwellerId)
    confirmedAssignments.delete(dwellerId)
  }

  function ownsAssignmentMutation(dwellerId: string, sequence: number): boolean {
    return assignmentMutations.get(dwellerId)?.sequence === sequence
  }

  function sessionIdentity(): string {
    return `${authStore.user?.id ?? ''}:${authStore.sessionGeneration}`
  }

  function scopeConfirmedAssignmentsToSession(identity: string): void {
    if (identity === confirmedSession) return
    confirmedAssignments.clear()
    confirmedSession = identity
  }

  // The server writes the room's ability straight into `apprentice_stat`, so the room's
  // own value is the truth until the roster is reloaded.
  function apprenticeStatForRoom(roomId: string | null): DwellerShort['apprentice_stat'] {
    return roomFor(roomId)?.ability ?? null
  }

  function roomFor(roomId: string | null) {
    return roomId ? (roomStore.rooms.find((room) => room.id === roomId) ?? null) : null
  }

  function assignmentBaseline(dwellerId: string): {
    roomId: string | null
    status: Dweller['status'] | undefined
    apprenticeStat: DwellerShort['apprentice_stat']
  } {
    const dweller =
      filterStore.dwellers.find((d) => d.id === dwellerId) ??
      filterStore.allDwellers.find((d) => d.id === dwellerId)
    return {
      roomId: dweller?.room_id ?? null,
      status: dweller?.status,
      apprenticeStat: dweller?.apprentice_stat ?? null,
    }
  }

  function patchRoomAssignment(
    dwellerId: string,
    roomId: string | null,
    status?: Dweller['status'],
    apprenticeStat?: DwellerShort['apprentice_stat']
  ): void {
    // The apprentice slot decides whether the room counts this dweller as a worker, so it
    // travels with the assignment instead of waiting for the next roster load.
    const patchListing = (dweller: DwellerShort): DwellerShort => ({
      ...dweller,
      room_id: roomId,
      ...(status ? { status } : {}),
      ...(apprenticeStat !== undefined ? { apprentice_stat: apprenticeStat } : {}),
    })
    const index = filterStore.dwellers.findIndex((d) => d.id === dwellerId)
    const current = filterStore.dwellers[index]
    if (index !== -1 && current) {
      filterStore.dwellers[index] = patchListing(current)
    }
    const rosterIndex = filterStore.allDwellers.findIndex((d) => d.id === dwellerId)
    const rosterEntry = filterStore.allDwellers[rosterIndex]
    if (rosterIndex !== -1 && rosterEntry) {
      filterStore.allDwellers[rosterIndex] = patchListing(rosterEntry)
    }
    const detailed = filterStore.detailedDwellers[dwellerId]
    if (detailed) {
      filterStore.detailedDwellers[dwellerId] = {
        ...detailed,
        room: roomFor(roomId),
        ...(status ? { status } : {}),
      }
    }
  }

  function markPartyAway(ids: string[], status: 'questing' | 'exploring' = 'questing') {
    for (const id of ids) {
      patchRoomAssignment(id, null, status)
    }
  }

  /** Put a dweller back in the last room the server confirmed. */
  function revertAssignment(dwellerId: string): void {
    const confirmed = confirmedAssignments.get(dwellerId)
    revertedMoves.add(dwellerId)
    patchRoomAssignment(
      dwellerId,
      confirmed?.roomId ?? null,
      confirmed?.status,
      confirmed?.apprenticeStat
    )
    void nextTick(() => revertedMoves.delete(dwellerId))
  }

  /** Whether the roster has since moved this dweller out of the room it was posted to. */
  function assignmentMovedOn(dwellerId: string, roomId: string): boolean {
    const roster = filterStore.allDwellers.length ? filterStore.allDwellers : filterStore.dwellers
    const entry = roster.find((candidate) => candidate.id === dwellerId)
    // A roster that never tracked the dweller cannot disprove the move the server confirmed.
    if (!entry) return false
    return (entry.room_id ?? null) !== roomId
  }

  /** Offer the chair to a dweller placed in the Office; the seat is never taken silently. */
  async function offerOverseerSeat(roomId: string, assigned: Dweller): Promise<void> {
    // Same rule and same wording as every other roster surface.
    if (exclusionReason(assigned, 'overseer')) return
    const vaultId = useVaultStore().activeVaultId
    if (!vaultId) return
    const identity = sessionIdentity()
    const stale = () =>
      sessionIdentity() !== identity ||
      useVaultStore().activeVaultId !== vaultId ||
      assignmentMovedOn(assigned.id, roomId)
    const rooms = useRoomStore()
    const find = () => rooms.rooms.find((candidate) => candidate.id === roomId) ?? null
    let room = find()
    if (!room) {
      // A move can land before the layout is loaded (chat, deep link); read it once rather
      // than skipping the offer — once the chair has no button, silence is a dead end.
      try {
        await rooms.fetchRooms(vaultId)
      } catch {
        return
      }
      // The wait can outlive the assignment: a recall or a new session must not produce an offer.
      if (stale()) return
      room = find()
    }
    if (!isOverseersOffice(room)) return
    // Loaded only for the Office, so other pages never pay for it.
    const office = await Promise.all([
      import('@/modules/social/stores/petitionBoard'),
      import('@/modules/social/models/petition'),
    ]).catch(() => null)
    if (!office || stale()) return
    const [{ usePetitionBoardStore }, { selfGoverned }] = office
    const boardStore = usePetitionBoardStore()
    // An unread board cannot tell the holder from a newcomer, so ask before offering.
    if (!boardStore.boardFor(vaultId) && !(await boardStore.fetchBoard(vaultId))) return
    if (stale()) return
    const seatedBoard = boardStore.boardFor(vaultId)
    // No offer in a self-governed vault, nor to the holder already sitting there.
    if (selfGoverned(seatedBoard) || seatedBoard?.overseer?.dweller_id === assigned.id) return
    const name = `${assigned.first_name} ${assigned.last_name ?? ''}`.trim()
    boardStore.offerSeat(vaultId, assigned.id, name)
  }

  async function assignDwellerToRoom(dwellerId: string, roomId: string): Promise<Dweller> {
    const identity = sessionIdentity()
    scopeConfirmedAssignmentsToSession(identity)
    const mutation = beginAssignmentMutation(dwellerId)
    if (!confirmedAssignments.has(dwellerId)) {
      confirmedAssignments.set(dwellerId, assignmentBaseline(dwellerId))
    }
    patchRoomAssignment(dwellerId, roomId)
    try {
      const data = await managementApi.moveToRoom(dwellerId, roomId)

      if (sessionIdentity() !== identity) return data
      confirmedAssignments.set(dwellerId, {
        roomId,
        status: data.status,
        apprenticeStat: isMature(data) ? null : apprenticeStatForRoom(roomId),
      })
      if (!ownsAssignmentMutation(dwellerId, mutation)) {
        return data
      }

      patchRoomAssignment(
        dwellerId,
        roomId,
        data.status,
        isMature(data) ? null : apprenticeStatForRoom(roomId)
      )
      if (dwellerId in filterStore.detailedDwellers) {
        filterStore.detailedDwellers[dwellerId] = data
      }

      audioManager.play('cardDrop', 'ui')

      await offerOverseerSeat(roomId, data)

      return data
    } catch (error) {
      if (ownsAssignmentMutation(dwellerId, mutation) && sessionIdentity() === identity) {
        revertAssignment(dwellerId)
      }
      handleStoreError(error, `Failed to assign dweller ${dwellerId} to room ${roomId}`)
      throw error
    } finally {
      finishAssignmentMutation(dwellerId)
    }
  }

  async function softDeleteDweller(dwellerId: string): Promise<Dweller> {
    // `DwellerRead` (the soft-delete response) carries no vault id, so take the vault the
    // roster belongs to from the store instead of reading a field the wire shape lacks.
    const vaultId = useVaultStore().activeVaultId
    try {
      const data = await managementApi.softDelete(dwellerId)

      // Remove the dweller from the active list and detail cache
      filterStore.dwellers = filterStore.dwellers.filter((d) => d.id !== dwellerId)
      filterStore.allDwellers = filterStore.allDwellers.filter((d) => d.id !== dwellerId)
      delete filterStore.detailedDwellers[dwellerId]

      // The delete is reversible server-side, so offer the way back where the promise is made.
      toast.success(
        'Dweller moved to the Trading Post pool',
        10000,
        vaultId
          ? { label: 'Undo', run: () => void restoreDeletedDweller(dwellerId, vaultId) }
          : undefined
      )
      return data
    } catch (error: unknown) {
      handleStoreError(error, `Failed to soft-delete dweller ${dwellerId}`)
      throw error
    }
  }

  /** Reverse a soft delete and refresh the roster so the dweller reappears everywhere. */
  async function restoreDeletedDweller(dwellerId: string, vaultId: string): Promise<boolean> {
    try {
      await managementApi.restoreDweller(dwellerId)
      await Promise.all([
        filterStore.fetchWithCurrentFilters(vaultId),
        filterStore.fetchAllDwellers(vaultId, false, true),
      ])
      toast.success('Dweller restored to the vault')
      return true
    } catch (error: unknown) {
      handleStoreError(error, `Failed to restore dweller ${dwellerId}`)
      return false
    }
  }

  async function unassignDwellerFromRoom(dwellerId: string): Promise<Dweller> {
    const identity = sessionIdentity()
    scopeConfirmedAssignmentsToSession(identity)
    const mutation = beginAssignmentMutation(dwellerId)
    if (!confirmedAssignments.has(dwellerId)) {
      confirmedAssignments.set(dwellerId, assignmentBaseline(dwellerId))
    }
    patchRoomAssignment(dwellerId, null, 'idle')
    try {
      // Move dweller to null room (unassign)
      const data = await managementApi.updateDweller(dwellerId, { room_id: null })

      if (sessionIdentity() !== identity) return data
      confirmedAssignments.set(dwellerId, {
        roomId: null,
        status: data.status,
      })
      if (!ownsAssignmentMutation(dwellerId, mutation)) {
        return data
      }

      patchRoomAssignment(dwellerId, null, data.status)
      if (dwellerId in filterStore.detailedDwellers) {
        filterStore.detailedDwellers[dwellerId] = data
      }

      audioManager.play('cardDrop', 'ui')

      return data
    } catch (error) {
      if (ownsAssignmentMutation(dwellerId, mutation) && sessionIdentity() === identity) {
        revertAssignment(dwellerId)
      }
      handleStoreError(error, `Failed to unassign dweller ${dwellerId}`)
      throw error
    } finally {
      finishAssignmentMutation(dwellerId)
    }
  }

  async function autoAssignToRoom(dwellerId: string): Promise<Dweller | null> {
    try {
      const data = await managementApi.autoAssign(dwellerId)

      patchRoomAssignment(dwellerId, data.room_id, data.status)

      // Update detailed dweller if cached
      if (filterStore.detailedDwellers[dwellerId]) {
        filterStore.detailedDwellers[dwellerId] = data
      }

      toast.success('Dweller auto-assigned to best matching room!')
      return data
    } catch (error: unknown) {
      handleStoreError(error, `Failed to auto-assign dweller ${dwellerId}`)
      return null
    }
  }

  async function assignApprenticeToRoom(
    dwellerId: string,
    vaultId: string
  ): Promise<Dweller | null> {
    const roomStore = useRoomStore()
    try {
      await roomStore.fetchRooms(vaultId)
      await filterStore.fetchAllDwellers(vaultId)
    } catch (error) {
      handleStoreError(error, 'Failed to load rooms for apprentice assignment')
      return null
    }

    const occupiedRoomIds = new Set(
      filterStore.dwellers
        .filter((d) => d.apprentice_stat && d.room_id)
        .map((d) => d.room_id as string)
    )
    const target = roomStore.rooms.find(
      (room) => room.category === 'production' && room.ability && !occupiedRoomIds.has(room.id)
    )
    if (!target) {
      toast.error('Every production room already has an apprentice')
      return null
    }

    try {
      const assigned = await assignDwellerToRoom(dwellerId, target.id)
      toast.success(`Apprenticed in ${target.name}`)
      return assigned
    } catch {
      return null
    }
  }

  async function renameDweller(
    dwellerId: string,
    firstName: string,
    lastName?: string | null
  ): Promise<Dweller | null> {
    try {
      const payload = {
        first_name: firstName,
        ...(lastName === undefined ? {} : { last_name: lastName }),
      }
      const data = await managementApi.rename(dwellerId, payload)

      // Update detailed dweller if cached
      if (filterStore.detailedDwellers[dwellerId]) {
        filterStore.detailedDwellers[dwellerId] = data
      }

      // Update in list if present
      const dwellerIndex = filterStore.dwellers.findIndex((d) => d.id === dwellerId)
      if (dwellerIndex !== -1 && filterStore.dwellers[dwellerIndex]) {
        filterStore.dwellers[dwellerIndex] = {
          ...filterStore.dwellers[dwellerIndex],
          first_name: data.first_name,
          last_name: data.last_name ?? null,
        }
      }

      // Room tiles and assignment counts read the shared roster, so keep its names fresh too.
      const rosterIndex = filterStore.allDwellers.findIndex((d) => d.id === dwellerId)
      if (rosterIndex !== -1 && filterStore.allDwellers[rosterIndex]) {
        filterStore.allDwellers[rosterIndex] = {
          ...filterStore.allDwellers[rosterIndex],
          first_name: data.first_name,
          last_name: data.last_name ?? null,
        }
      }

      // Trigger Gary easter egg if renamed to "Gary" (case-insensitive)
      if (firstName.toLowerCase() === 'gary') {
        const { triggerGaryMode } = useGaryMode()
        triggerGaryMode()
        toast.success('Dweller renamed successfully! VAULT 108 PROTOCOL ACTIVATED', 5000)
      } else {
        toast.success('Dweller renamed successfully!')
      }

      return data
    } catch (error: unknown) {
      handleStoreError(error, `Failed to rename dweller ${dwellerId}`)
      return null
    }
  }

  async function updateVisualAttributes(
    dwellerId: string,
    visualAttributes: Record<string, unknown>
  ): Promise<Dweller | null> {
    try {
      const data = await managementApi.updateDweller(dwellerId, {
        visual_attributes: visualAttributes,
      })

      // Update detailed dweller if cached
      if (filterStore.detailedDwellers[dwellerId]) {
        filterStore.detailedDwellers[dwellerId] = data
      }

      toast.success('Appearance updated successfully!')
      return data
    } catch (error: unknown) {
      handleStoreError(error, `Failed to update appearance for dweller ${dwellerId}`)
      return null
    }
  }

  async function unassignAllDwellers(
    vaultId: string
  ): Promise<{ unassigned_count: number } | null> {
    const identity = sessionIdentity()
    const vaultStore = useVaultStore()
    const activeVaultId = vaultStore.activeVaultId
    try {
      const data = await managementApi.unassignAll(vaultId)
      if (
        activeVaultId !== vaultId ||
        vaultStore.activeVaultId !== vaultId ||
        sessionIdentity() !== identity
      )
        return data

      // Refetch dwellers to update UI
      await Promise.all([
        filterStore.fetchDwellersByVault(vaultId),
        filterStore.fetchAllDwellers(vaultId, false, true),
      ])

      toast.success(`Unassigned ${data.unassigned_count} dwellers`)
      return data
    } catch (error: unknown) {
      handleStoreError(error, `Failed to unassign all dwellers for vault ${vaultId}`)
      return null
    }
  }

  /** Shared auto-assign request: POST with optional filters, refetch, toast. */
  async function autoAssignDwellers(
    endpoint:
      | 'auto-assign-production'
      | 'auto-assign-training'
      | 'auto-assign-all'
      | 'auto-assign-crafting',
    vaultId: string,
    filters: { ageGroup?: AutoAssignAgeGroup } | undefined,
    successSuffix: string,
    failureLabel: string
  ): Promise<AutoAssignResponse | null> {
    const identity = sessionIdentity()
    const vaultStore = useVaultStore()
    const activeVaultId = vaultStore.activeVaultId
    try {
      const data = await managementApi.autoAssignVault(endpoint, vaultId, filters?.ageGroup)
      if (
        activeVaultId !== vaultId ||
        vaultStore.activeVaultId !== vaultId ||
        sessionIdentity() !== identity
      )
        return data

      // Refetch dwellers to update UI
      await Promise.all([
        filterStore.fetchWithCurrentFilters(vaultId),
        filterStore.fetchAllDwellers(vaultId, false, true),
      ])

      const { assigned_count, eligible_count } = data
      const summary =
        eligible_count > assigned_count
          ? `Assigned ${assigned_count} of ${eligible_count} eligible dwellers ${successSuffix}`
          : `Assigned ${assigned_count} dwellers ${successSuffix}`
      toast.success(summary)
      return data
    } catch (error) {
      handleStoreError(error, `${failureLabel} for vault ${vaultId}`)
      return null
    }
  }

  function autoAssignProductionDwellers(
    vaultId: string,
    filters?: { ageGroup?: AutoAssignAgeGroup }
  ) {
    return autoAssignDwellers(
      'auto-assign-production',
      vaultId,
      filters,
      'to production rooms!',
      'Failed to auto-assign dwellers to production rooms'
    )
  }

  function autoAssignTrainingDwellers(
    vaultId: string,
    filters?: { ageGroup?: AutoAssignAgeGroup }
  ) {
    return autoAssignDwellers(
      'auto-assign-training',
      vaultId,
      filters,
      'to training rooms!',
      'Failed to auto-assign dwellers to training rooms'
    )
  }

  function autoAssignCraftingDwellers(
    vaultId: string,
    filters?: { ageGroup?: AutoAssignAgeGroup }
  ) {
    return autoAssignDwellers(
      'auto-assign-crafting',
      vaultId,
      filters,
      'to crafting rooms!',
      'Failed to auto-assign dwellers to crafting rooms'
    )
  }

  function autoAssignAllDwellers(vaultId: string, filters?: { ageGroup?: AutoAssignAgeGroup }) {
    return autoAssignDwellers(
      'auto-assign-all',
      vaultId,
      filters,
      'to rooms!',
      'Failed to auto-assign dwellers'
    )
  }

  async function fetchLineage(dwellerId: string): Promise<LineageResponse | null> {
    const seq = ++lineageRequestSeq
    isLoadingLineage.value = true
    try {
      const result = await getLineage(dwellerId)
      if (seq === lineageRequestSeq) {
        lineage.value = result
        return result
      }
      return null
    } catch (error: unknown) {
      if (seq === lineageRequestSeq) {
        handleStoreError(error, 'Failed to fetch lineage')
      }
      return null
    } finally {
      if (seq === lineageRequestSeq) {
        isLoadingLineage.value = false
      }
    }
  }

  return {
    revertedMoves,
    markPartyAway,
    assignDwellerToRoom,
    unassignDwellerFromRoom,
    softDeleteDweller,
    restoreDeletedDweller,
    autoAssignToRoom,
    assignApprenticeToRoom,
    renameDweller,
    updateVisualAttributes,
    unassignAllDwellers,
    autoAssignProductionDwellers,
    autoAssignTrainingDwellers,
    autoAssignCraftingDwellers,
    autoAssignAllDwellers,
    lineage,
    isLoadingLineage,
    fetchLineage,
  }
})
