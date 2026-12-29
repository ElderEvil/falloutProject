<script setup lang="ts">
import { ref, computed, onBeforeUnmount, onMounted, watch } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { useEquipmentStore } from '@/modules/combat/stores/equipment'
import { usePetsStore } from '@/modules/pets/stores/pets'
import { useAuthStore } from '@/modules/auth/stores/auth'
import EquippableItemCard from '@/core/components/common/EquippableItemCard.vue'
import TerminalModal from '@/core/components/common/TerminalModal.vue'
import { getAbilityConfig, isMature } from '../models/dweller'
import { rankOutfitsForAbility } from '../models/equipmentRanking'
import { getItemIcon } from '@/core/models/items'
import { useDwellerDetailContext } from './DwellerDetailContext'
import DwellerCollectibles from './DwellerCollectibles.vue'

const ctx = useDwellerDetailContext()

const equipmentStore = useEquipmentStore()
const petsStore = usePetsStore()
const authStore = useAuthStore()

const dweller = computed(() => ctx.dweller.value)
const vaultId = computed(() => ctx.vaultId.value)
const mature = computed(() => !!dweller.value && isMature(dweller.value))
const isAway = computed(() => ['exploring', 'questing'].includes(dweller.value?.status ?? ''))
const canUnequip = computed(() => !isAway.value)
const canEquip = computed(() => mature.value && canUnequip.value)

const showInventoryModal = ref(false)
const petActionPending = ref(false)
const inventoryMode = ref<'weapon' | 'outfit' | 'pet'>('weapon')
const inventoryLoading = ref(false)
const changingGear = ref(false)
const canOpenPicker = computed(
  () => canEquip.value && !inventoryLoading.value && !changingGear.value
)
let inventoryRequest = 0
let gearRequest = 0

const identity = [vaultId, () => dweller.value?.id, () => authStore.sessionGeneration]
watch(identity, () => {
  ++gearRequest
  changingGear.value = false
})
// Eligibility can close the picker but cannot cancel a submitted write.
watch([canEquip, ...identity], () => {
  ++inventoryRequest
  showInventoryModal.value = false
  inventoryLoading.value = false
})
onBeforeUnmount(() => {
  ++gearRequest
  ++inventoryRequest
})

// Get equipped items from the dweller object
const equippedWeapon = computed(() => dweller.value?.weapon ?? null)
const equippedOutfit = computed(() => dweller.value?.outfit ?? null)
const equippedPet = computed(() => dweller.value?.pet ?? null)

// Get available (unequipped) items
const availableWeapons = computed(() => equipmentStore.getAvailableWeapons())

// The room is a relation on the full dweller read; a missing room means no ability to sort by.
const roomAbility = computed(() => dweller.value?.room?.ability ?? null)
const abilityConfig = computed(() => getAbilityConfig(roomAbility.value))
const outfitOrderCaption = computed(() => {
  const config = abilityConfig.value
  if (!config) return ''
  const label = config.label.toUpperCase()
  const roomName = dweller.value?.room?.name
  return roomName
    ? `Sorted for ${label} — this dweller works the ${roomName}`
    : `Sorted for ${label} — outfits that boost this room's stat first`
})

const availableOutfits = computed(() =>
  rankOutfitsForAbility(
    equipmentStore
      .getAvailableOutfits()
      .filter((outfit) => !outfit.gender || outfit.gender === dweller.value?.gender),
    roomAbility.value
  )
)
const availablePets = computed(() => petsStore.getAvailablePets())

onMounted(async () => {
  // Item lists are vault-scoped server-side, so a missing vault id means "nothing to fetch".
  if (authStore.token && vaultId.value) {
    await petsStore.fetchPets(vaultId.value)
  }
})

