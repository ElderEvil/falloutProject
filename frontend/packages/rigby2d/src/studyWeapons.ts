import type { Matrix } from '../runtime'

// Pixel bounds in weapons.png, followed by the offset from the hand and rendered width.
// A rifle's forward hand supports the barrel. Pistols pivot at the grip. Melee
// sprites are vertical sheets held by their lower handle.
function firearm(
  label: string,
  grip: 'pistol' | 'rifle' | 'melee',
  rect: [number, number, number, number],
  x: number,
  y: number,
  width: number
) {
  return { label, grip, rect, x, y, width, height: Math.round((width * rect[3]) / rect[2]) }
}

export const firearms = {
  pistol: firearm('10mm pistol', 'pistol', [1255, 20, 164, 102], 20, 10, 72),
  revolver: firearm('Revolver', 'pistol', [1271, 157, 148, 93], 21, 10, 68),
  scopedRevolver: firearm('Scoped revolver', 'pistol', [1259, 264, 178, 113], 24, 11, 80),
  laserPistol: firearm('Laser pistol', 'pistol', [1266, 1272, 173, 92], 23, 10, 77),
  institutePistol: firearm('Institute pistol', 'pistol', [896, 1088, 227, 112], 26, 11, 98),
  alienBlaster: firearm('Alien blaster', 'pistol', [1265, 862, 202, 130], 24, 12, 86),
  rifle: firearm('Hunting rifle', 'rifle', [921, 238, 295, 84], -29, 3, 140),
  assaultRifle: firearm('Assault rifle', 'rifle', [896, 134, 320, 87], -27, 3, 148),
  sniperRifle: firearm('Sniper rifle', 'rifle', [522, 883, 345, 88], -26, 2, 160),
  shotgun: firearm('Sawed-off shotgun', 'rifle', [902, 344, 312, 90], -28, 3, 138),
  combatShotgun: firearm('Combat shotgun', 'rifle', [897, 888, 313, 77], -28, 3, 144),
  leverAction: firearm('Lever-action rifle', 'rifle', [901, 537, 314, 86], -28, 3, 148),
  laserRifle: firearm('Laser rifle', 'rifle', [509, 155, 309, 112], -27, 1, 143),
  minigun: firearm('Minigun', 'rifle', [79, 371, 372, 168], -47, 4, 176),
  gatlingLaser: firearm('Gatling laser', 'rifle', [19, 10, 439, 146], -50, 4, 188),
  missile: firearm('Missile launcher', 'rifle', [62, 1140, 385, 167], -40, 4, 178),
  fatMan: firearm('Fat Man', 'rifle', [107, 181, 350, 141], 28, -4, 180),
  flamer: firearm('Flamer', 'rifle', [54, 945, 398, 174], -37, 2, 175),
  junkJet: firearm('Junk Jet', 'rifle', [64, 556, 380, 177], -38, 3, 175),
  bat: firearm('Baseball bat', 'melee', [1485, 16, 44, 248], 10, 80, 36),
  cleaver: firearm('Cleaver', 'melee', [1693, 76, 64, 179], 12, 52, 50),
  sword: firearm('Sword', 'melee', [1499, 284, 84, 451], 10, 90, 40),
  pipe: firearm('Pipe', 'melee', [1516, 939, 23, 212], 10, 82, 22),
  pickaxe: firearm('Pickaxe', 'melee', [1547, 28, 178, 238], -3, 49, 129),
  hydrant: firearm('Fire hydrant bat', 'melee', [1612, 316, 133, 423], -4, 61, 50),
  knife: firearm('Kitchen knife', 'melee', [1148, 1136, 67, 96], 11, 13, 44),
}

export type StudyWeapon = 'none' | keyof typeof firearms
export function isStudyWeapon(value: unknown): value is StudyWeapon {
  return typeof value === 'string' && (value === 'none' || Object.hasOwn(firearms, value))
}

export const meleeFamilies = {
  sword: 'Sword',
  cleaver: 'Cleaver',
  bat: 'Bat',
  pipe: 'Pipe',
  pickaxe: 'Pickaxe',
  hydrant: 'Hydrant',
  knife: 'Knife',
} as const satisfies Partial<Record<StudyWeapon, string>>

export function isMeleeWeapon(weapon: string): weapon is keyof typeof meleeFamilies {
  return Object.hasOwn(meleeFamilies, weapon)
}

// Normalised in canvas space before the room mirrors either side.
export const muzzles = new WeakMap<HTMLCanvasElement, { x: number; y: number }>()
export function muzzlePoint(weapon: keyof typeof firearms, bone: Matrix) {
  const gun = firearms[weapon]
  const x = gun.x + gun.width / 2
  const y = gun.y + gun.height * (gun.grip === 'pistol' ? 0.22 : 0.12)
  return { x: bone.tx + bone.a * x + bone.c * y, y: bone.ty + bone.b * x + bone.d * y }
}
