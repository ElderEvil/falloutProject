import type { RouteRecordRaw } from 'vue-router'

export const mapRoutes: RouteRecordRaw[] = [
  {
    path: '/terrain-atlas',
    name: 'terrain-atlas',
    // The dev shell owns this address locally. Production keeps old links under the session guard.
    alias: import.meta.env.PROD ? ['/dev/terrain-atlas'] : [],
    component: () => import('../dev/RealisticTerrainPreview.vue'),
  },
  {
    path: '/vault/:id/map',
    name: 'vault-map',
    component: () => import('../views/MapView.vue'),
  },
]