async function changeGear(mode: 'weapon' | 'outfit', itemId?: string) {
  const id = dweller.value?.id
  if (!id || !authStore.token || changingGear.value || inventoryLoading.value) return
  if (itemId ? !canEquip.value : !canUnequip.value) return
  const gearId = itemId ?? dweller.value?.[mode]?.id
  if (!gearId) return
  const request = gearRequest
  changingGear.value = true
  try {
    const equip = mode === 'weapon' ? equipmentStore.equipWeapon : equipmentStore.equipOutfit
    const remove = mode === 'weapon' ? equipmentStore.unequipWeapon : equipmentStore.unequipOutfit
    const result = itemId ? await equip(id, itemId) : await remove(gearId, id)
    if (request !== gearRequest || result === null) return
    showInventoryModal.value = false
    ctx.actions.refresh()
  } finally {
    if (request === gearRequest) changingGear.value = false
  }
}

const handleUnequipPet = async () => {
  if (
    !canUnequip.value ||
    petActionPending.value ||
    !equippedPet.value ||
    !authStore.token ||
    !dweller.value?.id
  )
    return
  petActionPending.value = true
  try {
    await petsStore.unequipPet(equippedPet.value.id)
    ctx.actions.refresh()
  } finally {
    petActionPending.value = false
  }
}

const handleEquipPet = async (petId: string) => {
  if (!canEquip.value || petActionPending.value || !authStore.token || !dweller.value?.id) return
  petActionPending.value = true
  try {
    const pet = await petsStore.equipPet(dweller.value.id, petId)
    if (!pet) return
    showInventoryModal.value = false
    ctx.actions.refresh()
  } finally {
    petActionPending.value = false
  }
}

const openEquipmentInventory = async (mode: 'weapon' | 'outfit') => {
  const token = authStore.token
  const id = vaultId.value
  if (!canOpenPicker.value || !token || !id) return
  const request = ++inventoryRequest
  inventoryMode.value = mode
  inventoryLoading.value = true
  showInventoryModal.value = true
  try {
    if (mode === 'weapon') await equipmentStore.fetchWeapons(id)
    else await equipmentStore.fetchOutfits(id)
    if (request === inventoryRequest && equipmentStore.error) showInventoryModal.value = false
  } finally {
    if (request === inventoryRequest) inventoryLoading.value = false
  }
}

const openPetInventory = () => {
  inventoryMode.value = 'pet'
  showInventoryModal.value = true
}

const modalTitle = computed(() => {
  if (inventoryMode.value === 'weapon') return 'Select Weapon'
  if (inventoryMode.value === 'outfit') return 'Select Outfit'
  return 'Select Pet'
})
const modalIcon = computed(() => {
  if (inventoryMode.value === 'weapon') {
    return getItemIcon('weapon', equippedWeapon.value ?? {})
  }
  if (inventoryMode.value === 'outfit') {
    return getItemIcon('outfit', equippedOutfit.value ?? {})
  }
  return getItemIcon('pet', equippedPet.value ?? {})
})
</script>

