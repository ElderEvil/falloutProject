/**
 * Fixture for the illustrated-atlas prototype (`/dev/illustrated-map`). Dev-only:
 * no backend, no persistence. Coordinates live in a 1600 × 1000 authored canvas;
 * production proposes the same 0–100 registry space scaled to the atlas plate.
 */

export type ChartState = 'uncharted' | 'rumored' | 'charted'
export type SiteKind = 'settlements' | 'industry' | 'signals' | 'ruins' | 'vaults' | 'caches'
export type FilterId = 'all' | SiteKind
export type SiteFamily =
  | 'home'
  | 'civil'
  | 'industry'
  | 'knowledge'
  | 'spectacle'
  | 'threat'
  | 'exploring'
export type ScenarioId = 'early' | 'progress' | 'unveiled'

export interface AtlasRegion {
  id: string
  name: string
  epithet: string
  subtitle: string
  lore: string
  path: string
  label: { x: number; y: number }
}

export interface AtlasMarker {
  id: string
  name: string
  regionId: string
  x: number
  y: number
  kind: SiteKind | 'explorer'
  family: SiteFamily
  icon: string
  status: string
  description: string
  home?: boolean
  raidable?: boolean
  collectible?: { label: string; found: number; total: number }
}

export interface AtlasTrail {
  id: string
  from: string
  to: string
  points: [number, number][]
}

export const ATLAS_WORLD = { width: 1600, height: 1000 } as const

export const ATLAS_REGIONS: readonly AtlasRegion[] = [
  {
    id: 'juniper',
    name: 'Juniper Reach',
    epithet: 'Old growth over suburb bones',
    subtitle: 'Pine country',
    lore: 'Pine roots split the old streets open. A clinic still flies a faded cross over one of them, and the woods keep the rest of the suburb to themselves.',
    path: 'M 150 244 C 166 180 222 132 296 112 C 352 96 426 100 488 118 C 540 132 596 150 632 196 C 654 224 660 262 640 296 C 624 326 590 338 584 368 C 574 408 526 436 468 444 C 420 452 374 434 332 452 C 292 468 240 448 206 414 C 170 380 138 342 138 296 C 138 274 142 258 150 244 Z',
    label: { x: 395, y: 205 },
  },
  {
    id: 'rust',
    name: 'The Rust Belt',
    epithet: 'Foundries that never finished closing',
    subtitle: 'Stack country',
    lore: 'Foundry stacks lean over hills of slag. The machines are quiet, but a few lamps still blink in shifts nobody admits to working.',
    path: 'M 686 200 C 726 148 790 118 864 112 C 922 106 980 106 1032 126 C 1070 140 1104 154 1114 190 C 1124 226 1092 252 1108 286 C 1124 320 1104 356 1068 370 C 1030 384 1008 400 962 414 C 912 428 862 432 812 422 C 760 412 718 388 694 352 C 670 316 662 282 670 246 C 674 228 678 214 686 200 Z',
    label: { x: 895, y: 180 },
  },
  {
    id: 'saltmarsh',
    name: 'Saltmarsh',
    epithet: 'The tide keeps its own survey',
    subtitle: 'Tidal county',
    lore: 'Marsh grass and tidal creeks swallow the shoreline. People out here read the water better than any paper map ever managed.',
    path: 'M 1176 226 C 1210 188 1268 162 1326 158 C 1378 154 1426 164 1466 192 C 1502 218 1516 262 1508 304 C 1500 348 1466 372 1478 410 C 1488 442 1448 460 1404 454 C 1358 448 1330 462 1284 448 C 1240 434 1210 410 1192 376 C 1178 346 1150 330 1150 292 C 1150 266 1160 244 1176 226 Z',
    label: { x: 1328, y: 225 },
  },
  {
    id: 'ashen',
    name: 'The Ashen Flats',
    epithet: 'Where the glass still catches light',
    subtitle: 'Glass & ash',
    lore: 'A pale plain left behind by a war nobody remembers. Craters are the only landmarks, and they all look alike at noon.',
    path: 'M 176 520 C 218 478 280 458 336 468 C 380 476 414 490 456 486 C 492 482 528 500 552 528 C 574 556 572 596 558 630 C 544 664 560 700 540 740 C 518 784 474 810 434 832 C 394 854 348 880 302 880 C 258 880 218 858 194 822 C 170 786 136 754 128 710 C 122 674 146 640 150 604 C 154 570 156 542 176 520 Z',
    label: { x: 340, y: 550 },
  },
  {
    id: 'divide',
    name: 'The Divide',
    epithet: 'Chalk, wash, and stubborn crossings',
    subtitle: 'Dry wash country',
    lore: 'A country cut by dry washes and chalk cliffs. Caravans learn the crossings before they learn the names of the places along them.',
    path: 'M 646 550 C 678 510 722 480 770 482 C 814 484 844 506 888 496 C 930 486 968 498 1000 526 C 1032 554 1056 584 1056 626 C 1058 666 1048 704 1028 740 C 1010 776 986 814 944 840 C 906 864 866 892 820 886 C 776 880 746 850 710 836 C 674 822 634 814 614 780 C 594 746 588 708 598 672 C 608 632 628 578 646 550 Z',
    label: { x: 815, y: 830 },
  },
  {
    id: 'stackyards',
    name: 'The Stackyards',
    epithet: 'A city stacked and wired together',
    subtitle: 'Scaffold district',
    lore: 'Scavenged frames piled toward the sky, held together with wire and nerve. If something exists, somebody here has found a use for it.',
    path: 'M 1136 534 C 1174 492 1228 470 1284 474 C 1334 478 1376 496 1410 526 C 1444 556 1492 580 1500 628 C 1508 674 1498 710 1474 744 C 1450 778 1432 822 1388 844 C 1344 866 1298 890 1252 880 C 1208 870 1178 840 1144 816 C 1110 792 1090 754 1092 712 C 1094 670 1104 630 1114 598 C 1122 572 1124 550 1136 534 Z',
    label: { x: 1310, y: 550 },
  },
]

