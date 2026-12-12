import type { RouteRecordRaw } from 'vue-router'

// Eager load home view for fastest initial load
import HomeView from '../views/HomeView.vue'

const VaultView = () => import('../views/VaultView.vue')
const HappinessView = () => import('../views/HappinessView.vue')

export const vaultRoutes: RouteRecordRaw[] = [
  {
    path: '/visit/:host',
    name: 'vaultVisit',
    component: () => import('../views/VaultVisitView.vue'),
    meta: { hideFromNav: true },
  },
  {
    path: '/notifications',
    name: 'notifications',
    component: () => import('../views/NotificationsView.vue'),
    meta: { hideFromNav: true },
  },
  {
    path: '/',
    name: 'home',
    component: HomeView,
    meta: { hideFromNav: false },
  },
  {
    path: '/vault/:id',
    name: 'vault',
    component: VaultView,
    meta: { hideFromNav: true },
  },
  {
    path: '/vault/:id/happiness',
    name: 'happiness',
    component: HappinessView,
    meta: { hideFromNav: true, parentRoute: '/vault/:id' },
  },
]

export default vaultRoutes
