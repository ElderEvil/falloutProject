import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

export function paintGeometry(source: THREE.BufferGeometry, color: number): THREE.BufferGeometry {
  const geometry = source.index ? source.toNonIndexed() : source.clone()
  const count = geometry.getAttribute('position').count
  const paint = new THREE.Color(color)
  const colors = new Float32Array(count * 3)
  for (let index = 0; index < count; index++) {
    colors[index * 3] = paint.r
    colors[index * 3 + 1] = paint.g
    colors[index * 3 + 2] = paint.b
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  return geometry
}

export function mergePainted(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const merged = mergeGeometries(parts, false)
  if (!merged) throw new Error('Unable to merge detail geometry')
  return merged
}
