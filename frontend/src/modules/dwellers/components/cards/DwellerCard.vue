<script setup lang="ts">
import { useResidentPortrait } from '../../composables/useResidentPortrait'
import { computed, ref } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { Button } from '@/core/components/ui/button'
import { Progress } from '@/core/components/ui/progress'
import HealthRadiationBar from '@/core/components/common/HealthRadiationBar.vue'
import XPProgressBar from '../stats/XPProgressBar.vue'
import HappinessModifierPopover from './HappinessModifierPopover.vue'
import DwellerCardActions from './DwellerCardActions.vue'
import type { components } from '@/core/types/api.generated'
import { getStaticImageUrl } from '@/core/utils/image'
import { applyLegendaryArtPreference } from '../../utils/legendaryPortraitArt'
import { useClassicLegendaryPortraits } from '../../composables/useClassicLegendaryPortraits'
import {
  canUseRadaway as isRadawayEligible,
  getEffectiveMaxHealth,
  getHappinessColor,
  getHappinessLevel,
  getHealthDisplay,
  getHealthPercentage,
  getRadiationPercentage,
} from '../../models/dweller'

type DwellerDetailRead = components['schemas']['DwellerReadFull']

interface Props {
  dweller: DwellerDetailRead
  imageUrl?: string | null
  loading?: boolean
  availableStimpaks?: number
  availableRadaways?: number
  healingSupply?: 'stimpack' | 'radaway' | null
}

const props = defineProps<Props>()

const emit = defineEmits<{
  (e: 'chat'): void
  (e: 'assign'): void
  (e: 'recall'): void
  (e: 'train'): void
  (e: 'heal-stimpack'): void
  (e: 'heal-radaway'): void
  (e: 'unassign'): void
  (e: 'send-wasteland'): void
}>()

const classicLegendaryPortraits = useClassicLegendaryPortraits()
const effectiveImageUrl = computed(() =>
  applyLegendaryArtPreference(props.imageUrl, classicLegendaryPortraits.value)
)

const image = ref<HTMLImageElement | null>(null)
const still = useResidentPortrait(
  image,
  () => props.dweller,
  () => effectiveImageUrl.value
)

const healthPercentage = computed(() => getHealthPercentage(props.dweller))

const radiationPercentage = computed(() =>
  getRadiationPercentage(props.dweller.radiation, props.dweller.max_health)
)

const happinessColor = computed(() => getHappinessColor(getHappinessLevel(props.dweller.happiness)))

const availableStimpaksCount = computed(() => props.availableStimpaks ?? 0)
const availableRadawaysCount = computed(() => props.availableRadaways ?? 0)
const carriedStimpacks = computed(() => props.dweller.stimpack || 0)
const carriedRadaways = computed(() => props.dweller.radaway || 0)

// Curated portraits (defaults and legendary art) share the framed 1.1 zoom.
// Non-humanoid companion art keeps its own framing instead.
const isCuratedPortrait = computed(() => {
  const source = effectiveImageUrl.value
  return (
    Boolean(source) &&
    (source!.startsWith('/static/dweller_images/') ||
      source!.startsWith('/static/dweller_thumbnails/') ||
      source!.startsWith('/static/legendary_dweller_images/'))
  )
})
const isNonHumanoidPortrait = computed(() =>
  Boolean(effectiveImageUrl.value?.endsWith('/FOS_Dw_Snip_Snip.png'))
)
const usesCuratedFrame = computed(() => isCuratedPortrait.value && !isNonHumanoidPortrait.value)

// Healing is refused server-side for the deceased (409). Revival UI owns the
// dead state, so the card never offers a medical action on a corpse.
const isDead = computed(() => props.dweller.is_dead === true)

// Supplies are shown only when this dweller has a reason to care: they carry
// the item, or they need it. A healthy dweller with empty pockets sees nothing.
const isInjured = computed(
  () =>
    props.dweller.health <
    (props.dweller.effective_max_health ??
      getEffectiveMaxHealth(props.dweller.radiation, props.dweller.max_health))
)
const isRadiated = computed(() => (props.dweller.radiation || 0) > 0)

const showStimpackSection = computed(
  () => !isDead.value && (carriedStimpacks.value > 0 || isInjured.value)
)
const showRadawaySection = computed(
  () =>
    !isDead.value &&
    isRadawayEligible(props.dweller) &&
    (carriedRadaways.value > 0 || isRadiated.value)
)
const showInventory = computed(() => showStimpackSection.value || showRadawaySection.value)
const isHealing = computed(
  () => props.healingSupply === 'stimpack' || props.healingSupply === 'radaway'
)