<template>
  <div class="dweller-equipment">
    <p v-if="!mature" class="text-sm text-theme-accent mb-4" role="status">
      Equipment unlocks at adulthood.
    </p>
    <p
      v-else-if="isAway"
      id="equipment-away-notice"
      class="flex items-center gap-2 text-sm text-theme-accent mb-4"
      role="status"
    >
      <Icon icon="mdi:lock" class="shrink-0" />
      Return to the vault to change equipment.
    </p>
    <div class="equipment-grid" :aria-describedby="isAway ? 'equipment-away-notice' : undefined">
      <!-- Weapon Slot -->
      <div class="equipment-slot">
        <div class="slot-header">
          <Icon :icon="getItemIcon('weapon', equippedWeapon ?? {})" class="slot-icon" />
          <h4 class="slot-title">Weapon</h4>
          <Icon v-if="isAway" icon="mdi:lock" class="slot-lock" />
        </div>

        <EquippableItemCard
          v-if="equippedWeapon"
          root-class="equipment-card"
          :item="equippedWeapon"
          item-type="weapon"
          :equipped="true"
          :show-actions="canUnequip"
          :disabled="changingGear"
          @unequip="changeGear('weapon')"
        />

        <button
          v-else
          type="button"
          class="empty-slot"
          :disabled="!canOpenPicker"
          v-bind="{
            'data-onboarding': canOpenPicker ? 'dweller-weapon' : undefined,
          }"
          @click="openEquipmentInventory('weapon')"
        >
          <Icon :icon="isAway ? 'mdi:lock' : 'mdi:plus-circle'" class="empty-icon" />
          <p class="empty-text">
            {{
              isAway
                ? 'Locked while away'
                : inventoryLoading && inventoryMode === 'weapon'
                  ? 'Loading weapons…'
                  : 'Click to equip weapon'
            }}
          </p>
        </button>
      </div>

      <!-- Outfit Slot -->
      <div class="equipment-slot">
        <div class="slot-header">
          <Icon :icon="getItemIcon('outfit', equippedOutfit ?? {})" class="slot-icon" />
          <h4 class="slot-title">Outfit</h4>
          <Icon v-if="isAway" icon="mdi:lock" class="slot-lock" />
        </div>

        <EquippableItemCard
          v-if="equippedOutfit"
          root-class="equipment-card"
          :item="equippedOutfit"
          item-type="outfit"
          :equipped="true"
          :show-actions="canUnequip"
          :disabled="changingGear"
          @unequip="changeGear('outfit')"
        />

        <button
          v-else
          type="button"
          class="empty-slot"
          :disabled="!canOpenPicker"
          v-bind="{
            'data-onboarding': canOpenPicker ? 'dweller-outfit' : undefined,
          }"
          @click="openEquipmentInventory('outfit')"
        >
          <Icon :icon="isAway ? 'mdi:lock' : 'mdi:plus-circle'" class="empty-icon" />
          <p class="empty-text">
            {{
              isAway
                ? 'Locked while away'
                : inventoryLoading && inventoryMode === 'outfit'
                  ? 'Loading outfits…'
                  : 'Click to equip outfit'
            }}
          </p>
        </button>
      </div>

      <!-- Pet Slot -->
      <div class="equipment-slot">
        <div class="slot-header">
          <Icon :icon="getItemIcon('pet', equippedPet ?? {})" class="slot-icon" />
          <h4 class="slot-title">Pet</h4>
          <Icon v-if="isAway" icon="mdi:lock" class="slot-lock" />
        </div>

        <EquippableItemCard
          v-if="equippedPet"
          root-class="pet-card"
          :item="equippedPet"
          item-type="pet"
          :equipped="true"
          :show-actions="canUnequip"
          :disabled="petActionPending"
          @unequip="handleUnequipPet"
        />

        <button
          v-else
          type="button"
          class="empty-slot"
          :disabled="!canOpenPicker"
          @click="openPetInventory"
        >
          <Icon :icon="isAway ? 'mdi:lock' : 'mdi:plus-circle'" class="empty-icon" />
          <p class="empty-text">{{ isAway ? 'Locked while away' : 'Click to equip pet' }}</p>
        </button>
      </div>
    </div>

    <!-- Permanent finds live here rather than in a tab of their own: a bobblehead or magazine is
         equipment the dweller keeps for life, so it belongs beside the weapon, outfit and pet. -->
    <DwellerCollectibles class="mt-6 border-t border-theme-primary/15 pt-5" />

    <!-- Inventory Modal -->
    <TerminalModal
      :open="showInventoryModal && canEquip"
      @update:open="showInventoryModal = $event"
      size="xl"
      max-height="75"
      title-class="flex items-center gap-3 text-2xl font-bold text-theme-primary terminal-glow"
    >
      <template #title>
        <Icon :icon="modalIcon" />
        {{ modalTitle }}
      </template>

      <div class="flex-1 overflow-y-auto px-5 pt-5 pb-5">
        <p v-if="inventoryLoading" role="status" class="py-6 text-center">
          {{ inventoryMode === 'weapon' ? 'Loading weapons…' : 'Loading outfits…' }}
        </p>
        <div v-else class="items-list">
          <template v-if="inventoryMode === 'weapon'">
            <EquippableItemCard
              v-for="weapon in availableWeapons"
              :key="weapon.id"
              root-class="equipment-card"
              :item="weapon"
              item-type="weapon"
              :show-actions="canEquip"
              :disabled="changingGear"
              @equip="changeGear('weapon', weapon.id)"
            />
            <div v-if="availableWeapons.length === 0" class="empty-state">
              <Icon icon="mdi:package-variant" class="empty-state-icon" />
              <p>No weapons available</p>
            </div>
          </template>

          <template v-else-if="inventoryMode === 'outfit'">
            <p v-if="outfitOrderCaption" class="text-sm text-theme-accent">
              {{ outfitOrderCaption }}
            </p>
            <EquippableItemCard
              v-for="outfit in availableOutfits"
              :key="outfit.id"
              root-class="equipment-card"
              :item="outfit"
              item-type="outfit"
              :show-actions="canEquip"
              :disabled="changingGear"
              @equip="changeGear('outfit', outfit.id)"
            />
            <div v-if="availableOutfits.length === 0" class="empty-state">
              <Icon icon="mdi:package-variant" class="empty-state-icon" />
              <p>No outfits available</p>
            </div>
          </template>

          <template v-else>
            <EquippableItemCard
              v-for="pet in availablePets"
              :key="pet.id"
              root-class="pet-card"
              :item="pet"
              item-type="pet"
              :show-actions="canEquip"
              :disabled="petActionPending"
              @equip="handleEquipPet(pet.id)"
            />
            <div v-if="availablePets.length === 0" class="empty-state">
              <Icon icon="mdi:package-variant" class="empty-state-icon" />
              <p>No pets available</p>
            </div>
          </template>
        </div>
      </div>
    </TerminalModal>
  </div>
