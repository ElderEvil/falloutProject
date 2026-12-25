import { notifyErrorOnce } from '@/core/utils/errorHandler'
import { getErrorMessage } from '@/core/types/utils'
import { computed, ref, watch, type Ref } from 'vue'
import { useRoute } from 'vue-router'
import type { Room } from '../models/room'
import { isRadioRoom } from '../models/roomParts'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import { useToast } from '@/core/composables/useToast'
import { getRadioStats, recruitDweller, setRadioMode } from '@/modules/radio/api/radio'
import { describeRecruitOdds } from '@/modules/rooms/models/radioRecruitOdds'

interface RadioStats {
  hasRadio: boolean
  recruitmentRate: number
  ratePerHour: number
  estimatedHoursPerRecruit: number
  manualCostCaps: number
  radioMode: string
  radioHappinessRate: number
  raidRiskPerHour: number
  rareChance: number
  legendaryChance: number
  studioTier: number
}

export function useRadioRoom(
  room: Ref<Room | null>,
  modelValue: Ref<boolean>,
  assignedDwellers: Ref<DwellerShort[]>
) {
  const route = useRoute()
  const authStore = useAuthStore()
  const vaultStore = useVaultStore()
  const { filter: dwellerStore } = useDwellerStore()
  const toast = useToast()

  const isRecruiting = ref(false)
  /** Null until the server quotes a price; recent recruits change it. */
  const manualRecruitCost = ref<number | null>(null)
  const radioStats = ref<RadioStats | null>(null)

  const isRadio = computed(() => isRadioRoom(room.value))

  const localRadioMode = ref(vaultStore.activeVault?.radio_mode || 'recruitment')

  watch(
    () => vaultStore.activeVault?.radio_mode,
    (newMode) => {
      if (newMode) {
        localRadioMode.value = newMode
      }
    }
  )

  const vaultId = computed(() => route.params.id)

  let statsRequest = 0

  const loadRadioStats = async () => {
    const vaultIdValue = vaultId.value
    if (!vaultIdValue || typeof vaultIdValue !== 'string' || !isRadio.value) return

    const token = authStore.token
    if (!token || typeof token !== 'string') {
      toast.error('Sign in is required to load radio stats')
      return
    }

    const generation = authStore.sessionGeneration
    const request = ++statsRequest

    try {
      const data = await getRadioStats(vaultIdValue)
      // A newer request, vault switch or session change while this was in flight owns the state now.
      if (
        request !== statsRequest ||
        vaultId.value !== vaultIdValue ||
        authStore.sessionGeneration !== generation
      )
        return
      if (data.manual_cost_caps != null) {
        manualRecruitCost.value = data.manual_cost_caps
      }
      radioStats.value = {
        hasRadio: data.has_radio ?? false,
        recruitmentRate: data.recruitment_rate ?? 0,
        ratePerHour: data.rate_per_hour ?? 0,
        estimatedHoursPerRecruit: data.estimated_hours_per_recruit ?? 0,
        manualCostCaps: data.manual_cost_caps ?? 0,
        radioMode: data.radio_mode ?? 'recruitment',
        radioHappinessRate: data.radio_happiness_rate ?? 0,
        raidRiskPerHour: data.raid_risk_per_hour ?? 0,
        rareChance: data.rare_chance ?? 0,
        legendaryChance: data.legendary_chance ?? 0,
        studioTier: data.studio_tier ?? 0,
      }
    } catch (error) {
      notifyErrorOnce(error, 'Failed to load radio stats')
    }
  }

  watch(
    () => modelValue.value,
    (newValue) => {
      if (newValue && isRadio.value) {
        void loadRadioStats()
      }
    },
    { immediate: true }
  )

  const handleSwitchRadioMode = async (mode: 'recruitment' | 'happiness') => {
    const vaultIdValue = vaultId.value
    if (!vaultIdValue || typeof vaultIdValue !== 'string' || !isRadio.value) return

    const token = authStore.token
    if (!token || typeof token !== 'string') {
      toast.error('Sign in is required to change radio mode')
      return
    }

    localRadioMode.value = mode

    try {
      await setRadioMode(vaultIdValue, mode)
    } catch (error) {
      localRadioMode.value =
        (vaultStore.activeVault?.radio_mode as 'recruitment' | 'happiness') || 'recruitment'
      notifyErrorOnce(error, 'Failed to switch radio mode')
      return
    }

    // Refresh vault (non-throwing) — separate from mutation error handling
    try {
      await vaultStore.refreshVault(vaultIdValue)
    } catch {
      toast.warning('Radio mode changed, but vault details could not refresh')
    }

    // Raid risk and the beacon warning depend on the mode, so the cached stats are stale now.
    await loadRadioStats()

    toast.success(`Radio mode set to ${mode}`)
  }

  const handleRecruitDweller = async () => {
    const vaultIdValue = vaultId.value
    if (!vaultIdValue || typeof vaultIdValue !== 'string' || !isRadio.value) return

    const token = authStore.token
    if (!token || typeof token !== 'string') {
      toast.error('Sign in is required to recruit dwellers')
      return
    }

    if (localRadioMode.value !== 'recruitment') {
      toast.error('Radio must be in Recruitment mode')
      return
    }

    isRecruiting.value = true
    try {
      const response = await recruitDweller(vaultIdValue)

      toast.success(response.message || 'Dweller recruited successfully!')
      manualRecruitCost.value = null
      statsRequest += 1

      // Refresh calls (non-throwing) — inside try so isRecruiting stays true until done
      try {
        await vaultStore.refreshVault(vaultIdValue)
      } catch {
        toast.warning('Dweller recruited, but vault details could not refresh')
      }
      try {
        await dwellerStore.fetchDwellersByVault(vaultIdValue)
      } catch {
        toast.warning('Dweller recruited, but the dweller list could not refresh')
      }
      await loadRadioStats()
    } catch (error: unknown) {
      notifyErrorOnce(error, getErrorMessage(error, 'Failed to recruit dweller'))
    } finally {
      isRecruiting.value = false
    }
  }

  // Staffing decides the odds, so a crew change while the modal is open must refresh them.
  const staffedKey = computed(() => assignedDwellers.value.map((dweller) => dweller.id).join(','))
  watch(staffedKey, () => {
    if (modelValue.value && isRadio.value) {
      void loadRadioStats()
    }
  })

  // What the player can weigh before upgrading: the odds their staffed studio actually buys.
  const recruitOdds = computed(() =>
    describeRecruitOdds(
      radioStats.value?.studioTier ?? 0,
      radioStats.value?.rareChance ?? 0,
      radioStats.value?.legendaryChance ?? 0
    )
  )

  return {
    isRecruiting,
    isRadioRoom: isRadio,
    localRadioMode,
    manualRecruitCost,
    radioStats,
    recruitOdds,
    handleSwitchRadioMode,
    handleRecruitDweller,
  }
}
