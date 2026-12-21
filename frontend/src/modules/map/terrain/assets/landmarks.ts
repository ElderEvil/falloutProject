import * as THREE from 'three'
import { mergePainted, paintGeometry } from './painting'

export const landmarks = new Map<string, LandmarkKind>([
  ['juniper-ruin-01', 'arctic'],
  ['rust-ruin-01', 'subway'],
  ['saltmarsh-ruin-01', 'pier'],
  ['ashen-ruin-02', 'highway'],
  ['stackyards-ruin-02', 'market'],
])

export const landmarkKinds = [...landmarks.values()]
export type LandmarkKind = 'arctic' | 'subway' | 'pier' | 'highway' | 'market'

const steel = 0x819598
const dark = 0x243337
const red = 0xbf4730
const gold = 0xffbb48
const cream = 0xffebbc
const glass = 0x387578

function box(
  color: number,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  tilt = 0
) {
  return paintGeometry(new THREE.BoxGeometry(w, h, d).rotateZ(tilt).translate(x, y, z), color)
}

export function arctic() {
  const snow = 0xe6faff
  const parts = [
    paintGeometry(new THREE.DodecahedronGeometry(1).scale(1.4, 0.27, 0.92), snow),
    box(steel, 0.055, 2, 0.055, -0.98, 0.9, -0.22),
    box(red, 0.1, 0.15, 0.1, -0.98, 1.91, -0.22),
  ]
  for (const y of [1.35, 1.56, 1.77]) parts.push(box(dark, 0.56, 0.04, 0.05, -0.98, y, -0.22))
  for (const x of [-0.5, 0.5]) {
    const z = x * 0.45
    parts.push(
      box(dark, 0.78, 0.42, 0.52, x, 0.21, z),
      box(steel, 0.32, 0.1, 0.22, x - 0.23, 0.31, z + 0.41),
      box(steel, 0.32, 0.17, 0.17, x - 0.23, 0.13, z + 0.57),
      box(cream, 0.13, 0.06, 0.045, x - 0.23, 0.89, z + 0.35),
      box(0xf57521, 0.92, 0.62, 0.67, x, 0.66, z),
      box(snow, 1, 0.13, 0.79, x, 1, z),
      box(dark, 0.23, 0.48, 0.03, x - 0.23, 0.6, z + 0.34),
      box(glass, 0.36, 0.22, 0.04, x + 0.15, 0.72, z + 0.34),
      box(cream, 0.03, 0.22, 0.05, x + 0.15, 0.72, z + 0.34)
    )
  }
  return mergePainted(parts)
}

export function subway() {
  const parts = [
    box(0x575954, 2.7, 0.25, 1.7, 0, 0, 0),
    box(0x47847a, 2.42, 0.68, 0.65, 0, 0.57, -0.4),
    box(steel, 2.5, 0.12, 0.71, 0, 0.95, -0.4),
    box(cream, 2.42, 0.08, 0.67, 0, 0.48, -0.4),
    box(dark, 0.04, 0.42, 0.49, 1.22, 0.64, -0.4),
    box(gold, 0.06, 0.1, 0.14, 1.23, 0.35, -0.4),
    box(dark, 1.1, 0.02, 0.69, 0, 0.14, 0.4),
    box(0x147260, 1.4, 0.31, 0.13, 0, 1.07, 0.14),
    box(cream, 0.68, 0.06, 0.15, 0.1, 1.07, 0.14),
    paintGeometry(
      new THREE.CylinderGeometry(0.105, 0.105, 0.04, 12)
        .rotateX(Math.PI / 2)
        .translate(-0.47, 1.07, 0.215),
      gold
    ),
  ]
  for (let i = -3; i <= 3; i++)
    parts.push(box(dark, 0.22, i % 3 === 0 ? 0.54 : 0.23, 0.03, i * 0.34, 0.69, -0.07))
  for (const side of [-1, 1])
    parts.push(
      box(steel, 0.08, 1, 0.08, side * 0.6, 0.59, 0.14),
      box(steel, 0.1, 0.42, 0.73, side * 0.6, 0.32, 0.46)
    )
  for (let i = 0; i < 5; i++)
    parts.push(box(steel, 1, 0.06 + i * 0.05, 0.11, 0, 0.15 + i * 0.025, 0.28 + i * 0.12))
  return mergePainted(parts)
}

export function pier() {
  const parts = [
    box(0x90634a, 2.8, 0.25, 1.7, 0, 0, 0),
    paintGeometry(new THREE.TorusGeometry(1, 0.06, 6, 32).translate(-0.33, 1.32, -0.3), red),
    paintGeometry(new THREE.CylinderGeometry(0.61, 0.61, 0.16, 16).translate(0.76, 0.2, 0.2), gold),
    paintGeometry(new THREE.ConeGeometry(0.65, 0.47, 12).translate(0.76, 1.02, 0.2), red),
    box(gold, 0.09, 0.3, 0.09, 0.76, 1.27, 0.2),
    paintGeometry(
      new THREE.CylinderGeometry(0.13, 0.13, 0.38, 12)
        .rotateX(Math.PI / 2)
        .translate(-0.33, 1.32, -0.2),
      gold
    ),
  ]
  for (const side of [-1, 1])
    parts.push(box(steel, 0.1, 1.39, 0.1, -0.33 + side * 0.29, 0.72, -0.17, side * 0.45))
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6
    const x = Math.cos(a),
      y = Math.sin(a)
    parts.push(
      paintGeometry(
        new THREE.CylinderGeometry(0.66, 0.66, 0.11, 3, 1, true, a, Math.PI / 6).translate(
          0.76,
          0.8,
          0.2
        ),
        i % 2 ? cream : red
      )
    )
    parts.push(box(i % 2 ? gold : glass, 0.22, 0.19, 0.23, x - 0.33, y + 1.29, -0.3))
    if (i < 6) parts.push(box(cream, 2, 0.035, 0.035, -0.33, 1.32, -0.3, a))
    if (i % 2 === 0)
      parts.push(
        box(cream, 0.05, 0.58, 0.05, 0.76 + x * 0.45, 0.52, 0.2 + y * 0.45),
        box(glass, 0.23, 0.13, 0.11, 0.76 + x * 0.45, 0.49, 0.2 + y * 0.45)
      )
  }
  return mergePainted(parts)
}

