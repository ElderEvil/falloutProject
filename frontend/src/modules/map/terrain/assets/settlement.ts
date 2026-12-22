import * as THREE from 'three'
import { mergePainted, paintGeometry } from './painting'

/** Post-war settlement life silhouettes for the blueprint terrain dev atlas (M9b). */
export const SETTLEMENT_DETAIL_KINDS = [
  'scrapWall',
  'brahminPen',
  'farmPlot',
  'campfire',
  'windTurbine',
  'salvageYard',
  'freightDepot',
] as const
export type SettlementDetailKind = (typeof SETTLEMENT_DETAIL_KINDS)[number]

function buildScrapWallGeometry(): THREE.BufferGeometry {
  const spike = (x: number, y: number, tilt: number) =>
    new THREE.ConeGeometry(0.026, 0.14, 4).rotateZ(tilt).translate(x, y, 0)
  return mergePainted([
    // Uneven corrugated sheets over a timber/steel frame.
    paintGeometry(new THREE.BoxGeometry(0.075, 0.62, 0.075).translate(-0.46, 0.31, 0), 0x584737),
    paintGeometry(new THREE.BoxGeometry(0.075, 0.58, 0.075).translate(0.46, 0.29, 0), 0x514335),
    paintGeometry(new THREE.BoxGeometry(0.07, 0.56, 0.07).translate(0.02, 0.28, -0.02), 0x4d3f32),
    paintGeometry(
      new THREE.BoxGeometry(0.25, 0.43, 0.05).rotateZ(0.06).translate(-0.34, 0.27, 0.03),
      0x6e5846
    ),
    paintGeometry(
      new THREE.BoxGeometry(0.26, 0.5, 0.05).rotateZ(-0.04).translate(-0.06, 0.31, 0.04),
      0x5d776e
    ),
    paintGeometry(
      new THREE.BoxGeometry(0.24, 0.45, 0.05).rotateZ(0.05).translate(0.21, 0.28, 0.03),
      0x898477
    ),
    paintGeometry(
      new THREE.BoxGeometry(0.18, 0.38, 0.055).rotateZ(-0.08).translate(0.39, 0.23, 0.04),
      0x875545
    ),
    // Rib strips and bracing.
    paintGeometry(new THREE.BoxGeometry(0.02, 0.39, 0.015).translate(-0.38, 0.27, 0.058), 0x4f4034),
    paintGeometry(new THREE.BoxGeometry(0.02, 0.44, 0.015).translate(-0.06, 0.31, 0.068), 0x405853),
    paintGeometry(new THREE.BoxGeometry(0.02, 0.39, 0.015).translate(0.23, 0.28, 0.058), 0x655f54),
    paintGeometry(
      new THREE.BoxGeometry(0.05, 0.68, 0.05).rotateZ(0.36).translate(-0.17, 0.3, -0.075),
      0x4b3f33
    ),
    // Razor wire / scrap spikes.
    paintGeometry(spike(-0.28, 0.51, -0.25), 0x514c43),
    paintGeometry(spike(-0.04, 0.6, 0.18), 0x514c43),
    paintGeometry(spike(0.22, 0.54, -0.12), 0x514c43),
    paintGeometry(spike(0.37, 0.47, 0.3), 0x514c43),
    // Tire stack at the foot.
    paintGeometry(
      new THREE.CylinderGeometry(0.105, 0.105, 0.075, 8).translate(0.32, 0.075, 0.09),
      0x292724
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.105, 0.105, 0.075, 8).translate(0.31, 0.15, 0.08),
      0x302d29
    ),
  ])
}