export const HOME_ID = 'home'
export const EXPLORER_ID = 'party-1'
export const RAID_TARGET_ID = 'vault-12'
export const EXPEDITION_TARGET_ID = 'coyote-wash'
export const COLLECTIBLE_ID = 'cache-03'

export const ATLAS_MARKERS: readonly AtlasMarker[] = [
  {
    id: HOME_ID,
    name: 'Vault 42',
    regionId: 'divide',
    x: 765,
    y: 600,
    kind: 'vaults',
    family: 'home',
    icon: 'mdi:cog',
    status: 'Home vault',
    description: 'Your vault. Thirty-eight dwellers, four floors below the chalk line.',
    home: true,
  },
  {
    id: 'juniper-clinic',
    name: 'Juniper Clinic',
    regionId: 'juniper',
    x: 305,
    y: 320,
    kind: 'settlements',
    family: 'civil',
    icon: 'mdi:hospital-building',
    status: 'Settlement · visited',
    description:
      'A working clinic in the old veterinary school. The green cross is repainted every spring.',
  },
  {
    id: 'sawmill',
    name: 'Sawmill Camp',
    regionId: 'juniper',
    x: 515,
    y: 365,
    kind: 'ruins',
    family: 'spectacle',
    icon: 'mdi:tent',
    status: 'Ruins · scavenged',
    description: 'A small camp built around a blade that has not turned in decades.',
  },
  {
    id: 'foundry',
    name: 'Slagworks 3',
    regionId: 'rust',
    x: 820,
    y: 300,
    kind: 'industry',
    family: 'industry',
    icon: 'mdi:factory',
    status: 'Industry · hazardous',
    description:
      'One furnace still cycles on its own schedule. Scavengers time their visits between heats.',
  },
  {
    id: 'relay',
    name: 'Relay K-9',
    regionId: 'rust',
    x: 1005,
    y: 250,
    kind: 'signals',
    family: 'knowledge',
    icon: 'mdi:radio-tower',
    status: 'Signal · broadcasting',
    description:
      'A pre-war relay mast that repeats the same weather bulletin every eleven minutes.',
  },
  {
    id: 'tidewater',
    name: 'Tidewater Camp',
    regionId: 'saltmarsh',
    x: 1315,
    y: 330,
    kind: 'settlements',
    family: 'civil',
    icon: 'mdi:storefront',
    status: 'Rumored settlement',
    description:
      'Reports say the camp trades in salt and smoke. Nobody has charted the creeks around it.',
  },
  {
    id: 'glass-crater',
    name: 'Glasslight Crater',
    regionId: 'ashen',
    x: 340,
    y: 700,
    kind: 'ruins',
    family: 'spectacle',
    icon: 'mdi:image-filter-hdr',
    status: 'Uncharted landmark',
    description: 'A crater floor fused to glass. The field notes stop before the rim.',
  },
  {
    id: COLLECTIBLE_ID,
    name: 'Survey Cache 03',
    regionId: 'divide',
    x: 665,
    y: 715,
    kind: 'caches',
    family: 'spectacle',
    icon: 'mdi:treasure-chest',
    status: 'Collectible cache',
    description: 'A survey team hid a sealed case under the wash bank. Two of four found.',
    collectible: { label: 'Pre-war survey caches', found: 2, total: 4 },
  },
  {
    id: EXPEDITION_TARGET_ID,
    name: 'Coyote Wash',
    regionId: 'divide',
    x: 925,
    y: 742,
    kind: 'ruins',
    family: 'spectacle',
    icon: 'mdi:map-marker-star',
    status: 'Expedition site · 2 rooms',
    description: 'A collapsed water station in the lower wash. A party is already on the trail.',
  },
  {
    id: EXPLORER_ID,
    name: 'Ada & Max',
    regionId: 'divide',
    x: 850,
    y: 648,
    kind: 'explorer',
    family: 'exploring',
    icon: 'mdi:account-group',
    status: 'Outbound · Coyote Wash',
    description: 'Two explorers and a pack mule, half a mile from the wash crossing.',
  },
  {
    id: RAID_TARGET_ID,
    name: 'Vault 12',
    regionId: 'stackyards',
    x: 1260,
    y: 655,
    kind: 'vaults',
    family: 'threat',
    icon: 'mdi:cog',
    status: 'Raid inbound · 18 min',
    description:
      'Another overseer’s vault. Their raiding party is already inside your charted country.',
    raidable: true,
  },
  {
    id: 'bazaar',
    name: 'Stackyard Bazaar',
    regionId: 'stackyards',
    x: 1175,
    y: 790,
    kind: 'settlements',
    family: 'civil',
    icon: 'mdi:storefront',
    status: 'Settlement · open',
    description: 'Three floors of stalls bolted into a collapsed scaffold. Bring caps.',
  },
]

