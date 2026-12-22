import * as THREE from 'three'
import { mergePainted, paintGeometry } from './painting'

/** Nuclear-aftermath details for the blueprint terrain dev atlas (M10). */
export const FALLOUT_DETAIL_KINDS = [
  'ashPile',
  'toxicPool',
  'atomShrine',
  'smelterFort',
  'overpassFort',
] as const
export type FalloutDetailKind = (typeof FALLOUT_DETAIL_KINDS)[number]

function buildAshPileGeometry(): THREE.BufferGeometry {
  return mergePainted([
    // Charcoal debris mound with pale ash dusting and glassy blast shards.
    paintGeometry(
      new THREE.IcosahedronGeometry(0.4, 0).scale(1.08, 0.34, 0.9).translate(0, 0.11, 0),
      0x4a4640
    ),
    paintGeometry(
      new THREE.IcosahedronGeometry(0.24, 0).scale(1.15, 0.3, 0.88).translate(0.08, 0.18, 0.05),
      0x7d786e
    ),
    paintGeometry(
      new THREE.IcosahedronGeometry(0.19, 0).scale(1.0, 0.3, 1.0).translate(-0.18, 0.12, -0.12),
      0x38342f
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.045, 0.055, 0.52, 5)
        .rotateZ(Math.PI / 2)
        .rotateY(0.5)
        .translate(0, 0.13, 0.14),
      0x2d2823
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.035, 0.045, 0.38, 5)
        .rotateZ(1.1)
        .rotateY(-0.4)
        .translate(0.18, 0.14, -0.12),
      0x39322b
    ),
    paintGeometry(
      new THREE.ConeGeometry(0.045, 0.22, 4).rotateZ(0.4).translate(-0.2, 0.22, 0.12),
      0x527d72
    ),
    paintGeometry(
      new THREE.ConeGeometry(0.035, 0.16, 4).rotateZ(-0.5).translate(0.16, 0.2, 0.11),
      0x456b63
    ),
    paintGeometry(
      new THREE.IcosahedronGeometry(0.11, 0).scale(1.2, 0.4, 1).translate(0.22, 0.17, 0.22),
      0x8c877b
    ),
  ])
}

function buildToxicPoolGeometry(): THREE.BufferGeometry {
  return mergePainted([
    // Dark tar/sludge rim, luminous radioactive runoff center and bubbling scum.
    paintGeometry(
      new THREE.IcosahedronGeometry(0.4, 0).scale(1.32, 0.09, 1.0).translate(0, 0.035, 0),
      0x314435
    ),
    paintGeometry(
      new THREE.IcosahedronGeometry(0.29, 0).scale(1.25, 0.12, 0.94).translate(-0.04, 0.07, 0.02),
      0x6da652
    ),
    paintGeometry(
      new THREE.IcosahedronGeometry(0.16, 0).scale(1.2, 0.12, 1.0).translate(0.06, 0.095, -0.03),
      0x96c968
    ),
    paintGeometry(new THREE.IcosahedronGeometry(0.055, 0).translate(0.2, 0.11, 0.13), 0xa8d678),
    paintGeometry(new THREE.IcosahedronGeometry(0.04, 0).translate(-0.12, 0.1, 0.16), 0x8dc366),
    paintGeometry(
      new THREE.IcosahedronGeometry(0.12, 0).scale(1.3, 0.2, 1.0).translate(-0.26, 0.065, -0.16),
      0x44633f
    ),
    // Tipped leaking barrel at the runoff edge.
    paintGeometry(
      new THREE.CylinderGeometry(0.11, 0.11, 0.3, 8).rotateZ(1.15).translate(0.43, 0.15, -0.17),
      0x74784b
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.085, 0.085, 0.02, 8).rotateZ(1.15).translate(0.57, 0.09, -0.17),
      0x6da652
    ),
    paintGeometry(
      new THREE.BoxGeometry(0.035, 0.16, 0.36).rotateZ(0.2).translate(0.28, 0.16, -0.05),
      0x8f8b6d
    ),
  ])
}

export const FALLOUT_GEOMETRY_BUILDERS: Record<FalloutDetailKind, () => THREE.BufferGeometry> = {
  atomShrine: buildShrine,
  smelterFort: () => buildFort(true),
  overpassFort: () => buildFort(false),
  ashPile: buildAshPileGeometry,
  toxicPool: buildToxicPoolGeometry,
}

function beam(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  color: number,
  tilt = 0
) {
  return paintGeometry(new THREE.BoxGeometry(w, h, d).rotateZ(tilt).translate(x, y, z), color)
}