function buildBrahminPenGeometry(): THREE.BufferGeometry {
  const railX = (z: number, y: number, x = 0, width = 0.94) =>
    new THREE.BoxGeometry(width, 0.045, 0.04).translate(x, y, z)
  const railZ = (x: number, y: number, z = 0, depth = 0.66) =>
    new THREE.BoxGeometry(0.04, 0.045, depth).translate(x, y, z)
  return mergePainted([
    // Muddy corral floor and straw patches.
    paintGeometry(new THREE.BoxGeometry(1.06, 0.045, 0.74).translate(0, 0.023, 0), 0x65543f),
    paintGeometry(new THREE.BoxGeometry(0.46, 0.02, 0.18).translate(-0.12, 0.055, 0.22), 0x8a7a4f),
    // Corral posts and worn rails (open gate at front-left).
    paintGeometry(new THREE.BoxGeometry(0.06, 0.42, 0.06).translate(-0.49, 0.21, -0.34), 0x6b5742),
    paintGeometry(new THREE.BoxGeometry(0.06, 0.42, 0.06).translate(0.49, 0.21, -0.34), 0x6b5742),
    paintGeometry(new THREE.BoxGeometry(0.06, 0.4, 0.06).translate(-0.49, 0.2, 0.34), 0x65523e),
    paintGeometry(new THREE.BoxGeometry(0.06, 0.4, 0.06).translate(0.49, 0.2, 0.34), 0x65523e),
    paintGeometry(new THREE.BoxGeometry(0.06, 0.38, 0.06).translate(0.02, 0.19, 0.34), 0x5e4c3a),
    paintGeometry(railX(-0.34, 0.3), 0x705b43),
    paintGeometry(railX(-0.34, 0.17), 0x66523d),
    paintGeometry(railX(0.34, 0.3, 0.27, 0.44), 0x705b43),
    paintGeometry(railZ(-0.49, 0.29), 0x6e5942),
    paintGeometry(railZ(-0.49, 0.16), 0x64513c),
    paintGeometry(railZ(0.49, 0.28), 0x6b5640),
    paintGeometry(railZ(0.49, 0.15), 0x5e4c3a),
    // Feed trough with grey water and hay.
    paintGeometry(new THREE.BoxGeometry(0.36, 0.09, 0.15).translate(-0.25, 0.09, -0.23), 0x55493d),
    paintGeometry(new THREE.BoxGeometry(0.29, 0.025, 0.1).translate(-0.25, 0.138, -0.23), 0x6e938c),
    paintGeometry(new THREE.ConeGeometry(0.15, 0.17, 6).translate(-0.34, 0.12, 0.25), 0xb19859),
    buildBrahminBody(),
    paintGeometry(new THREE.BoxGeometry(0.055, 0.22, 0.055).translate(0.16, 0.11, 0.17), 0x684c3a),
    paintGeometry(new THREE.BoxGeometry(0.055, 0.22, 0.055).translate(0.16, 0.11, -0.17), 0x684c3a),
    paintGeometry(new THREE.BoxGeometry(0.055, 0.22, 0.055).translate(-0.16, 0.11, 0.17), 0x684c3a),
    paintGeometry(
      new THREE.BoxGeometry(0.055, 0.22, 0.055).translate(-0.16, 0.11, -0.17),
      0x684c3a
    ),
  ])
}