export const ATLAS_TRAILS: readonly AtlasTrail[] = [
  {
    id: 'home-clinic',
    from: HOME_ID,
    to: 'juniper-clinic',
    points: [
      [765, 600],
      [700, 540],
      [620, 480],
      [545, 430],
      [430, 370],
      [350, 335],
      [305, 320],
    ],
  },
  {
    id: 'clinic-sawmill',
    from: 'juniper-clinic',
    to: 'sawmill',
    points: [
      [305, 320],
      [390, 332],
      [460, 348],
      [515, 365],
    ],
  },
  {
    id: 'home-foundry',
    from: HOME_ID,
    to: 'foundry',
    points: [
      [765, 600],
      [745, 520],
      [720, 445],
      [725, 380],
      [770, 335],
      [820, 300],
    ],
  },
  {
    id: 'foundry-relay',
    from: 'foundry',
    to: 'relay',
    points: [
      [820, 300],
      [900, 278],
      [960, 262],
      [1005, 250],
    ],
  },
  {
    id: 'relay-tidewater',
    from: 'relay',
    to: 'tidewater',
    points: [
      [1005, 250],
      [1090, 280],
      [1180, 318],
      [1250, 330],
      [1315, 330],
    ],
  },
  {
    id: 'home-coyote',
    from: HOME_ID,
    to: EXPEDITION_TARGET_ID,
    points: [
      [765, 600],
      [825, 625],
      [875, 672],
      [925, 742],
    ],
  },
  {
    id: 'home-cache',
    from: HOME_ID,
    to: COLLECTIBLE_ID,
    points: [
      [765, 600],
      [715, 648],
      [685, 682],
      [665, 715],
    ],
  },
  {
    id: 'home-vault12',
    from: HOME_ID,
    to: RAID_TARGET_ID,
    points: [
      [765, 600],
      [850, 580],
      [930, 595],
      [1010, 625],
      [1090, 648],
      [1170, 650],
      [1260, 655],
    ],
  },
  {
    id: 'vault12-bazaar',
    from: RAID_TARGET_ID,
    to: 'bazaar',
    points: [
      [1260, 655],
      [1225, 715],
      [1195, 755],
      [1175, 790],
    ],
  },
  {
    id: 'home-glass',
    from: HOME_ID,
    to: 'glass-crater',
    points: [
      [765, 600],
      [680, 630],
      [590, 650],
      [500, 675],
      [420, 690],
      [340, 700],
    ],
  },
]

