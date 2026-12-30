<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue/offline'
import CombatSkillIcon from '@/modules/combat/components/CombatSkillIcon.vue'
import type { CombatSkillIcon as SkillIconKey } from '@/modules/combat/models/playback'
import { Button } from '@/core/components/ui/button'
import { Progress } from '@/core/components/ui/progress'

interface CombatantAction {
  name: string
  description?: string
  icon?: SkillIconKey | null
  charge: number
  queued: boolean
  executing?: boolean
  pending: boolean
  enabled: boolean
}

interface Props {
  name: string
  health: number
  maxHealth: number
  tone?: 'success' | 'danger'
  fixed?: boolean
  action?: CombatantAction | null
}

const props = withDefaults(defineProps<Props>(), {
  tone: 'success',
  action: null,
})

const emit = defineEmits<{ skill: [] }>()

const healthPercent = computed(() =>
  props.maxHealth > 0 ? Math.min(100, Math.max(0, (props.health / props.maxHealth) * 100)) : 0
)

const actionDisabled = computed(
  () =>
    !props.action ||
    !props.action.enabled ||
    props.action.executing === true ||
    props.action.queued ||
    props.action.pending ||
    props.action.charge < 100 ||
    props.health <= 0
)

const chargeLabel = computed(() => {
  if (props.health <= 0) return 'KO'
  if (props.action?.executing) return 'In use'
  if (props.action?.queued) return 'Queued'
  if (props.action?.pending) return 'Sending…'
  if (!actionDisabled.value) return 'Ready'
  return `${props.action?.charge ?? 0}%`
})
</script>

<template>
  <div
    :class="{ 'lg:grid lg:grid-cols-2 lg:items-center lg:gap-x-1': fixed && action }"
    class="combatant-meters w-full rounded border border-theme-primary/30 bg-black/80 p-1 backdrop-blur-sm"
  >
    <span
      class="block w-full truncate text-center text-xs font-semibold text-theme-primary [text-shadow:0_1px_3px_black]"
      :title="name"
      >{{ name }}</span
    >
    <div
      v-if="fixed"
      class="text-center text-[10px] leading-4 tabular-nums text-foreground sm:text-xs"
    >
      {{ health }}/{{ maxHealth }} HP
    </div>
    <div class="flex min-h-4 items-center gap-1">
      <Icon
        v-if="!fixed"
        icon="lucide:heart"
        class="size-3 shrink-0 fill-danger text-danger"
        :ariaHidden="true"
      />
      <Progress
        size="xs"
        :tone="tone"
        :model-value="healthPercent"
        :label="`${name} HP`"
        :value-text="`${health}/${maxHealth}`"
      />
    </div>
    <Button
      v-if="action"
      type="button"
      variant="secondary"
      size="xs"
      class="min-h-4 h-auto w-full justify-start gap-1 p-0 text-left hover:bg-surface-hover disabled:cursor-default"
      :class="{
        'animate-pulse hover:animate-none focus-visible:animate-none motion-reduce:animate-none':
          !fixed && !actionDisabled,
        'min-h-11 flex-col justify-center gap-0.5 disabled:opacity-100 lg:col-start-2 lg:row-start-1 lg:row-span-3':
          fixed,
        'bg-theme-primary text-black hover:bg-surface-hover hover:text-theme-primary':
          fixed && !actionDisabled,
        'text-warning': fixed && (action.queued || action.executing),
      }"
      :title="
        fixed
          ? `${action.name} · ${action.description ?? 'Queues for the next team turn'}`
          : undefined
      "
      :aria-description="fixed ? action.description : undefined"
      :disabled="actionDisabled"
      :aria-label="`Use ${action.name} for ${name}, ${action.charge}% charged${action.executing ? ', in use' : action.queued ? ', queued' : ''}`"
      @click="emit('skill')"
    >
      <template v-if="fixed">
        <span class="block max-w-full truncate text-[11px]">{{ action.name }}</span>
        <span class="flex items-center gap-1 text-xs"
          ><CombatSkillIcon :icon="action.icon" class="size-3.5" />{{ chargeLabel }}</span
        >
      </template>
      <CombatSkillIcon v-else :icon="action.icon" class="size-3.5 shrink-0 text-theme-primary" />
      <Progress
        v-if="!fixed"
        size="xs"
        tone="warning"
        :model-value="action.charge"
        :label="`${name} skill charge`"
      />
    </Button>
  </div>
</template>
