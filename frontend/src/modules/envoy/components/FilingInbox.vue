<script setup lang="ts">
import { Icon } from '@iconify/vue/offline'
import TerminalEmptyState from '@/core/components/common/TerminalEmptyState.vue'
import TerminalLoadingState from '@/core/components/common/TerminalLoadingState.vue'
import { Badge } from '@/core/components/ui/badge'
import { Button } from '@/core/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/core/components/ui/card'
import { Skeleton } from '@/core/components/ui/skeleton'
import { formatDateTime } from '@/core/utils/format'
import { isTreatyKind } from '../models/envoy'
import type { DiplomaticFilingKind, EnvoyFiling } from '../models/envoy'

withDefaults(
  defineProps<{
    filings: EnvoyFiling[]
    vaultLabel: (vaultId: string) => string
    loading?: boolean
    refreshing?: boolean
    busy?: boolean
  }>(),
  { loading: false, refreshing: false, busy: false }
)

const emit = defineEmits<{ respond: [filing: EnvoyFiling, accept: boolean] }>()

interface FilingCopy {
  icon: string
  title: string
  blurb: string
  badge: string
}

/** Each rung reads differently: a hail opens a line, a treaty moves a paid ladder. */
const COPY: Record<string, FilingCopy> = {
  HAIL: {
    icon: 'mdi:radio-tower',
    title: 'HAIL',
    blurb:
      'Accepting opens the line and pays the first contact. Refusing locks the band for this pair.',
    badge: 'PENDING',
  },
  ACCORD: {
    icon: 'mdi:handshake-outline',
    title: 'TRADE PACT',
    blurb:
      'Accepting signs the pact: the trade gate opens and both vaults begin paying daily upkeep. Refusing costs 5 standing and locks the band.',
    badge: 'TREATY',
  },
  COMPACT: {
    icon: 'mdi:file-sign',
    title: 'ALLIANCE',
    blurb:
      'Accepting raises the pair to an alliance at the higher daily upkeep. Refusing leaves the trade pact standing, costs 5 standing and locks the band.',
    badge: 'TREATY',
  },
  CEASEFIRE: {
    icon: 'mdi:peace',
    title: 'TRUCE',
    blurb:
      'Accepting stops the war drain for the truce window, then lapses back to an open line. Refusing keeps the war running and locks the band.',
    badge: 'TREATY',
  },
}

const FALLBACK: FilingCopy = {
  icon: 'mdi:file-document-outline',
  title: 'FILING',
  blurb: 'Answering settles this filing; the log keeps the receipt either way.',
  badge: 'PENDING',
}

function copy(kind: DiplomaticFilingKind): FilingCopy {
  return COPY[kind] ?? FALLBACK
}
</script>

<template>
  <div class="flex flex-col gap-3">
    <TerminalLoadingState v-if="loading" message="Opening the filing tray..." />

    <template v-else>
      <Skeleton v-if="refreshing" class="h-24 w-full" />

      <TerminalEmptyState
        v-if="!filings.length"
        icon="mdi:inbox-outline"
        title="NO FILINGS WAITING"
        description="Nothing addressed to this vault is pending an answer. A hail or a treaty lands here the moment another overseer transmits."
      />

      <ul v-else class="flex flex-col gap-3">
        <li v-for="filing in filings" :key="filing.filing_id">
          <Card
            class="gap-0 bg-surface-sunken py-0"
            :class="
              isTreatyKind(filing.kind)
                ? 'border-theme-primary/50 ring-1 ring-theme-primary/20'
                : 'border-theme-primary/20'
            "
          >
            <CardHeader class="flex flex-row items-start justify-between gap-3 px-4 pt-4 pb-2">
              <div class="min-w-0">
                <CardTitle class="flex items-center gap-2 text-base font-bold text-theme-primary">
                  <Icon :icon="copy(filing.kind).icon" :ariaHidden="true" class="h-4 w-4" />
                  {{ copy(filing.kind).title }} FROM {{ vaultLabel(filing.from_vault_id) }}
                </CardTitle>
                <CardDescription class="mt-1 text-xs text-theme-primary/60">
                  Filed {{ filing.created_at ? formatDateTime(filing.created_at) : 'UNSTAMPED' }} ·
                  expires
                  {{ formatDateTime(filing.expires_at) }}
                </CardDescription>
              </div>
              <Badge
                variant="outline"
                class="border-theme-primary/40 tracking-[0.12em] text-theme-primary"
              >
                {{ copy(filing.kind).badge }}
              </Badge>
            </CardHeader>
            <CardContent class="flex items-center justify-between gap-3 px-4 pb-4">
              <p class="text-xs leading-5 text-theme-primary/60">{{ copy(filing.kind).blurb }}</p>
              <div class="flex shrink-0 items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  :disabled="busy"
                  @click="emit('respond', filing, false)"
                >
                  <Icon icon="mdi:close" :ariaHidden="true" />
                  REFUSE
                </Button>
                <Button size="sm" :disabled="busy" @click="emit('respond', filing, true)">
                  <Icon icon="mdi:check" :ariaHidden="true" />
                  ACCEPT
                </Button>
              </div>
            </CardContent>
          </Card>
        </li>
      </ul>
    </template>
  </div>
</template>