</template>

<style scoped>
.dweller-equipment {
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
}

.equipment-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
  gap: 1.5rem;
}

.equipment-slot {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.slot-header {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.slot-lock {
  margin-left: auto;
  color: var(--color-theme-accent, var(--color-theme-primary));
  opacity: 0.7;
  flex-shrink: 0;
}

.slot-icon {
  width: 1.5rem;
  height: 1.5rem;
  color: var(--color-theme-primary);
}

.slot-title {
  font-size: 1.125rem;
  font-weight: 600;
  color: var(--color-theme-primary);
  text-shadow: 0 0 4px var(--color-theme-glow);
}

.empty-slot {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.75rem;
  padding: 3rem 1.5rem;
  background: rgba(0, 0, 0, 0.3);
  border: 2px dashed var(--color-theme-glow);
  border-radius: 8px;
  cursor: pointer;
  transition: all 0.2s ease;
}

.empty-slot:hover:not(:disabled) {
  border-color: var(--color-theme-primary);
  opacity: 0.8;
  background: rgba(var(--color-theme-primary-rgb, 0, 255, 0), 0.1);
  transform: translateY(-2px);
}

.empty-slot:disabled {
  cursor: not-allowed;
  opacity: 0.7;
}

.empty-icon {
  width: 3rem;
  height: 3rem;
  color: var(--color-theme-primary);
  opacity: 0.5;
}

.empty-text {
  color: var(--color-theme-primary);
  opacity: 0.7;
  font-size: 0.875rem;
}

.items-list {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.75rem;
  padding: 2rem 1rem;
  color: var(--color-theme-primary);
  opacity: 0.5;
  border: 1px dashed var(--color-theme-glow);
  border-radius: 4px;
}

.empty-state-icon {
  width: 2.5rem;
  height: 2.5rem;
}
</style>
