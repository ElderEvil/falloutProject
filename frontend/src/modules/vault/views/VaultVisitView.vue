<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { Icon } from '@iconify/vue/offline'
import { Button } from '@/core/components/ui/button'
import { getRoomImageUrl } from '@/core/utils/image'
import { getErrorMessage } from '@/core/utils/errorHandler'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { roomStyle, roomStyleLabel } from '@/modules/rooms/models/room'
import { getRoomDetailScene, getRoomGridScene } from '@/modules/rooms/models/roomScenes'
import { useFallbackImage } from '@/modules/rooms/composables/useFallbackImage'
import { visitVault, type VaultVisit } from '../api/vault'

const route = useRoute()
const auth = useAuthStore()
const visit = ref<VaultVisit>()
const error = ref('')
const index = ref(0)
const plan = ref<SVGSVGElement>()
watch(
  index,
  () =>
    plan.value
      ?.querySelector('[aria-pressed="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' }),
  { flush: 'post' }
)
const rooms = computed(() => visit.value?.rooms ?? [])
const room = computed(() => rooms.value[index.value])
const width = computed(() => Math.max(10, ...rooms.value.map((r) => r.coordinate_x + r.size)))
const floors = computed(() => Math.max(0, ...rooms.value.map((r) => r.coordinate_y + 1)))
const { url: scene, onError } = useFallbackImage(() =>
  room.value
    ? [
        getRoomDetailScene(room.value),
        getRoomImageUrl(room.value.image_url),
        getRoomGridScene(room.value),
      ]
    : []
)

watch(
  [() => route.params.host, () => route.hash, () => auth.sessionGeneration],
  async ([host, hash], _, onCleanup) => {
    let current = true
    onCleanup(() => {
      current = false
    })
    visit.value = undefined
    error.value = ''
    index.value = 0
    if (!auth.isAuthenticated) return
    if (
      typeof host !== 'string' ||
      !/^[a-f0-9-]{36}$/i.test(host) ||
      !/^#[a-zA-Z0-9_-]{43}$/.test(hash)
    ) {
      error.value = 'This link is incomplete. Ask the overseer for a new invitation.'
      return
    }
    try {
      const snapshot = await visitVault(host, hash.slice(1))
      if (!current) return
      snapshot.rooms.sort(
        (a, b) => a.coordinate_y - b.coordinate_y || a.coordinate_x - b.coordinate_x
      )
      visit.value = snapshot
    } catch (e) {
      if (current)
        error.value = getErrorMessage(
          e,
          'Could not open this vault. Ask the overseer for a fresh link.'
        )
    }
  },
  { immediate: true }
)
</script>

<template>
  <div class="mx-auto max-w-5xl space-y-5 px-4 pt-8 pb-28 font-mono text-theme-primary">
    <header class="flex flex-wrap items-center justify-between gap-3">
      <div>
        <p class="text-xs font-bold uppercase tracking-widest text-theme-primary/70">
          Guest pass · Read only
        </p>
        <h1 class="text-3xl font-bold terminal-glow">
          {{ visit ? 'Vault ' + visit.number : 'Vault tour' }}
        </h1>
      </div>
      <Button as-child variant="outline" size="sm"
        ><RouterLink to="/">My vaults</RouterLink></Button
      >
    </header>
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-else-if="!visit" role="status">Opening vault door…</p>
    <p v-else-if="!room">This vault has no rooms to tour yet.</p>
    <template v-else>
      <section
        class="overflow-hidden rounded-lg border border-theme-primary/40 bg-surface-sunken"
        aria-label="Room preview"
      >
        <div class="flex h-48 items-center justify-center bg-black sm:h-72">
          <img
            v-if="scene"
            :src="scene"
            :alt="room.name"
            class="size-full object-contain"
            @error="onError"
          />
          <Icon v-else icon="mdi:home-city" class="size-20 opacity-50" />
        </div>
        <div class="flex items-center justify-between gap-2 border-t border-theme-primary/30 p-3">
          <Button
            variant="outline"
            size="icon"
            aria-label="Previous room"
            :disabled="index === 0"
            @click="index--"
            ><Icon icon="mdi:chevron-left"
          /></Button>
          <div class="text-center" aria-live="polite">
            <h2 class="text-lg font-bold">{{ room.name }}</h2>
            <p class="text-xs text-theme-primary/75">
              Floor {{ room.coordinate_y + 1 }} · Tier {{ room.tier
              }}<template v-if="room.room_style !== 'default'">
                · {{ roomStyleLabel(roomStyle(room)) }}</template
              >
            </p>
          </div>
          <Button
            variant="outline"
            size="icon"
            aria-label="Next room"
            :disabled="index === rooms.length - 1"
            @click="index++"
            ><Icon icon="mdi:chevron-right"
          /></Button>
        </div>
      </section>
      <section aria-label="Floor plan">
        <div class="mb-2 flex justify-between text-sm">
          <span>Choose a room</span><span>{{ index + 1 }} / {{ rooms.length }}</span>
        </div>
        <div
          class="max-h-96 overflow-auto rounded border border-theme-primary/25 bg-surface-sunken"
        >
          <svg
            ref="plan"
            class="min-w-full"
            :width="width * 32"
            :viewBox="`0 0 ${width * 36} ${floors * 68}`"
            role="group"
            aria-label="Vault layout"
          >
            <g
              v-for="(r, i) in rooms"
              :key="`${r.coordinate_x}-${r.coordinate_y}`"
              :transform="`translate(${r.coordinate_x * 36 + 2} ${r.coordinate_y * 68 + 2})`"
              role="button"
              tabindex="0"
              :aria-label="`${r.name}, floor ${r.coordinate_y + 1}, tier ${r.tier}`"
              :aria-pressed="i === index"
              class="cursor-pointer outline-none hover:brightness-125 focus-visible:stroke-current"
              @click="index = i"
              @keydown.enter="index = i"
              @keydown.space.prevent="index = i"
            >
              <rect
                :width="r.size * 36 - 4"
                height="64"
                rx="3"
                class="fill-black stroke-current"
                :stroke-width="i === index ? 3 : 1"
                :opacity="i === index ? 1 : 0.45"
              />
              <image
                v-if="getRoomGridScene(r)"
                :href="getRoomGridScene(r)!"
                x="2"
                y="2"
                :width="r.size * 36 - 8"
                :height="r.size === 1 ? 60 : 41"
                preserveAspectRatio="xMidYMid meet"
              />
              <text
                v-if="r.size > 1"
                :x="r.size * 18 - 2"
                y="56"
                text-anchor="middle"
                class="fill-current stroke-none text-[10px]"
              >
                {{ r.name.length > r.size * 5 ? r.name.slice(0, r.size * 5 - 1) + '…' : r.name }}
              </text>
            </g>
          </svg>
        </div>
      </section>
    </template>
  </div>
</template>
