import type { RouteRecordRaw } from 'vue-router'

export const caravanRoutes: RouteRecordRaw[] = [
  {
    path: '/vault/:id/caravan',
    name: 'VaultCaravan',
    component: () => import('./views/CaravanView.vue'),
    meta: { parentRoute: '/vault/:id' },
  },
]
