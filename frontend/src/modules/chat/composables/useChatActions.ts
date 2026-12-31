import { notifyErrorOnce } from '@/core/utils/errorHandler'
import { ref, type Ref } from 'vue'
import type {
  ActionSuggestion,
  ChatMessageDisplay,
  StartExplorationAction,
  RecallExplorationAction,
} from '../models/chat'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import { getVaultRoster } from '@/modules/dwellers/composables/useVaultRoster'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { useRoomStore } from '@/modules/rooms/stores/room'
import { useExplorationStore } from '@/modules/exploration/stores/exploration'
import { useDwellerMedicalStore } from '@/modules/dwellers/stores/dwellerMedical'
import { useTrainingStore } from '@/modules/progression/stores/training'
import { useToast } from '@/core/composables/useToast'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useMapStore } from '@/modules/map/stores/map'
import { appendBioAddendum } from '@/modules/dwellers/services/dwellerService'
import type { Dweller } from '@/modules/dwellers/models/dweller'
import { exclusionReason } from '@/modules/dwellers/models/eligibility'
import type {
  PendingExplorer,
  WastelandPrefill,
} from '@/modules/exploration/composables/useSendToWasteland'

export interface UseChatActionsOptions {
  dwellerId: string
  dwellerName: string
  messages: Ref<ChatMessageDisplay[]>
  vaultId?: string | null
  /** Shared send-wasteland flow; the modal it renders confirms the departure. */
  sendWasteland?: {
    open: (
      dweller: PendingExplorer,
      knownDweller?: Pick<Dweller, 'age_group'>,
      prefill?: WastelandPrefill
    ) => void
  }
}

