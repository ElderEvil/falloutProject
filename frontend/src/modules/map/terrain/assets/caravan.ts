import * as THREE from 'three'
import { mergePainted, paintGeometry } from './painting'
import { buildBrahminBody } from './settlement'

// Local +X is forward. Legs pivot separately under the load.
function box(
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

export function packBrahmin() {
  const parts = [
    buildBrahminBody(),
    box(0.42, 0.08, 0.43, -0.055, 0.48, 0, 0x334d50),
    box(0.29, 0.16, 0.29, -0.08, 0.6, 0, 0xb57842),
    paintGeometry(
      new THREE.CylinderGeometry(0.076, 0.076, 0.39, 10)
        .rotateX(Math.PI / 2)
        .translate(-0.08, 0.755, 0),
      0x748563
    ),
  ]
  for (const side of [-1, 1]) {
    parts.push(
      box(0.29, 0.21, 0.115, -0.05, 0.37, 0.224 * side, 0x78402a),
      box(0.31, 0.065, 0.135, -0.05, 0.45, 0.224 * side, 0xb75b35),
      box(0.047, 0.055, 0.017, -0.05, 0.404, 0.29 * side, 0xe5af5c),
      box(0.032, 0.245, 0.305, -0.08 + 0.091 * side, 0.645, 0, 0x4b392a),
      box(0.032, 0.165, 0.035, 0.42, 0.439, 0.181 * side, 0x39251f, -0.18),
      box(0.024, 0.027, 0.018, 0.403, 0.446, 0.184 * side, 0x171815)
    )
  }
  return mergePainted(parts)
}

export function caravanGuard() {
  // Patchwork leather coat, canvas pack, rust-red scarf and a slung long gun.
  return mergePainted([
    box(0.15, 0.24, 0.21, 0, 0.418, 0, 0x886843, -0.06),
    box(0.18, 0.085, 0.23, -0.01, 0.332, 0, 0x51392c),
    box(0.11, 0.18, 0.17, -0.124, 0.459, 0, 0x666643),
    box(0.12, 0.064, 0.19, -0.128, 0.517, 0, 0x91916a),
    box(0.13, 0.133, 0.132, 0.017, 0.616, 0, 0xb17a54),
    box(0.17, 0.075, 0.185, 0.023, 0.563, 0, 0xa73821),
    box(0.022, 0.035, 0.145, 0.083, 0.632, 0, 0x332c25),
    paintGeometry(
      new THREE.CylinderGeometry(0.084, 0.102, 0.089, 8).translate(0.007, 0.703, 0),
      0x725335
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.151, 0.15, 0.019, 10).translate(0.01, 0.667, 0),
      0x97754a
    ),
    ...[-1, 1].flatMap((side) => [
      box(0.089, 0.15, 0.086, 0.034, 0.46, 0.134 * side, 0x5b4f3e, 0.42),
      box(0.118, 0.065, 0.065, 0.11, 0.414, 0.134 * side, 0x886644, 0.13),
      box(0.066, 0.074, 0.07, 0.16, 0.42, 0.12 * side, 0x3a3026),
    ]),
    box(0.05, 0.048, 0.39, 0.158, 0.427, 0, 0x463934),
    box(0.06, 0.076, 0.16, 0.152, 0.422, 0.233, 0x734729),
    box(0.025, 0.025, 0.21, 0.158, 0.436, -0.283, 0x282d30),
    box(0.037, 0.06, 0.02, 0.158, 0.459, -0.36, 0x363731),
  ])
}

export function walkingLeg(guard: boolean) {
  const length = guard ? 0.32 : 0.23
  const width = guard ? 0.077 : 0.056
  return mergePainted([
    box(width, length * 0.63, width, 0, -length * 0.27, 0, guard ? 0x626049 : 0x744d3c),
    box(width * 0.9, length * 0.46, width * 0.9, 0, -length * 0.73, 0, guard ? 0x47372d : 0x583c32),
    box(width * 1.43, 0.051, width * 1.08, 0.012, -length + 0.024, 0, 0x2e2723),
  ])
}

export function crowBody() {
  return mergePainted([
    paintGeometry(new THREE.IcosahedronGeometry(1, 0).scale(0.112, 0.058, 0.055), 0x252532),
    paintGeometry(new THREE.IcosahedronGeometry(0.047, 0).translate(0.076, 0.046, 0), 0x161622),
    paintGeometry(
      new THREE.ConeGeometry(0.02, 0.078, 5).rotateZ(-1.64).translate(0.138, 0.037, 0),
      0x39343b
    ),
    box(0.14, 0.016, 0.078, -0.129, 0.012, 0, 0x191922, -0.14),
    ...[-1, 1].map((side) =>
      box(0.012, 0.074, 0.012, -0.018, -0.054, side * 0.024, 0x302b2a, -0.25)
    ),
  ])
}

export function crowWing() {
  const feathers = [box(0.127, 0.022, 0.17, 0, 0, 0.085, 0x343548)]
  for (let i = 0; i < 5; i++) {
    feathers.push(
      box(0.033, 0.015, 0.21 - i * 0.02, 0.034 - i * 0.031, 0, 0.211, 0x171722).rotateY(
        -0.09 * (i + 1)
      )
    )
  }
  return mergePainted(feathers)
}
