import * as THREE from 'three'
import {
  caravanGuard,
  crowBody,
  crowWing,
  packBrahmin,
  walkingLeg,
} from '../terrain/assets/caravan'
import { roadRouteBetween, type TerrainRoute } from './terrainFixture'

const runs = [
  ['divide-major-town-01', 'bazaar'],
  ['foundry', 'divide-major-town-01'],
  ['tidewater', 'bazaar'],
  ['foundry', 'rust-industry-01'],
] as const

// Follow the actual paved ribbon in both directions, rounding the end of each run.
export function tradeLoops(roads: readonly TerrainRoute[], tracks: Map<string, THREE.Vector3[]>) {
  const paved = roads.filter((r) => tracks.has(r.id) && !r.tunnels.length)
  return runs.flatMap(([from, to]) => {
    const plan = roadRouteBetween(paved, from, to)
    if (!plan?.segments.length) return []
    const center: THREE.Vector3[] = []
    for (const segment of plan.segments) {
      const road = paved.find((r) => r.id === segment.routeId)!
      const points = tracks.get(road.id)!
      for (const point of road.from === segment.from ? points : [...points].reverse()) {
        if (!center.length || center[center.length - 1].distanceToSquared(point) > 0.0001)
          center.push(point)
      }
    }
    if (center.length < 3) return []
    const loop: THREE.Vector3[] = []
    for (let side = 0; side < 2; side++) {
      for (let i = 0; i < center.length; i++) {
        const p = center[i]
        const tangent = center[Math.min(i + 1, center.length - 1)]
          .clone()
          .sub(center[Math.max(i - 1, 0)])
        tangent.y = 0
        tangent.normalize()
        if (i === 0) loop.push(p.clone().addScaledVector(tangent, -0.21))
        loop.push(p.clone().add(new THREE.Vector3(-tangent.z, 0, tangent.x).multiplyScalar(0.2)))
      }
      center.reverse()
    }
    const curve = new THREE.CatmullRomCurve3(loop, true)
    curve.arcLengthDivisions = loop.length * 4
    return [curve]
  })
}

export class Caravans extends THREE.Group {
  private readonly actors: {
    path: THREE.CatmullRomCurve3
    position: THREE.Vector3
    visible: boolean
    heading: number
  }[]
  private readonly animal
  private readonly guard
  private readonly hooves
  private readonly boots
  private readonly crows
  private readonly wings
  private readonly shadow
  private readonly facing = new THREE.Vector3()
  private readonly pose = new THREE.Object3D()
  private readonly partScale = new THREE.Vector3()
  private readonly wingPose = new THREE.Euler()
  private readonly joint = new THREE.Matrix4()
  private readonly frame = new THREE.Matrix4()
  private readonly escortPosition = new THREE.Vector3()

