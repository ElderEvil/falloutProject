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
import { caravanRoutes } from '@/modules/caravan/routes'
import { devRoutes } from './devRoutes'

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
    // Dev-only previews (compiled out of production builds), never linked from any nav.
    ...devRoutes,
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