export function buildBrahminBody() {
  return mergePainted([
    // Two-headed brahmin: humped body, twin necks/heads, horns and legs.
    paintGeometry(
      new THREE.SphereGeometry(0.25, 8, 6).scale(1.25, 0.82, 0.82).translate(0, 0.29, 0),
      0x7b5c45
    ),
    paintGeometry(
      new THREE.SphereGeometry(0.13, 7, 5).scale(1.0, 0.8, 0.9).translate(-0.08, 0.43, 0),
      0x84654d
    ),
    paintGeometry(
      new THREE.BoxGeometry(0.17, 0.14, 0.11).rotateZ(-0.25).translate(0.25, 0.37, 0.11),
      0x765740
    ),
    paintGeometry(
      new THREE.BoxGeometry(0.17, 0.14, 0.11).rotateZ(-0.25).translate(0.25, 0.37, -0.11),
      0x765740
    ),
    paintGeometry(new THREE.BoxGeometry(0.13, 0.13, 0.1).translate(0.39, 0.42, 0.13), 0x694d3a),
    paintGeometry(new THREE.BoxGeometry(0.13, 0.13, 0.1).translate(0.39, 0.42, -0.13), 0x694d3a),
    paintGeometry(new THREE.BoxGeometry(0.07, 0.09, 0.09).translate(0.49, 0.37, 0.14), 0x8d6d55),
    paintGeometry(new THREE.BoxGeometry(0.07, 0.09, 0.09).translate(0.49, 0.37, -0.12), 0x8d6d55),
    paintGeometry(
      new THREE.ConeGeometry(0.024, 0.14, 5).rotateZ(-0.9).translate(0.36, 0.52, 0.19),
      0xcebc92
    ),
    paintGeometry(
      new THREE.ConeGeometry(0.024, 0.14, 5)
        .rotateZ(-0.9)
        .rotateY(Math.PI / 2)
        .translate(0.36, 0.52, -0.19),
      0xcebc92
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.014, 0.02, 0.24, 4).rotateZ(0.55).translate(-0.34, 0.29, 0),
      0x5c4435
    ),
  ])
}

function buildFarmPlotGeometry(): THREE.BufferGeometry {
  const rows: THREE.BufferGeometry[] = []
  const rowZ = [-0.32, -0.16, 0, 0.16, 0.32]
  const rowColors = [0x6f7e49, 0x7e844b, 0x8f8a4f, 0x637544, 0x756b45]
  rowZ.forEach((z, rowIndex) => {
    rows.push(
      paintGeometry(new THREE.BoxGeometry(1.08, 0.055, 0.09).translate(0, 0.085, z), 0x4f3e2f)
    )
    const cropColor = rowColors[rowIndex] ?? 0x6f7e49
    for (const x of [-0.4, -0.14, 0.12, 0.38]) {
      const height = 0.11 + ((rowIndex + Math.round(x * 10)) % 3) * 0.025
      rows.push(
        paintGeometry(
          new THREE.ConeGeometry(0.045, height, 4).translate(x, 0.13 + height * 0.35, z),
          cropColor
        )
      )
    }
  })
  return mergePainted([
    // Tilled soil bed, border timbers and irrigation channel.
    paintGeometry(new THREE.BoxGeometry(1.28, 0.06, 0.92).translate(0, 0.03, 0), 0x5c4835),
    paintGeometry(new THREE.BoxGeometry(1.34, 0.06, 0.06).translate(0, 0.06, -0.47), 0x6f5a43),
    paintGeometry(new THREE.BoxGeometry(1.34, 0.06, 0.06).translate(0, 0.06, 0.47), 0x6a5540),
    paintGeometry(new THREE.BoxGeometry(0.26, 0.04, 0.1).translate(0.43, 0.07, 0.5), 0x526a68),
    ...rows,
    // Scarecrow silhouette at the field corner.
    paintGeometry(
      new THREE.CylinderGeometry(0.024, 0.02, 0.66, 5).translate(-0.48, 0.36, -0.36),
      0x665641
    ),
    paintGeometry(new THREE.BoxGeometry(0.38, 0.035, 0.04).translate(-0.48, 0.5, -0.36), 0x6e5b44),
    paintGeometry(
      new THREE.BoxGeometry(0.24, 0.22, 0.07).rotateZ(0.07).translate(-0.48, 0.45, -0.35),
      0x9e705e
    ),
    paintGeometry(new THREE.IcosahedronGeometry(0.075, 0).translate(-0.47, 0.65, -0.35), 0xb9a886),
    paintGeometry(new THREE.ConeGeometry(0.12, 0.1, 6).translate(-0.47, 0.72, -0.35), 0x6f5c43),
  ])
}

