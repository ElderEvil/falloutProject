import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { DEV_GROUPS, type DevGroup } from '@/router/devRoutes'

export interface DevPageLink {
  path: string
  title: string
  description: string
  group: DevGroup
}

/** The /dev pages as the router knows them, grouped in index order. */
export function useDevPages() {
  const router = useRouter()
  return computed<DevPageLink[]>(() =>
    router
      .getRoutes()
      .filter((route) => typeof route.meta.devTitle === 'string' && !route.aliasOf)
      .map((route) => ({
        path: route.path,
        title: String(route.meta.devTitle),
        description: String(route.meta.devDescription),
        group: DEV_GROUPS.find((group) => group === route.meta.devGroup) ?? DEV_GROUPS[0],
      }))
      .sort((a, b) => DEV_GROUPS.indexOf(a.group) - DEV_GROUPS.indexOf(b.group))
  )
}