  constructor(paths: THREE.CatmullRomCurve3[]) {
    super()
    this.actors = paths.map((path) => ({
      path,
      position: new THREE.Vector3(),
      visible: false,
      heading: 0,
    }))
    const leather = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 })
    const batch = (
      geometry: THREE.BufferGeometry,
      capacity: number,
      material: THREE.Material = leather
    ) => {
      const mesh = new THREE.InstancedMesh(geometry, material, paths.length * capacity)
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
      mesh.frustumCulled = false
      mesh.receiveShadow = true
      this.add(mesh)
      return mesh
    }
    this.animal = batch(packBrahmin(), 1)
    this.guard = batch(caravanGuard(), 1)
    this.hooves = batch(walkingLeg(false), 4)
    this.boots = batch(walkingLeg(true), 2)
    this.shadow = batch(
      new THREE.CircleGeometry(1, 12).rotateX(-Math.PI / 2),
      5,
      new THREE.MeshBasicMaterial({
        color: 0x1a1410,
        transparent: true,
        opacity: 0.46,
        depthWrite: false,
      })
    )
    this.crows = batch(crowBody(), 3)
    this.crows.name = 'crows'
    this.wings = batch(crowWing(), 6)
  }

  // Space feeding sites evenly around the loop so birds stay planted as the escort approaches.
  private scatter(
    path: THREE.CatmullRomCurve3,
    index: number,
    distance: number,
    seconds: number,
    speed: number,
    revealed: (x: number, z: number) => boolean
  ) {
    const length = path.getLength()
    const interval = length / Math.max(1, Math.round(length / 14)) / speed
    const start = 3.6 + index * 2
    const site = Math.floor((seconds - start + interval - 6) / interval)
    const launch = start + site * interval
    const anchor = distance + (launch - seconds) * speed + 1.86
    const pose = this.pose
    for (let i = 0; i < 3; i++) {
      const age = seconds - launch - i * 0.23
      const flight = Math.max(0, age)
      const size =
        THREE.MathUtils.smoothstep(seconds - launch + interval, 6, 7) *
        (1 - THREE.MathUtils.smoothstep(flight, 4, 5))
      if (!size) continue
      const fraction = THREE.MathUtils.euclideanModulo(anchor + i * 0.26, length) / length
      const dir = path.getTangentAt(fraction, this.facing)
      path.getPointAt(fraction, pose.position)
      const side = i === 1 ? -1 : 1
      const yaw = -Math.atan2(dir.z, dir.x) - side * (0.75 + i * 0.33)
      const travel = flight * (1.4 + 0.2 * i)
      pose.position.x += Math.cos(yaw) * travel - dir.z * side * 0.16
      pose.position.z -= Math.sin(yaw) * travel - dir.x * side * 0.16
      if (!revealed(pose.position.x, pose.position.z)) continue
      if (flight < 0.16) {
        pose.position.y += 0.009
        pose.rotation.set(0, yaw, 0)
        pose.scale.set(0.14, 1, 0.07).multiplyScalar(size * (1 - flight / 0.16))
        pose.updateMatrix()
        this.shadow.setMatrixAt(this.shadow.count++, pose.matrix)
        pose.position.y -= 0.009
      }
      const spread = THREE.MathUtils.smoothstep(flight, 0, 0.14)
      const beat = flight * (26 + i)
      const peck = Math.max(0, Math.cos(age * 5 + i)) ** 6
      pose.position.y += 0.095 + flight * 1.12 + 0.026 * Math.sin(beat)
      pose.rotation.set(0, yaw, THREE.MathUtils.lerp(-0.68 * peck, 0.42, spread), 'YXZ')
      pose.scale.setScalar(size)
      pose.updateMatrix()
      this.crows.setMatrixAt(this.crows.count++, pose.matrix)
      for (const sign of [-1, 1]) {
        this.joint
          .makeRotationFromEuler(
            this.wingPose.set(
              (sign < 0 ? Math.PI : 0) - sign * spread * Math.sin(beat) * 1.04,
              ((spread - 1) * Math.PI) / 2,
              (spread - 1) * 1.2
            )
          )
          .scale(this.partScale.set(0.54 + 0.46 * spread, 1, 0.61 + 0.39 * spread))
          .setPosition(0.04 * (1 - spread), 0.009, 0.048 * sign)
        this.wings.setMatrixAt(
          this.wings.count++,
          this.frame.multiplyMatrices(pose.matrix, this.joint)
        )
      }
    }
  }

  // Only a currently revealed pack animal can be a camera target.
  nextTarget(after?: THREE.Vector3) {
    const start = this.actors.findIndex((a) => a.position === after)
    for (let step = 1; step <= this.actors.length; step++) {
      const actor = this.actors[(start + step) % this.actors.length]
      if (actor.visible) return actor
    }
    return undefined
  }

  update(
    seconds: number,
    enabled: boolean,
    close: boolean,
    revealed: (x: number, z: number) => boolean
  ) {
    this.visible = enabled && close
    const meshes = [
      this.animal,
      this.guard,
      this.hooves,
      this.boots,
      this.shadow,
      this.crows,
      this.wings,
    ]
    for (const mesh of meshes) mesh.count = 0
    this.actors.forEach((actor, index) => {
      const { path, position } = actor
      const length = path.getLength()
      const speed = 0.39 + 0.03 * index
      const distance = length * (0.1 + index * 0.173) + seconds * speed
      path.getPointAt((distance % length) / length, position)
      actor.visible = enabled && revealed(position.x, position.z)
      if (actor.visible) {
        path.getTangentAt((distance % length) / length, this.facing)
        actor.heading = Math.atan2(this.facing.x, this.facing.z)
      }
      if (!this.visible) return
      this.scatter(path, index, distance, seconds, speed, revealed)
      for (const escort of [false, true]) {
        const travel = distance + (escort ? 1.02 : 0)
        const fraction = (travel % length) / length
        const pos = escort ? path.getPointAt(fraction, this.escortPosition) : position
        if (escort ? !revealed(pos.x, pos.z) : !actor.visible) continue
        const tangent = path.getTangentAt(fraction, this.facing)
        const stride = escort ? 0.39 : 0.31
        const cycle = travel / stride
        const pose = this.pose
        pose.position.copy(pos)
        pose.position.y += 0.012
        pose.rotation.set(0, -Math.atan2(tangent.z, tangent.x), Math.asin(tangent.y), 'YXZ')
        pose.scale.set(escort ? 0.16 : 0.35, 1, escort ? 0.11 : 0.19)
        pose.updateMatrix()
        this.shadow.setMatrixAt(this.shadow.count++, pose.matrix)
        pose.scale.setScalar(0.9)
        pose.updateMatrix()
        const legs = escort ? this.boots : this.hooves
        for (let leg = 0; leg < (escort ? 2 : 4); leg++) {
          const side = leg % 2 === 0 ? 1 : -1
          // Plant each foot through half a cycle, then lift it on the forward swing.
          const phase = (cycle + (side < 0 ? 0.5 : 0) + (leg >= 2 ? 0.25 : 0)) % 1
          const swing = Math.max(0, phase * 2 - 1)
          const reach = (stride * (0.25 - phase + swing)) / 0.9
          const height = escort ? 0.32 : 0.23
          const drop = height - 0.042 * Math.sin(Math.PI * swing)
          this.joint.makeRotationZ(Math.atan2(reach, drop))
          this.joint.scale(this.partScale.set(1, Math.hypot(reach, drop) / height, 1))
          this.joint.setPosition(
            escort ? 0 : leg < 2 ? 0.16 : -0.16,
            height,
            side * (escort ? 0.057 : 0.13)
          )
          legs.setMatrixAt(legs.count++, this.frame.multiplyMatrices(pose.matrix, this.joint))
        }
        if (escort) pose.rotation.z *= 0.25
        pose.position.y += 0.012 * Math.cos(cycle * Math.PI * 4)
        pose.updateMatrix()
        const body = escort ? this.guard : this.animal
        body.setMatrixAt(body.count++, pose.matrix)
      }
    })
    for (const mesh of meshes) if (mesh.count) mesh.instanceMatrix.needsUpdate = true
  }
}
