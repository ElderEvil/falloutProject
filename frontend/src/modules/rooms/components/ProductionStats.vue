<script setup lang="ts">
import { Icon } from '@iconify/vue/offline'
import { Progress } from '@/core/components/ui/progress'
import { formatStatPoints } from '@/core/utils/format'

interface ProductionInfo {
  resourceType: string
  abilitySum: number
  productionPerMinute: string
  productionPerSecond: string
  efficiency: number
  isFullyStaffed: boolean
}

interface RadioStats {
  hasRadio: boolean
  recruitmentRate: number
  ratePerHour: number
  estimatedHoursPerRecruit: number
  manualCostCaps: number
  radioMode: string
  radioHappinessRate: number
}

interface Props {
  ability?: string
  productionInfo?: ProductionInfo
  radioStats?: RadioStats
  radioMode?: string
}

defineProps<Props>()
</script>

<template>
  <section
    v-if="productionInfo"
    aria-label="Production Statistics"
    class="production-readout rounded-md border border-theme-primary/30 bg-surface-sunken p-3 text-sm text-theme-primary tabular-nums"
  >
    <div class="flex items-center justify-between gap-2">
      <span class="font-bold uppercase">{{ productionInfo.resourceType }}</span>
      <strong class="text-xl"
        >{{ productionInfo.productionPerMinute }} <span class="text-sm">/min</span></strong
      >
    </div>
    <Progress
      class="my-2"
      label="Staffing"
      :model-value="productionInfo.efficiency"
      :value-text="productionInfo.efficiency + '%'"
    />
    <div class="flex justify-between gap-2">
      <span>Staffing {{ productionInfo.efficiency }}%</span>
      <span class="capitalize"
        >{{ ability?.toLowerCase() || 'Total Stat Points' }}
        {{ formatStatPoints(productionInfo.abilitySum) }}</span
      >
    </div>
  </section>
  <div v-else class="section">
    <h3 class="section-title">
      <Icon icon="mdi:chart-line" class="h-5 w-5" />
      {{ radioStats ? 'Radio Statistics' : 'Production Statistics' }}
    </h3>
    <div class="production-stats">
      <template v-if="radioStats">
        <template v-if="radioMode === 'happiness'">
          <div class="stat-card">
            <div class="stat-label">Mode</div>
            <div class="stat-value">Happiness</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">Happiness Top-up</div>
            <div class="stat-value">+{{ radioStats.radioHappinessRate.toFixed(1) }} /min</div>
            <div class="stat-subvalue">per dweller at zero happiness; fades toward the floor</div>
          </div>
        </template>
        <template v-else>
          <div class="stat-card">
            <div class="stat-label">Mode</div>
            <div class="stat-value">Recruiting</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">Recruits</div>
            <div class="stat-value">{{ radioStats.recruitmentRate.toFixed(2) }} /min</div>
            <div class="stat-subvalue">{{ radioStats.ratePerHour.toFixed(2) }} /hour</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">Recruit ETA</div>
            <div class="stat-value">
              {{
                radioStats.estimatedHoursPerRecruit > 0
                  ? `${radioStats.estimatedHoursPerRecruit.toFixed(1)}h`
                  : '—'
              }}
            </div>
          </div>
        </template>
      </template>
    </div>
  </div>
</template>

<style scoped>
/* Short landscape: one line, so the output stays above the pinned controls. */
@media (min-width: 640px) and (max-height: 512px) {
  .production-readout {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    padding: 0.125rem 0.75rem;
  }

  .production-readout > .my-2 {
    flex: 1;
  }
}

.section {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.section-title {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  font-size: 0.9375rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--color-theme-primary);
  margin: 0;
}

.section-title :deep(svg) {
  width: 1rem;
  height: 1rem;
}

.production-stats {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 0.5rem;
}

.stat-card {
  padding: 0.5rem 0.6rem;
  border: 1px solid var(--color-theme-glow);
  border-radius: 4px;
  background: var(--color-surface-sunken);
  text-align: center;
}

.stat-label {
  color: var(--color-gray-400);
  font-size: 0.6875rem;
  letter-spacing: 0.05em;
  text-transform: uppercase;
}

.stat-value {
  margin-top: 0.2rem;
  color: var(--color-theme-primary);
  font-size: 1.125rem;
  font-weight: bold;
}

.stat-subvalue {
  margin-top: 0.15rem;
  color: var(--color-gray-500);
  font-size: 0.6875rem;
}

.text-success {
  color: var(--color-theme-primary) !important;
}
</style>
