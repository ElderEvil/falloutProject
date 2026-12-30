import { expect, it, vi } from 'vite-plus/test'
import axios from '@/core/plugins/axios'
import { roomApi } from '@/modules/rooms/api/room'

vi.mock('@/core/plugins/axios', () => ({ default: { post: vi.fn() } }))

// The store refetches the list after both writes, so it cannot prove that
// the API returned the full room from each response.
it('returns the built room and its upgraded version before any list refresh', async () => {
  const payload = { vault_id: 'vault-1', room_name: 'Diner', coordinate_x: 3, coordinate_y: 1 }
  const room = { id: 'room-1', name: 'Diner', tier: 1 }
  const upgraded = { ...room, tier: 2 }
  vi.mocked(axios.post)
    .mockResolvedValueOnce({ data: room })
    .mockResolvedValueOnce({ data: upgraded })

  const built = await roomApi.build(payload)
  expect(built).toEqual(room)
  await expect(roomApi.upgrade(built.id)).resolves.toEqual(upgraded)
  expect(axios.post).toHaveBeenNthCalledWith(1, '/api/v1/rooms/build/', payload)
  expect(axios.post).toHaveBeenNthCalledWith(2, '/api/v1/rooms/upgrade/room-1', {})
})
