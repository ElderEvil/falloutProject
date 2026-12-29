import { computed, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import type { Weapon, Outfit } from '../models/equipment'
import * as equipmentService from '../services/equipment'
import { handleStoreError } from '@/core/utils/errorHandler'
import { useToast } from '@/core/composables/useToast'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { useDwellerFilterStore } from '@/modules/dwellers/stores/dwellerFilter'

export const useEquipmentStore = defineStore('equipment', () => {
  const toast = useToast()
  const authStore = useAuthStore()

  // State
  const weapons = ref<Weapon[]>([])
  const outfits = ref<Outfit[]>([])
  const error = ref<string | null>(null)
  const isWeaponsLoading = ref(false)
  const isOutfitsLoading = ref(false)
  const isLoading = computed(() => isWeaponsLoading.value || isOutfitsLoading.value)
  let weaponsRequest = 0
  let outfitsRequest = 0
  let context = ''
  let contextVersion = 0

  function captureContext() {
    const version = contextVersion
    const session = authStore.sessionGeneration
    return () => version === contextVersion && session === authStore.sessionGeneration
  }

  async function refreshRosterAfterEquip(): Promise<void> {
    const vaultId = useVaultStore().activeVaultId
    if (vaultId) await useDwellerFilterStore().refreshDwellerProjections(vaultId)
  }

  function beginContext(vaultId: string): void {
    const next = `${authStore.sessionGeneration}:${vaultId}`
    if (next === context) return
    context = next
    ++contextVersion
    ++weaponsRequest
    ++outfitsRequest
    weapons.value = []
    outfits.value = []
    isWeaponsLoading.value = false
    isOutfitsLoading.value = false
  }

  watch(
    [() => authStore.sessionGeneration, () => useVaultStore().activeVaultId],
    () => beginContext(useVaultStore().activeVaultId ?? ''),
    { flush: 'sync' }
  )

  async function fetchWeapons(vaultId: string): Promise<void> {
    beginContext(vaultId)
    const request = ++weaponsRequest
    const session = authStore.sessionGeneration
    isWeaponsLoading.value = true
    error.value = null
    try {
      const result = await equipmentService.fetchWeapons(vaultId)
      if (request === weaponsRequest && session === authStore.sessionGeneration)
        weapons.value = result
    } catch (err) {
      if (request !== weaponsRequest || session !== authStore.sessionGeneration) return
      error.value = 'Failed to load weapons'
      handleStoreError(err, 'Failed to fetch weapons')
    } finally {
      if (request === weaponsRequest) isWeaponsLoading.value = false
    }
  }

  async function fetchOutfits(vaultId: string): Promise<void> {
    beginContext(vaultId)
    const request = ++outfitsRequest
    const session = authStore.sessionGeneration
    isOutfitsLoading.value = true
    error.value = null
    try {
      const result = await equipmentService.fetchOutfits(vaultId)
      if (request === outfitsRequest && session === authStore.sessionGeneration)
        outfits.value = result
    } catch (err) {
      if (request !== outfitsRequest || session !== authStore.sessionGeneration) return
      error.value = 'Failed to load outfits'
      handleStoreError(err, 'Failed to fetch outfits')
    } finally {
      if (request === outfitsRequest) isOutfitsLoading.value = false
    }
  }

  async function changeGear<T>(
    action: () => Promise<T>,
    apply: (result: T) => void,
    success: string,
    failure: string
  ): Promise<T | null> {
    const isCurrent = captureContext()
    try {
      const result = await action()
      if (!isCurrent()) return null
      apply(result)
      // The server has confirmed the slot. Reconcile both roster projections
      // independently of the detail refresh so they don't delay the picker.
      void refreshRosterAfterEquip()
      if (!isCurrent()) return null
      toast.success(success)
      return result
    } catch (err) {
      if (isCurrent()) handleStoreError(err, failure)
      return null
    }
  }

  function equipWeapon(dwellerId: string, itemId: string) {
    return changeGear(
      () => equipmentService.equipWeapon(dwellerId, itemId),
      (item) => {
        const index = weapons.value.findIndex((entry) => entry.id === itemId)
        if (index !== -1) weapons.value[index] = item
        useDwellerFilterStore().patchEquipment(dwellerId, { weapon: item })
      },
      'Weapon equipped successfully!',
      'Failed to equip weapon'
    )
  }

  function unequipWeapon(itemId: string, dwellerId?: string) {
    return changeGear(
      async () => {
        await equipmentService.unequipWeapon(itemId)
        return true
      },
      () => {
        const item = weapons.value.find((entry) => entry.id === itemId)
        const owner = dwellerId ?? item?.dweller_id
        if (item) item.dweller_id = null
        if (owner) useDwellerFilterStore().patchEquipment(owner, { weapon: null })
      },
      'Weapon unequipped successfully!',
      'Failed to unequip weapon'
    )
  }

  function equipOutfit(dwellerId: string, itemId: string) {
    return changeGear(
      () => equipmentService.equipOutfit(dwellerId, itemId),
      (item) => {
        const index = outfits.value.findIndex((entry) => entry.id === itemId)
        if (index !== -1) outfits.value[index] = item
        useDwellerFilterStore().patchEquipment(dwellerId, { outfit: item })
      },
      'Outfit equipped successfully!',
      'Failed to equip outfit'
    )
  }

  function unequipOutfit(itemId: string, dwellerId?: string) {
    return changeGear(
      async () => {
        await equipmentService.unequipOutfit(itemId)
        return true
      },
      () => {
        const item = outfits.value.find((entry) => entry.id === itemId)
        const owner = dwellerId ?? item?.dweller_id
        if (item) item.dweller_id = null
        if (owner) useDwellerFilterStore().patchEquipment(owner, { outfit: null })
      },
      'Outfit unequipped successfully!',
      'Failed to unequip outfit'
    )
  }

  // Getters
  function getEquippedWeapon(dwellerId: string): Weapon | null {
    return weapons.value.find((w) => w && w.dweller_id === dwellerId) || null
  }

  function getEquippedOutfit(dwellerId: string): Outfit | null {
    return outfits.value.find((o) => o && o.dweller_id === dwellerId) || null
  }

  function getAvailableWeapons(): Weapon[] {
    return weapons.value.filter((w) => w && !w.dweller_id)
  }

  function getAvailableOutfits(): Outfit[] {
    return outfits.value.filter((o) => o && !o.dweller_id)
  }

  return {
    // State
    weapons,
    outfits,
    isLoading,
    error,
    // Actions
    fetchWeapons,
    fetchOutfits,
    equipWeapon,
    unequipWeapon,
    equipOutfit,
    unequipOutfit,
    // Getters
    getEquippedWeapon,
    getEquippedOutfit,
    getAvailableWeapons,
    getAvailableOutfits,
  }
})
