<script setup lang="ts">
import { computed, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { Icon } from '@iconify/vue/offline'
import { Button } from '@/core/components/ui/button'
import DwellerFigure from '@/modules/dwellers/components/DwellerFigure.vue'
import { useDwellerFilterStore } from '@/modules/dwellers/stores/dwellerFilter'
import VaultActor from '@/modules/dwellers/components/VaultActor.vue'
import { raidXpTerms } from '../models/envoy'
import { raidRigModel } from '../models/raidActors'
import { useEnvoyStore } from '../stores/envoy'

const store = useEnvoyStore()
const { defence, defenceLoading, defenceError } = storeToRefs(store)

const roster = useDwellerFilterStore()
const guards = computed(() =>
  (defence.value?.guards ?? []).map((guard) => ({
    ...guard,
    resident:
      roster.allDwellers.find((d) => d.id === guard.dweller_id) ??
      roster.dwellers.find((d) => d.id === guard.dweller_id) ??
      roster.detailedDwellers[guard.dweller_id],
  }))
)

// A departure or return can change the guard roster. Reuse the relay's existing sweep.
watch(
  () =>
    store.raids
      .filter((raid) => raid.status === 'TRAVELLING')
      .map((raid) => raid.raid_id)
      .join(),
  () => void store.loadDefence(),
  { immediate: true }
)
</script>

<template>
  <section
    aria-labelledby="defence-title"
    class="mb-5 rounded-md border border-theme-primary/35 bg-theme-primary/5 p-4"
  >
    <div class="flex items-center justify-between gap-2">
      <h2 id="defence-title" class="text-sm font-bold tracking-wider">VAULT DEFENCE</h2>
      <Button size="sm" variant="outline" :disabled="defenceLoading" @click="store.loadDefence()">
        {{ defenceLoading ? 'Checking…' : 'Check again' }}
      </Button>
    </div>
    <div aria-live="polite" class="mt-2 text-sm">
      <p v-if="defenceError" class="text-warning">Defence unavailable. {{ defenceError }}</p>
      <p v-else-if="defenceLoading">Checking guard assignments…</p>
      <template v-else-if="defence?.guards.length">
        <div class="flex flex-wrap items-baseline justify-between gap-x-3">
          <span
            >{{ defence.room_name }} · {{ defence.guards.length }}
            {{ defence.guards.length === 1 ? 'guard' : 'guards' }}</span
          >
          <strong class="tabular-nums">{{ defence.total_power }} total power</strong>
        </div>
        <ul class="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          <li
            v-for="guard in guards"
            :key="guard.dweller_id"
            class="flex items-center justify-between gap-3 border-l-2 border-theme-primary/50 bg-theme-primary/5 px-3 py-2"
          >
            <div class="flex min-w-0 items-center gap-2">
              <div
                v-bind="{ 'data-guard-actor': guard.dweller_id }"
                class="relative size-12 shrink-0"
              >
                <DwellerFigure
                  v-if="guard.resident"
                  :resident="guard.resident"
                  clip="idle"
                  class="size-full"
                  :label="guard.name"
                  :alt="guard.name"
                  image-class="size-full object-contain"
                />
                <VaultActor
                  v-else
                  :model="raidRigModel({ id: guard.dweller_id, name: guard.name })"
                  clip="idle"
                  facing="right"
                  :label="guard.name"
                  variant="fill"
                >
                  <div class="flex size-full items-center justify-center" aria-hidden="true">
                    <Icon icon="lucide:user-round" class="size-8 text-theme-primary/50" />
                  </div>
                </VaultActor>
              </div>
              <span class="break-all">{{ guard.name }}</span>
            </div>
            <span class="shrink-0 font-bold tabular-nums">{{ guard.power }} power</span>
          </li>
        </ul>
      </template>
      <p v-else-if="defence" class="text-warning">
        No guards available. Assign an adult dweller to the Vault Door.
      </p>
    </div>
    <p v-if="defence?.guards.length && store.config?.raid_base_xp" class="mt-3 text-sm">
      {{ raidXpTerms(store.config.raid_base_xp, store.config.raid_win_xp) }}
    </p>
    <p class="mt-3 text-xs text-theme-primary/75">
      Door guards defend first. If the door is empty, the first staffed room takes over. Guards and
      their power are fixed at launch. Damage applies to current HP, so healing guards before the
      raid arrives can save them.
    </p>
  </section>
</template>
