<script setup lang="ts">
import { Badge } from '@/core/components/ui/badge'
import { formatDateTime } from '@/core/utils/format'
import type { DiplomaticFilingStatus, EnvoyFiling } from '../models/envoy'
import { FILING_LABEL } from '../models/labels'

defineProps<{
  filings: EnvoyFiling[]
  vaultLabel: (vaultId: string) => string
  counterpartyOf: (filing: EnvoyFiling) => string
}>()

const STAMP: Record<DiplomaticFilingStatus, string> = {
  PENDING: 'FILED',
  ACCEPTED: 'ACCEPTED',
  REFUSED: 'REFUSED',
  EXPIRED: 'EXPIRED',
  VOID: 'EXPIRED',
}
</script>

<template>
  <!-- History is reference, not a task: closed until the player asks for it. -->
  <details class="group rounded border border-theme-primary/20 bg-surface-sunken">
    <summary
      class="flex min-h-11 cursor-pointer items-center px-4 text-xs font-bold tracking-[0.12em] text-theme-primary/60 hover:text-theme-primary"
    >
      FILING HISTORY · {{ filings.length }}
    </summary>
    <ol class="border-t border-theme-primary/20">
      <li
        v-for="filing in filings"
        :key="filing.filing_id"
        class="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-theme-primary/10 px-4 py-2.5 last:border-b-0"
      >
        <Badge
          variant="outline"
          class="w-20 justify-center border-theme-primary/40 tracking-[0.12em] text-theme-primary"
        >
          {{ STAMP[filing.status] }}
        </Badge>
        <span class="text-xs font-bold tracking-[0.12em] text-theme-primary">
          {{ FILING_LABEL[filing.kind] }}
        </span>
        <span class="text-xs tracking-[0.08em] text-theme-primary/60">
          {{ filing.incoming ? 'FROM' : 'TO' }} {{ vaultLabel(counterpartyOf(filing)) }}
        </span>
        <span class="ml-auto text-xs tabular-nums text-theme-primary/50">
          {{ filing.created_at ? formatDateTime(filing.created_at) : '' }}
        </span>
      </li>
    </ol>
  </details>
</template>