export const SITE_FILTERS: readonly { id: FilterId; label: string }[] = [
  { id: 'all', label: 'All sites' },
  { id: 'settlements', label: 'Settlements' },
  { id: 'industry', label: 'Industry' },
  { id: 'signals', label: 'Signals' },
  { id: 'ruins', label: 'Ruins' },
  { id: 'vaults', label: 'Vaults' },
  { id: 'caches', label: 'Caches' },
]

export const CHART_SCENARIOS: readonly {
  id: ScenarioId
  label: string
  states: Readonly<Record<string, ChartState>>
}[] = [
  {
    id: 'early',
    label: 'Early survey',
    states: {
      juniper: 'rumored',
      rust: 'rumored',
      saltmarsh: 'uncharted',
      ashen: 'uncharted',
      divide: 'charted',
      stackyards: 'uncharted',
    },
  },
  {
    id: 'progress',
    label: 'Partly charted',
    states: {
      juniper: 'charted',
      rust: 'charted',
      saltmarsh: 'rumored',
      ashen: 'uncharted',
      divide: 'charted',
      stackyards: 'charted',
    },
  },
  {
    id: 'unveiled',
    label: 'Fully charted',
    states: {
      juniper: 'charted',
      rust: 'charted',
      saltmarsh: 'charted',
      ashen: 'charted',
      divide: 'charted',
      stackyards: 'charted',
    },
  },
]

export const REGION_FOCUS_PREFIX = 'region-'

export const FOCUS_IDS = [
  ...ATLAS_MARKERS.map((marker) => marker.id),
  ...ATLAS_REGIONS.map((region) => `${REGION_FOCUS_PREFIX}${region.id}`),
] as const

export type FocusId = (typeof FOCUS_IDS)[number]

export function regionFocusId(regionId: string): FocusId {
  return `${REGION_FOCUS_PREFIX}${regionId}`
}

/** Distance along a trail's polyline in atlas units. */
export function pathLength(points: readonly [number, number][]): number {
  let total = 0
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    if (!a || !b) continue
    total += Math.hypot(b[0] - a[0], b[1] - a[1])
  }
  return total
}

/** Whole hours on foot for a charted trail, for the prototype's preview label. */
export function travelHours(points: readonly [number, number][]): number {
  return Math.max(1, Math.round(pathLength(points) / 170))
}

interface TrailEdge {
  next: string
  trail: AtlasTrail
  reverse: boolean
}

/** Dijkstra over the authored trail graph; returns the ordered points from `from` to `to`. */
export function routeBetween(
  trails: readonly AtlasTrail[],
  from: string,
  to: string
): [number, number][] | null {
  if (from === to) return []
  const edges = new Map<string, TrailEdge[]>()
  const connect = (a: string, edge: TrailEdge) => {
    const list = edges.get(a)
    if (list) list.push(edge)
    else edges.set(a, [edge])
  }
  for (const trail of trails) {
    connect(trail.from, { next: trail.to, trail, reverse: false })
    connect(trail.to, { next: trail.from, trail, reverse: true })
  }

  const costs = new Map<string, number>([[from, 0]])
  const previous = new Map<string, { at: string; trail: AtlasTrail; reverse: boolean }>()
  const settled = new Set<string>()

  while (true) {
    let current: string | null = null
    let currentCost = Number.POSITIVE_INFINITY
    for (const [node, cost] of costs) {
      if (settled.has(node) || cost >= currentCost) continue
      current = node
      currentCost = cost
    }
    if (current === null) break
    if (current === to) break
    settled.add(current)
    for (const edge of edges.get(current) ?? []) {
      if (settled.has(edge.next)) continue
      const nextCost = currentCost + pathLength(edge.trail.points)
      if (nextCost >= (costs.get(edge.next) ?? Number.POSITIVE_INFINITY)) continue
      costs.set(edge.next, nextCost)
      previous.set(edge.next, {
        at: current,
        trail: edge.trail,
        reverse: edge.reverse,
      })
    }
  }

  const steps: { trail: AtlasTrail; reverse: boolean }[] = []
  let cursor = to
  while (cursor !== from) {
    const step = previous.get(cursor)
    if (!step) return null
    steps.push({ trail: step.trail, reverse: step.reverse })
    cursor = step.at
  }
  steps.reverse()

  const points: [number, number][] = []
  for (const step of steps) {
    const segment = step.reverse ? [...step.trail.points].reverse() : step.trail.points
    for (const point of points.length === 0 ? segment : segment.slice(1)) {
      points.push([point[0], point[1]])
    }
  }
  return points
}
