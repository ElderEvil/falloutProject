<script setup lang="ts">
/**
 * Dev-only preview for the map's archetype glyphs.
 *
 * Renders every place-group marker through the real `MapMarker` component at two scales:
 * a close-up where the artwork is inspectable, and the production map width so small-size
 * legibility is judged where players actually see it. The catalogue is the backend's, so a
 * group whose glyph is missing from the collection shows up as the neutral pin here first.
 */
import MapMarker from '../components/MapMarker.vue'
import { registerMapIcons } from '../icons'
import { MAP_UNITS } from '../utils/atlasProjection'
import { NEUTRAL_PLACE_ICON, PLACE_GROUP_ICONS } from '@/core/icons/server-icons'

// Icon data must exist before the first render, not after it.
registerMapIcons()

const glyphs = PLACE_GROUP_ICONS.map((icon) => ({
  icon,
  name: icon.split(':')[1]!,
}))
</script>

<template>
  <div class="mx-auto max-w-6xl px-6 py-8">
    <header class="mb-8">
      <h1 class="text-2xl font-bold tracking-[0.2em] text-theme-primary uppercase">Map icons</h1>
      <p class="mt-2 max-w-3xl text-sm text-muted-foreground">
        Every place archetype the backend catalog can seed, drawn by the same marker component the
        world map uses. Glyphs come from the local <code>fallout</code> collection, tinted by the
        marker's own colour. A group without artwork falls back to the neutral pin.
      </p>
    </header>

    <section class="mb-10">
      <h2 class="mb-3 text-xs font-semibold tracking-[0.18em] text-muted-foreground uppercase">
        Archetypes · close up ({{ glyphs.length }})
      </h2>
      <ul class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <li
          v-for="glyph in glyphs"
          :key="glyph.icon"
          class="flex flex-col items-center gap-2 rounded border border-theme-border bg-theme-surface/40 p-3"
        >
          <svg viewBox="-10 -10 20 20" class="h-24 w-24" aria-hidden="true">
            <MapMarker :x="0" :y="0" :name="glyph.name" type="visited" :icon="glyph.icon" />
          </svg>
          <span class="text-[11px] text-theme-primary">{{ glyph.name }}</span>
        </li>
      </ul>
    </section>

    <section class="mb-10">
      <h2 class="mb-3 text-xs font-semibold tracking-[0.18em] text-muted-foreground uppercase">
        Production scale · {{ MAP_UNITS }} unit map width
      </h2>
      <div class="overflow-x-auto rounded border border-theme-border bg-theme-surface/40 p-4">
        <svg
          :viewBox="`0 0 ${MAP_UNITS} 46`"
          class="h-40 w-[960px] max-w-none"
          aria-label="Archetype markers at production map scale"
        >
          <MapMarker
            v-for="(glyph, index) in glyphs"
            :key="glyph.icon"
            :x="10 + (index % 8) * 20"
            :y="11 + Math.floor(index / 8) * 15"
            :name="glyph.name"
            type="visited"
            :icon="glyph.icon"
          />
        </svg>
      </div>
      <p class="mt-2 text-xs text-muted-foreground">
        Eight per row, spaced like neighbouring sites; hover a marker for its name.
      </p>
    </section>

    <section>
      <h2 class="mb-3 text-xs font-semibold tracking-[0.18em] text-muted-foreground uppercase">
        Fallbacks
      </h2>
      <ul class="flex flex-wrap gap-3">
        <li
          class="flex flex-col items-center gap-2 rounded border border-theme-border bg-theme-surface/40 p-3"
        >
          <svg viewBox="-10 -10 20 20" class="h-24 w-24" aria-hidden="true">
            <MapMarker :x="0" :y="0" name="Unknown place" type="discovery" />
          </svg>
          <span class="text-[11px] text-theme-primary">No archetype</span>
        </li>
        <li
          class="flex flex-col items-center gap-2 rounded border border-theme-border bg-theme-surface/40 p-3"
        >
          <svg viewBox="-10 -10 20 20" class="h-24 w-24" aria-hidden="true">
            <MapMarker :x="0" :y="0" name="Unscouted" type="discovery" :icon="NEUTRAL_PLACE_ICON" />
          </svg>
          <span class="text-[11px] text-theme-primary">Unscouted site</span>
        </li>
        <li
          class="flex flex-col items-center gap-2 rounded border border-theme-border bg-theme-surface/40 p-3"
        >
          <svg viewBox="-10 -10 20 20" class="h-24 w-24" aria-hidden="true">
            <MapMarker :x="0" :y="0" name="Vault 32" type="vault" />
          </svg>
          <span class="text-[11px] text-theme-primary">Vault signal</span>
        </li>
      </ul>
    </section>
  </div>
</template>