export function useChatActions(options: UseChatActionsOptions) {
  const authStore = useAuthStore()
  const { filter: dwellerStore, management: dwellerManagementStore } = useDwellerStore()
  const vaultStore = useVaultStore()
  const roomStore = useRoomStore()
  const explorationStore = useExplorationStore()
  const dwellerMedicalStore = useDwellerMedicalStore()
  const trainingStore = useTrainingStore()
  const mapStore = useMapStore()
  const toast = useToast()

  const isPerformingAction = ref(false)
  const showStatSelector = ref(false)
  const pendingTrainingAction = ref<{ stat: string; reason: string } | null>(null)

  const handleAssignToRoom = async (roomId: string, roomName: string): Promise<boolean> => {
    if (!authStore.token) return false

    isPerformingAction.value = true
    try {
      await dwellerManagementStore.assignDwellerToRoom(options.dwellerId, roomId)
      toast.success(`${options.dwellerName} assigned to ${roomName}`)
      return true
    } catch (error) {
      notifyErrorOnce(error, 'Failed to assign dweller to room')
      return false
    } finally {
      isPerformingAction.value = false
    }
  }

  const handleStartTraining = async (stat: string): Promise<boolean> => {
    if (!authStore.token) return false

    isPerformingAction.value = true
    try {
      const dweller = getVaultRoster().find((d) => d.id === options.dwellerId)
      if (!dweller) {
        toast.error('Dweller not found')
        return false
      }

      const vaultId = options.vaultId ?? vaultStore.activeVaultId
      if (!vaultId) {
        toast.error('Unable to access vault data')
        return false
      }

      if (roomStore.rooms.length === 0) {
        await roomStore.fetchRooms(vaultId)
      }

      let trainingRoomId = dweller.room_id
      const currentRoom = roomStore.rooms.find((r) => r.id === dweller.room_id)

      if (!currentRoom || currentRoom.category !== 'training') {
        const trainingRooms = roomStore.rooms.filter((r) => r.category === 'training')

        if (trainingRooms.length === 0) {
          toast.error('No training rooms available')
          return false
        }

        const matchingStatRooms = trainingRooms.filter(
          (r) => r.ability?.toLowerCase() === stat.toLowerCase()
        )
        const hasCapacity = (room: (typeof trainingRooms)[number], occupancy: number) => {
          const roomSize = room.size ?? room.size_min ?? 3
          const capacity = Math.ceil(roomSize / 3) * 2
          return occupancy < capacity
        }
        let availableTrainingRoom = matchingStatRooms.find((r) => {
          const occupancy = getVaultRoster().filter((d) => d.room_id === r.id).length
          return hasCapacity(r, occupancy)
        })
        if (!availableTrainingRoom) {
          availableTrainingRoom = trainingRooms.find((r) => {
            const occupancy = getVaultRoster().filter((d) => d.room_id === r.id).length
            return hasCapacity(r, occupancy)
          })
        }

        if (!availableTrainingRoom) {
          toast.error('No available training rooms (all at capacity)')
          return false
        }

        // The move itself starts the session on the server.
        await dwellerManagementStore.assignDwellerToRoom(
          options.dwellerId,
          availableTrainingRoom.id
        )
        void trainingStore.fetchVaultTrainings(vaultId)
        toast.success(
          `${options.dwellerName} started ${availableTrainingRoom.ability ?? stat} training`
        )
        return true
      }

      if (!trainingRoomId) {
        toast.error('Unable to determine a training room')
        return false
      }

      // Through the store: it owns the post-mutation refreshes the room view needs.
      const training = await trainingStore.startTraining(options.dwellerId, trainingRoomId)
      if (!training) return false
      toast.success(`${options.dwellerName} started ${stat} training`)
      return true
    } catch (error) {
      notifyErrorOnce(error, 'Failed to start training')
      return false
    } finally {
      isPerformingAction.value = false
      showStatSelector.value = false
      pendingTrainingAction.value = null
    }
  }

  const handleStartExploration = (action: StartExplorationAction): Promise<boolean> => {
    if (!authStore.token) return Promise.resolve(false)

    const vaultId = options.vaultId ?? vaultStore.activeVaultId
    if (!vaultId) {
      toast.error('No vault selected')
      return Promise.resolve(false)
    }
    if (!options.sendWasteland) return Promise.resolve(false)

    const dweller = getVaultRoster().find((d) => d.id === options.dwellerId)
    if (!dweller) {
      toast.error('Dweller not found')
      return Promise.resolve(false)
    }
    if (exclusionReason(dweller, 'chat-command')) {
      toast.error(`${options.dwellerName} is too young for the wasteland`)
      return Promise.resolve(false)
    }

    // Route through the shared send flow: the modal opens prefilled with the
    // suggestion's plan and the server still supplies the heading (or the
    // user picks one on the compass dial). Opening only presents the modal —
    // success is unknown until the departure is confirmed — so this reports
    // false and the chat keeps the suggestion card until the send succeeds.
    options.sendWasteland.open(
      {
        dwellerId: options.dwellerId,
        firstName: dweller.first_name,
        lastName: dweller.last_name ?? undefined,
      },
      dweller,
      {
        duration: action.duration_hours,
        stimpaks: action.stimpaks,
        radaways: action.radaways,
      }
    )
    return Promise.resolve(false)
  }

  const handleRecallExploration = async (action: RecallExplorationAction): Promise<boolean> => {
    if (!authStore.token) return false

    isPerformingAction.value = true
    try {
      const progress = await explorationStore.fetchExplorationProgress(action.exploration_id)

      if (
        progress &&
        typeof progress.progress_percentage === 'number' &&
        progress.progress_percentage >= 100
      ) {
        const result = await explorationStore.completeExploration(action.exploration_id)
        if (result === null) return false
        if (!result?.rewards_summary)
          toast.success(`${options.dwellerName}'s exploration completed!`)
      } else {
        if ((await explorationStore.recallDweller(action.exploration_id)) === null) return false
      }

      await dwellerStore.fetchDwellerDetails(options.dwellerId, true)
      return true
    } catch (error) {
      notifyErrorOnce(error, 'Failed to recall dweller from wasteland')
      return false
    } finally {
      isPerformingAction.value = false
    }
  }

  const handleMedicalRequest = async (supply: 'stimpack' | 'radaway'): Promise<boolean> => {
    if (!authStore.token) return false

    isPerformingAction.value = true
    try {
      const dweller = dwellerStore.detailedDwellers[options.dwellerId]
      const carried = supply === 'stimpack' ? dweller?.stimpack || 0 : dweller?.radaway || 0
      const vaultId = options.vaultId ?? vaultStore.activeVaultId

      if (!carried) {
        if (!vaultId) {
          toast.error('Unable to access vault medical supplies')
          return false
        }
        const transfer = await dwellerMedicalStore.issueMedicalSupply(
          vaultId,
          options.dwellerId,
          supply
        )
        if (!transfer) return false
      }

      const result =
        supply === 'stimpack'
          ? await dwellerMedicalStore.useStimpack(options.dwellerId)
          : await dwellerMedicalStore.useRadaway(options.dwellerId)
      return result !== null
    } catch (error) {
      notifyErrorOnce(error, `Failed to use ${supply === 'stimpack' ? 'Stimpak' : 'RadAway'}`)
      return false
    } finally {
      isPerformingAction.value = false
    }
  }

  const handleBioAddendum = async (bioText: string): Promise<boolean> => {
    if (!authStore.token) return false

    const session = authStore.sessionGeneration
    isPerformingAction.value = true
    try {
      const updated = await appendBioAddendum(options.dwellerId, bioText)
      if (session !== authStore.sessionGeneration) return false
      // Cache the returned dweller so the biography panel shows the new entry immediately.
      dwellerStore.detailedDwellers[options.dwellerId] = updated
      toast.success(`Recorded in ${options.dwellerName}'s biography`)
      return true
    } catch (error) {
      if (session !== authStore.sessionGeneration) return false
      notifyErrorOnce(error, 'Failed to update biography')
      return false
    } finally {
      isPerformingAction.value = false
    }
  }

  const handleActionConfirm = async (action: ActionSuggestion, messageIndex: number) => {
    if (!action) return

    let success = false

    if (action.action_type === 'assign_to_room') {
      success = await handleAssignToRoom(action.room_id, action.room_name)
    } else if (action.action_type === 'start_training') {
      pendingTrainingAction.value = { stat: action.stat, reason: action.reason }
      success = await handleStartTraining(action.stat)
    } else if (action.action_type === 'start_exploration') {
      success = await handleStartExploration(action)
    } else if (action.action_type === 'recall_exploration') {
      success = await handleRecallExploration(action)
    } else if (action.action_type === 'request_stimpak') {
      success = await handleMedicalRequest('stimpack')
    } else if (action.action_type === 'request_radaway') {
      success = await handleMedicalRequest('radaway')
    } else if (action.action_type === 'bio_addendum') {
      success = await handleBioAddendum(action.bio_text)
    }

    if (success && options.messages.value[messageIndex]) {
      options.messages.value[messageIndex].actionSuggestion = null
    }
  }

  const refreshAfterChat = async () => {
    const vaultId = options.vaultId ?? vaultStore.activeVaultId
    if (!vaultId || !authStore.token) return
    await mapStore.refreshMap(vaultId)
  }

  return {
    isPerformingAction,
    showStatSelector,
    pendingTrainingAction,
    handleActionConfirm,
    refreshAfterChat,
  }
}