// One Heal button per row: enabled while a heal can actually run, using the
// carried stock or auto-issuing one from the vault first when empty-pocketed.
const canHealStimpack = computed(
  () =>
    !isDead.value &&
    isInjured.value &&
    (carriedStimpacks.value > 0 || availableStimpaksCount.value > 0)
)
const canHealRadaway = computed(
  () =>
    !isDead.value &&
    isRadawayEligible(props.dweller) &&
    isRadiated.value &&
    (carriedRadaways.value > 0 || availableRadawaysCount.value > 0)
)
</script>

<template>
  <div class="dweller-card">
    <div class="portrait-rail">
      <div class="portrait-container" :class="{ 'default-portrait-frame': usesCuratedFrame }">
        <template v-if="imageUrl">
          <img
            ref="image"
            :src="still ?? getStaticImageUrl(effectiveImageUrl) ?? ''"
            alt="Dweller Portrait"
            :class="[
              'portrait-image',
              { 'grayscale brightness-50 contrast-125': dweller.is_dead },
              { 'default-portrait-zoom': usesCuratedFrame },
              { 'portrait-image--contain': isNonHumanoidPortrait },
            ]"
          />
          <span
            v-if="dweller.is_dead"
            class="dead-portrait-marker absolute right-3 top-3 rounded-full border border-danger/70 bg-black/75 p-2 text-danger shadow-[0_0_12px_rgba(248,113,113,0.6)]"
            role="img"
            aria-label="Deceased"
          >
            <Icon icon="mdi:skull" class="h-6 w-6" :ariaHidden="true" />
          </span>
        </template>
        <template v-else>
          <div class="portrait-placeholder">
            <Icon
              icon="mdi:account-circle"
              class="placeholder-icon text-theme-primary opacity-30"
            />
            <span class="placeholder-hint">No portrait</span>
          </div>
        </template>
      </div>

      <div class="stats-container">
        <div class="stat-row">
          <span class="stat-label">Health</span>
          <span class="stat-value">{{
            getHealthDisplay(dweller.health, dweller.max_health, dweller.radiation)
          }}</span>
        </div>
        <HealthRadiationBar
          :value="healthPercentage"
          :radiation="radiationPercentage"
          :height="10"
          glow
        />

        <div class="stat-row happiness-row">
          <span class="stat-label">Happiness</span>
          <div class="happiness-value-container">
            <span class="stat-value" :style="{ color: happinessColor }"
              >{{ dweller.happiness }}%</span
            >
            <HappinessModifierPopover :dweller-id="dweller.id" />
          </div>
        </div>
        <Progress class="h-2.5" :fill="happinessColor" :model-value="dweller.happiness" />

        <XPProgressBar :level="dweller.level" :current-x-p="dweller.experience" />

        <div v-if="showInventory" class="supplies">
          <div v-if="showStimpackSection" class="supply-row supply-stimpack">
            <Icon icon="mdi:medical-bag" class="supply-icon" :ariaHidden="true" />
            <span class="supply-name">Stimpack</span>
            <span class="supply-count" :title="`Carrying ${carriedStimpacks} of 15`">
              {{ carriedStimpacks }}
            </span>
            <div class="supply-actions">
              <Button
                variant="outline"
                size="xs"
                aria-label="Use Stimpack"
                :title="`Heal with one Stimpak; ${availableStimpaksCount} in vault storage`"
                :disabled="isHealing || !canHealStimpack"
                @click="emit('heal-stimpack')"
              >
                <Icon
                  v-if="healingSupply === 'stimpack'"
                  icon="mdi:loading"
                  class="mr-1 animate-spin"
                />
                Use · vault {{ availableStimpaksCount }}
              </Button>
            </div>
          </div>

          <div v-if="showRadawaySection" class="supply-row supply-radaway">
            <Icon icon="mdi:radiation" class="supply-icon" :ariaHidden="true" />
            <span class="supply-name">RadAway</span>
            <span class="supply-count" :title="`Carrying ${carriedRadaways} of 15`">
              {{ carriedRadaways }}
            </span>
            <div class="supply-actions">
              <Button
                variant="outline"
                size="xs"
                aria-label="Use RadAway"
                :title="`Heal with one RadAway; ${availableRadawaysCount} in vault storage`"
                :disabled="isHealing || !canHealRadaway"
                @click="emit('heal-radaway')"
              >
                <Icon
                  v-if="healingSupply === 'radaway'"
                  icon="mdi:loading"
                  class="mr-1 animate-spin"
                />
                Use · vault {{ availableRadawaysCount }}
              </Button>
            </div>
          </div>
        </div>

        <div v-if="dweller.radiation && dweller.radiation > 0" class="stat-row">
          <span class="stat-label">Radiation</span>
          <span class="stat-value text-warning">{{ dweller.radiation }}</span>
        </div>
      </div>
    </div>

    <DwellerCardActions
      :dweller="dweller"
      :loading="loading"
      @chat="emit('chat')"
      @assign="emit('assign')"
      @recall="emit('recall')"
      @train="emit('train')"
      @unassign="emit('unassign')"
      @send-wasteland="emit('send-wasteland')"
    />
  </div>
