<script setup lang="ts">
import { computed, useTemplateRef, watchPostEffect } from 'vue'
import { useElementSize, usePreferredReducedMotion } from '@vueuse/core'
import { playArenaMotion, type ArenaPosition } from './arenaMotion'
import { Icon } from '@iconify/vue/offline'
import CombatSkillIcon from '@/modules/combat/components/CombatSkillIcon.vue'
import type { ArenaFighter, ArenaRoomState } from '../api/arena'
import { creatureKeyOf } from '../models/arena'
import {
  creatureSeed,
  getCreatureImagePath,
  getCreatureHoverClass,
  getCreatureModelSizeClass,
  getCreatureRigKey,
  raiderLookFor,
  RAIDER_WEAPONS,
  type RaiderLook,
} from '@/core/utils/creatureAssets'
import { getStaticImageUrl } from '@/core/utils/image'
import { Button } from '@/core/components/ui/button'
import {
  TooltipProvider,
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from '@/core/components/ui/tooltip'
import DwellerPortrait from '@/modules/dwellers/components/DwellerPortrait.vue'
import { getDwellerPortraitScale } from '@/modules/dwellers/models/dweller'
import CombatDamageNumbers from '@/modules/combat/components/CombatDamageNumbers.vue'
import CombatantMeters from './CombatantMeters.vue'
import CombatantMotion from '@/modules/combat/components/CombatantMotion.vue'
import CombatPet from '@/modules/combat/components/CombatPet.vue'
import { arenaRigModel, type FighterAppearances } from '@/modules/dwellers/models/dwellerRig'
import OpenDwellerButton from './OpenDwellerButton.vue'
import VaultActor from '@/modules/dwellers/components/VaultActor.vue'
import {
  arenaWeapon,
  combatActorClip,
  creatureCombatClip,
  raiderCombatClip,
  type PlayingCombatAction,
} from '@/modules/combat/models/playback'
import { creatureRoutineClip, type CreatureRoutine } from '@/modules/combat/models/creatureMotion'
import { useFallbackImage } from '../composables/useFallbackImage'

defineOptions({ inheritAttrs: false })

const props = withDefaults(
  defineProps<{
    appearances?: FighterAppearances
    state: Pick<
      ArenaRoomState,
      'team_a' | 'team_b' | 'match_done' | 'fight_started' | 'next_attack_team'
    > &
      Partial<Pick<ArenaRoomState, 'mode' | 'countdown_remaining' | 'events'>>
    sceneImageUrl?: string | null
    sceneSrcset?: string
    wideSceneImageUrl?: string
    wideSceneSrcset?: string
    encounter?: boolean
    contained?: boolean
    heading?: string
    teamALabel?: string
    teamBLabel?: string
    statusLabel?: string
    fixedControls?: boolean
    /** The dwellers belong to the player, so clicking one opens their details. */
    viewable?: boolean
    skillEnabled: boolean
    pendingSkills?: Set<string>
    attackingTeam?: 'A' | 'B' | null
    attackingFighterId?: string | null
    damageNumbers: Array<{ id: number; fighterId: string; amount: number }>
    activeAction?: PlayingCombatAction | null
    combatPhase?: 'prepare' | 'impact' | null
  }>(),
  {
    pendingSkills: () => new Set<string>(),
    attackingTeam: null,
  }
)
const ring = useTemplateRef<HTMLElement>('ring')
const positions = new Map<string, ArenaPosition>()
const petTargets = new Map<string, string>()
const reducedMotion = usePreferredReducedMotion()
const { width, height } = useElementSize(ring)
const inFight = computed(
  () =>
    props.fixedControls &&
    (props.state.fight_started || props.state.match_done) &&
    !props.state.countdown_remaining &&
    reducedMotion.value !== 'reduce'
)
watchPostEffect((onCleanup) => {
  if (!inFight.value || !ring.value) {
    positions.clear()
    petTargets.clear()
    return
  }
  // Re-measure the formation on resize, including between actions.
  if (!width.value || !height.value) return
  const cancel = playArenaMotion(
    ring.value,
    positions,
    petTargets,
    props.activeAction,
    props.combatPhase
  )
  if (cancel) onCleanup(cancel)
})
const emit = defineEmits<{ skill: [fighterId: string]; viewDweller: [fighterId: string] }>()
const { url: scene, onError: imageFailed } = useFallbackImage(() => [props.sceneImageUrl])
const teams = computed<Array<{ side: 'A' | 'B'; fighters: ArenaFighter[] }>>(() => [
  { side: 'A', fighters: props.state.team_a },
  { side: 'B', fighters: props.state.team_b },
])
const winningSide = computed(() => {
  if (!props.fixedControls || !props.state.match_done) return undefined
  const id = [...(props.state.events ?? [])]
    .reverse()
    .find((event) => event.kind === 'finish')?.actor_id
  if (!id) return undefined
  return teams.value.find((team) => team.fighters.some((fighter) => fighter.id === id))?.side
})
const outcome = (side: 'A' | 'B') =>
  winningSide.value ? (side === winningSide.value ? 'victory' : 'defeat') : undefined
const executingSkill = (fighter: ArenaFighter) =>
  props.fixedControls &&
  props.activeAction?.action.actor_id === fighter.id &&
  !!props.activeAction.action.skill

// Match the server's standing-fighter slot order for ordinary targets.
const readySkills = computed(() => {
  if (!props.skillEnabled || props.state.match_done || props.state.countdown_remaining) return []
  return teams.value.flatMap((team, teamIndex) => {
    const targets = teams.value[1 - teamIndex].fighters.filter((fighter) => fighter.health > 0)
    if (!targets.length) return []
    return team.fighters
      .filter((fighter) => fighter.health > 0)
      .flatMap((fighter, index) => {
        const skill = fighter.active_skill
        return skill &&
          skill.charge >= 100 &&
          !skill.queued &&
          !props.pendingSkills.has(fighter.id) &&
          !executingSkill(fighter)
          ? [{ fighter, skill, targetId: targets[index % targets.length].id }]
          : []
      })
  })
})
const imageFor = (fighter: ArenaFighter) =>
  fighter.image_url
    ? getStaticImageUrl(fighter.image_url)
    : getStaticImageUrl(getCreatureImagePath(creatureKeyOf(fighter.id), creatureSeed(fighter.id)))
const raiderLook = (fighter: ArenaFighter): RaiderLook | undefined =>
  creatureKeyOf(fighter.id) === 'raider' ? raiderLookFor(creatureSeed(fighter.id)) : undefined
const creatureRigKey = (fighter: ArenaFighter) => getCreatureRigKey(creatureKeyOf(fighter.id))
const robotRoutine = (fighter: ArenaFighter, routine: CreatureRoutine) =>
  fighter.is_robot ? creatureRoutineClip(creatureRigKey(fighter), routine) : undefined
const creatureClip = (fighter: ArenaFighter, side: 'A' | 'B') => {
  const key = creatureRigKey(fighter)
  if (!key) return 'idle'
  const matchDone = props.state.match_done
  const counting = (props.state.countdown_remaining ?? 0) > 0
  const idle = counting ? robotRoutine(fighter, 'turnOn') : robotRoutine(fighter, 'working')
  return creatureCombatClip(key, props.activeAction, props.combatPhase, fighter.id, {
    dead: fighter.health <= 0,
    poweredOff: matchDone && fighter.health <= 0 && fighter.is_robot,
    seed: creatureSeed(fighter.id),
    facing: side === 'A' ? 'right' : 'left',
    idle,
  })
}
const raiderClip = (fighter: ArenaFighter) => {
  const look = raiderLook(fighter)
  return look
    ? raiderCombatClip(
        props.activeAction,
        props.combatPhase,
        fighter.id,
        RAIDER_WEAPONS[look.variant]
      )
    : undefined
}
const isDweller = (fighter: ArenaFighter) => !fighter.is_creature && !fighter.is_robot
const actorSizeClass = (fighter: ArenaFighter) =>
  isDweller(fighter)
    ? 'size-[calc(var(--scene-actor-height,7rem)*var(--dweller-body-scale,1))]'
    : getCreatureModelSizeClass(creatureKeyOf(fighter.id))
const actorStyle = (fighter: ArenaFighter) =>
  isDweller(fighter)
    ? {
        '--dweller-body-scale': String(
          getDwellerPortraitScale({
            age_group: fighter.age_group,
            visual_attributes: {
              race: fighter.race,
              height: props.appearances?.get(fighter.id)?.height,
            },
          })
        ),
      }
    : undefined

const isAttacking = (fighter: ArenaFighter, side: 'A' | 'B') =>
  fighter.health > 0 &&
  (props.attackingFighterId
    ? props.attackingFighterId === fighter.id
    : props.attackingTeam === side)

const actionFor = (fighter: ArenaFighter) => {
  const skill = fighter.active_skill
  if (!skill || (props.fixedControls && props.state.match_done)) return null
  return {
    name: skill.name,
    description: skill.description,
    icon: skill.icon,
    charge: skill.charge,
    queued: skill.queued,
    executing: executingSkill(fighter),
    pending: props.pendingSkills.has(fighter.id),
    enabled: props.skillEnabled && fighter.health > 0,
  }
}
</script>

<template>
  <TooltipProvider :delay-duration="200">
    <section
      ref="ring"
      v-bind="$attrs"
      class="arena-ring isolate min-w-0 overflow-hidden rounded-lg border border-theme-primary/30 bg-surface-sunken [container-type:size]"
      :class="{
        'arena-ring--fixed': fixedControls,
        'arena-ring--encounter': encounter,
        'arena-ring--wide': encounter && (contained || wideSceneImageUrl),
        'relative w-full': !contained,
        absolute: contained,
      }"
      :aria-label="heading ?? 'Arena ring'"
    >
      <picture v-if="scene">
        <source
          v-if="wideSceneImageUrl"
          media="(min-width: 1024px), (min-width: 40rem) and (max-height: 32rem)"
          :srcset="wideSceneSrcset ?? wideSceneImageUrl"
          sizes="calc(100vw - 24rem)"
        />
        <img
          :src="scene"
          :srcset="sceneSrcset"
          :sizes="encounter ? '(max-width: 1024px) calc(100vw - 64px), 600px' : undefined"
          :alt="heading ?? 'Arena'"
          class="absolute inset-0 size-full object-cover"
          @error="imageFailed"
        />
      </picture>
      <div
        class="absolute inset-x-0 top-0 flex justify-between bg-black/70 px-3 py-2 text-[10px] font-semibold text-theme-primary"
      >
        <span>{{ teamALabel ?? 'TEAM A' }}</span>
        <span aria-live="polite">{{
          statusLabel ??
          (state.match_done
            ? 'MATCH COMPLETE'
            : (state.countdown_remaining ?? 0) > 0
              ? 'GET READY'
              : state.fight_started
                ? `NEXT · TEAM ${state.next_attack_team}`
                : 'READY TO FIGHT')
        }}</span>
        <span>{{
          teamBLabel ??
          (state.mode === 'training' ? 'BOTS' : state.mode === 'hunt' ? 'CREATURES' : 'TEAM B')
        }}</span>
      </div>
      <div
        v-if="fixedControls"
        class="absolute inset-x-1 top-8 z-20 grid grid-cols-2 gap-2 sm:inset-x-3 sm:gap-6"
      >
        <div
          v-for="team in teams"
          :key="team.side"
          class="flex min-w-0 gap-1 sm:gap-2"
          :class="{ 'flex-row-reverse': team.side === 'B' }"
        >
          <CombatantMeters
            v-for="fighter in team.fighters"
            :key="fighter.id"
            fixed
            class="fighter-meters min-w-0 flex-1"
            :class="{ 'ring-2 ring-warning': isAttacking(fighter, team.side) }"
            :name="fighter.name"
            :health="fighter.health"
            :max-health="fighter.max_health"
            :tone="team.side === 'A' ? 'success' : 'danger'"
            :action="actionFor(fighter)"
            @skill="emit('skill', fighter.id)"
          />
        </div>
      </div>
      <div
        v-if="state.fight_started && !state.match_done && (state.countdown_remaining ?? 0) > 0"
        class="pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-center gap-2 bg-black/30"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        <span class="text-xs font-semibold tracking-widest text-white">STARTING IN</span>
        <Transition name="countdown-pop" mode="out-in" appear>
          <span
            :key="state.countdown_remaining"
            class="countdown-number text-7xl font-bold tabular-nums text-theme-primary [text-shadow:0_0_24px_black] sm:text-8xl"
            >{{ state.countdown_remaining }}</span
          >
        </Transition>
      </div>
      <template v-if="fixedControls && activeAction && combatPhase">
        <span
          v-for="target in activeAction.action.targets"
          :key="target.target_id"
          v-bind="{
            'data-skill': activeAction.action.skill ? activeAction.action.skill_icon : undefined,
          }"
          aria-hidden="true"
          class="arena-tracer pointer-events-none absolute left-0 top-0 z-10 h-0.5 w-64 origin-left opacity-0"
          :class="[
            ['beam', 'pulse', 'gauss', 'discharge'].includes(activeAction.action.effect)
              ? 'bg-info'
              : 'bg-warning',
            { 'h-1': activeAction.action.skill },
            `arena-tracer--${activeAction.action.effect}`,
          ]"
        />
      </template>
      <!-- Reserve meters and stagger headroom for the largest (1.5x) actor. -->
      <div
        class="absolute grid grid-cols-2"
        :class="[
          fixedControls
            ? '[--scene-actor-height:min(46cqh,calc((100cqh-10rem-var(--scene-stagger))/1.5))] lg:[--scene-actor-height:min(46cqh,calc((100cqh-8rem-var(--scene-stagger))/1.5)))]'
            : '[--scene-actor-height:min(36cqh,max(0px,calc((100cqh-7rem-var(--scene-stagger))/1.5)))]',
          contained
            ? 'inset-x-[6%] bottom-[6%] gap-[12%]'
            : 'inset-x-3 bottom-5 gap-8 sm:inset-x-8 sm:bottom-8 sm:gap-16',
          teams.some((team) => team.fighters.length > 1)
            ? '[--scene-stagger:min(2rem,8cqh)] sm:[--scene-stagger:min(3rem,8cqh)]'
            : '[--scene-stagger:0px]',
        ]"
      >
        <div
          v-for="team in teams"
          :key="team.side"
          class="flex min-w-0 items-end justify-around gap-2"
          :class="{ 'flex-row-reverse': team.side === 'B' }"
        >
          <div
            v-for="(fighter, index) in team.fighters"
            :key="fighter.id"
            class="ring-fighter relative flex min-w-0 max-w-[max(4rem,var(--scene-actor-height))] flex-1 flex-col items-center gap-1"
            :aria-current="isAttacking(fighter, team.side) ? 'true' : undefined"
            :class="[
              {
                'bottom-[var(--scene-stagger)] z-0 scale-90': index % 2 === 1,
                'z-10': index % 2 === 0,
                'pointer-events-none': fixedControls,
                'z-15!': fixedControls && activeAction?.action.actor_id === fighter.id,
              },
              // Center solo fighters; offset only multi-fighter lanes.
              !fixedControls &&
                team.fighters.length > 1 && {
                  'left-4 sm:left-6': index % 2 === 0 && team.side === 'A',
                  'right-4 sm:right-6': index % 2 === 0 && team.side === 'B',
                  'right-2 sm:right-3': index % 2 === 1 && team.side === 'A',
                  'left-2 sm:left-3': index % 2 === 1 && team.side === 'B',
                },
            ]"
          >
            <CombatDamageNumbers
              :class="{ '-translate-y-6 overflow-visible!': fixedControls }"
              :numbers="damageNumbers.filter((d) => d.fighterId === fighter.id)"
            />
            <CombatantMeters
              v-if="!fixedControls"
              class="fighter-meters max-w-32"
              :class="[
                getCreatureHoverClass(creatureKeyOf(fighter.id)),
                { 'opacity-40 grayscale': fighter.health <= 0 },
              ]"
              :name="fighter.name"
              :health="fighter.health"
              :max-health="fighter.max_health"
              :tone="team.side === 'A' ? 'success' : 'danger'"
              :action="actionFor(fighter)"
              @skill="emit('skill', fighter.id)"
            />
            <div
              v-bind="{ 'data-arena-actor': fixedControls ? fighter.id : undefined }"
              class="fighter-portrait relative flex shrink-0 items-end justify-center"
              :class="actorSizeClass(fighter)"
              :style="actorStyle(fighter)"
            >
              <div
                v-if="readySkills.length"
                class="absolute z-20 flex justify-center gap-1"
                :class="
                  fixedControls
                    ? 'bottom-[min(100%,calc(100cqh-12.5rem-var(--scene-stagger)))] w-max'
                    : [
                        'inset-x-0 top-1/3 flex-wrap',
                        getCreatureHoverClass(creatureKeyOf(fighter.id)),
                      ]
                "
              >
                <Tooltip
                  v-for="ready in readySkills.filter((entry) => entry.targetId === fighter.id)"
                  :key="ready.fighter.id"
                >
                  <TooltipTrigger as-child>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      class="pointer-events-auto flex size-10 shrink-0 items-center justify-center rounded-full border-2 border-theme-primary bg-black/85 text-theme-primary shadow-lg motion-safe:animate-pulse hover:bg-theme-primary hover:text-black focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-theme-primary sm:size-11"
                      :aria-label="`Use ${ready.skill.name} from ${ready.fighter.name} on ${fighter.name}`"
                      @click="emit('skill', ready.fighter.id)"
                    >
                      <CombatSkillIcon :icon="ready.skill.icon" class="size-6" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent
                    class="border border-theme-primary/40 bg-popover text-theme-primary"
                  >
                    <span class="flex flex-col gap-1"
                      ><strong class="flex items-center gap-1.5"
                        ><CombatSkillIcon :icon="ready.skill.icon" class="size-4" />{{
                          ready.fighter.name
                        }}
                        · {{ ready.skill.name }}</strong
                      ><span>{{ ready.skill.description }}</span
                      ><span>Activate skill against {{ fighter.name }}</span></span
                    >
                  </TooltipContent>
                </Tooltip>
              </div>
              <OpenDwellerButton
                v-if="viewable && isDweller(fighter)"
                :name="fighter.name"
                @click="emit('viewDweller', fighter.id)"
              />
              <CombatantMotion
                class="actor-ground-shadow"
                v-bind="{ 'data-outcome': outcome(team.side) }"
                :class="{ 'opacity-40 grayscale': fighter.health <= 0 }"
                :fighter-id="fighter.id"
                :facing="team.side === 'B' ? 'left' : 'right'"
                :action="activeAction"
                :phase="combatPhase"
              >
                <template v-if="fighter.is_creature || fighter.is_robot">
                  <VaultActor
                    v-if="raiderLook(fighter)"
                    :model="raiderLook(fighter)"
                    :clip="raiderClip(fighter)"
                    :facing="team.side === 'B' ? 'left' : 'right'"
                    :label="fighter.name"
                    variant="fill"
                  >
                    <img
                      v-if="imageFor(fighter)"
                      :src="imageFor(fighter) ?? undefined"
                      :alt="fighter.name"
                      class="size-full object-contain drop-shadow-lg"
                      :class="[
                        getCreatureHoverClass(creatureKeyOf(fighter.id)),
                        { '-scale-x-100': team.side === 'A' },
                      ]"
                    />
                    <Icon
                      v-else
                      icon="lucide:paw-print"
                      class="size-full text-danger"
                      :class="{ '-scale-x-100': team.side === 'A' }"
                    />
                  </VaultActor>
                  <template v-else>
                    <VaultActor
                      v-if="creatureRigKey(fighter)"
                      :model="creatureRigKey(fighter)"
                      :clip="creatureClip(fighter, team.side)"
                      :facing="team.side === 'B' && fighter.is_robot ? 'right' : 'left'"
                      :label="fighter.name"
                      variant="fill"
                    >
                      <img
                        v-if="imageFor(fighter)"
                        :src="imageFor(fighter) ?? undefined"
                        :alt="fighter.name"
                        class="size-full object-contain drop-shadow-lg"
                        :class="[
                          getCreatureHoverClass(creatureKeyOf(fighter.id)),
                          { '-scale-x-100': team.side === 'B' && fighter.is_robot },
                        ]"
                      />
                      <Icon icon="lucide:paw-print" v-else class="size-full text-danger" />
                    </VaultActor>
                    <template v-else>
                      <img
                        v-if="imageFor(fighter)"
                        :src="imageFor(fighter) ?? undefined"
                        :alt="fighter.name"
                        class="size-full object-contain drop-shadow-lg"
                        :class="[
                          getCreatureHoverClass(creatureKeyOf(fighter.id)),
                          { '-scale-x-100': team.side === 'B' && fighter.is_robot },
                        ]"
                      />
                      <Icon icon="lucide:paw-print" v-else class="size-full text-danger" />
                    </template>
                  </template>
                </template>
                <VaultActor
                  v-else
                  :model="arenaRigModel(fighter, appearances?.get(fighter.id))"
                  :appearance="appearances?.get(fighter.id)"
                  :portrait-url="fighter.thumbnail_url ?? fighter.image_url"
                  :outfit="fighter.outfit_name"
                  :weapon="
                    fixedControls && state.fight_started && !state.match_done
                      ? arenaWeapon(fighter)
                      : undefined
                  "
                  :clip="
                    outcome(team.side) ??
                    combatActorClip(
                      activeAction,
                      combatPhase,
                      fighter.id,
                      false,
                      arenaWeapon(fighter)
                    )
                  "
                  :facing="team.side === 'B' ? 'left' : 'right'"
                  :label="fighter.name"
                  variant="arena"
                >
                  <DwellerPortrait
                    :image-url="fighter.image_url"
                    :thumbnail-url="fighter.thumbnail_url"
                    :alt="fighter.name"
                    :class="{ '-scale-x-100': team.side === 'B' }"
                    object-position="center top"
                    :zoom="false"
                    image-class="size-full object-contain drop-shadow-lg"
                    fallback-class="hidden"
                  />
                  <Icon
                    icon="lucide:user-round"
                    v-if="!fighter.image_url && !fighter.thumbnail_url"
                    class="absolute bottom-0 size-full text-theme-primary"
                    :class="{ '-scale-x-100': team.side === 'B' }"
                  />
                </VaultActor>
              </CombatantMotion>
              <CombatPet
                v-if="fighter.pet && !fighter.is_creature && !fighter.is_robot"
                :pet="fighter.pet"
                :owner-name="fighter.name"
                :owner-id="fighter.id"
                :arena="fixedControls"
                :owner-down="fighter.health <= 0 || outcome(team.side) === 'defeat'"
                :action="activeAction"
                :phase="combatPhase"
                :facing="team.side === 'B' ? 'left' : 'right'"
              />
            </div>
            <span
              v-if="fighter.health <= 0"
              class="absolute bottom-0 rounded bg-black/80 px-2 text-xs font-bold text-danger"
              >KO</span
            >
            <span
              v-else-if="!fixedControls && fighter.active_skill?.queued"
              class="absolute -bottom-4 text-[9px] text-warning"
              >QUEUED</span
            >
          </div>
        </div>
      </div>
    </section>
  </TooltipProvider>
