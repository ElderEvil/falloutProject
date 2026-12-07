<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue/offline'
import type { CombatSkillIcon } from '../models/playback'

const props = defineProps<{ icon?: CombatSkillIcon | null }>()

// Category selection belongs to WeaponSkill; the glyph depicts the skill's action.
const icons: Record<CombatSkillIcon, string> = {
  unarmed: 'lucide:hand-fist',
  'melee-blunt': 'lucide:hammer',
  'melee-edged': 'lucide:sword',
  'melee-pointed': 'lucide:move-up-right',
  'gun-pistol': 'lucide:fast-forward',
  'gun-rifle': 'lucide:crosshair',
  'gun-shotgun': 'lucide:expand',
  'energy-pistol': 'lucide:zap',
  'energy-rifle': 'lucide:scan-line',
  'heavy-automatic': 'lucide:chevrons-right',
  'heavy-flamer': 'lucide:flame',
  'heavy-explosive': 'lucide:bomb',
}
const selected = computed(() => (props.icon && props.icon in icons ? props.icon : 'unarmed'))
</script>

<template>
  <Icon
    :icon="icons[selected]"
    class="shrink-0"
    v-bind="{ 'data-skill-icon': selected }"
    :ariaHidden="true"
  />
</template>
