<script setup lang="ts">
/**
 * PageHeader — unified page header for vault views.
 *
 * Provides consistent title, icon, subtitle, vault-number prefix, and slots
 * for back navigation and action buttons.
 *
 * @example
 * <PageHeader
 *   title="Dwellers"
 *   :vault-number="currentVault?.number"
 *   icon="mdi:account-group"
 *   subtitle="Manage your vault population"
 * >
 *   <template #actions>
 *     <Button size="sm">Action</Button>
 *   </template>
 *   <template #back>
 *     <Button variant="ghost" size="sm" @click="goBack">← Back</Button>
 *   </template>
 * </PageHeader>
 */
import { useVisualEffects } from '@/core/composables/useVisualEffects'
import { defineAsyncComponent } from 'vue'
import { Icon } from '@iconify/vue/offline'

interface Props {
  /** Page title text */
  title: string
  /** Optional subtitle shown below the title */
  subtitle?: string
  /** Iconify icon name (e.g. 'mdi:account-group') */
  icon?: string
  /** Vault number to prepend — shows "Vault {n} {title}" */
  vaultNumber?: number | string | null
  /** Show the vault-number prefix (default: false) */
  showVaultNumber?: boolean
  /** Center-align the header (default: left-aligned) */
  centered?: boolean
  /** Enable glow effect on the title (default: true) */
  glow?: boolean
}

withDefaults(defineProps<Props>(), {
  glow: true,
  centered: false,
  vaultNumber: null,
  showVaultNumber: false,
})

defineSlots<{
  /** Optional player-facing explanation, opened beside the title */
  help?: () => unknown
  /** Back navigation link/button rendered above the header row */
  back?: () => unknown
  /** Right-aligned actions (buttons, badges, stats) */
  actions?: () => unknown
}>()

const PageHelp = defineAsyncComponent(() => import('./PageHelp.vue'))

const { glowClass } = useVisualEffects()
</script>

<template>
  <div :class="['page-header mb-6', { 'text-center': centered }]">
    <!-- Back slot -->
    <div v-if="$slots.back" class="mb-4">
      <slot name="back" />
    </div>

    <div
      :class="[
        'flex',
        centered
          ? 'flex-col items-center'
          : 'flex-col items-start gap-4 lg:flex-row lg:justify-between',
      ]"
    >
      <!-- Left: icon + text -->
      <div :class="['flex', centered ? 'flex-col items-center' : 'items-start gap-4']">
        <Icon
          v-if="icon"
          :icon="icon"
          class="text-theme-primary shrink-0"
          :class="centered ? 'w-12 h-12 mb-2' : 'mt-1 w-10 h-10 md:w-12 md:h-12'"
        />
        <div :class="centered ? 'text-center' : ''">
          <div class="flex flex-wrap items-center gap-2" :class="centered ? 'justify-center' : ''">
            <h1
              class="text-3xl md:text-4xl font-bold font-mono tracking-wider leading-tight text-theme-primary"
              :class="glow ? glowClass : ''"
            >
              <template v-if="showVaultNumber && vaultNumber">
                <span class="text-theme-accent">Vault {{ vaultNumber }}</span>
                {{ ' ' }}
              </template>
              {{ title }}
            </h1>
            <PageHelp v-if="$slots.help" :title="title"><slot name="help" /></PageHelp>
          </div>
          <p
            v-if="subtitle"
            class="mt-1 max-w-2xl text-sm leading-relaxed text-pretty text-theme-primary/60"
          >
            {{ subtitle }}
          </p>
        </div>
      </div>

      <!-- Right: actions slot -->
      <div
        v-if="$slots.actions"
        :class="[
          'flex flex-wrap items-center gap-2',
          centered ? 'mt-4 justify-center' : 'w-full lg:w-auto lg:justify-end',
        ]"
      >
        <slot name="actions" />
      </div>
    </div>
  </div>
</template>
