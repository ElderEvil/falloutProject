<script setup lang="ts">
import { computed, onMounted, ref, useTemplateRef } from 'vue'
import { Button } from '@/core/components/ui/button'
import { Input } from '@/core/components/ui/input'
import { getErrorMessage } from '@/core/utils/errorHandler'
import DwellerPortrait from '@/modules/dwellers/components/DwellerPortrait.vue'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import { overseerApi } from '../../api/overseer'
import { complaintsHeard, type OrderOption, type OverseerCandidate } from '../../models/petition'

const props = defineProps<{
  vaultId: string
  orders: OrderOption[]
  /** Whoever holds the job now; they are not offered again. */
  incumbentId?: string
}>()
const emit = defineEmits<{ pick: [candidate: OverseerCandidate]; leaveEmpty: [] }>()

const { filter: dwellers } = useDwellerStore()
const candidates = ref<OverseerCandidate[] | null>(null)
const error = ref<string | null>(null)
const search = ref('')
const heading = useTemplateRef<HTMLElement>('heading')

async function load(): Promise<void> {
  error.value = null
  try {
    candidates.value = await overseerApi.candidates(props.vaultId)
  } catch (caught) {
    error.value = getErrorMessage(caught, 'Couldn’t load the list.')
  }
}
onMounted(() => {
  heading.value?.focus({ preventScroll: true })
  void load()
})

const others = computed(() =>
  (candidates.value ?? []).filter((entry) => entry.dweller_id !== props.incumbentId)
)
const shown = computed(() => {
  const query = search.value.trim().toLowerCase()
  return others.value.filter((entry) => entry.name.toLowerCase().includes(query))
})
const residentOf = (candidate: OverseerCandidate) =>
  dwellers.allDwellers.find((entry) => entry.id === candidate.dweller_id)
const extras = (candidate: OverseerCandidate) =>
  props.orders.filter((order) => candidate.order_keys.includes(order.key))
</script>

<template>
  <section class="overseer-picker flex flex-col gap-3" aria-labelledby="overseer-picker-title">
    <header class="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h3
          id="overseer-picker-title"
          ref="heading"
          tabindex="-1"
          class="text-xl font-bold text-theme-primary outline-none"
        >
          Choose an Overseer
        </h3>
        <p class="text-sm text-muted-foreground">
          They keep their job. Some people bring extra orders.
        </p>
      </div>
      <div class="flex items-center gap-3">
        <Button v-if="incumbentId" variant="link" size="sm" @click="emit('leaveEmpty')"
          >Leave the job empty</Button
        >
        <Input
          v-model="search"
          type="search"
          class="w-60"
          aria-label="Find a dweller"
          placeholder="Find a dweller…"
        />
      </div>
    </header>

    <div v-if="error" role="alert" class="flex items-center gap-3 text-sm text-danger">
      {{ error }}<Button variant="outline" size="sm" @click="load()">Try again</Button>
    </div>
    <p v-else-if="!shown.length" role="status" class="text-sm text-muted-foreground">
      {{
        !candidates
          ? 'Looking for adults in the vault…'
          : others.length
            ? 'No matching dwellers.'
            : 'No other adult can take the job.'
      }}
    </p>
    <ul class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <li v-for="candidate in shown" :key="candidate.dweller_id">
        <Button
          variant="outline"
          class="candidate h-full w-full flex-col items-stretch justify-start gap-2 whitespace-normal p-3 text-left"
          :aria-label="`Choose ${candidate.name}`"
          @click="emit('pick', candidate)"
        >
          <span class="flex items-center gap-3">
            <DwellerPortrait
              :resident="residentOf(candidate)"
              :thumbnail-url="residentOf(candidate)?.thumbnail_url"
              :alt="candidate.name"
              prefer-thumbnail
              image-class="size-14 shrink-0 rounded object-cover"
              fallback-class="size-14 shrink-0"
            />
            <span class="min-w-0">
              <span class="block truncate text-base font-bold">{{ candidate.name }}</span>
              <span class="block text-sm font-normal text-muted-foreground">{{
                candidate.race
              }}</span>
            </span>
          </span>
          <span class="text-sm font-normal">
            <span v-for="order in extras(candidate)" :key="order.key" class="block">
              <b>{{ order.label }}</b> · {{ order.effects[0]?.text }}
            </span>
            <span v-if="!candidate.order_keys.length" class="text-muted-foreground"
              >No extra orders</span
            >
          </span>
          <span class="mt-auto text-xs font-normal text-muted-foreground"
            >Can hear {{ complaintsHeard(candidate.capacity) }} at a time</span
          >
        </Button>
      </li>
    </ul>
  </section>
</template>
