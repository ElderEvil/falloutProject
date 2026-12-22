import { ref, computed } from 'vue'
import { defineStore } from 'pinia'
import { relationshipApi, type ProcessVaultBreedingResponse } from '../api/relationship'
import type { Relationship, RelationshipCreate, CompatibilityScore } from '../models/relationship'
import {
  affinityAfterBreakup,
  isRelationshipType,
  PARTNER_LINKED_RELATIONSHIP_TYPES,
} from '../models/relationship'
import { handleStoreError } from '@/core/utils/errorHandler'
import { useToast } from '@/core/composables/useToast'

export const useRelationshipStore = defineStore('relationship', () => {
  const toast = useToast()

  // State
  const relationships = ref<Relationship[]>([])
  const isLoading = ref(false)
  const loadedVaultId = ref<string | null>(null)
  let mutationVersion = 0
  const inflight = new Map<string, Promise<boolean>>()
  // Only the newest load may publish: an older request for a different vault must not
  // overwrite it, and clearing the store must not be undone by a response still in flight.
  let loadSequence = 0
  // Passive readers (room tiles, the assignment picker) reuse the payload for a minute, so a chip cannot
  // outlive the state it describes by much without adding a poll of its own.
  const RELATIONSHIP_REUSE_MS = 60_000
  let loadedAt = 0

  // Computed
  const getRelationshipByDwellers = computed(() => {
    return (dweller1Id: string, dweller2Id: string): Relationship | undefined => {
      return relationships.value.find(
        (r) =>
          (r.dweller_1_id === dweller1Id && r.dweller_2_id === dweller2Id) ||
          (r.dweller_1_id === dweller2Id && r.dweller_2_id === dweller1Id)
      )
    }
  })

  const getPartnerRelationships = computed(() => {
    return relationships.value.filter((r) =>
      isRelationshipType(r.relationship_type, PARTNER_LINKED_RELATIONSHIP_TYPES)
    )
  })

  const getRomanticRelationships = computed(() => {
    return relationships.value.filter((r) => r.relationship_type === 'romantic')
  })

  function updateRelationship(updated: Relationship) {
    mutationVersion++
    const index = relationships.value.findIndex((relationship) => relationship.id === updated.id)
    if (index !== -1) {
      const merged = { ...relationships.value[index], ...updated }
      // `ambient_kind` is derived by the backend from the pair's current stage and affinity, and the
      // stage-mutation responses leave it out. Keeping the previous value would show a cue the pair
      // can no longer produce — romance on a pair that just became ex — until the next poll repairs
      // it, so an omitted kind means unclassified rather than unchanged.
      merged.ambient_kind = updated.ambient_kind ?? null
      relationships.value[index] = merged
    }
  }

  // Actions
  async function fetchVaultRelationships(
    vaultId: string,
    { silent = false }: { silent?: boolean } = {}
  ) {
    if (!silent) isLoading.value = true
    const versionAtStart = mutationVersion
    const sequence = ++loadSequence
    try {
      const fetched = await relationshipApi.getByVault(vaultId)
      if (versionAtStart === mutationVersion && sequence === loadSequence) {
        relationships.value = fetched
        loadedVaultId.value = vaultId
        loadedAt = Date.now()
      }
    } catch (error: unknown) {
      handleStoreError(error, 'Failed to fetch relationships', !silent)
      throw error
    } finally {
      if (!silent) isLoading.value = false
    }
  }

  /**
   * Load a vault's relationships once and reuse them: room tiles and the
   * assignment picker ask on mount, so concurrent callers share one request.
   */
  async function ensureVaultRelationships(vaultId: string): Promise<boolean> {
    if (loadedVaultId.value === vaultId && Date.now() - loadedAt < RELATIONSHIP_REUSE_MS)
      return true
    const existing = inflight.get(vaultId)
    if (existing) return existing
    const request = fetchVaultRelationships(vaultId, { silent: true })
      .then(() => true)
      .catch(() => false)
      .finally(() => inflight.delete(vaultId))
    inflight.set(vaultId, request)
    return request
  }

  async function getRelationship(relationshipId: string): Promise<Relationship | null> {
    try {
      return await relationshipApi.get(relationshipId)
    } catch (error: unknown) {
      handleStoreError(error, 'Failed to fetch relationship')
      return null
    }
  }

  async function createRelationship(data: RelationshipCreate): Promise<Relationship | null> {
    isLoading.value = true
    try {
      const relationship = await relationshipApi.create(data)
      mutationVersion++

      // Add to local state if not already present
      const existing = relationships.value.find((r) => r.id === relationship.id)
      if (!existing) {
        relationships.value.push(relationship)
      }

      toast.success('Relationship created')
      return relationship
    } catch (error: unknown) {
      handleStoreError(error, 'Failed to create relationship')
      return null
    } finally {
      isLoading.value = false
    }
  }

  async function initiateRomance(relationshipId: string): Promise<Relationship | null> {
    isLoading.value = true
    try {
      const updated = await relationshipApi.initiateRomance(relationshipId)

      updateRelationship(updated)

      toast.success('Romance initiated!')
      return updated
    } catch (error: unknown) {
      handleStoreError(error, 'Failed to initiate romance')
      return null
    } finally {
      isLoading.value = false
    }
  }

  async function makePartners(relationshipId: string): Promise<Relationship | null> {
    isLoading.value = true
    try {
      const updated = await relationshipApi.makePartners(relationshipId)

      updateRelationship(updated)

      toast.success('Dwellers are now partners!')
      return updated
    } catch (error: unknown) {
      handleStoreError(error, 'Failed to make partners')
      return null
    } finally {
      isLoading.value = false
    }
  }

  async function marry(relationshipId: string): Promise<Relationship | null> {
    isLoading.value = true
    try {
      const updated = await relationshipApi.marry(relationshipId)

      updateRelationship(updated)

      toast.success('Dwellers are now married!')
      return updated
    } catch (error: unknown) {
      handleStoreError(error, 'Failed to marry dwellers')
      return null
    } finally {
      isLoading.value = false
    }
  }

  async function moveTogether(relationshipId: string, roomId: string) {
    await relationshipApi.moveTogether(relationshipId, roomId)
    mutationVersion++
    loadedAt = 0
  }

  async function breakUp(relationshipId: string): Promise<boolean> {
    isLoading.value = true
    try {
      await relationshipApi.breakUp(relationshipId)
      mutationVersion++

      // Update local state
      const pair = relationships.value.find((r) => r.id === relationshipId)
      if (pair) {
        pair.relationship_type = 'ex'
        pair.ambient_kind = null
        pair.affinity = affinityAfterBreakup(pair.affinity)
        pair.bond_change_per_tick = 0
      }

      toast.success('Relationship ended')
      return true
    } catch (error: unknown) {
      handleStoreError(error, 'Failed to break up')
      return false
    } finally {
      isLoading.value = false
    }
  }

  async function calculateCompatibility(
    dweller1Id: string,
    dweller2Id: string
  ): Promise<CompatibilityScore | null> {
    try {
      return await relationshipApi.getCompatibility(dweller1Id, dweller2Id)
    } catch (error: unknown) {
      handleStoreError(error, 'Failed to calculate compatibility')
      return null
    }
  }

  async function processVaultBreeding(
    vaultId: string
  ): Promise<ProcessVaultBreedingResponse | null> {
    try {
      return await relationshipApi.processVaultBreeding(vaultId)
    } catch (error: unknown) {
      handleStoreError(error, 'Failed to process breeding')
      return null
    }
  }

  function clearRelationships() {
    mutationVersion++
    relationships.value = []
    loadedVaultId.value = null
    loadedAt = 0
    loadSequence += 1
    inflight.clear()
  }

  return {
    // State
    relationships,
    isLoading,
    loadedVaultId,

    // Computed
    getRelationshipByDwellers,
    getPartnerRelationships,
    getRomanticRelationships,

    // Actions
    fetchVaultRelationships,
    ensureVaultRelationships,
    getRelationship,
    createRelationship,
    initiateRomance,
    makePartners,
    moveTogether,
    marry,
    breakUp,
    calculateCompatibility,
    processVaultBreeding,
    clearRelationships,
  }
})
