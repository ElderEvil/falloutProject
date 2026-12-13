<script setup lang="ts">
import { computed, ref } from 'vue'
import { Input } from '@/core/components/ui/input'
import { Button } from '@/core/components/ui/button'
import TerminalEmptyState from '@/core/components/common/TerminalEmptyState.vue'
import TerminalLoadingState from '@/core/components/common/TerminalLoadingState.vue'
import RadioInvite from './RadioInvite.vue'
import type { RadioContact, EnvoySignal, Raid, TreatyKind } from '../models/envoy'
import SignalCard from './SignalCard.vue'

const props = withDefaults(
  defineProps<{
    initialNumber?: string
    signals: EnvoySignal[]
    raids: Raid[]
    vaultId: string
    awaiting: Set<string>
    loading?: boolean
    refreshing?: boolean
    busy?: boolean
  }>(),
  { loading: false, refreshing: false, busy: false }
)

const emit = defineEmits<{
  refresh: []
  tape: [signal: EnvoySignal]
  hail: [signal: RadioContact & { code?: string }]
  respond: [signal: EnvoySignal, accept: boolean]
  propose: [signal: EnvoySignal, kind: TreatyKind]
  declare: [signal: EnvoySignal]
  raid: [signal: EnvoySignal]
}>()

const search = ref(props.initialNumber ? 'Vault ' + props.initialNumber : '')
const matches = computed(() => {
  const query = search.value.trim().toLowerCase()
  if (!query) return props.signals
  const number = query.match(/^(?:vault\s*)?#?0*(\d+)$/)?.[1]
  return props.signals.filter(
    (s) => s.owner_username.toLowerCase().includes(query) || String(s.number) === number
  )
})

function outgoingRaid(): Raid | null {
  return (
    props.raids.find(
      (raid) => raid.attacker_vault_id === props.vaultId && raid.status === 'TRAVELLING'
    ) ?? null
  )
}
</script>

<template>
  <div class="flex flex-col gap-3">
    <RadioInvite
      :vault-id="vaultId"
      :signals="signals"
      @sharing="search = ''"
      @select="search = 'Vault ' + $event"
      @hail="
        (contact) => {
          search = ''
          emit('hail', contact)
        }
      "
    />
    <label v-if="signals.length || search"
      ><span class="sr-only">Find a player</span
      ><Input
        v-model="search"
        type="search"
        placeholder="Player name or vault number"
        class="min-h-11 text-base"
    /></label>
    <div class="flex items-center justify-between gap-2">
      <p class="text-xs font-bold tracking-[0.12em] text-theme-primary/60">
        {{ matches.length }} {{ matches.length === 1 ? 'SIGNAL' : 'SIGNALS' }}
      </p>
      <Button
        variant="ghost"
        size="sm"
        :disabled="refreshing || loading"
        @click="emit('refresh')"
        >{{ refreshing ? 'Checking…' : 'Check for hails' }}</Button
      >
    </div>

    <TerminalLoadingState v-if="loading" message="Sweeping the emergency band..." />

    <template v-else>
      <div
        v-if="initialNumber && search === 'Vault ' + initialNumber && !matches.length"
        role="status"
        class="space-y-2"
      >
        <p>Vault {{ initialNumber }} is outside your radio contacts.</p>
        <p class="text-sm">
          Spotting a vault on a trail can reveal it on the map first. Ask the player for their radio
          code and choose Enter code above, or explore a nearby site.
        </p>
        <Button variant="outline" @click="search = ''">Show all signals</Button>
      </div>
      <TerminalEmptyState
        v-else-if="!signals.length"
        icon="mdi:radio-tower"
        title="NO SIGNALS"
        description="Explore near another vault to pick up its signal. Once either player sends a hail, the other can accept it here."
      />

      <div v-else-if="!matches.length" class="space-y-2" role="status">
        <p>No matching signals</p>
        <p class="text-sm">
          Check the name or vault number. If you haven’t discovered each other, ask your friend for
          a radio code.
        </p>
        <Button variant="outline" @click="search = ''">Clear search</Button>
      </div>

      <ul v-else class="flex flex-col gap-3">
        <li v-for="signal in matches" :key="signal.vault_id">
          <SignalCard
            :signal="signal"
            :active-raid="outgoingRaid()"
            :awaiting="awaiting.has(signal.vault_id)"
            :busy="busy"
            @tape="emit('tape', signal)"
            @hail="emit('hail', signal)"
            @respond="(accept) => emit('respond', signal, accept)"
            @propose="(kind) => emit('propose', signal, kind)"
            @declare="emit('declare', signal)"
            @raid="emit('raid', signal)"
          />
        </li>
      </ul>
    </template>
  </div>
</template>
