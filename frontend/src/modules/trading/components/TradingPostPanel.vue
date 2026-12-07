<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { Button } from '@/core/components/ui/button'
import DwellerListRow from '@/modules/dwellers/components/DwellerListRow.vue'
import DwellerCardSkeleton from '@/modules/dwellers/components/cards/DwellerCardSkeleton.vue'
import DwellerBioBadge from '@/modules/dwellers/components/DwellerBioBadge.vue'
import DwellerPlacesBadge from '@/modules/dwellers/components/DwellerPlacesBadge.vue'
import { useToast } from '@/core/composables/useToast'
import { notifyErrorOnce, getErrorMessage } from '@/core/utils/errorHandler'
import { tradingService } from '../services/tradingService'
import { invalidateVaultProjections } from '@/modules/vault/stores/vault'
import type { TradeOffer } from '../models/trading'

const props = defineProps<{ vaultId: string }>()

const toast = useToast()

const marketOffers = ref<TradeOffer[]>([])
const myListings = ref<TradeOffer[]>([])
const bottleCaps = ref(0)
const isLoading = ref(false)
const busyDwellerId = ref<string | null>(null)

async function refreshMarket() {
  isLoading.value = true
  try {
    const market = await tradingService.getMarket(props.vaultId)
    marketOffers.value = market.market_offers
    myListings.value = market.my_listings
    bottleCaps.value = market.bottle_caps
  } catch (error) {
    notifyErrorOnce(error, getErrorMessage(error, 'Failed to load the Trading Post'))
  } finally {
    isLoading.value = false
  }
}

/** The backend locks offers from a pair below the trade gate; the row names the reason. */
function lockedReason(offer: TradeOffer): string | null {
  return offer.trade_locked ? 'NO ACCORD' : null
}

async function sell(offer: TradeOffer) {
  busyDwellerId.value = offer.dweller.id
  const vaultId = props.vaultId
  try {
    const result = await tradingService.sellDweller(vaultId, offer.dweller.id)
    toast.success(`Sold for ${result.price} caps!`)
    await refreshMarket()
    // Caps rose and the vault lost a dweller.
    void invalidateVaultProjections(vaultId)
  } catch (error) {
    notifyErrorOnce(error, getErrorMessage(error, 'Failed to sell dweller'))
  } finally {
    busyDwellerId.value = null
  }
}

async function buy(offer: TradeOffer) {
  busyDwellerId.value = offer.dweller.id
  const vaultId = props.vaultId
  try {
    const result = await tradingService.buyDweller(vaultId, offer.dweller.id)
    toast.success(`${offer.dweller.first_name} joined the vault for ${result.price} caps!`)
    await refreshMarket()
    // Caps fell and the vault gained a dweller.
    void invalidateVaultProjections(vaultId)
  } catch (error) {
    notifyErrorOnce(error, getErrorMessage(error, 'Failed to buy dweller'))
  } finally {
    busyDwellerId.value = null
  }
}

onMounted(refreshMarket)

watch(
  () => props.vaultId,
  () => refreshMarket()
)
</script>

<template>
  <div class="trading-post">
    <div class="caps-bar">
      <Icon icon="mdi:coins" class="h-5 w-5" />
      <span>{{ bottleCaps }} caps</span>
    </div>

    <div v-if="isLoading" class="space-y-4">
      <DwellerCardSkeleton v-for="i in 3" :key="`skeleton-${i}`" />
    </div>

    <template v-else>
      <section class="offer-section">
        <h3 class="section-title">Your Listings</h3>
        <p v-if="myListings.length === 0" class="state-message">
          Soft-delete a dweller to list them here.
        </p>
        <ul v-else class="space-y-4">
          <DwellerListRow
            v-for="offer in myListings"
            :key="offer.dweller.id"
            :dweller="offer.dweller"
            :clickable="false"
          >
            <template #middle>
              <div class="h-10 w-px flex-shrink-0 bg-theme-primary/20"></div>
              <div class="flex items-center gap-1.5">
                <DwellerBioBadge :has-bio="offer.has_bio" />
                <DwellerPlacesBadge :count="offer.places_visited" />
              </div>
            </template>
            <template #actions>
              <span class="text-sm font-bold text-terminal-green">{{ offer.price }} caps</span>
              <Button
                variant="outline"
                size="xs"
                class="border-2 border-theme-primary bg-transparent"
                :disabled="busyDwellerId === offer.dweller.id"
                @click="sell(offer)"
              >
                <Icon
                  v-if="busyDwellerId === offer.dweller.id"
                  icon="mdi:loading"
                  class="animate-spin"
                />
                Sell
              </Button>
            </template>
          </DwellerListRow>
        </ul>
      </section>

      <section class="offer-section">
        <h3 class="section-title">Market</h3>
        <p v-if="marketOffers.length === 0" class="state-message">
          No dwellers on the market right now.
        </p>
        <ul v-else class="space-y-4">
          <DwellerListRow
            v-for="offer in marketOffers"
            :key="offer.dweller.id"
            :dweller="offer.dweller"
            :clickable="false"
          >
            <template #middle>
              <div class="h-10 w-px flex-shrink-0 bg-theme-primary/20"></div>
              <div class="flex items-center gap-1.5">
                <DwellerBioBadge :has-bio="offer.has_bio" />
                <DwellerPlacesBadge :count="offer.places_visited" />
              </div>
            </template>
            <template #actions>
              <span
                v-if="lockedReason(offer)"
                class="text-xs font-bold tracking-[0.12em] text-danger"
              >
                {{ lockedReason(offer) }}
              </span>
              <span class="text-sm font-bold text-terminal-green">{{ offer.price }} caps</span>
              <Button
                variant="default"
                size="xs"
                class="border-2 border-theme-primary hover:shadow-glow-md"
                :disabled="
                  offer.trade_locked ||
                  offer.price > bottleCaps ||
                  busyDwellerId === offer.dweller.id
                "
                @click="buy(offer)"
              >
                <Icon
                  v-if="busyDwellerId === offer.dweller.id"
                  icon="mdi:loading"
                  class="animate-spin"
                />
                Buy
              </Button>
            </template>
          </DwellerListRow>
        </ul>
      </section>
    </template>
  </div>
</template>

<style scoped>
.trading-post {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
}

.caps-bar {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  color: var(--color-theme-primary);
  font-weight: bold;
}

.offer-section {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.section-title {
  color: var(--color-theme-primary);
  font-size: 0.875rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.state-message {
  color: var(--color-theme-primary);
  opacity: 0.6;
  font-size: 0.875rem;
}
</style>
