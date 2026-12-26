import type { RouteComponent, RouteRecordRaw } from 'vue-router'

/** Sections of the /dev index, in display order. */
export const DEV_GROUPS = ['Components', 'Art and motion', 'Screen fixtures'] as const
export type DevGroup = (typeof DEV_GROUPS)[number]

interface DevPage {
  path: string
  name: string
  title: string
  description: string
  group: DevGroup
  component: () => Promise<RouteComponent>
  alias?: string
}

// Each page's title and description live here once: the shell heads the page with them and the
// index lists them, so a page never repeats its own name.
const DEV_PAGES: DevPage[] = [
  {
    path: 'ui-catalog',
    name: 'ui-catalog',
    title: 'UI catalog',
    description: 'Inspect components, theme tokens, and interaction states.',
    group: 'Components',
    component: () => import('@/core/views/UiCatalogView.vue'),
  },
  {
    path: 'animation-gallery',
    name: 'animation-gallery',
    title: 'Animation gallery',
    description: 'Play character animations, step through poses, and test overlays.',
    group: 'Art and motion',
    component: () => import('@/core/views/AnimationGalleryView.vue'),
  },
  {
    path: 'generator',
    name: 'generator-preview',
    title: 'Production rooms',
    description: 'Compare room artwork, production effects and Rush across tiers and sizes.',
    group: 'Art and motion',
    component: () => import('@/modules/rooms/views/ProductionRoomPreview.vue'),
  },
  {
    path: 'quest-places',
    name: 'quest-places-preview',
    title: 'Quest places',
    description: 'Inspect the six original APK quest-place plates and their card sizing.',
    group: 'Art and motion',
    component: () => import('@/modules/progression/views/QuestPlacesPreview.vue'),
  },
  {
    path: 'dweller-studio',
    name: 'dweller-studio',
    title: 'Dweller studio',
    description: 'Compare outfits, facial expressions and movement on two shared rigs.',
    group: 'Art and motion',
    component: () => import('@/modules/dwellers/dev/DwellerStudio.vue'),
  },
  {
    path: 'dweller-motion-lab',
    name: 'dweller-motion-lab',
    title: 'Dweller motion lab',
    description:
      'Preview modular dwellers and all six pet species in motion. Change gear, expressions and pet breeds.',
    group: 'Art and motion',
    component: () => import('@/modules/dwellers/dev/views/RigbyStudyPreview.vue'),
  },
  {
    path: 'living-vault',
    name: 'living-vault-lab',
    title: 'Living vault',
    description: 'Move dwellers between rooms and inspect their motion on each floor.',
    group: 'Art and motion',
    component: () => import('@/modules/dwellers/views/LivingVaultLab.vue'),
  },
  {
    path: 'asset-gallery',
    alias: 'assets',
    name: 'asset-gallery',
    title: 'Asset gallery',
    description: 'Browse creature, raider, pet, item, and dweller artwork.',
    group: 'Art and motion',
    component: () => import('@/core/views/AssetGalleryView.vue'),
  },
  {
    path: 'wasteland-scenes',
    name: 'wasteland-scenes-preview',
    title: 'Wasteland scenes',
    description: 'Compare expedition artwork and explorer framing.',
    group: 'Art and motion',
    component: () => import('@/modules/exploration/views/WastelandScenesPreview.vue'),
  },
  {
    path: 'terrain-atlas',
    name: 'terrain-atlas-preview',
    title: '3D terrain atlas',
    description:
      'Inspect blueprint-guided relief, erosion, rivers, biomes, generated roads and local fog in 3D.',
    group: 'Screen fixtures',
    component: () => import('@/modules/map/dev/RealisticTerrainPreview.vue'),
  },
  {
    path: 'map-marker-card',
    name: 'map-marker-card-preview',
    title: 'Map marker card',
    description: 'Inspect the site detail card and its dispatch roster.',
    group: 'Screen fixtures',
    component: () => import('@/modules/map/views/MapMarkerCardPreview.vue'),
  },
  {
    path: 'caravan-shop',
    name: 'caravan-shop-preview',
    title: 'Caravan shop',
    description: 'Inspect the visiting trader’s cart in town and away.',
    group: 'Screen fixtures',
    component: () => import('@/modules/caravan/views/CaravanShopPreview.vue'),
  },
]

/**
 * Dev-only pages, nested under one shell. The guard sits here, not at the spread: Vite replaces
 * `import.meta.env.DEV` with false in production builds, so the pages and their imports drop out
 * (the build check in the PR greps dist for them). Every record is public: a dev build has no
 * session to check against.
 */
export const devRoutes: RouteRecordRaw[] = !import.meta.env.DEV
  ? []
  : [
      {
        path: '/dev',
        meta: { public: true },
        component: () => import('@/core/views/dev/DevShell.vue'),
        children: [
          {
            path: '',
            name: 'dev-tools',
            meta: { public: true },
            component: () => import('@/core/views/DevToolsView.vue'),
          },
          ...DEV_PAGES.map(({ title, description, group, alias, ...page }) => ({
            ...page,
            ...(alias ? { alias } : {}),
            meta: { public: true, devTitle: title, devDescription: description, devGroup: group },
          })),
        ],
      },
    ]
