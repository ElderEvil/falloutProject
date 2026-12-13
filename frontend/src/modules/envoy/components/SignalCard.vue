<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { Alert, AlertDescription, AlertTitle } from '@/core/components/ui/alert'
import { Badge } from '@/core/components/ui/badge'
import { Button } from '@/core/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/core/components/ui/card'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/core/components/ui/tooltip'
import TerminalMetric from '@/core/components/common/TerminalMetric.vue'
import { formatDateTime } from '@/core/utils/format'
import { canSendTape, canDeclareWar, proposedTreaty } from '../models/envoy'
import type { EnvoySignal, Raid, TreatyKind, VaultRelationStatus } from '../models/envoy'
import { STATUS_LABEL, TREATY_LABEL } from '../models/labels'
import StandingMeter from './StandingMeter.vue'

const props = withDefaults(
  defineProps<{
    signal: EnvoySignal
    activeRaid?: Raid | null
    awaiting?: boolean
    busy?: boolean
  }>(),
  { activeRaid: null, awaiting: false, busy: false }
)

const emit = defineEmits<{
  tape: []
  hail: []
  respond: [accept: boolean]
  propose: [kind: TreatyKind]
  declare: []
  raid: []
}>()

type Action = 'respond' | 'awaiting' | 'transmit' | 'treaty' | 'idle'

/** The one rung this status offers, or null when the ladder is done or unmet. */
const treatyKind = computed(() => proposedTreaty(props.signal.status))
const declareAvailable = computed(() => canDeclareWar(props.signal.status))
/** A raid is legal only inside a war, and only one can be in the field per attacker. */
const raidInProgress = computed(() => props.activeRaid?.status === 'TRAVELLING')
const raidAvailable = computed(() => props.signal.status === 'WAR' && !raidInProgress.value)

/** One primary action per card: answering wins over our own unanswered filing. */
const action = computed<Action>(() => {
  if (props.signal.incoming_hail) return 'respond'
  if (props.awaiting) return 'awaiting'
  if (props.signal.can_hail) return 'transmit'
  return treatyKind.value ? 'treaty' : 'idle'
})

const distance = computed(() =>
  props.signal.distance === null || props.signal.distance === undefined
    ? 'UNPLOTTED'
    : `${props.signal.distance.toFixed(1)} U`
)

// The server keeps returning a lapsed timestamp while it reopens can_hail; only a future one locks.
const lockedUntil = computed(() => {
  const locked = props.signal.locked_until ?? null
  return locked && new Date(locked) > new Date() ? locked : null
})

/** An incoming hail is answered in its own row, so the line state would only crowd it. */
const lineState = computed(() => {
  if (props.signal.incoming_hail) return null
  if (lockedUntil.value) return 'LINE LOCKED'
  return STATUS_LABEL[props.signal.status]
})

/** At WAR the server has already ramped the drain; name it so it reads as a war bill. */
const upkeepLabel = computed(() => {
  const upkeep = props.signal.upkeep_per_day ?? 0
  if (upkeep <= 0) return null
  return props.signal.status === 'WAR' ? `WAR DRAIN ${upkeep} CAPS/DAY` : `${upkeep} CAPS/DAY`
})

const warDaysLabel = computed(() =>
  props.signal.war_days === null || props.signal.war_days === undefined
    ? null
    : `DAY ${props.signal.war_days}`
)

/** Whole hours left, so a truce reads as a countdown rather than a bare date. */
const ceasefireLabel = computed(() => {
  const until = props.signal.ceasefire_until ?? null
  if (!until) return null
  const hours = Math.ceil((new Date(until).getTime() - Date.now()) / 3_600_000)
  if (hours <= 0) return null
  const days = Math.floor(hours / 24)
  const rest = hours % 24
  return days > 0 ? `TRUCE ${days}D${rest ? ` ${rest}H` : ''}` : `TRUCE ${hours}H`
})
</script>

