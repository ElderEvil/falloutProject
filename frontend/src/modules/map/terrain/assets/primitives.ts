import * as THREE from 'three'
import { mergePainted, paintGeometry } from './painting'

// Flared trunks, roots and hanging strands of moss break up the conifer skyline.
function buildCypressGeometry() {
  const parts = [
    paintGeometry(
      new THREE.CylinderGeometry(0.064, 0.126, 1.48, 6).translate(0, 0.64, 0),
      0x54412d
    ),
  ]
  for (let i = 0; i < 5; i++) {
    const a = i * 2.4
    const add = (shape: THREE.BufferGeometry, color: number) =>
      parts.push(paintGeometry(shape.rotateY(a), color))
    add(new THREE.ConeGeometry(0.123, 0.8, 5).rotateZ(0.46).translate(0.16, 0.19, 0), 0x644935)
    const h = 1.18 + i * 0.12
    add(
      new THREE.CylinderGeometry(0.034, 0.062, 0.59, 5).rotateZ(-0.98).translate(0.21, h - 0.17, 0),
      0x4d3c2f
    )
    add(
      new THREE.DodecahedronGeometry(0.47).scale(1, 0.49, 0.8).translate(0.34, h, 0.03),
      [0x404e2c, 0x536736, 0x697637][i % 3]
    )
    for (let j = 0; j < 3; j++) {
      const len = 0.31 + ((i + j * 2) % 5) * 0.093
      add(
        new THREE.ConeGeometry(0.046, len, 4)
          .rotateZ(Math.PI)
          .translate(0.58, h - len / 2, j * 0.12 - 0.12),
        0x818345
      )
    }
  }
  return mergePainted(parts)
}
function buildReedGeometry() {
  const parts: THREE.BufferGeometry[] = []
  for (let i = 0; i < 10; i++) {
    const h = 0.29 + (i % 4) * 0.074
    const a = i * 2.4
    parts.push(
      paintGeometry(
        new THREE.ConeGeometry(0.036, h + 0.14, 3)
          .rotateZ(0.21 + i * 0.024)
          .translate(-0.13, h / 2 - 0.07, 0)
          .rotateY(a),
        i % 2 ? 0x9b914a : 0x66702e
      )
    )
    if (i % 3 === 0) {
      parts.push(
        paintGeometry(
          new THREE.CylinderGeometry(0.011, 0.015, h + 0.09, 4)
            .translate(0.087, h / 2, 0)
            .rotateY(a),
          0xafa054
        ),
        paintGeometry(
          new THREE.CylinderGeometry(0.025, 0.027, 0.115, 5)
            .translate(0.087, h + 0.054, 0)
            .rotateY(a),
          0x804127
        )
      )
    }
  }
  return mergePainted(parts)
}
function buildLilyGeometry() {
  const parts: THREE.BufferGeometry[] = []
  for (let i = 0; i < 6; i++) {
    const r = 0.068 + i * 0.012
    parts.push(
      paintGeometry(
        new THREE.CylinderGeometry(r, r, 0.014, 8, 1, false, 0, 5.83)
          .translate(0.126 + i * 0.036, 0.006 + i * 0.002, 0)
          .rotateY(i * 2.4),
        i % 2 ? 0x839c40 : 0x576f33
      )
    )
  }
  parts.push(
    paintGeometry(
      new THREE.IcosahedronGeometry(0.052).scale(1, 0.73, 1).translate(0.126, 0.042, 0),
      0xffdc93
    )
  )
  return mergePainted(parts)
}

function buildTreeGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(new THREE.CylinderGeometry(0.075, 0.11, 0.52, 5).translate(0, 0.26, 0), 0x5a4632),
    paintGeometry(new THREE.ConeGeometry(0.46, 0.72, 6).translate(0, 0.68, 0), 0x2c472b),
    paintGeometry(new THREE.ConeGeometry(0.35, 0.62, 6).translate(0, 1.02, 0), 0x365435),
    paintGeometry(new THREE.ConeGeometry(0.24, 0.5, 6).translate(0, 1.32, 0), 0x456540),
  ])
}

function buildBushGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(
      new THREE.IcosahedronGeometry(0.4, 0).scale(1, 0.68, 1).translate(0, 0.23, 0),
      0x52623a
    ),
    paintGeometry(new THREE.IcosahedronGeometry(0.28, 0).translate(0.3, 0.16, 0.08), 0x445436),
  ])
}

function buildRockGeometry(): THREE.BufferGeometry {
  return paintGeometry(
    new THREE.DodecahedronGeometry(0.38, 0).scale(1, 0.72, 0.86).rotateY(0.35).translate(0, 0.2, 0),
    0x786f64
  )
}

function buildHouseGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(new THREE.BoxGeometry(0.66, 0.44, 0.54).translate(0, 0.22, 0), 0xa18e73),
    paintGeometry(
      new THREE.ConeGeometry(0.52, 0.34, 4).rotateY(Math.PI / 4).translate(0, 0.61, 0),
      0x53463a
    ),
    paintGeometry(new THREE.BoxGeometry(0.14, 0.22, 0.03).translate(0, 0.11, 0.285), 0x3f3329),
    paintGeometry(new THREE.BoxGeometry(0.12, 0.1, 0.03).translate(-0.2, 0.27, 0.285), 0xd8b87a),
    paintGeometry(new THREE.BoxGeometry(0.12, 0.1, 0.03).translate(0.2, 0.27, 0.285), 0xd8b87a),
    paintGeometry(new THREE.BoxGeometry(0.03, 0.1, 0.12).translate(0.345, 0.27, 0), 0xd8b87a),
    paintGeometry(new THREE.BoxGeometry(0.09, 0.28, 0.09).translate(0.16, 0.68, 0.05), 0x6b5e52),
  ])
}

function buildTowerGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(new THREE.BoxGeometry(0.62, 0.62, 0.62).translate(0, 0.31, 0), 0x7a7061),
    paintGeometry(new THREE.BoxGeometry(0.42, 0.36, 0.42).translate(0, 0.8, 0), 0x6d6254),
    paintGeometry(
      new THREE.CylinderGeometry(0.09, 0.13, 0.95, 6).translate(0.22, 0.95, -0.12),
      0x4a443d
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.23, 0.23, 0.45, 8).translate(-0.27, 0.225, 0.18),
      0x5d584f
    ),
    paintGeometry(new THREE.BoxGeometry(0.1, 0.14, 0.02).translate(0, 0.44, 0.315), 0xd8b87a),
  ])
}

function buildBunkerGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(new THREE.BoxGeometry(1.0, 0.26, 0.74).translate(0, 0.13, 0), 0x8a8a80),
    paintGeometry(new THREE.BoxGeometry(0.62, 0.24, 0.5).translate(0, 0.38, 0), 0x74756d),
    paintGeometry(new THREE.BoxGeometry(0.26, 0.2, 0.04).translate(0, 0.25, 0.38), 0x424a48),
    paintGeometry(
      new THREE.CylinderGeometry(0.02, 0.02, 0.5, 4).translate(-0.34, 0.5, -0.2),
      0x5c5c58
    ),
  ])
}

function buildShackGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(new THREE.BoxGeometry(0.46, 0.3, 0.38).translate(0, 0.15, 0), 0x9b896c),
    paintGeometry(new THREE.BoxGeometry(0.56, 0.07, 0.48).translate(0, 0.33, 0), 0x574a3c),
    paintGeometry(new THREE.BoxGeometry(0.12, 0.18, 0.03).translate(0, 0.09, 0.2), 0x3f3329),
    paintGeometry(new THREE.BoxGeometry(0.08, 0.06, 0.02).translate(0.14, 0.2, 0.2), 0xd0aa6a),
  ])
}

function buildWaterTowerGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(new THREE.BoxGeometry(0.05, 0.55, 0.05).translate(-0.18, 0.275, -0.18), 0x62584c),
    paintGeometry(new THREE.BoxGeometry(0.05, 0.55, 0.05).translate(0.18, 0.275, -0.18), 0x62584c),
    paintGeometry(new THREE.BoxGeometry(0.05, 0.55, 0.05).translate(-0.18, 0.275, 0.18), 0x62584c),
    paintGeometry(new THREE.BoxGeometry(0.05, 0.55, 0.05).translate(0.18, 0.275, 0.18), 0x62584c),
    paintGeometry(new THREE.BoxGeometry(0.38, 0.04, 0.04).translate(0, 0.28, -0.18), 0x554c41),
    paintGeometry(new THREE.BoxGeometry(0.38, 0.04, 0.04).translate(0, 0.28, 0.18), 0x554c41),
    paintGeometry(new THREE.CylinderGeometry(0.28, 0.28, 0.42, 8).translate(0, 0.76, 0), 0x8a8174),
    paintGeometry(new THREE.CylinderGeometry(0.3, 0.3, 0.06, 8).translate(0, 0.6, 0), 0x5c5449),
    paintGeometry(new THREE.ConeGeometry(0.33, 0.18, 8).translate(0, 1.06, 0), 0x55493d),
  ])
}

function buildWarehouseGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(new THREE.BoxGeometry(1.1, 0.48, 0.62).translate(0, 0.24, 0), 0x8d8170),
    paintGeometry(new THREE.BoxGeometry(1.16, 0.08, 0.68).translate(0, 0.52, 0), 0x5c5044),
    paintGeometry(new THREE.BoxGeometry(0.34, 0.28, 0.03).translate(0.26, 0.14, 0.32), 0x433a30),
    paintGeometry(new THREE.BoxGeometry(0.16, 0.1, 0.03).translate(-0.24, 0.32, 0.32), 0xd0b377),
    paintGeometry(new THREE.BoxGeometry(0.16, 0.1, 0.03).translate(-0.04, 0.32, 0.32), 0xd0b377),
    paintGeometry(new THREE.BoxGeometry(0.46, 0.04, 0.12).translate(0.22, 0.02, 0.4), 0x6e6559),
  ])
}

function buildChimneyGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(new THREE.CylinderGeometry(0.13, 0.18, 1.15, 7).translate(0, 0.58, 0), 0x7f6f61),
    paintGeometry(new THREE.CylinderGeometry(0.16, 0.16, 0.07, 7).translate(0, 0.95, 0), 0x5c5044),
    paintGeometry(new THREE.CylinderGeometry(0.15, 0.15, 0.07, 7).translate(0, 1.16, 0), 0x3e3832),
  ])
}

function buildTankGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(new THREE.CylinderGeometry(0.26, 0.26, 0.5, 8).translate(0, 0.28, 0), 0x8a6f58),
    paintGeometry(new THREE.CylinderGeometry(0.28, 0.28, 0.05, 8).translate(0, 0.55, 0), 0x5a4b3e),
    paintGeometry(
      new THREE.CylinderGeometry(0.04, 0.04, 0.16, 5).rotateZ(0.6).translate(0.31, 0.48, 0),
      0x4d443a
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.06, 0.06, 0.44, 6).translate(-0.24, 0.25, 0.18),
      0x6f5a46
    ),
  ])
}

function buildMastGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(
      new THREE.BoxGeometry(0.045, 0.98, 0.045).translate(-0.14, 0.49, -0.14),
      0x6d675d
    ),
    paintGeometry(new THREE.BoxGeometry(0.045, 0.98, 0.045).translate(0.14, 0.49, -0.14), 0x6d675d),
    paintGeometry(new THREE.BoxGeometry(0.045, 0.98, 0.045).translate(-0.14, 0.49, 0.14), 0x6d675d),
    paintGeometry(new THREE.BoxGeometry(0.045, 0.98, 0.045).translate(0.14, 0.49, 0.14), 0x6d675d),
    paintGeometry(new THREE.BoxGeometry(0.34, 0.035, 0.035).translate(0, 0.34, 0), 0x5f5a51),
    paintGeometry(new THREE.BoxGeometry(0.24, 0.035, 0.035).translate(0, 0.64, 0), 0x5f5a51),
    paintGeometry(new THREE.BoxGeometry(0.13, 0.035, 0.035).translate(0, 0.88, 0), 0x5f5a51),
    paintGeometry(
      new THREE.CylinderGeometry(0.018, 0.018, 0.42, 4).translate(0, 1.18, 0),
      0x8c877c
    ),
    paintGeometry(new THREE.BoxGeometry(0.09, 0.09, 0.09).translate(0, 1.42, 0), 0x8a3f31),
    paintGeometry(new THREE.BoxGeometry(0.24, 0.17, 0.22).translate(0.27, 0.085, 0), 0x8b8172),
    paintGeometry(new THREE.BoxGeometry(0.1, 0.1, 0.02).translate(0.27, 0.1, 0.12), 0xd0aa6a),
  ])
}

function buildRuinGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(new THREE.BoxGeometry(0.9, 0.08, 0.72).translate(0, 0.04, 0), 0x777268),
    paintGeometry(new THREE.BoxGeometry(0.78, 0.36, 0.09).translate(0, 0.22, -0.3), 0x8f8678),
    paintGeometry(new THREE.BoxGeometry(0.09, 0.28, 0.5).translate(-0.37, 0.18, 0), 0x81786c),
    paintGeometry(new THREE.BoxGeometry(0.09, 0.18, 0.34).translate(0.37, 0.13, 0.12), 0x8a8175),
    paintGeometry(
      new THREE.IcosahedronGeometry(0.18, 0).scale(1, 0.6, 1).translate(0.15, 0.08, 0.18),
      0x6c665d
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.025, 0.025, 0.5, 4).rotateZ(1.2).translate(-0.1, 0.2, 0.15),
      0x5a4d40
    ),
  ])
}

function buildWreckGeometry(): THREE.BufferGeometry {
  const wheel = () => new THREE.CylinderGeometry(0.08, 0.08, 0.06, 8).rotateX(Math.PI / 2)
  return mergePainted([
    paintGeometry(new THREE.BoxGeometry(0.68, 0.16, 0.34).translate(0, 0.14, 0), 0x6a5040),
    paintGeometry(new THREE.BoxGeometry(0.3, 0.16, 0.3).translate(-0.06, 0.29, 0), 0x57483d),
    paintGeometry(new THREE.BoxGeometry(0.16, 0.08, 0.36).translate(0.28, 0.1, 0), 0x4f4036),
    paintGeometry(wheel().translate(-0.22, 0.08, 0.17), 0x242220),
    paintGeometry(wheel().translate(0.22, 0.08, 0.17), 0x242220),
    paintGeometry(wheel().translate(-0.22, 0.08, -0.17), 0x242220),
    paintGeometry(wheel().translate(0.22, 0.08, -0.17), 0x242220),
  ])
}

function buildVaultDoorGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(new THREE.BoxGeometry(0.34, 0.72, 0.32).translate(-0.55, 0.36, 0), 0x9a9488),
    paintGeometry(new THREE.BoxGeometry(0.34, 0.72, 0.32).translate(0.55, 0.36, 0), 0x9a9488),
    paintGeometry(new THREE.BoxGeometry(1.44, 0.26, 0.38).translate(0, 0.78, 0), 0xa8a194),
    paintGeometry(new THREE.BoxGeometry(1.56, 0.1, 0.46).translate(0, 0.96, 0), 0x8b857a),
    paintGeometry(new THREE.BoxGeometry(0.76, 0.68, 0.08).translate(0, 0.38, -0.06), 0x4e4b46),
    paintGeometry(
      new THREE.CylinderGeometry(0.28, 0.28, 0.1, 12).rotateX(Math.PI / 2).translate(0, 0.38, 0.03),
      0x6f6b62
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.1, 0.1, 0.13, 8).rotateX(Math.PI / 2).translate(0, 0.38, 0.08),
      0x8a857a
    ),
    paintGeometry(new THREE.BoxGeometry(0.46, 0.045, 0.05).translate(0, 0.38, 0.09), 0x4a4741),
    paintGeometry(new THREE.BoxGeometry(0.045, 0.46, 0.05).translate(0, 0.38, 0.09), 0x4a4741),
    paintGeometry(new THREE.BoxGeometry(0.62, 0.06, 0.62).translate(0, 0.03, 0.36), 0x8e887d),
    paintGeometry(new THREE.BoxGeometry(0.16, 0.2, 0.03).translate(0, 0.67, 0.4), 0xc9a43c),
  ])
}

function buildStashGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(new THREE.BoxGeometry(0.28, 0.2, 0.22).translate(0, 0.1, 0), 0x6f5a40),
    paintGeometry(new THREE.BoxGeometry(0.3, 0.04, 0.24).translate(0, 0.22, 0), 0x504233),
    paintGeometry(new THREE.BoxGeometry(0.04, 0.21, 0.23).translate(-0.06, 0.11, 0), 0x3c3228),
    paintGeometry(
      new THREE.CylinderGeometry(0.06, 0.06, 0.2, 6).translate(0.2, 0.1, 0.08),
      0x5b5348
    ),
  ])
}

function buildDeadTreeGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(new THREE.CylinderGeometry(0.04, 0.085, 0.72, 5).translate(0, 0.36, 0), 0x5b4f42),
    paintGeometry(
      new THREE.CylinderGeometry(0.02, 0.035, 0.42, 4).rotateZ(-0.7).translate(-0.16, 0.62, 0),
      0x51463b
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.02, 0.035, 0.36, 4).rotateZ(0.8).translate(0.14, 0.78, 0.02),
      0x4c4137
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.015, 0.03, 0.3, 4)
        .rotateX(0.7)
        .rotateZ(0.2)
        .translate(0.03, 0.62, -0.12),
      0x4c4137
    ),
  ])
}

function buildFenceGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(new THREE.BoxGeometry(0.07, 0.42, 0.07).translate(-0.26, 0.21, 0), 0x5a4b3a),
    paintGeometry(new THREE.BoxGeometry(0.07, 0.42, 0.07).translate(0.26, 0.21, 0), 0x5a4b3a),
    paintGeometry(new THREE.BoxGeometry(0.52, 0.045, 0.035).translate(0, 0.3, 0), 0x665442),
    paintGeometry(new THREE.BoxGeometry(0.52, 0.045, 0.035).translate(0, 0.17, 0), 0x665442),
  ])
}

function buildServiceStationGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(new THREE.BoxGeometry(1.1, 0.06, 0.7).translate(0, 0.03, 0), 0x6d675c),
    paintGeometry(new THREE.BoxGeometry(0.06, 0.58, 0.06).translate(-0.45, 0.32, -0.24), 0x7d7466),
    paintGeometry(new THREE.BoxGeometry(0.06, 0.58, 0.06).translate(0.45, 0.32, -0.24), 0x7d7466),
    paintGeometry(new THREE.BoxGeometry(0.06, 0.58, 0.06).translate(-0.45, 0.32, 0.24), 0x7d7466),
    paintGeometry(new THREE.BoxGeometry(0.06, 0.58, 0.06).translate(0.45, 0.32, 0.24), 0x7d7466),
    paintGeometry(new THREE.BoxGeometry(1.16, 0.09, 0.76).translate(0, 0.64, 0), 0x8d8474),
    paintGeometry(new THREE.BoxGeometry(1.0, 0.12, 0.03).translate(0, 0.72, 0.39), 0xa88955),
    paintGeometry(new THREE.BoxGeometry(0.42, 0.34, 0.36).translate(-0.27, 0.2, -0.14), 0x8d8170),
    paintGeometry(new THREE.BoxGeometry(0.11, 0.1, 0.03).translate(-0.27, 0.22, 0.05), 0xd0b377),
    paintGeometry(new THREE.BoxGeometry(0.16, 0.22, 0.14).translate(0.16, 0.2, 0.12), 0x9b4a3b),
    paintGeometry(new THREE.BoxGeometry(0.16, 0.22, 0.14).translate(-0.08, 0.2, 0.12), 0x9b4a3b),
  ])
}

function buildHighwaySignGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(
      new THREE.CylinderGeometry(0.025, 0.025, 0.7, 4).translate(-0.24, 0.35, 0),
      0x5c5952
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.025, 0.025, 0.7, 4).translate(0.24, 0.35, 0),
      0x5c5952
    ),
    paintGeometry(new THREE.BoxGeometry(0.7, 0.34, 0.05).translate(0, 0.72, 0), 0x8e9a8a),
    paintGeometry(new THREE.BoxGeometry(0.45, 0.1, 0.04).translate(0, 0.43, 0), 0xb8ad8d),
    paintGeometry(new THREE.BoxGeometry(0.08, 0.16, 0.055).translate(0.1, 0.72, 0.005), 0xd5c9a4),
  ])
}

function buildPylonGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(new THREE.BoxGeometry(0.04, 1.5, 0.04).translate(-0.17, 0.75, -0.17), 0x4f504b),
    paintGeometry(new THREE.BoxGeometry(0.04, 1.5, 0.04).translate(0.17, 0.75, -0.17), 0x4f504b),
    paintGeometry(new THREE.BoxGeometry(0.04, 1.5, 0.04).translate(-0.17, 0.75, 0.17), 0x4f504b),
    paintGeometry(new THREE.BoxGeometry(0.04, 1.5, 0.04).translate(0.17, 0.75, 0.17), 0x4f504b),
    paintGeometry(new THREE.BoxGeometry(0.38, 0.04, 0.04).translate(0, 0.45, -0.17), 0x454641),
    paintGeometry(new THREE.BoxGeometry(0.38, 0.04, 0.04).translate(0, 0.45, 0.17), 0x454641),
    paintGeometry(new THREE.BoxGeometry(0.04, 0.04, 0.38).translate(-0.17, 0.9, 0), 0x454641),
    paintGeometry(new THREE.BoxGeometry(0.04, 0.04, 0.38).translate(0.17, 0.9, 0), 0x454641),
    paintGeometry(new THREE.BoxGeometry(0.82, 0.05, 0.05).translate(0, 1.18, 0), 0x545550),
    paintGeometry(new THREE.BoxGeometry(0.64, 0.045, 0.045).translate(0, 1.0, 0), 0x545550),
    paintGeometry(
      new THREE.CylinderGeometry(0.03, 0.03, 0.08, 5).translate(-0.4, 1.24, 0),
      0x8a8f8c
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.03, 0.03, 0.08, 5).translate(0.4, 1.24, 0),
      0x8a8f8c
    ),
    paintGeometry(new THREE.CylinderGeometry(0.02, 0.02, 0.28, 4).translate(0, 1.62, 0), 0x6a6c67),
  ])
}

function buildCheckpointGeometry(): THREE.BufferGeometry {
  return mergePainted([
    paintGeometry(new THREE.BoxGeometry(0.34, 0.44, 0.34).translate(-0.44, 0.22, 0), 0x8e8677),
    paintGeometry(new THREE.BoxGeometry(0.1, 0.12, 0.03).translate(-0.44, 0.25, 0.18), 0xd0b377),
    paintGeometry(new THREE.BoxGeometry(0.07, 0.52, 0.07).translate(-0.12, 0.26, 0), 0x56514b),
    paintGeometry(new THREE.BoxGeometry(0.07, 0.52, 0.07).translate(0.62, 0.26, 0), 0x56514b),
    paintGeometry(new THREE.BoxGeometry(0.26, 0.07, 0.07).translate(0.01, 0.43, 0), 0xb9a44f),
    paintGeometry(new THREE.BoxGeometry(0.26, 0.07, 0.07).translate(0.27, 0.43, 0), 0x3a352f),
    paintGeometry(new THREE.BoxGeometry(0.26, 0.07, 0.07).translate(0.53, 0.43, 0), 0xb9a44f),
    paintGeometry(new THREE.BoxGeometry(0.45, 0.2, 0.18).translate(0.22, 0.1, 0.34), 0x7b7468),
  ])
}

