import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { buildRotor, hubHeight } from './assets/settlement'
import type { DetailKind } from './assets'

// Each stack draws a train of overlapping, expanding puffs in a single batch.
// The fire uses the same camera-facing geometry with a warm additive halo.
function plume(smoke: boolean, time: THREE.Uniform<number>) {
  const count = smoke ? 10 : 1
  const planes = Array.from({ length: count }, (_, i) =>
    new THREE.PlaneGeometry().translate(0, 0, i / count)
  )
  const geometry = mergeGeometries(planes)
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: smoke ? THREE.NormalBlending : THREE.AdditiveBlending,
    defines: smoke ? { SMOKE: 1 } : {},
    uniforms: { time },
    vertexShader: `
      uniform float time;
      varying vec2 vPoint;
      varying float vPhase;
      void main(){
        vec3 base = instanceMatrix[3].xyz;
        float size = length(instanceMatrix[1].xyz);
        float seed = dot(base.xz,vec2(3.17,5.43));
        vPoint = position.xy * 2.;
        #ifdef SMOKE
          float age = fract(time * .23 + position.z + seed);
          float curl = sin(age * 10. + time * 1.3 + seed) * age;
          base += size * vec3(1.35 * age * age + curl * .15, 1.17 + age * 2.45, -.42 * age + .14 * curl);
          float width = .33 + 1.36 * age;
          vPhase = age;
        #else
          base.y += .25 * size;
          float width = 1.46;
          vPhase = time * 5. + seed;
        #endif
        vec4 view = modelViewMatrix * vec4(base,1.);
        view.xy += position.xy * width * size;
        gl_Position = projectionMatrix * view;
      }`,
    fragmentShader: `
      varying vec2 vPoint;
      varying float vPhase;
      void main(){
        vec2 p = vPoint;
        float r = length(p);
        #ifdef SMOKE
          float opacity = .56 * (1. - smoothstep(.05,1.,r)) * (1. - vPhase);
          gl_FragColor = vec4(mix(vec3(.16,.14,.13), vec3(.54,.52,.49), vPhase), opacity);
        #else
          float pulse = 1. + .12 * sin(vPhase * 2.3) + .08 * sin(vPhase * 4.7);
          float h = (p.y + .17) / pulse;
          float x = p.x + h * .12 * sin(h * 11. - vPhase * 2.);
          float edge = abs(x) + max(h,0.) * .35 + max(-h,0.) * 2.;
          float flame = 1. - smoothstep(.14,.26,edge);
          float core = 1. - smoothstep(.04,.14,edge);
          float glow = pow(max(0.,1. - r), 3.) * pulse;
          vec3 light = vec3(1.,.19,.012) * (glow * .72 + flame) + vec3(1.,.76,.26) * core;
          for (int i = 0; i < 3; i++) {
            float age = fract(vPhase * .17 + float(i) * .37);
            vec2 ember = vec2(.19 * sin(vPhase + float(i) * 2.) + age * .16, .15 + age * .78);
            light += vec3(1.,.34,.04) * (1. - age) * (1. - smoothstep(.0,.026,length(p - ember)));
          }
          gl_FragColor = vec4(light, 1.);
        #endif
        #include <colorspace_fragment>
      }`,
  })
  return { geometry, material }
}

export function attachSettlementEffects(
  sources: readonly { kind: DetailKind; mesh: THREE.InstancedMesh }[]
) {
  const time = new THREE.Uniform(0)
  const rotorTransform = new THREE.Matrix4()
  const placement = new THREE.Matrix4()
  const effects: { mesh: THREE.InstancedMesh; effect: THREE.InstancedMesh; rotor: boolean }[] = []
  for (const { kind, mesh } of sources) {
    if (kind !== 'campfire' && kind !== 'chimney' && kind !== 'windTurbine') continue
    const rotor = kind === 'windTurbine'
    const { geometry, material } = rotor
      ? {
          geometry: buildRotor(),
          material: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 }),
        }
      : plume(kind === 'chimney', time)
    const effect = new THREE.InstancedMesh(geometry, material, mesh.instanceMatrix.count)
    effect.name = rotor ? 'rotors' : kind === 'chimney' ? 'smoke' : 'flames'
    effect.frustumCulled = false
    if (rotor) effect.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    else effect.instanceMatrix = mesh.instanceMatrix
    mesh.add(effect)
    effects.push({ mesh, effect, rotor })
  }
  let lastRotation = -1
  let lastVersion = -1
  return (seconds: number, distance: number, reducedMotion: boolean) => {
    time.value = reducedMotion ? 0 : seconds
    for (const { mesh, effect, rotor } of effects) {
      effect.count = mesh.count
      effect.visible = mesh.count > 0 && (rotor || distance < 75)
      if (!rotor || !effect.visible) continue
      const rotationTime = distance < 125 ? time.value : 0
      if (lastRotation === rotationTime && lastVersion === mesh.instanceMatrix.version) continue
      lastRotation = rotationTime
      lastVersion = mesh.instanceMatrix.version
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, placement)
        const phase = placement.elements[12] * 3.1 + placement.elements[14]
        const angle = phase + rotationTime * (1.12 + 0.22 * Math.sin(phase))
        rotorTransform.makeRotationZ(angle).setPosition(0, hubHeight, 0.32)
        effect.setMatrixAt(i, placement.multiply(rotorTransform))
      }
      effect.instanceMatrix.needsUpdate = true
    }
  }
}
