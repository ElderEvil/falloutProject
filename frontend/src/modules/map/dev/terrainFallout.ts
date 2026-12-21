import * as THREE from 'three'
import { mergePainted, paintGeometry } from './terrainStory'

/** Nuclear-aftermath details for the blueprint terrain dev atlas (M10). */
export const FALLOUT_DETAIL_KINDS = ['ashPile', 'toxicPool'] as const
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
  ashPile: buildAshPileGeometry,
  toxicPool: buildToxicPoolGeometry,
}