function buildVaultHatchGeometry(): THREE.BufferGeometry {
  const teeth = Array.from({ length: 10 }, (_, index) =>
    paintGeometry(
      new THREE.BoxGeometry(0.15, 0.06, 0.145)
        .translate(0, 0, 0.665)
        .rotateY((index / 10) * Math.PI * 2)
        .translate(0, 0.26, 0),
      index % 2 === 0 ? 0x9a9a90 : 0x7e8178
    )
  )
  const hazard = Array.from({ length: 4 }, (_, index) => {
    const z = -0.66 + index * 0.44
    return [-1, 1].map((side) =>
      paintGeometry(
        new THREE.BoxGeometry(0.14, 0.1, 0.22).translate(side * 0.82, 0.1, z),
        index % 2 === 0 ? 0xdfb044 : 0x332f2a
      )
    )
  }).flat()
  return mergePainted([
    // Octagonal concrete pad and chamfered collar for a horizontal hatch.
    paintGeometry(
      new THREE.CylinderGeometry(0.98, 1.04, 0.08, 8).rotateY(Math.PI / 8).translate(0, 0.04, 0),
      0x9a9488
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.82, 0.9, 0.1, 8).rotateY(Math.PI / 8).translate(0, 0.13, 0),
      0xb0a99a
    ),
    ...hazard,
    // Recessed blast well, toothed gear hatch and concentric locking ring.
    paintGeometry(new THREE.CylinderGeometry(0.76, 0.79, 0.05, 16).translate(0, 0.2, 0), 0x2b2f2d),
    ...teeth,
    paintGeometry(new THREE.CylinderGeometry(0.64, 0.66, 0.08, 16).translate(0, 0.27, 0), 0x8d9085),
    paintGeometry(
      new THREE.CylinderGeometry(0.44, 0.46, 0.035, 14).translate(0, 0.315, 0),
      0xdfb044
    ),
    paintGeometry(new THREE.CylinderGeometry(0.39, 0.4, 0.04, 14).translate(0, 0.33, 0), 0x454943),
    paintGeometry(new THREE.BoxGeometry(0.76, 0.045, 0.1).translate(0, 0.355, 0), 0x333734),
    paintGeometry(new THREE.BoxGeometry(0.1, 0.045, 0.76).translate(0, 0.355, 0), 0x333734),
    paintGeometry(new THREE.CylinderGeometry(0.16, 0.18, 0.08, 8).translate(0, 0.39, 0), 0x9a9a90),
    paintGeometry(new THREE.CylinderGeometry(0.07, 0.07, 0.05, 6).translate(0, 0.44, 0), 0xdfb044),
    // Rear hinge bar/brackets seated on the pad and side service conduit.
    paintGeometry(new THREE.BoxGeometry(0.66, 0.095, 0.13).translate(0, 0.125, 0.835), 0x6f6b62),
    paintGeometry(new THREE.BoxGeometry(0.12, 0.075, 0.18).translate(-0.24, 0.14, 0.75), 0x6f6b62),
    paintGeometry(new THREE.BoxGeometry(0.12, 0.075, 0.18).translate(0.24, 0.14, 0.75), 0x6f6b62),
    paintGeometry(new THREE.BoxGeometry(0.08, 0.06, 0.68).translate(-0.99, 0.09, 0.1), 0x605c54),
  ])
}

export const PRIMITIVE_DETAIL_KINDS = [
  'tree',
  'bush',
  'rock',
  'house',
  'tower',
  'bunker',
  'shack',
  'watertower',
  'warehouse',
  'chimney',
  'tank',
  'mast',
  'ruin',
  'wreck',
  'vaultdoor',
  'vaultHatch',
  'stash',
  'cypress',
  'reeds',
  'lilies',
  'deadTree',
  'fence',
  'serviceStation',
  'highwaySign',
  'pylon',
  'checkpoint',
] as const
export type PrimitiveDetailKind = (typeof PRIMITIVE_DETAIL_KINDS)[number]

export const PRIMITIVE_GEOMETRY_BUILDERS: Record<PrimitiveDetailKind, () => THREE.BufferGeometry> =
  {
    tree: buildTreeGeometry,
    bush: buildBushGeometry,
    rock: buildRockGeometry,
    house: buildHouseGeometry,
    tower: buildTowerGeometry,
    bunker: buildBunkerGeometry,
    shack: buildShackGeometry,
    watertower: buildWaterTowerGeometry,
    warehouse: buildWarehouseGeometry,
    chimney: buildChimneyGeometry,
    tank: buildTankGeometry,
    mast: buildMastGeometry,
    ruin: buildRuinGeometry,
    wreck: buildWreckGeometry,
    vaultdoor: buildVaultDoorGeometry,
    vaultHatch: buildVaultHatchGeometry,
    stash: buildStashGeometry,
    cypress: buildCypressGeometry,
    reeds: buildReedGeometry,
    lilies: buildLilyGeometry,
    deadTree: buildDeadTreeGeometry,
    fence: buildFenceGeometry,
    serviceStation: buildServiceStationGeometry,
    highwaySign: buildHighwaySignGeometry,
    pylon: buildPylonGeometry,
    checkpoint: buildCheckpointGeometry,
  }