export function highway() {
  const parts = [
    box(red, 1.69, 0.3, 0.7, -0.26, 0.46, 0.2),
    box(glass, 0.64, 0.36, 0.64, -0.16, 0.78, 0.2),
    box(red, 0.75, 0.1, 0.73, -0.16, 0.99, 0.2),
    box(dark, 0.52, 0.03, 0.5, -0.78, 0.62, 0.2),
    box(steel, 0.05, 0.13, 0.7, 0.61, 0.39, 0.2),
    box(steel, 0.07, 1.45, 0.07, 0.86, 0.7, -0.52, -0.12),
    box(0x387453, 0.81, 0.5, 0.08, 0.93, 1.32, -0.52, -0.12),
    box(cream, 0.5, 0.07, 0.09, 0.93, 1.32, -0.52, -0.12),
    box(cream, 0.2, 0.06, 0.1, 1.11, 1.36, -0.52, -0.82),
    box(cream, 0.2, 0.06, 0.1, 1.12, 1.24, -0.52, 0.58),
  ]
  for (const x of [-0.46, 0.14])
    for (const z of [-0.11, 0.51]) parts.push(box(red, 0.065, 0.36, 0.07, x, 0.78, z))
  for (const z of [-0.04, 0.44]) parts.push(box(cream, 0.05, 0.1, 0.11, 0.59, 0.53, z))
  for (const i of [-1, 0, 1])
    parts.push(
      box(0x585350, 0.89, 0.19, 1.68, i * 0.95, 0, 0, i * 0.04),
      box(gold, 0.61, 0.025, 0.06, i * 0.95, 0.12, -0.31)
    )
  for (const x of [-0.8, 0.28])
    for (const z of [-0.16, 0.56])
      parts.push(
        paintGeometry(
          new THREE.CylinderGeometry(0.21, 0.21, 0.15, 12)
            .rotateX(Math.PI / 2)
            .translate(x, 0.32, z),
          dark
        ),
        paintGeometry(
          new THREE.CylinderGeometry(0.095, 0.095, 0.17, 10)
            .rotateX(Math.PI / 2)
            .translate(x, 0.32, z),
          steel
        )
      )
  return mergePainted(parts)
}

export function market() {
  const parts = [
    box(steel, 2.8, 0.2, 1.75, 0, 0, 0),
    box(cream, 2.58, 0.96, 0.98, 0, 0.55, -0.31),
    box(glass, 2.36, 0.68, 0.06, 0, 0.46, 0.2),
    box(dark, 0.54, 0.77, 0.08, 0, 0.49, 0.23),
    box(0x595650, 1.78, 0.12, 1.08, -0.44, 1.07, -0.31),
    box(steel, 0.87, 0.12, 1.08, 0.9, 0.99, -0.31, -0.23),
    box(red, 1.43, 0.47, 0.14, -0.22, 1.29, 0.07),
    box(gold, 0.68, 0.1, 0.17, -0.1, 1.29, 0.07),
    box(cream, 0.23, 0.13, 0.17, -0.66, 1.32, 0.07),
    box(0x905332, 0.69, 0.1, 0.07, 0.84, 0.48, 0.28, -0.35),
    box(0x996442, 0.61, 0.1, 0.07, 0.91, 0.35, 0.3, 0.48),
  ]
  for (let i = -5; i <= 5; i++)
    parts.push(
      box(i % 2 ? red : cream, 0.23, 0.16, 0.44, i * 0.23, 0.87, 0.35, i === 5 ? -0.55 : 0)
    )
  for (const x of [-0.94, 0.48]) {
    parts.push(
      box(dark, 0.46, 0.05, 0.26, x, 0.19, 0.65),
      box(red, 0.05, 0.34, 0.28, x - 0.2, 0.35, 0.65),
      box(steel, 0.44, 0.04, 0.26, x, 0.44, 0.65)
    )
    for (const dx of [-0.14, 0, 0.14]) parts.push(box(steel, 0.025, 0.26, 0.25, x + dx, 0.32, 0.65))
    for (const dx of [-0.14, 0.14])
      parts.push(
        paintGeometry(
          new THREE.CylinderGeometry(0.055, 0.055, 0.25, 8)
            .rotateX(Math.PI / 2)
            .translate(x + dx, 0.13, 0.65),
          dark
        )
      )
  }
  return mergePainted(parts)
}