function buildSalvageYardGeometry(): THREE.BufferGeometry {
  return mergePainted([
    // Gravel pad and scrap piles.
    paintGeometry(new THREE.BoxGeometry(1.6, 0.05, 1.18).translate(0, 0.025, 0), 0x5f5b50),
    paintGeometry(new THREE.BoxGeometry(0.5, 0.06, 0.3).translate(-0.34, 0.06, 0.18), 0x514c43),
    paintGeometry(
      new THREE.BoxGeometry(0.48, 0.22, 0.34)
        .rotateZ(0.14)
        .rotateY(0.24)
        .translate(-0.36, 0.18, 0.12),
      0x7c5a46
    ),
    paintGeometry(
      new THREE.BoxGeometry(0.35, 0.17, 0.42)
        .rotateZ(-0.16)
        .rotateY(-0.38)
        .translate(-0.1, 0.14, 0.31),
      0x5a746d
    ),
    paintGeometry(
      new THREE.BoxGeometry(0.38, 0.19, 0.29)
        .rotateZ(0.2)
        .rotateY(-0.18)
        .translate(-0.29, 0.35, 0.03),
      0x96685a
    ),
    paintGeometry(
      new THREE.BoxGeometry(0.3, 0.14, 0.24).rotateY(0.5).translate(0.08, 0.29, 0.05),
      0x817b6e
    ),
    // Tire stacks, oil drums and loose beams.
    paintGeometry(
      new THREE.CylinderGeometry(0.12, 0.12, 0.08, 8).translate(0.34, 0.09, 0.28),
      0x292724
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.12, 0.12, 0.08, 8).translate(0.33, 0.17, 0.27),
      0x2f2c28
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.12, 0.12, 0.08, 8).translate(0.34, 0.25, 0.28),
      0x292724
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.09, 0.09, 0.24, 8).translate(0.58, 0.15, 0.08),
      0x6a6558
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.09, 0.09, 0.24, 8).rotateZ(0.36).translate(0.48, 0.16, -0.14),
      0x5a6a66
    ),
    paintGeometry(
      new THREE.BoxGeometry(0.9, 0.05, 0.065).rotateY(0.72).translate(0.04, 0.12, -0.34),
      0x4d4c48
    ),
    paintGeometry(
      new THREE.BoxGeometry(0.76, 0.045, 0.05).rotateY(-0.42).translate(0.12, 0.17, -0.32),
      0x665b48
    ),
    // Corrugated back fence and little A-frame hoist.
    paintGeometry(new THREE.BoxGeometry(1.25, 0.34, 0.05).translate(0, 0.2, -0.56), 0x6d5846),
    paintGeometry(new THREE.BoxGeometry(0.09, 0.5, 0.09).translate(-0.56, 0.25, -0.51), 0x53473a),
    paintGeometry(new THREE.BoxGeometry(0.09, 0.5, 0.09).translate(0.56, 0.25, -0.51), 0x53473a),
    paintGeometry(
      new THREE.BoxGeometry(0.055, 0.95, 0.055).rotateZ(-0.35).translate(-0.52, 0.3, 0.36),
      0x4f4c46
    ),
    paintGeometry(
      new THREE.BoxGeometry(0.055, 0.95, 0.055).rotateZ(0.35).translate(-0.22, 0.3, 0.36),
      0x4f4c46
    ),
    paintGeometry(new THREE.BoxGeometry(0.58, 0.06, 0.06).translate(-0.37, 0.72, 0.36), 0xa88a4a),
    paintGeometry(new THREE.BoxGeometry(0.02, 0.28, 0.02).translate(-0.19, 0.57, 0.36), 0x4b4740),
    paintGeometry(new THREE.BoxGeometry(0.13, 0.1, 0.12).translate(-0.19, 0.44, 0.36), 0x6b5f50),
  ])
}

