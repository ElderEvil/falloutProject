import { describe, expect, it } from 'vite-plus/test'
import { mount } from '@vue/test-utils'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import gridImages from '@/modules/rooms/models/roomGridImages.json'
import {
  getKnownRoomSceneAspect,
  getRoomDetailScene,
  getRoomGridScene,
  getRoomIconScene,
  getRoomSceneMotion,
  roomMotionBox,
  ARENA_DETAIL_SCENES,
  RESPONSE_DETAIL_SCENES,
} from '@/modules/rooms/models/roomScenes'
import { getRoomImageUrl } from '@/core/utils/image'
import RoomPreviewSection from '@/modules/rooms/components/RoomPreviewSection.vue'
import RoomGridCell from '@/modules/rooms/components/RoomGridCell.vue'
import type { Room } from '@/modules/rooms/models/room'

const arena = { name: 'Arena', category: 'arena', tier: 1 }

const arenaRoom = (tier: number) =>
  ({
    ...arena,
    tier,
    id: 'arena-1',
    size: 6,
    size_min: 6,
    image_url: '/static/room_images/arena.webp',
  }) as Room

const webpDimensions = (bytes: Buffer) => {
  let offset = 12
  while (offset + 8 <= bytes.length) {
    const chunk = bytes.toString('ascii', offset, offset + 4)
    const size = bytes.readUInt32LE(offset + 4)
    if (chunk === 'VP8X')
      return {
        width: 1 + bytes.readUIntLE(offset + 12, 3),
        height: 1 + bytes.readUIntLE(offset + 15, 3),
      }
    if (chunk === 'VP8 ')
      return {
        width: bytes.readUInt16LE(offset + 14) & 0x3fff,
        height: bytes.readUInt16LE(offset + 16) & 0x3fff,
      }
    offset += 8 + size + (size % 2)
  }
  throw new Error('WebP dimensions not found')
}

const mountGridCell = (room: Room) =>
  mount(RoomGridCell, {
    props: {
      room,
      showRoomImages: true,
      isPowerOutage: false,
      selected: false,
      isDraggingOver: false,
      highlighted: false,
      merged: false,
    },
    global: {
      stubs: { RoomDwellers: true, TooltipLabel: { template: '<div><slot /></div>' } },
    },
  })

