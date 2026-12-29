import { computed, type Ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import {
  useVaultRoster,
  useVaultRosterComplete,
} from '@/modules/dwellers/composables/useVaultRoster'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { getTrainingRoomCapacity } from '../utils/room'
import type { Room } from '../models/room'

export function useRoomDwellers(
  room: Ref<Room | null>,
  actionError: Ref<string | null>,
  emitRoomUpdated: () => void
) {
  const route = useRoute()
  const router = useRouter()
  const { management: dwellerManagementStore } = useDwellerStore()
  const authStore = useAuthStore()
  const roster = useVaultRoster()
  const complete = useVaultRosterComplete()

  const assignedDwellers = computed<DwellerShort[]>(() => {
    if (!room.value) return []
    return roster.value.filter((d) => d.room_id === room.value!.id)
  })

  const dwellerCapacity = computed(() => {
    if (!room.value) return 0
    return getTrainingRoomCapacity(room.value)
  })

  const roomToken = (): string | null =>
    typeof authStore.token === 'string' ? authStore.token : null

  const handleUnassignAll = async () => {
    if (!room.value || assignedDwellers.value.length === 0) return

    const token = roomToken()
    if (!token) {
      actionError.value = 'No auth token available'
      return
    }

    actionError.value = null
    const dwellersToUnassign = [...assignedDwellers.value]

    try {
      const results = await Promise.allSettled(
        dwellersToUnassign.map((dweller) =>
          dwellerManagementStore.unassignDwellerFromRoom(dweller.id)
        )
      )

      const rejected = results.filter((result) => result.status === 'rejected')
      if (rejected.length > 0) {
        actionError.value = 'Failed to unassign some dwellers'
      }
    } catch (error) {
      actionError.value = error instanceof Error ? error.message : 'Failed to unassign dwellers'
    } finally {
      emitRoomUpdated()
    }
  }

  const handleUnassignDweller = async (dwellerId: string): Promise<void> => {
    const token = roomToken()
    if (!token) {
      actionError.value = 'No auth token available'
      return
    }

    actionError.value = null
    try {
      await dwellerManagementStore.unassignDwellerFromRoom(dwellerId)
      if (!complete.value) emitRoomUpdated()
    } catch (error) {
      actionError.value = error instanceof Error ? error.message : 'Failed to unassign dweller'
      emitRoomUpdated()
    }
  }

  const openDwellerDetails = (dwellerId: string) => {
    const vaultId = route.params.id as string
    if (vaultId) {
      void router.push({
        query: { ...route.query, roomId: room.value?.id, dweller: dwellerId },
      })
    }
  }

  const handleAssignDweller = async (dwellerId: string): Promise<void> => {
    if (!room.value) return
    const token = roomToken()
    if (!token) {
      actionError.value = 'No auth token available'
      return
    }

    actionError.value = null
    try {
      await dwellerManagementStore.assignDwellerToRoom(dwellerId, room.value.id)
      if (!complete.value) emitRoomUpdated()
    } catch {
      actionError.value = 'Failed to assign dweller to room'
      emitRoomUpdated()
    }
  }

  return {
    vaultDwellers: roster,
    assignedDwellers,
    dwellerCapacity,
    handleUnassignAll,
    handleUnassignDweller,
    handleAssignDweller,
    openDwellerDetails,
  }
}