function buildFreightDepotGeometry(): THREE.BufferGeometry {
  return mergePainted([
    // Loading apron with faded lane paint.
    paintGeometry(new THREE.BoxGeometry(1.92, 0.05, 1.16).translate(0, 0.025, 0), 0x54524e),
    paintGeometry(new THREE.BoxGeometry(1.6, 0.015, 0.045).translate(-0.05, 0.056, 0.46), 0xb3a57e),
    paintGeometry(new THREE.BoxGeometry(0.16, 0.015, 0.36).translate(0.75, 0.056, 0.32), 0xa69a76),
    // Stacked corrugated shipping containers.
    paintGeometry(new THREE.BoxGeometry(1.04, 0.36, 0.44).translate(-0.18, 0.23, -0.24), 0x8a5142),
    paintGeometry(
      new THREE.BoxGeometry(1.0, 0.36, 0.42).rotateY(0.05).translate(-0.1, 0.59, -0.25),
      0x56716a
    ),
    paintGeometry(
      new THREE.BoxGeometry(0.66, 0.34, 0.4).rotateY(1.12).translate(0.55, 0.22, 0.22),
      0xa5894c
    ),
    // Container ribs/doors.
    paintGeometry(new THREE.BoxGeometry(0.025, 0.3, 0.46).translate(-0.55, 0.23, -0.24), 0x6d4438),
    paintGeometry(new THREE.BoxGeometry(0.025, 0.3, 0.46).translate(-0.15, 0.23, -0.24), 0x74493c),
    paintGeometry(new THREE.BoxGeometry(0.025, 0.3, 0.44).translate(-0.46, 0.59, -0.25), 0x49625c),
    paintGeometry(new THREE.BoxGeometry(0.025, 0.3, 0.44).translate(0.02, 0.59, -0.25), 0x4b665e),
    // Gantry crane legs, beam, trolley and hanging crate.
    paintGeometry(new THREE.BoxGeometry(0.075, 0.96, 0.075).translate(-0.78, 0.48, 0.5), 0xa88c47),
    paintGeometry(new THREE.BoxGeometry(0.075, 0.96, 0.075).translate(0.78, 0.48, 0.5), 0xa88c47),
    paintGeometry(new THREE.BoxGeometry(1.64, 0.085, 0.085).translate(0, 0.98, 0.5), 0xb39645),
    paintGeometry(
      new THREE.BoxGeometry(0.07, 0.74, 0.07).rotateZ(0.5).translate(-0.58, 0.7, 0.46),
      0x7c6b3c
    ),
    paintGeometry(new THREE.BoxGeometry(0.024, 0.3, 0.024).translate(0.2, 0.78, 0.5), 0x4b4740),
    paintGeometry(new THREE.BoxGeometry(0.24, 0.18, 0.22).translate(0.2, 0.54, 0.5), 0x76624a),
    // Pallets and crates near the lane.
    paintGeometry(new THREE.BoxGeometry(0.26, 0.16, 0.22).translate(0.48, 0.13, -0.42), 0x806a4f),
    paintGeometry(new THREE.BoxGeometry(0.2, 0.13, 0.2).translate(0.72, 0.11, -0.38), 0x746046),
    paintGeometry(new THREE.BoxGeometry(0.11, 0.16, 0.11).translate(-0.68, 0.13, 0.12), 0x756451),
    paintGeometry(
      new THREE.CylinderGeometry(0.085, 0.085, 0.3, 8)
        .rotateZ(Math.PI / 2)
        .translate(-0.3, 0.14, 0.4),
      0x4f5c5a
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.085, 0.085, 0.3, 8)
        .rotateZ(Math.PI / 2)
        .translate(-0.18, 0.27, 0.43),
      0x596764
    ),
  ])
}

export const SETTLEMENT_GEOMETRY_BUILDERS: Record<
  SettlementDetailKind,
  () => THREE.BufferGeometry