describe('room detail scene roles', () => {
  it.each([
    [3, false],
    [1, true],
  ])('draws a %i-unit corridor from its scene, icon-only: %s', (size, iconOnly) => {
    const room = { ...arenaRoom(1), name: 'Corridor', category: 'Misc.', size, size_min: size }
    const scene = '/assets/room-scenes/corridor-v2.webp'
    expect(getRoomDetailScene(room)).toBe(scene)
    const cell = mountGridCell(room)
    expect(cell.get('img').attributes('src')).toBe(gridImages[scene])
    expect(cell.find('.small-cell-icon').exists()).toBe(iconOnly)
  })

  it('shows the lift doors without a label, and the icon when their art is missing', async () => {
    const lift = { ...arenaRoom(1), name: 'Elevator', category: 'Misc.', size: 1, size_min: 1 }
    const cell = mountGridCell(lift as Room)
    const strip = cell.get('[data-elevator-doors]')
    expect(strip.attributes('src')).toBe('/assets/room-scenes/elevator-doors.webp')
    expect(cell.find('.small-cell-icon').exists()).toBe(false)
    expect(cell.find('.room-info-overlay').exists()).toBe(false)

    await strip.trigger('error')
    expect(cell.find('[data-elevator-doors]').exists()).toBe(false)
    expect(cell.find('.small-cell-icon').exists()).toBe(true)
  })

  it('ships every grid variant under a filename matching its content hash', () => {
    for (const url of Object.values(gridImages)) {
      const bytes = readFileSync(`public${String(url)}`)
      const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 16)
      expect(url).toBe(`/assets/room-grid/${hash}.webp`)
      expect(bytes.toString('ascii', 8, 12)).toBe('WEBP')
    }
  })

  it('ships compact WebP grid artwork for the LCP image and curated scenes', () => {
    for (const room of [
      arenaRoom(1),
      {
        ...arenaRoom(1),
        name: 'Vault Door',
        category: 'misc',
        image_url: '/static/room_images/Vault Door Adv.png',
      },
    ]) {
      const url = getRoomGridScene(room)
      expect(url).toMatch(/^\/assets\/room-grid\/.+\.webp$/)
      const bytes = readFileSync(`public${url}`)
      expect(bytes.toString('ascii', 8, 12)).toBe('WEBP')
      expect(bytes.length).toBeLessThan(40000)
      const { width, height } = webpDimensions(bytes)
      expect(width).toBeLessThanOrEqual(768)
      expect(height).toBeLessThanOrEqual(256)
    }
  })

  it('keeps unknown room artwork on its existing URL', () => {
    expect(
      getRoomGridScene({
        ...arenaRoom(1),
        name: 'Custom',
        category: 'custom',
        image_url: '/static/custom.png',
      })
    ).toBeNull()
  })

  it.each([3, 6, 9])('renders the response room artwork at footprint %i', (size) => {
    const room = {
      ...arenaRoom(1),
      name: 'Response Station',
      category: 'response',
      size,
      size_min: 3,
      image_url: `/static/room_images/response-bay-size-${size}.webp`,
    } as Room
    expect(getRoomDetailScene(room)).toBe(RESPONSE_DETAIL_SCENES[size])
    expect(mountGridCell(room).get('img').attributes('src')).toBe(getRoomGridScene(room))
  })

  it.each([3, 6, 9])(
    'ships size-%i artwork at its native footprint ratio with matching fallback',
    (size) => {
      const bytes = readFileSync(`public${RESPONSE_DETAIL_SCENES[size]}`)
      expect(bytes.toString('ascii', 0, 4)).toBe('RIFF')
      expect(bytes.toString('ascii', 8, 12)).toBe('WEBP')
      expect(bytes.readUInt16LE(26) & 0x3fff).toBe((724 * size) / 3)
      expect(bytes.readUInt16LE(28) & 0x3fff).toBe(724)
      expect(
        bytes.equals(
          readFileSync(`../backend/app/static/room_images/response-bay-size-${size}.webp`)
        )
      ).toBe(true)
    }
  )

  it.each([
    ['Vault Door', 6],
    ['Elevator', 1],
    ['Elevator', 3],
    ["Overseer's Office", 6],
  ])('keeps the current sprite for %s (size %i), whose pack scene reads worse', (name, size) => {
    const room = { ...arenaRoom(1), name, category: 'Misc.', size, size_min: size }
    expect(getRoomDetailScene(room as Room)).toBeNull()
  })

  it('uses the extracted APK scenes and icons for every canonical room footprint', () => {
    const manifest = JSON.parse(
      readFileSync('public/assets/room-scenes/apk/manifest.json', 'utf8')
    ) as {
      rooms: {
        room: string
        assets: { tier: number; size: number; file: string; width: number; height: number }[]
      }[]
      icons: { room: string | null; file: string }[]
    }
    const keepsSprite = ['Vault Door', 'Elevator', "Overseer's Office"]
    for (const entry of manifest.rooms) {
      if (keepsSprite.includes(entry.room)) continue
      for (const asset of entry.assets) {
        const room = {
          ...arenaRoom(asset.tier),
          name: entry.room,
          category: 'production',
          size: asset.size,
          size_min: 3,
          room_style: 'default',
        } as Room
        expect(getRoomDetailScene(room)).toBe(asset.file)
        expect(getRoomGridScene(room)).toMatch(/^\/assets\/room-grid\/.+\.webp$/)
        expect(readFileSync(`public${asset.file}`).length).toBeGreaterThan(0)
      }
    }
    for (const icon of manifest.icons) {
      if (!icon.room) continue
      const resolved = getRoomIconScene({ name: icon.room })
      if (resolved) expect(readFileSync(`public${resolved}`).length).toBeGreaterThan(0)
    }
    expect(getRoomIconScene({ name: 'Power Generator' })).toBe(
      '/assets/room-scenes/apk/icons/power-generator.png'
    )
    expect(getRoomIconScene({ name: 'Vault Door' })).toBeNull()
    expect(getRoomIconScene({ name: 'Custom' })).toBeNull()
  })

  it('knows APK scene aspect ratios before the image loads', () => {
    expect(
      getKnownRoomSceneAspect('/assets/room-scenes/apk/scenes/power-generator-t2-s6.webp')
    ).toBeCloseTo(3.06, 2)
    expect(
      getKnownRoomSceneAspect('/assets/room-scenes/apk/scenes/classroom-t3-s9.webp')
    ).toBeCloseTo(4.59, 2)
    expect(getKnownRoomSceneAspect('/static/room_images/arena.webp')).toBeNull()
    expect(getKnownRoomSceneAspect(null)).toBeNull()
  })

  it('keeps themed room variants on their configured image_url fallback', () => {
    const diner = {
      ...arenaRoom(3),
      name: 'Diner',
      category: 'production',
      size: 9,
      size_min: 3,
      room_style: 'party',
      image_url: '/static/room_images/FOS Diner Party.png',
    } as Room
    expect(getRoomDetailScene(diner)).toBeNull()
    expect(getRoomGridScene(diner)).toBe(gridImages[diner.image_url!])
    expect(getRoomDetailScene({ ...diner, room_style: 'default' })).toBe(
      '/assets/room-scenes/apk/scenes/diner-t3-s9.webp'
    )
  })

  it.each([1, 2, 3])('uses compact Arena artwork in the grid at tier %i', (tier) => {
    const room = arenaRoom(tier)
    expect(mountGridCell(room).get('img').attributes('src')).toBe(getRoomGridScene(room))
  })

  it('uses the curated Arena scene for supported tiers and falls back for unknown catalog entries', () => {
    for (const tier of [1, 2, 3])
      expect(getRoomDetailScene({ ...arena, tier })).toBe(ARENA_DETAIL_SCENES[tier])
    expect(new Set([1, 2, 3].map((tier) => getRoomDetailScene({ ...arena, tier })))).toHaveProperty(
      'size',
      3
    )
    expect(getRoomDetailScene({ ...arena, tier: 4 })).toBeNull()
    expect(getRoomDetailScene({ ...arena, category: 'production' })).toBeNull()
    expect(getRoomDetailScene({ ...arena, name: 'Custom' })).toBeNull()
    expect(getRoomDetailScene(null)).toBeNull()
  })

  it.each([1, 2, 3])('records valid tier-%i art and matching manifest metadata', (tier) => {
    const path = ARENA_DETAIL_SCENES[tier]
    const bytes = readFileSync(`public${path}`)
    expect(bytes.toString('ascii', 0, 4)).toBe('RIFF')
    expect(bytes.toString('ascii', 8, 12)).toBe('WEBP')
    expect(bytes.toString('ascii', 12, 16)).toBe('VP8 ')
    const manifest = JSON.parse(readFileSync('public/assets/room-scenes/manifest.json', 'utf8'))
    const asset = manifest.assets.find((entry: { path: string }) => entry.path === path)
    expect(asset.tiers).toEqual([tier])
    expect(asset.width / asset.height).toBe(3)
    expect(asset.safe_crop).toEqual([0, 0, 1, 1])
    expect(bytes.readUInt16LE(26) & 0x3fff).toBe(asset.width)
    expect(bytes.readUInt16LE(28) & 0x3fff).toBe(asset.height)
    expect(asset.actor_anchors).toEqual([
      [0.35, 0.8],
      [0.65, 0.8],
    ])
  })

  it('tries the configured and compact artwork before showing the empty placeholder', async () => {
    const wrapper = mount(RoomPreviewSection, {
      props: {
        roomName: 'Arena',
        roomImageUrl: ARENA_DETAIL_SCENES[1],
        imageUrl: '/static/grid.png',
        roomUnits: 6,
        dwellerCapacity: 2,
        assignedDwellers: [],
      },
    })
    expect(wrapper.find('img').attributes('src')).toBe(ARENA_DETAIL_SCENES[1])
    await wrapper.find('img').trigger('error')
    expect(wrapper.find('img').attributes('src')).toBe(getRoomImageUrl('/static/grid.png'))
    await wrapper.find('img').trigger('error')
    expect(wrapper.get('img').attributes('src')).toBe(getRoomGridScene(arenaRoom(1)))
    await wrapper.get('img').trigger('error')
    expect(wrapper.text()).toContain('No Image Available')
    await wrapper.setProps({ roomImageUrl: '/new-scene.webp' })
    expect(wrapper.find('img').attributes('src')).toBe('/new-scene.webp')
  })

  it('falls back through the grid sprite and then hides the image in a room grid cell', async () => {
    const wrapper = mountGridCell(arenaRoom(1))
    expect(wrapper.get('img').attributes('src')).toBe(getRoomGridScene(arenaRoom(1)))
    await wrapper.get('img').trigger('error')
    expect(wrapper.get('img').attributes('src')).toBe(ARENA_DETAIL_SCENES[1])
    await wrapper.get('img').trigger('error')
    expect(wrapper.get('img').attributes('src')).toBe(
      getRoomImageUrl('/static/room_images/arena.webp')
    )
    await wrapper.get('img').trigger('error')
    expect(wrapper.find('img').exists()).toBe(false)
  })
})
describe('room scene motion overlays', () => {
  const withReducedMotion = (reduce: boolean) => {
    const original = window.matchMedia
    window.matchMedia = ((query: string) => ({
      matches: reduce && query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia
    return () => {
      window.matchMedia = original
    }
  }

  it('fits motion boxes to exact and cover-cropped scene frames', () => {
    const motion = {
      file: '/assets/motion.test.webp',
      x: 0.5,
      y: 0.25,
      width: 0.2,
      height: 0.1,
      duration_ms: 1000,
    }
    expect(roomMotionBox(motion, 1.5, 300, 200)).toEqual({
      left: 150,
      top: 50,
      width: 60,
      height: 20,
    })
    const cropped = roomMotionBox(motion, 1.5, 90, 104)!
    expect(cropped.left).toBeCloseTo(45, 5)
    expect(cropped.top).toBeCloseTo(26, 5)
    expect(cropped.width).toBeCloseTo(31.2, 5)
    expect(cropped.height).toBeCloseTo(10.4, 5)
    expect(roomMotionBox(motion, 1.5, 0, 104)).toBeNull()
    expect(roomMotionBox(motion, 1.5, 300, 0)).toBeNull()
  })

  it('ships looping WebP motion overlays for every animated manifest asset', () => {
    const manifest = JSON.parse(
      readFileSync('public/assets/room-scenes/apk/manifest.json', 'utf8')
    ) as {
      rooms: {
        assets: {
          file: string
          motion?: {
            file: string
            x: number
            y: number
            width: number
            height: number
            duration_ms: number
          }
        }[]
      }[]
    }
    const animated = manifest.rooms.flatMap((room) => room.assets).filter((asset) => asset.motion)
    expect(animated.length).toBeGreaterThan(0)
    // The spinning pole renders as a checkerboard, so the barbershop stays still.
    expect(animated.filter((asset) => asset.file.includes('barbershop'))).toEqual([])
    for (const asset of animated) {
      const motion = asset.motion!
      expect(getRoomSceneMotion(asset.file)).toEqual({
        file: motion.file,
        x: motion.x,
        y: motion.y,
        width: motion.width,
        height: motion.height,
        duration_ms: motion.duration_ms,
      })
      expect(motion.x).toBeGreaterThanOrEqual(0)
      expect(motion.y).toBeGreaterThanOrEqual(0)
      expect(motion.x + motion.width).toBeLessThanOrEqual(1.00001)
      expect(motion.y + motion.height).toBeLessThanOrEqual(1.00001)
      expect(motion.duration_ms).toBeGreaterThan(0)
      const bytes = readFileSync(`public${motion.file}`)
      expect(bytes.toString('ascii', 0, 4)).toBe('RIFF')
      expect(bytes.toString('ascii', 8, 12)).toBe('WEBP')
      expect(bytes.includes(Buffer.from('ANIM'))).toBe(true)
    }
    expect(getRoomSceneMotion('/static/room_images/arena.webp')).toBeNull()
    expect(getRoomSceneMotion(null)).toBeNull()
  })

  it('shows the looping motion overlay in grid cells and room previews', () => {
    const restore = withReducedMotion(false)
    try {
      const armory = {
        ...arenaRoom(1),
        name: 'Armory',
        category: 'production',
        size: 3,
        size_min: 3,
        image_url: null,
      } as Room
      const scene = getRoomDetailScene(armory)!
      const motion = getRoomSceneMotion(scene)!
      expect(motion).not.toBeNull()

      const cell = mountGridCell(armory)
      expect(cell.get('img').attributes('src')).toBe(getRoomGridScene(armory))
      expect(cell.get('.room-scene-motion-image').attributes('src')).toBe(motion.file)

      const preview = mount(RoomPreviewSection, {
        props: {
          roomName: 'Armory',
          imageUrl: null,
          roomImageUrl: scene,
          roomUnits: 3,
          dwellerCapacity: 1,
          assignedDwellers: [],
        },
      })
      expect(preview.get('.room-scene-motion-image').attributes('src')).toBe(motion.file)
    } finally {
      restore()
    }
  })

  it('stops the props when the Living vault setting is off', () => {
    const restore = withReducedMotion(false)
    localStorage.setItem('visual-effects:living-vault-choice', 'false')
    try {
      const armory = {
        ...arenaRoom(1),
        name: 'Armory',
        category: 'production',
        size: 3,
        size_min: 3,
        image_url: null,
      } as Room
      expect(mountGridCell(armory).find('.room-scene-motion-image').exists()).toBe(false)
    } finally {
      localStorage.removeItem('visual-effects:living-vault-choice')
      restore()
    }
  })

  it('skips the motion overlay when reduced motion is requested', () => {
    const restore = withReducedMotion(true)
    try {
      const armory = {
        ...arenaRoom(1),
        name: 'Armory',
        category: 'production',
        size: 3,
        size_min: 3,
        image_url: null,
      } as Room
      const cell = mountGridCell(armory)
      expect(cell.find('.room-scene-motion-image').exists()).toBe(false)
    } finally {
      restore()
    }
  })
})
