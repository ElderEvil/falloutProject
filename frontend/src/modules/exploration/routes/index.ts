import type { RouteRecordRaw } from 'vue-router'

export const explorationRoutes: RouteRecordRaw[] = [
  {
    path: '/vault/:id/exploration',
    name: 'exploration',
    component: () => import('../views/ExplorationView.vue'),
  },
  {
    path: '/vault/:id/exploration/:explorationId',
    name: 'exploration-detail',
    component: () => import('../views/ExplorationDetailView.vue'),
    meta: { parentRoute: '/vault/:id/exploration' },
  },
]