</template>

<style scoped>
.arena-ring {
  min-height: 250px;
  aspect-ratio: 2 / 1;
}
.arena-ring--fixed {
  min-height: 320px;
  max-height: 54dvh;
}
.arena-tracer--pulse,
.arena-tracer--blast,
.arena-tracer--debris,
.arena-tracer--gauss,
.arena-tracer--railway,
.arena-tracer--dart,
.arena-tracer--discharge,
.arena-tracer--arc,
.arena-tracer--missile {
  width: 0.7rem;
  height: 0.7rem;
  border-radius: 50%;
  box-shadow: 0 0 8px var(--color-warning);
}
.arena-tracer--pulse {
  box-shadow:
    0 0 4px white,
    0 0 12px var(--color-info);
}
.arena-tracer--gauss,
.arena-tracer--discharge {
  box-shadow:
    0 0 4px white,
    0 0 12px var(--color-info);
}
.arena-tracer--gauss {
  width: 1.125rem;
  height: 0.25rem;
  border-radius: 2px;
  background: white;
}
.arena-tracer--railway {
  border-radius: 2px;
  box-shadow: 0 0 8px var(--color-warning);
}
.arena-tracer--dart {
  width: 0.45rem;
  height: 0.45rem;
}
.arena-tracer--arc,
.arena-tracer--missile {
  width: 0.55rem;
  height: 0.55rem;
  box-shadow: 0 0 8px var(--color-warning);
}
.arena-tracer--debris {
  border-radius: 2px;
  background: var(--color-muted-foreground);
}
.arena-tracer--flame {
  height: 2rem;
  background: linear-gradient(90deg, var(--color-warning), var(--color-danger));
  clip-path: polygon(0 45%, 100% 0, 85% 40%, 100% 60%, 82% 65%, 100% 100%, 0 55%);
}
/* Give gradients and pellet edges enough pixels before scaling the ray. */
.arena-tracer[data-skill='energy-rifle'] {
  width: 16rem;
}
.arena-tracer[data-skill='gun-shotgun'] {
  height: min(16cqh, 4rem);
  background: linear-gradient(90deg, white, var(--color-warning));
  clip-path: polygon(
    0 50%,
    100% 0,
    100% 5%,
    12% 50%,
    100% 24%,
    100% 29%,
    12% 50%,
    100% 47%,
    100% 53%,
    12% 50%,
    100% 71%,
    100% 76%,
    12% 50%,
    100% 95%,
    100% 100%
  );
}
.arena-tracer[data-skill='gun-rifle'] {
  height: 3px;
  background: linear-gradient(90deg, transparent, var(--color-warning) 40%, white);
}
.arena-tracer[data-skill='gun-pistol'] {
  background: linear-gradient(
    90deg,
    white,
    var(--color-warning) 25%,
    transparent 30%,
    transparent 60%,
    white
  );
}
.arena-tracer[data-skill='energy-rifle'],
.arena-tracer[data-skill='energy-pistol'] {
  height: 0.55rem;
  background: linear-gradient(var(--color-info), white, var(--color-info));
  box-shadow: 0 0 9px var(--color-info);
}
.arena-tracer[data-skill='energy-pistol'] {
  width: 1.25rem;
  border-radius: 50%;
}
.arena-tracer[data-skill='heavy-flamer'] {
  height: min(22cqh, 6rem);
  background: linear-gradient(90deg, white, var(--color-warning) 32%, var(--color-danger));
  clip-path: polygon(
    0 47%,
    100% 0,
    70% 29%,
    95% 27%,
    78% 45%,
    100% 53%,
    73% 57%,
    90% 74%,
    68% 69%,
    100% 100%,
    0 53%
  );
}
.arena-ring--fixed :deep(.combat-effect) {
  inset: 25%;
  width: 50%;
  height: 50%;
}
.arena-ring--fixed :deep(.combat-effect--beam) {
  color: var(--color-info);
}
/* Static portraits and non-human rigs share the same short result beat. */
@media (prefers-reduced-motion: no-preference) {
  [data-outcome='victory']:not(:has(canvas[data-body]:not(.invisible))) :deep(.combat-body) {
    animation: arena-cheer 420ms ease-out 2;
  }
  [data-outcome='defeat']:not(:has(canvas[data-body]:not(.invisible))) :deep(.combat-body) {
    animation: arena-slump 500ms ease-out both;
  }
}
@keyframes arena-cheer {
  42% {
    transform: translateY(-8%);
  }
}
@keyframes arena-slump {
  to {
    transform: scaleY(0.85) rotate(5deg);
  }
}
.arena-ring--encounter {
  min-height: 0;
  aspect-ratio: 50 / 37;
}
/* Phones held sideways get the wide arena too: width is the room they have. */
@media (min-width: 1024px), (min-width: 40rem) and (max-height: 32rem) {
  .arena-ring--wide {
    aspect-ratio: 16 / 9;
  }
}
.countdown-pop-enter-active,
.countdown-pop-leave-active {
  transition:
    opacity 0.3s ease,
    transform 0.3s ease;
}
.countdown-pop-enter-from {
  opacity: 0;
  transform: scale(1.6);
}
.countdown-pop-leave-to {
  opacity: 0;
  transform: scale(0.6);
}
@media (prefers-reduced-motion: reduce) {
  .countdown-pop-enter-active,
  .countdown-pop-leave-active {
    transition: none;
  }
}
</style>
