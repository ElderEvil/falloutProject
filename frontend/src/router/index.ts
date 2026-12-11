import { createRouter, createWebHistory, type RouteLocationNormalized } from 'vue-router'
import { useAuthStore } from '@/modules/auth/stores/auth'

// Module routes
import { authRoutes } from '@/modules/auth/routes'
import { vaultRoutes } from '@/modules/vault/routes'
import { profileRoutes } from '@/modules/profile/routes'
import { chatRoutes } from '@/modules/chat/routes'
import { explorationRoutes } from '@/modules/exploration/routes'
import { mapRoutes } from '@/modules/map/routes'
import { progressionRoutes } from '@/modules/progression/routes'
import { socialRoutes } from '@/modules/social/routes'
import { dwellersRoutes } from '@/modules/dwellers/routes'
import { storageRoutes } from '@/modules/storage/routes'
import { aiSettingsRoutes } from '@/modules/ai-settings/routes'
import { envoyRoutes } from '@/modules/envoy/routes'
import { contaminationTeamRoutes } from '@/modules/contamination-team/routes'
import { worldEventRoutes } from '@/modules/world-event/routes'
import { pvpRoutes } from '@/modules/pvp/routes'
import { caravanRoutes } from '@/modules/caravan/routes'

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    // Vault module routes (includes home, vault, happiness)
    ...vaultRoutes,
    // Dweller module routes
    ...dwellersRoutes,
    // Chat module routes
    ...chatRoutes,
    // Exploration module routes
    ...explorationRoutes,
    // Map module routes
    ...mapRoutes,
    // Storage module routes
    ...storageRoutes,
    // Envoy Terminal module routes (the old Trading Post path redirects here)
    ...envoyRoutes,
    // Contamination team module routes
    ...contaminationTeamRoutes,
    ...worldEventRoutes,
    ...pvpRoutes,
    ...caravanRoutes,
    // Progression module routes (training, quests, objectives)
    ...progressionRoutes,
    // Radio module routes
    // Social module routes (relationships)
    ...socialRoutes,
    // Profile module routes
    ...profileRoutes,
    // AI settings (admin)
    ...aiSettingsRoutes,
    // Auth module routes
    ...authRoutes,
    // Dev-only UI catalog — compiled out of production builds (import.meta.env.DEV
    // is statically replaced with false by Vite), never linked from any nav.
    ...(import.meta.env.DEV
      ? [
          {
            path: '/dev',
            name: 'dev-tools',
            // Dev-only build: no session to check against, never shipped.
            meta: { public: true },
            component: () => import('@/core/views/DevToolsView.vue'),
          },
          {
            path: '/dev/ui-catalog',
            name: 'ui-catalog',
            meta: {
              public: true,
              devTitle: 'UI catalog',
              devDescription: 'Inspect components, theme tokens, and interaction states.',
            },
            component: () => import('@/core/views/UiCatalogView.vue'),
          },
          {
            path: '/dev/animation-gallery',
            name: 'animation-gallery',
            meta: {
              public: true,
              devTitle: 'Animation gallery',
              devDescription: 'Play character animations, step through poses, and test overlays.',
            },
            component: () => import('@/core/views/AnimationGalleryView.vue'),
          },
          {
            path: '/dev/wasteland-scenes',
            name: 'wasteland-scenes-preview',
            meta: {
              public: true,
              devTitle: 'Wasteland scenes',
              devDescription: 'Compare expedition artwork and explorer framing.',
            },
            component: () => import('@/modules/exploration/views/WastelandScenesPreview.vue'),
          },
          {
            path: '/dev/asset-gallery',
            alias: '/dev/assets',
            name: 'asset-gallery',
            meta: {
              public: true,
              devTitle: 'Asset gallery',
              devDescription: 'Browse creature, raider, pet, item, and dweller artwork.',
            },
            component: () => import('@/core/views/AssetGalleryView.vue'),
          },
          {
            path: '/dev/map-marker-card',
            name: 'map-marker-card-preview',
            meta: {
              public: true,
              devTitle: 'Map marker card',
              devDescription: 'Inspect the site detail card and its dispatch roster.',
            },
            component: () => import('@/modules/map/views/MapMarkerCardPreview.vue'),
          },
          {
            path: '/dev/map-icons',
            name: 'map-icons-preview',
            meta: {
              public: true,
              devTitle: 'Map icons',
              devDescription: 'Compare the archetype marker art at close-up and production scale.',
            },
            component: () => import('@/modules/map/views/MapIconsPreview.vue'),
          },
          {
            path: '/dev/caravan-shop',
            name: 'caravan-shop-preview',
            meta: {
              public: true,
              devTitle: 'Caravan shop',
              devDescription: 'Inspect the visiting trader’s cart in town and away.',
            },
            component: () => import('@/modules/caravan/views/CaravanShopPreview.vue'),
          },
        ]
      : []),
    {
      path: '/about',
      name: 'about',
      // Public: the one page a signed-out visitor may read.
      meta: { public: true },
      // Lazy-load the AboutView component
      component: () => import('@/modules/profile/views/AboutView.vue'),
    },
    {
      // Every address the app does not know resolves here instead of rendering nothing.
      // Public on purpose: a typo is not an auth failure, even under default-deny.
      path: '/:pathMatch(.*)*',
      name: 'not-found',
      meta: { public: true },
      component: () => import('@/core/views/NotFoundView.vue'),
    },
  ],
})

/**
 * Default-deny: every route needs a session unless it opts out with `meta.public`.
 * A new route is therefore protected before anyone remembers to protect it.
 */
export async function authGuard(to: RouteLocationNormalized): Promise<true | string> {
  const authStore = useAuthStore()
  await authStore.initialization
  if (!to.meta.public && !authStore.isAuthenticated) {
    return '/login'
  }
  if (to.meta.requiresSuperuser && !authStore.isSuperuser) {
    return '/profile'
  }
  return true
}

router.beforeEach(authGuard)

export default router