</template>

<style scoped>
.dweller-card {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
  padding: 1.25rem;
  background: rgba(0, 0, 0, 0.3);
  border: 2px solid var(--color-theme-glow);
  border-radius: 8px;
  box-shadow: 0 0 15px var(--color-theme-glow);
  /* The card is the query container, so the portrait/stats split responds to
     the card's own width rather than the viewport's. */
  container-type: inline-size;
}

/* Portrait and stats share one row while there is room for both. The square
   frame lets generated art fill the card; tall static art is anchored to the
   top so the face and upper body stay visible. */
.portrait-rail {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 1.25rem;
  align-items: start;
}

/* Too narrow for two columns: stack, keeping the portrait's frame. */
@container (max-width: 360px) {
  .portrait-rail {
    grid-template-columns: minmax(0, 1fr);
  }
}

.portrait-container {
  position: relative;
  width: 9rem;
  max-width: 100%;
  aspect-ratio: 1;
}

.portrait-container.default-portrait-frame {
  overflow: hidden;
  border-radius: 8px;
  border: 2px solid var(--color-theme-primary);
  box-shadow: 0 0 15px var(--color-theme-glow);
}

.stats-container {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.portrait-image {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: top center;
  border-radius: 8px;
  border: 2px solid var(--color-theme-primary);
  box-shadow: 0 0 15px var(--color-theme-glow);
}

.portrait-image.default-portrait-zoom {
  transform: scale(1.1);
  transform-origin: top center;
  border: none;
  box-shadow: none;
}

/* Non-humanoid companion art (for example Snip Snip) must stay whole instead of
   being cropped like a human head-and-shoulders portrait. */
.portrait-image--contain {
  object-fit: contain;
  object-position: center bottom;
}

/* The placeholder has no intrinsic size to borrow, so it takes a definite box
   matching the image allowance and scales its glyph to the container. */
.portrait-placeholder {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1rem;
  background: rgba(0, 0, 0, 0.5);
  border: 2px dashed var(--color-theme-glow);
  border-radius: 8px;
  color: inherit;
  cursor: pointer;
  transition:
    border-color var(--transition-base),
    box-shadow var(--transition-base);
}

.portrait-placeholder:hover:not(:disabled),
.portrait-placeholder:focus-visible {
  border-color: var(--color-theme-primary);
  box-shadow: 0 0 15px var(--color-theme-glow);
  outline: none;
}

.portrait-placeholder:disabled {
  cursor: wait;
}

.placeholder-hint {
  font-size: 0.75rem;
  color: var(--color-theme-primary);
  opacity: 0.5;
  text-align: center;
}

.placeholder-icon {
  width: 45%;
  height: auto;
  aspect-ratio: 1;
}

.stat-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.stat-label {
  font-weight: 600;
  font-size: 0.78rem;
  color: var(--color-theme-primary);
  text-shadow: 0 0 3px var(--color-theme-glow);
  opacity: 0.8;
}

.stat-value {
  font-weight: 700;
  font-size: 0.82rem;
  color: var(--color-theme-primary);
  text-shadow: 0 0 6px var(--color-theme-glow);
}

.happiness-row {
  position: relative;
}

.happiness-value-container {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

/* Supplies: one compact row per item, with an action only when that action is
   actually available. */
.supplies {
  display: flex;
  flex-direction: column;
  gap: 0.3rem;
  padding: 0.45rem 0.6rem;
  background: rgba(0, 0, 0, 0.2);
  border: 1px solid var(--color-theme-glow);
  border-radius: 6px;
  margin-top: 0.5rem;
}

.supply-row {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  min-width: 0;
}

.supply-icon {
  width: 1rem;
  height: 1rem;
  flex-shrink: 0;
  opacity: 0.8;
}

.supply-name {
  font-size: 0.7rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  opacity: 0.7;
}

.supply-count {
  font-weight: 700;
  font-size: 0.85rem;
  color: var(--color-theme-primary);
  text-shadow: 0 0 6px var(--color-theme-glow);
}

.supply-actions {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  margin-left: auto;
}
</style>