function buildShrine() {
  const parts = [
    paintGeometry(new THREE.CylinderGeometry(1.2, 1.38, 0.32, 12).translate(0, 0.08, 0), 0x53483c),
    paintGeometry(new THREE.CylinderGeometry(0.68, 0.85, 0.3, 10).translate(0, 0.35, 0), 0x80715a),
    paintGeometry(
      new THREE.SphereGeometry(0.46, 12, 8).scale(1, 1.85, 1).translate(0, 1, 0),
      0x6b713c
    ),
    paintGeometry(new THREE.CylinderGeometry(0.23, 0.18, 0.55, 8).translate(0, 1.83, 0), 0x443a2a),
    paintGeometry(
      new THREE.TorusGeometry(0.45, 0.052, 5, 16).rotateX(Math.PI / 2).translate(0, 1.13, 0),
      0xffc333
    ),
    paintGeometry(new THREE.IcosahedronGeometry(0.16, 1).translate(0, 2.99, 0), 0xeaff67),
    beam(0.065, 1, 0.065, 0, 2.5, 0, 0x544731),
  ]
  for (let i = 0; i < 3; i++)
    parts.push(
      paintGeometry(
        new THREE.TorusGeometry(0.85, 0.036, 5, 32)
          .scale(1, 0.38, 1)
          .rotateZ((i * Math.PI) / 3)
          .translate(0, 2.99, 0),
        0xffdc79
      )
    )
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4
    const x = Math.sin(a) * 1.06,
      z = Math.cos(a) * 1.06
    parts.push(
      beam(0.12, 0.53, 0.12, x, 0.45, z, 0x674533),
      beam(0.17, 0.19, 0.17, x, 0.79, z, 0xffed72)
    )
    if (i % 2 === 0) parts.push(beam(0.11, 0.65, 0.56, 0, 1.87, 0.25, 0x9f5627).rotateY(a))
  }
  return mergePainted(parts)
}

function buildFort(smelter: boolean) {
  const cloth = smelter ? 0xde3820 : 0x339ace
  const parts = [
    beam(2.5, 0.24, 1.75, 0, 0.04, 0, 0x47392e),
    beam(2.32, 0.14, 1.02, 0, 1.34, -0.32, 0x855438),
    beam(2.45, 0.26, 0.11, 0, 1.64, 0.19, 0x5e4b3d),
    beam(0.09, 2.2, 0.09, 0, 2.26, -0.66, 0x432f24),
    beam(0.98, 0.54, 0.07, 0.49, 3, -0.66, cloth, -0.11),
  ]
  for (const side of [-1, 1]) {
    for (const z of [-0.72, 0.08])
      parts.push(beam(0.16, 1.85, 0.16, side * 1.07, 0.87, z, 0x534537))
    for (let i = 0; i < 4; i++) {
      const x = side * (0.56 + 0.21 * i)
      parts.push(
        beam(
          0.22,
          1.08 + (i % 2) * 0.28,
          0.14,
          x,
          0.64,
          0.74,
          i % 2 ? 0x7c4428 : 0x656450,
          side * 0.13
        ),
        paintGeometry(
          new THREE.ConeGeometry(0.115, 0.47, 4).translate(
            x + side * 0.09,
            1.34 + (i % 2) * 0.14,
            0.74
          ),
          0xbba582
        )
      )
    }
    if (smelter) {
      parts.push(
        paintGeometry(
          new THREE.CylinderGeometry(0.19, 0.29, 2.67, 8).translate(side * 0.87, 1.33, -0.52),
          0x643223
        ),
        paintGeometry(
          new THREE.CylinderGeometry(0.23, 0.23, 0.16, 8).translate(side * 0.87, 2.62, -0.52),
          0xff8533
        )
      )
    } else {
      parts.push(
        beam(0.12, 1.55, 0.12, side * 1.04, 2, -0.53, 0x614431),
        beam(0.64, 0.6, 0.06, side * 0.79, 1.36, 0.27, cloth)
      )
    }
  }
  if (!smelter) parts.push(beam(2.84, 0.13, 1.24, 0, 2.65, -0.26, 0x505966, 0.08))
  // Armored lookout behind the railing.
  parts.push(
    beam(0.49, 0.51, 0.34, 0, 1.84, -0.1, 0x58432b),
    beam(0.27, 0.28, 0.28, 0, 2.2, -0.04, 0x95ab52),
    beam(0.24, 0.05, 0.03, 0, 2.23, 0.105, 0x41392b),
    beam(0.96, 0.09, 0.12, 0, 1.85, 0.24, 0x292726, 0.17)
  )
  for (const side of [-1, 1])
    parts.push(
      beam(0.19, 0.42, 0.22, side * 0.32, 1.88, 0.03, 0x849746, side * 0.1),
      beam(0.29, 0.17, 0.36, side * 0.32, 2.05, 0, 0x886044)
    )
  return mergePainted(parts)
}