> = {
  scrapWall: buildScrapWallGeometry,
  brahminPen: buildBrahminPenGeometry,
  farmPlot: buildFarmPlotGeometry,
  campfire: buildCampfire,
  windTurbine: buildTurbine,
  salvageYard: buildSalvageYardGeometry,
  freightDepot: buildFreightDepotGeometry,
}

// A riveted scrap-metal tower with a gearbox and a sheet-metal tail.
export const hubHeight = 1.78
function buildTurbine() {
  const parts = [
    paintGeometry(new THREE.BoxGeometry(0.29, 0.19, 0.45).translate(0, hubHeight, 0.02), 0x92462c),
    paintGeometry(
      new THREE.BoxGeometry(0.045, 0.05, 0.68).translate(0, hubHeight, -0.38),
      0x514b43
    ),
    paintGeometry(
      new THREE.BoxGeometry(0.025, 0.33, 0.36).rotateX(-0.22).translate(0, hubHeight + 0.06, -0.65),
      0xb46940
    ),
  ]
  for (let i = 0; i < 4; i++) {
    const yaw = (i * Math.PI) / 2
    parts.push(
      paintGeometry(
        new THREE.BoxGeometry(0.06, 1.92, 0.06)
          .rotateZ(0.105)
          .rotateX(-0.105)
          .translate(0.17, 0.82, 0.17)
          .rotateY(yaw),
        0x60584c
      ),
      paintGeometry(
        new THREE.BoxGeometry(0.13, 0.17, 0.13).translate(0.25, 0.04, 0.25).rotateY(yaw),
        0x8c7961
      )
    )
    for (let j = 0; j < 3; j++) {
      const r = 0.235 - 0.05 * j
      parts.push(
        paintGeometry(
          new THREE.BoxGeometry(0.032, Math.hypot(0.48, 2 * r), 0.032)
            .rotateZ(Math.atan2(2 * r, 0.48))
            .rotateX(-0.105)
            .translate(0, 0.29 + j * 0.48, r)
            .rotateY(yaw),
          0x93816d
        )
      )
    }
  }
  return mergePainted(parts)
}

export function buildRotor() {
  const parts = [
    paintGeometry(new THREE.CylinderGeometry(0.085, 0.14, 0.2, 8).rotateX(Math.PI / 2), 0xd28a42),
  ]
  for (let i = 0; i < 6; i++) {
    const angle = (i * Math.PI) / 3
    parts.push(
      paintGeometry(
        new THREE.BoxGeometry(0.042, 0.7, 0.035).translate(0, 0.37, 0).rotateZ(angle),
        0x483b32
      ),
      paintGeometry(
        new THREE.BoxGeometry(0.18, 0.41, 0.03).rotateY(0.45).translate(0, 0.47, 0).rotateZ(angle),
        i === 2 ? 0x9b6241 : 0xd9c7a1
      ),
      paintGeometry(
        new THREE.BoxGeometry(0.18, 0.11, 0.03).rotateY(0.45).translate(0, 0.73, 0).rotateZ(angle),
        0xa43821
      )
    )
  }
  return mergePainted(parts)
}

function buildCampfire() {
  const parts = [paintGeometry(new THREE.CylinderGeometry(0.28, 0.34, 0.12, 10), 0x33251e)]
  for (let i = 0; i < 10; i++) {
    const a = (i * Math.PI) / 5
    parts.push(
      paintGeometry(
        new THREE.IcosahedronGeometry(0.105, 0)
          .scale(1.2, 0.76, 1)
          .translate(0, 0.075, 0.305)
          .rotateY(a),
        i % 2 ? 0x776759 : 0x97816c
      )
    )
    if (i % 2 === 0)
      parts.push(
        paintGeometry(
          new THREE.CylinderGeometry(0.03, 0.06, 0.33, 6)
            .rotateX(-0.76)
            .translate(0, 0.17, 0.12)
            .rotateY(a),
          0x64301a
        )
      )
  }
  return mergePainted(parts)
}