<template>
  <Card class="gap-0 border-theme-primary/20 bg-surface-sunken py-0">
    <CardHeader class="flex flex-row items-start justify-between gap-3 px-4 pt-4 pb-2">
      <div class="min-w-0">
        <CardTitle class="text-lg font-bold tabular-nums text-theme-primary">
          VAULT {{ signal.number }}
        </CardTitle>
        <CardDescription class="mt-1 break-all text-sm text-theme-primary/80">
          OVERSEER
          <span class="font-bold text-theme-primary/80">{{ signal.owner_username }}</span>
        </CardDescription>
      </div>
      <Badge variant="outline" class="border-theme-primary/40 tracking-[0.12em] text-theme-primary">
        {{ signal.status }}
      </Badge>
    </CardHeader>

    <CardContent class="flex flex-col gap-3 px-4 pb-4">
      <div
        v-if="
          action !== 'idle' || (signal.status === 'UNMET' && !lockedUntil) || canSendTape(signal)
        "
        class="flex flex-wrap items-center gap-2"
      >
        <template v-if="action === 'respond'">
          <p class="w-full text-sm">Incoming hail · Accept to exchange holotapes.</p>
          <Button
            class="flex-1 min-h-11"
            size="sm"
            variant="secondary"
            :disabled="busy"
            @click="emit('respond', false)"
          >
            REFUSE
          </Button>
          <Button class="flex-1 min-h-11" size="sm" :disabled="busy" @click="emit('respond', true)">
            <Icon icon="mdi:check" :ariaHidden="true" />
            ACCEPT
          </Button>
        </template>

        <template v-else>
          <Button v-if="canSendTape(signal)" class="w-full min-h-11" @click="emit('tape')"
            >Send holotape</Button
          >
          <p v-if="action === 'idle' && signal.status === 'UNMET' && !lockedUntil" class="text-sm">
            Out of range. Enter their radio code above or send a dweller to explore near their
            vault.
          </p>
          <Button v-if="action === 'awaiting'" size="sm" variant="secondary" disabled>
            <Icon icon="mdi:timer-sand" :ariaHidden="true" />
            AWAITING REPLY
          </Button>

          <Button
            v-else-if="action === 'transmit'"
            class="w-full min-h-11"
            :disabled="busy"
            @click="emit('hail')"
          >
            <Icon icon="mdi:radio-tower" :ariaHidden="true" />
            TRANSMIT HAIL
          </Button>
        </template>
      </div>
      <div class="grid grid-cols-2 gap-2">
        <TerminalMetric icon="mdi:map-marker-distance" label="DISTANCE" :value="distance" compact />
        <TerminalMetric
          icon="mdi:account-voice"
          label="STANDING"
          :value="signal.standing"
          compact
        />
      </div>

      <StandingMeter :standing="signal.standing" compact />

      <div class="flex flex-wrap items-center gap-2">
        <span v-if="lineState" class="text-xs font-bold tracking-[0.12em] text-theme-primary/50">
          {{ lineState }}
        </span>
        <Badge
          v-if="upkeepLabel"
          variant="outline"
          class="border-theme-primary/40 tabular-nums text-theme-primary"
        >
          {{ upkeepLabel }}
        </Badge>
        <Badge v-if="warDaysLabel" variant="destructive" class="tabular-nums">
          {{ warDaysLabel }}
        </Badge>
        <Badge
          v-if="ceasefireLabel"
          variant="outline"
          class="border-theme-primary/40 tabular-nums text-theme-primary"
        >
          {{ ceasefireLabel }}
        </Badge>
        <TooltipProvider v-if="signal.trade_locked" :delay-duration="200">
          <Tooltip>
            <TooltipTrigger as-child>
              <span tabindex="0">
                <Badge variant="destructive" class="tracking-[0.12em]">MARKET CLOSED</Badge>
              </span>
            </TooltipTrigger>
            <TooltipContent>
              The pair has not reached the trade gate, so this vault cannot buy here.
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </div>

      <Alert v-if="signal.fatigue_reached">
        <Icon icon="mdi:clock-alert-outline" />
        <AlertTitle>THE WAR HAS OUTLIVED ITS PURPOSE</AlertTitle>
        <AlertDescription>
          {{ signal.war_days ?? 0 }} days in, and the drain climbs with every ramp day. Nobody on
          this band is winning. A ceasefire is the only filing here that stops the bill.
        </AlertDescription>
      </Alert>

      <Alert v-if="lockedUntil" variant="destructive">
        <Icon icon="mdi:lock-outline" />
        <AlertTitle>LINE LOCKED</AlertTitle>
        <AlertDescription>
          That vault refused the last filing. The band reopens
          {{ formatDateTime(lockedUntil) }}.
        </AlertDescription>
      </Alert>

      <div
        v-if="
          action !== 'respond' &&
          (action === 'treaty' || signal.status === 'WAR' || declareAvailable)
        "
        class="flex flex-wrap items-center justify-end gap-2"
      >
        <Button
          v-if="action === 'treaty' && treatyKind"
          variant="outline"
          size="sm"
          :disabled="busy"
          @click="emit('propose', treatyKind)"
        >
          <Icon icon="mdi:handshake-outline" :ariaHidden="true" />
          PROPOSE {{ TREATY_LABEL[treatyKind] }}
        </Button>

        <Button
          v-if="signal.status === 'WAR'"
          size="sm"
          variant="destructive"
          class="tracking-[0.12em]"
          :disabled="busy || !raidAvailable"
          @click="emit('raid')"
        >
          <Icon :icon="raidInProgress ? 'mdi:shield-alert' : 'mdi:sword'" :ariaHidden="true" />
          {{ raidInProgress ? 'RAID IN PROGRESS' : `RAID VAULT ${signal.number}` }}
        </Button>

        <Button
          v-if="declareAvailable"
          size="sm"
          variant="destructive"
          class="tracking-[0.12em]"
          :disabled="busy"
          @click="emit('declare')"
        >
          <Icon icon="mdi:sword-cross" :ariaHidden="true" />
          DECLARE WAR
        </Button>
      </div>
    </CardContent>
  </Card>
</template>
