import { UNITS_PER_ROOM } from '@/modules/rooms/models/grid'

// Horizontal work points measured on the grid art, in percent. Rows are tiers,
// columns are single, double and triple rooms. Multiple points share a room.
const stations: Record<string, number[][][]> = {
  'power generator': [
    [[25], [14, 74], [40, 77]],
    [[57], [56, 73], [31, 67]],
    [[34], [55, 75], [32, 70]],
  ],
  'nuclear reactor': [
    [[43], [33, 74], [24, 47, 77]],
    [[55], [21, 68], [25, 52, 73]],
    [[50], [24, 68], [8, 44, 74]],
  ],
  medbay: [
    [[29], [42, 71], [25, 61, 79]],
    [
      [23, 46],
      [42, 66],
      [29, 60, 71],
    ],
    [[32], [38, 68], [30, 58, 71]],
  ],
  'science lab': [
    [
      [47, 70],
      [31, 74],
      [22, 59, 76],
    ],
    [[48], [25, 70], [18, 54, 74]],
    [
      [30, 57],
      [25, 56, 72],
      [24, 57, 75],
    ],
  ],
  garden: [
    [[56], [43, 79], [29, 52, 79]],
    [[54], [29, 76], [24, 51, 75]],
    [[52], [27, 76], [23, 50, 74]],
  ],
  'water treatment': [
    [
      [29, 75],
      [18, 73],
      [29, 49, 80],
    ],
    [
      [32, 67],
      [27, 73],
      [15, 49, 81],
    ],
    [[44], [20, 73], [19, 48, 79]],
  ],
  'water purification': [
    [
      [26, 67],
      [27, 62],
      [24, 41, 77],
    ],
    [[44], [27, 71], [24, 49, 80]],
    [[57], [34, 76], [26, 53, 83]],
  ],
  diner: [
    [
      [22, 62],
      [14, 33, 79],
      [21, 40, 74],
    ],
    [[55], [21, 49, 80], [24, 55, 85]],
    [
      [20, 60],
      [36, 78],
      [20, 46, 65, 86],
    ],
  ],
  'radio studio': [
    [[67], [36, 84], [25, 54, 77]],
    [[61], [18, 39, 78], [14, 56, 74]],
    [
      [48, 69],
      [13, 39, 72],
      [14, 46, 76],
    ],
  ],
}

export function workPoints(
  room: { name: string; tier?: number; size?: number | null; size_min?: number | null } | undefined,
  width: number,
  height: number
) {
  if (!room) return []
  const segments = (room.size ?? room.size_min ?? UNITS_PER_ROOM) / UNITS_PER_ROOM
  const anchors = stations[room.name.trim().toLowerCase()]?.[(room.tier ?? 1) - 1]?.[segments - 1]
  if (!anchors) return []
  // object-fit:cover centres the 127/255/383 by 83 artwork. Discard cropped machines.
  const paintedWidth = Math.max(width, (height * (128 * segments - 1)) / 83)
  return anchors
    .map((x) => width / 2 + (x / 100 - 0.5) * paintedWidth)
    .filter((x) => x >= 0 && x <= width)
}
