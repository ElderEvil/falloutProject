import { computed, type Ref } from 'vue'
import type { Room } from '../models/room'
import { producesResources } from '../models/roomParts'
import type { DwellerShort, SpecialKey } from '@/modules/dwellers/models/dweller'
import { getAbilityConfig } from '@/modules/dwellers/models/dweller'
import { getRoomDetailScene, gridSceneForSource } from '../models/roomScenes'
import { getRoomImageUrl } from '@/core/utils/image'
import { useGameBalance } from '@/core/composables/useGameBalance'
import { happinessOutputEfficiency } from '../utils/happinessOutput'

export function useRoomProduction(
  room: Ref<Room | null>,
  assignedDwellers: Ref<DwellerShort[]>,
  dwellerCapacity: Ref<number>
) {
  const resourceIcon = computed(() => {
    return getAbilityConfig(room.value?.ability)?.icon ?? 'mdi:home'
  })

  const resourceName = computed(() => {
    return getAbilityConfig(room.value?.ability)?.resourceName ?? 'Resources'
  })

  const roomGridImageUrl = computed(() => {
    const current = room.value
    return gridSceneForSource(current?.image_url) ?? getRoomImageUrl(current?.image_url)
  })
  const roomImageUrl = computed(() => getRoomDetailScene(room.value) ?? roomGridImageUrl.value)

  // Live backend value from /balance; null until loaded, so no production
  // numbers render rather than stale ones.
  const { baseProductionRate, happinessOutputPerPoint, juniorWorkerOutput } = useGameBalance()

  const productionInfo = computed(() => {
    if (!room.value || !producesResources(room.value)) {
      return null
    }
    if (baseProductionRate.value === null) {
      return null
    }

    const r = room.value
    const workers = assignedDwellers.value.filter((dweller) => !dweller.apprentice_stat)

    const abilityKey = r.ability!.toLowerCase() as SpecialKey
    // Contentment scales the worker's own contribution, so each dweller is priced
    // separately: one miserable worker must not drag the room's quote down twice.
    // An apprentice helps at the junior rate, as the server counts them.
    const abilitySum = assignedDwellers.value.reduce((sum, dweller) => {
      const value = dweller[abilityKey]
      if (typeof value !== 'number') return sum
      return (
        sum +
        value *
          happinessOutputEfficiency(dweller.happiness, happinessOutputPerPoint.value) *
          (dweller.apprentice_stat ? juniorWorkerOutput.value : 1)
      )
    }, 0)

    const TIER_MULTIPLIER: Record<number, number> = { 1: 1.0, 2: 1.5, 3: 2.0 }
    const tierMult = TIER_MULTIPLIER[r.tier] || 1.0
    const productionPerSecond = (r.output || 0) * abilitySum * baseProductionRate.value * tierMult
    const productionPerMinute = productionPerSecond * 60

    const resourceType = getAbilityConfig(r.ability)?.resourceName ?? 'Resources'

    const capacity = dwellerCapacity.value || 1
    const efficiency = Math.round((workers.length / capacity) * 100)

    return {
      resourceType,
      abilitySum,
      productionPerMinute: productionPerMinute.toFixed(2),
      productionPerSecond: productionPerSecond.toFixed(2),
      efficiency,
      isFullyStaffed: workers.length >= capacity,
    }
  })

  return {
    resourceIcon,
    resourceName,
    roomImageUrl,
    roomGridImageUrl,
    productionInfo,
  }
}
