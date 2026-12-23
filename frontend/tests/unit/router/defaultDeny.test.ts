import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { createPinia, setActivePinia } from 'pinia'
import type { RouteLocationNormalized } from 'vue-router'

// The guard is the subject here, so the session is a plain mutable stub: no store, no API.
const session = { initialization: Promise.resolve(), isAuthenticated: false, isSuperuser: false }

vi.mock('@/modules/auth/stores/auth', () => ({ useAuthStore: () => session }))

import router, { authGuard } from '@/router'

/**
 * Every non-dev route a signed-out visitor may reach. Adding to this list is the review gate.
 * Dev-only routes are checked separately, so a production-mode build (where the router omits
 * them) cannot make this assertion drift.
 */
const REVIEWED_PUBLIC_ROUTES = [
  // auth entry points
  'login',
  'register',
  'forgot-password',
  'reset-password',
  'oauth-callback',
  'verify-email',
  // unsigned-in content and the unknown-address catch-all
  'about',
  'not-found',
]

/** The guard only reads `path` and `meta`; the rest of the normalized shape is noise. */
function normalized(meta: Record<string, unknown>, path = '/vault/1'): RouteLocationNormalized {
  return { path, meta, matched: [] } as unknown as RouteLocationNormalized
}

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
  session.isAuthenticated = false
  session.isSuperuser = false
})

describe('default-deny auth guard', () => {
  it('sends an anonymous visitor to /login from a route that declares nothing', async () => {
    expect(await authGuard(normalized({}))).toBe('/login')
  })

  it('lets an anonymous visitor read a public route', async () => {
    expect(await authGuard(normalized({ public: true }, '/login'))).toBe(true)
  })

  it('lets a signed-in visitor through a route that declares nothing', async () => {
    session.isAuthenticated = true

    expect(await authGuard(normalized({}))).toBe(true)
  })

  it('sends a signed-in non-superuser away from an admin route', async () => {
    session.isAuthenticated = true

    expect(await authGuard(normalized({ requiresSuperuser: true }, '/admin/ai-settings'))).toBe(
      '/profile'
    )
  })

  it('restricts the standalone terrain atlas to superusers', async () => {
    const atlas = router.resolve('/terrain-atlas?place=home')
    expect(atlas.name).toBe('terrain-atlas')
    expect(await authGuard(normalized(atlas.meta, atlas.path))).toBe('/login')
    session.isAuthenticated = true
    expect(await authGuard(normalized(atlas.meta, atlas.path))).toBe('/profile')
    session.isSuperuser = true
    expect(await authGuard(normalized(atlas.meta, atlas.path))).toBe(true)
  })

  it('protects a deep link the old opt-in guard would have opened', async () => {
    await router.push('/dweller/fake-id/chat')

    expect(router.currentRoute.value.path).toBe('/login')
  })
})

describe('public route inventory', () => {
  const isDevRoute = (path: string) =>
    import.meta.env.DEV && (path === '/dev' || path.startsWith('/dev/'))

  it('matches the reviewed list, so a new public route cannot slip in', () => {
    const declared = router
      .getRoutes()
      .filter((route) => route.meta.public === true && !isDevRoute(String(route.path)))
      .map((route) => route.name)

    expect(new Set(declared)).toEqual(new Set(REVIEWED_PUBLIC_ROUTES))
  })

  it('keeps every dev-only route public, since a dev build has no session to check', () => {
    const closed = router
      .getRoutes()
      .filter((route) => isDevRoute(String(route.path)) && route.meta.public !== true)
      .map((route) => route.name)

    expect(closed).toEqual([])
  })

  it('keeps no route on the retired opt-in flag', () => {
    const optIn = router.getRoutes().filter((route) => 'requiresAuth' in route.meta)

    expect(optIn).toEqual([])
  })
})
