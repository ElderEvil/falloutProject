import * as THREE from 'three'
import { mergePainted, paintGeometry } from './painting'

/** Original atomic-age roadside silhouettes used by the blueprint terrain dev atlas (M9a). */
export const STORY_DETAIL_KINDS = [
  'diner',
  'billboard',
  'bubbleCar',
  'suburbBlock',
  'redRocket',
] as const
export type StoryDetailKind = (typeof STORY_DETAIL_KINDS)[number]

function buildAtomicDinerGeometry(): THREE.BufferGeometry {
  const porthole = (x: number) =>
    new THREE.CylinderGeometry(0.075, 0.075, 0.045, 10)
      .rotateX(Math.PI / 2)
      .translate(x, 0.24, 0.43)
  return mergePainted([
    // Parking apron and faded bay stripes.
    paintGeometry(new THREE.BoxGeometry(2.2, 0.05, 1.32).translate(0, 0.025, 0.02), 0x5f5d56),
    paintGeometry(
      new THREE.BoxGeometry(0.045, 0.015, 0.94).translate(-0.72, 0.058, 0.06),
      0xb6aa8a
    ),
    paintGeometry(
      new THREE.BoxGeometry(0.045, 0.015, 0.94).translate(-0.34, 0.058, 0.06),
      0xb6aa8a
    ),
    paintGeometry(new THREE.BoxGeometry(0.045, 0.015, 0.94).translate(0.04, 0.058, 0.06), 0xb6aa8a),
    // Streamlined rounded diner body.
    paintGeometry(
      new THREE.CylinderGeometry(0.35, 0.35, 0.28, 12).translate(-0.72, 0.21, 0.06),
      0xdfd3b8
    ),
    paintGeometry(new THREE.BoxGeometry(1.44, 0.28, 0.7).translate(0, 0.21, 0.06), 0xdfd3b8),
    paintGeometry(
      new THREE.CylinderGeometry(0.35, 0.35, 0.28, 12).translate(0.72, 0.21, 0.06),
      0xdfd3b8
    ),
    paintGeometry(new THREE.BoxGeometry(1.95, 0.045, 0.72).translate(0, 0.335, 0.06), 0xc6cec9),
    // Dark ribbon windows, entry door and portholes.
    paintGeometry(
      new THREE.BoxGeometry(1.14, 0.15, 0.035).translate(-0.08, 0.235, 0.425),
      0x34575d
    ),
    paintGeometry(new THREE.BoxGeometry(0.11, 0.2, 0.045).translate(0.5, 0.2, 0.425), 0x3f6466),
    paintGeometry(porthole(-0.52), 0x8db6ae),
    paintGeometry(porthole(-0.28), 0x8db6ae),
    // Upswept butterfly roof, tail fin and coral swoop.
    paintGeometry(
      new THREE.BoxGeometry(1.62, 0.07, 0.8).rotateZ(0.055).translate(-0.08, 0.415, 0.06),
      0xc9cec0
    ),
    paintGeometry(
      new THREE.BoxGeometry(1.05, 0.06, 0.62).rotateZ(0.16).translate(0.38, 0.51, 0.01),
      0x70aaa2
    ),
    paintGeometry(
      new THREE.BoxGeometry(0.1, 0.74, 0.68).rotateZ(-0.28).translate(0.89, 0.76, -0.1),
      0x70aaa2
    ),
    paintGeometry(
      new THREE.BoxGeometry(0.07, 0.3, 0.4).rotateZ(-0.64).translate(0.66, 0.48, 0.18),
      0xc96b55
    ),
    paintGeometry(
      new THREE.BoxGeometry(0.95, 0.035, 0.06).rotateZ(0.16).translate(-0.12, 0.485, 0.35),
      0xd8c38d
    ),
    // Googie starburst pylon sign.
    paintGeometry(
      new THREE.CylinderGeometry(0.035, 0.05, 1.16, 6).translate(-1.04, 0.58, -0.36),
      0x605a50
    ),
    paintGeometry(
      new THREE.BoxGeometry(0.56, 0.095, 0.05).rotateZ(Math.PI / 4).translate(-1.04, 1.28, -0.36),
      0xddb15f
    ),
    paintGeometry(
      new THREE.BoxGeometry(0.56, 0.095, 0.05).rotateZ(-Math.PI / 4).translate(-1.04, 1.28, -0.36),
      0xddb15f
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.15, 0.15, 0.07, 8)
        .rotateX(Math.PI / 2)
        .translate(-1.04, 1.28, -0.36),
      0xe3c98d
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.062, 0.062, 0.085, 8)
        .rotateX(Math.PI / 2)
        .translate(-1.04, 1.28, -0.33),
      0xc85e4b
    ),
    // Rear service vent.
    paintGeometry(new THREE.BoxGeometry(0.28, 0.16, 0.3).translate(-0.28, 0.09, -0.44), 0x7e7464),
  ])
}

function buildRedRocketGeometry(): THREE.BufferGeometry {
  const pump = (x: number) =>
    mergePainted([
      paintGeometry(new THREE.BoxGeometry(0.14, 0.3, 0.16).translate(x, 0.25, 0.26), 0xe8dcc3),
      paintGeometry(new THREE.BoxGeometry(0.16, 0.06, 0.18).translate(x, 0.43, 0.26), 0xcb4d3a),
      paintGeometry(new THREE.BoxGeometry(0.08, 0.1, 0.025).translate(x, 0.31, 0.35), 0x34484a),
      paintGeometry(
        new THREE.BoxGeometry(0.022, 0.2, 0.022).translate(x + 0.1, 0.17, 0.28),
        0x393733
      ),
    ])
  const fin = (angle: number) =>
    paintGeometry(
      new THREE.BoxGeometry(0.06, 0.3, 0.2)
        .translate(0, 0.14, 0.2)
        .rotateY(angle)
        .translate(1.06, 0.94, 0.47),
      0xb54032
    )
  const post = (x: number, z: number) =>
    paintGeometry(new THREE.BoxGeometry(0.055, 0.6, 0.055).translate(x, 0.36, z), 0xd1c8b2)
  return mergePainted([
    // Paved forecourt, gravel approach driveway and parking bay stripes.
    paintGeometry(new THREE.BoxGeometry(2.56, 0.06, 1.56).translate(0, 0.03, 0), 0x7a7468),
    paintGeometry(new THREE.BoxGeometry(0.84, 0.032, 0.66).translate(0.56, 0.016, 1.1), 0xa59d8a),
    paintGeometry(new THREE.BoxGeometry(0.13, 0.012, 0.66).translate(0.38, 0.038, 1.1), 0x8c8372),
    paintGeometry(new THREE.BoxGeometry(0.13, 0.012, 0.66).translate(0.74, 0.038, 1.1), 0x8c8372),
    paintGeometry(new THREE.BoxGeometry(0.05, 0.016, 0.46).translate(-0.42, 0.068, 0.48), 0xcbbf9f),
    paintGeometry(new THREE.BoxGeometry(0.05, 0.016, 0.46).translate(-0.04, 0.068, 0.48), 0xcbbf9f),
    paintGeometry(new THREE.BoxGeometry(0.05, 0.016, 0.46).translate(0.34, 0.068, 0.48), 0xcbbf9f),
    // Cream station building with red fascia, glazed frontage and service door.
    paintGeometry(new THREE.BoxGeometry(1.28, 0.62, 0.68).translate(-0.52, 0.36, -0.32), 0xeadcc0),
    paintGeometry(new THREE.BoxGeometry(1.44, 0.09, 0.84).translate(-0.52, 0.71, -0.32), 0xc74d3c),
    paintGeometry(
      new THREE.BoxGeometry(1.36, 0.045, 0.78).translate(-0.52, 0.777, -0.32),
      0xf6ead0
    ),
    paintGeometry(new THREE.BoxGeometry(0.84, 0.27, 0.045).translate(-0.62, 0.43, 0.03), 0x355459),
    paintGeometry(new THREE.BoxGeometry(0.05, 0.29, 0.05).translate(-0.7, 0.43, 0.055), 0xe6dcc3),
    paintGeometry(new THREE.BoxGeometry(0.05, 0.29, 0.05).translate(-0.42, 0.43, 0.055), 0xe6dcc3),
    paintGeometry(new THREE.BoxGeometry(0.26, 0.46, 0.05).translate(0.08, 0.3, 0.03), 0x9d4838),
    paintGeometry(new THREE.BoxGeometry(0.14, 0.17, 0.03).translate(0.08, 0.39, 0.06), 0x314c50),
    paintGeometry(new THREE.BoxGeometry(1.07, 0.045, 0.05).translate(-0.52, 0.64, 0.04), 0xd24d3b),
    paintGeometry(new THREE.BoxGeometry(0.25, 0.14, 0.22).translate(-0.95, 0.86, -0.35), 0xbfb49d),
    // Red pump canopy on four posts with a cream edge stripe.
    paintGeometry(new THREE.BoxGeometry(1.32, 0.1, 0.62).translate(0.6, 0.67, 0.26), 0xd34f3d),
    paintGeometry(new THREE.BoxGeometry(1.32, 0.035, 0.06).translate(0.6, 0.635, 0.58), 0xf6ead0),
    post(0.05, -0.03),
    post(1.15, -0.03),
    post(0.05, 0.55),
    post(1.15, 0.55),
    // Pump island, twin vintage pumps and service drums.
    paintGeometry(new THREE.BoxGeometry(0.95, 0.045, 0.28).translate(0.6, 0.075, 0.27), 0xa39c8d),
    pump(0.36),
    pump(0.84),
    paintGeometry(
      new THREE.CylinderGeometry(0.11, 0.11, 0.22, 8).translate(1.14, 0.13, -0.48),
      0x9a5543
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.11, 0.11, 0.22, 8).translate(1.24, 0.13, -0.24),
      0x736f64
    ),
    // Iconic elongated red rocket pylon sign on the forecourt corner.
    paintGeometry(new THREE.BoxGeometry(0.12, 0.14, 0.26).translate(1.06, 0.13, 0.47), 0x6b665e),
    paintGeometry(
      new THREE.CylinderGeometry(0.035, 0.05, 0.72, 6).translate(1.06, 0.55, 0.47),
      0x8d887b
    ),
    fin(0),
    fin((Math.PI * 2) / 3),
    fin((Math.PI * 4) / 3),
    paintGeometry(
      new THREE.CylinderGeometry(0.15, 0.19, 0.6, 8).translate(1.06, 1.24, 0.47),
      0xd24d3b
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.19, 0.195, 0.085, 8).translate(1.06, 1.14, 0.47),
      0xf8eed6
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.055, 0.055, 0.03, 8)
        .rotateX(Math.PI / 2)
        .translate(1.06, 1.39, 0.63),
      0x2f4c52
    ),
    paintGeometry(new THREE.ConeGeometry(0.15, 0.34, 8).translate(1.06, 1.71, 0.47), 0xd24d3b),
    paintGeometry(new THREE.ConeGeometry(0.062, 0.1, 8).translate(1.06, 1.93, 0.47), 0xf0b93f),
  ])
}

function buildAtomicBillboardGeometry(): THREE.BufferGeometry {
  const tilt = -0.055
  const face = [
    paintGeometry(
      new THREE.BoxGeometry(1.52, 0.68, 0.028).rotateZ(tilt).translate(0, 0.96, 0.045),
      0xc4cdb6
    ),
    paintGeometry(
      new THREE.BoxGeometry(1.42, 0.16, 0.022).rotateZ(tilt).translate(0, 1.16, 0.066),
      0x86b3ab
    ),
    // Skyline silhouette.
    paintGeometry(
      new THREE.BoxGeometry(1.34, 0.1, 0.025).rotateZ(tilt).translate(0, 0.74, 0.07),
      0x567473
    ),
    paintGeometry(new THREE.BoxGeometry(0.16, 0.12, 0.028).translate(-0.42, 0.77, 0.075), 0x567473),
    paintGeometry(new THREE.BoxGeometry(0.12, 0.18, 0.028).translate(-0.25, 0.81, 0.075), 0x567473),
    paintGeometry(new THREE.BoxGeometry(0.2, 0.15, 0.028).translate(0.02, 0.79, 0.075), 0x567473),
    // Retro rocket silhouette.
    paintGeometry(
      new THREE.CylinderGeometry(0.055, 0.055, 0.26, 6).translate(0.5, 0.87, 0.078),
      0xc98067
    ),
    paintGeometry(new THREE.ConeGeometry(0.06, 0.18, 6).translate(0.5, 1.06, 0.078), 0xdfd0a5),
    paintGeometry(
      new THREE.BoxGeometry(0.03, 0.14, 0.025).rotateZ(0.55).translate(0.42, 0.78, 0.078),
      0xc98067
    ),
    paintGeometry(
      new THREE.BoxGeometry(0.03, 0.14, 0.025).rotateZ(-0.55).translate(0.58, 0.78, 0.078),
      0xc98067
    ),
    // Faded sunburst.
    paintGeometry(
      new THREE.CylinderGeometry(0.155, 0.155, 0.028, 10)
        .rotateX(Math.PI / 2)
        .translate(-0.5, 1.0, 0.086),
      0xdeb96a
    ),
    paintGeometry(
      new THREE.BoxGeometry(0.36, 0.035, 0.025).rotateZ(0.3).translate(-0.5, 1.0, 0.082),
      0xdeb96a
    ),
    paintGeometry(
      new THREE.BoxGeometry(0.36, 0.035, 0.025).rotateZ(-0.35).translate(-0.5, 1.0, 0.082),
      0xdeb96a
    ),
    // Atom orbit and nucleus.
    paintGeometry(
      new THREE.TorusGeometry(0.17, 0.018, 4, 12)
        .scale(1.25, 0.68, 1)
        .rotateZ(0.5)
        .translate(0.08, 1.03, 0.088),
      0xc9785f
    ),
    paintGeometry(
      new THREE.TorusGeometry(0.17, 0.015, 4, 12)
        .scale(1.25, 0.68, 1)
        .rotateZ(-0.5)
        .translate(0.08, 1.03, 0.086),
      0x7fa7a2
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.055, 0.055, 0.03, 8)
        .rotateX(Math.PI / 2)
        .translate(0.08, 1.03, 0.088),
      0xdfba70
    ),
    // Painted slogan bars (no readable text).
    paintGeometry(
      new THREE.BoxGeometry(0.52, 0.055, 0.028).rotateZ(tilt).translate(-0.28, 0.84, 0.095),
      0x4f6b6c
    ),
    paintGeometry(
      new THREE.BoxGeometry(0.3, 0.045, 0.026).rotateZ(tilt).translate(-0.39, 0.92, 0.093),
      0x4f6b6c
    ),
    // Rust tears.
    paintGeometry(
      new THREE.BoxGeometry(0.22, 0.2, 0.03).rotateZ(0.12).translate(-0.63, 0.84, 0.1),
      0x8c6147
    ),
    paintGeometry(
      new THREE.BoxGeometry(0.1, 0.12, 0.03).rotateZ(-0.08).translate(0.68, 0.7, 0.1),
      0x66513f
    ),
  ]
  const doubledFaces = [...face, ...face.map((part) => part.clone().rotateY(Math.PI))]
  return mergePainted([
    // Weathered posts and cross-brace.
    paintGeometry(
      new THREE.BoxGeometry(0.075, 0.78, 0.075).rotateZ(0.025).translate(-0.48, 0.39, 0),
      0x5f5549
    ),
    paintGeometry(new THREE.BoxGeometry(0.075, 0.74, 0.075).translate(0.48, 0.37, 0), 0x62584c),
    paintGeometry(
      new THREE.BoxGeometry(0.78, 0.045, 0.04).rotateZ(-0.3).translate(0, 0.34, -0.055),
      0x4c4339
    ),
    // Backing panel, catwalk and dead lamps.
    paintGeometry(
      new THREE.BoxGeometry(1.62, 0.78, 0.06).rotateZ(tilt).translate(0, 0.96, 0),
      0x6f604d
    ),
    paintGeometry(
      new THREE.BoxGeometry(1.5, 0.025, 0.04).rotateZ(tilt).translate(0, 0.6, 0.09),
      0x746a59
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.03, 0.03, 0.08, 5).translate(-0.52, 1.39, 0.02),
      0xd1be84
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.03, 0.03, 0.08, 5).translate(0, 1.4, 0.02),
      0xd1be84
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.03, 0.03, 0.08, 5).translate(0.52, 1.39, 0.02),
      0xd1be84
    ),
    ...doubledFaces,
  ])
}

function buildBubbleCarGeometry(): THREE.BufferGeometry {
  const wheel = () => new THREE.CylinderGeometry(0.09, 0.09, 0.07, 10).rotateX(Math.PI / 2)
  const fin = (z: number) =>
    new THREE.BoxGeometry(0.3, 0.12, 0.045).rotateZ(-0.56).translate(-0.48, 0.47, z)
  return mergePainted([
    // Bulbous pill-shaped body, slightly slumped.
    paintGeometry(
      new THREE.SphereGeometry(0.44, 10, 7)
        .scale(1.28, 0.56, 0.72)
        .rotateZ(0.055)
        .translate(0, 0.29, 0),
      0xc67463
    ),
    paintGeometry(new THREE.BoxGeometry(0.98, 0.09, 0.52).translate(0, 0.13, 0), 0x744f45),
    // Swept tail fins and chrome beltline.
    paintGeometry(fin(0.25), 0xdda18d),
    paintGeometry(fin(-0.25), 0xdda18d),
    paintGeometry(new THREE.BoxGeometry(0.95, 0.025, 0.035).translate(0.02, 0.29, 0.315), 0xb9b6a8),
    paintGeometry(
      new THREE.BoxGeometry(0.95, 0.025, 0.035).translate(0.02, 0.29, -0.315),
      0xb9b6a8
    ),
    // Bubble canopy with roof glint.
    paintGeometry(
      new THREE.SphereGeometry(0.205, 10, 6).scale(1.0, 0.68, 0.88).translate(0.16, 0.49, 0),
      0x456a6f
    ),
    paintGeometry(new THREE.BoxGeometry(0.12, 0.025, 0.2).translate(0.19, 0.62, 0), 0x9cc2ba),
    // Chrome bumpers and headlights.
    paintGeometry(new THREE.BoxGeometry(0.085, 0.075, 0.56).translate(0.56, 0.19, 0), 0xc2bcaa),
    paintGeometry(new THREE.BoxGeometry(0.085, 0.075, 0.56).translate(-0.56, 0.18, 0), 0xb1aa97),
    paintGeometry(
      new THREE.CylinderGeometry(0.055, 0.055, 0.04, 8)
        .rotateZ(Math.PI / 2)
        .translate(0.57, 0.3, 0.16),
      0xe1cf9a
    ),
    paintGeometry(
      new THREE.CylinderGeometry(0.055, 0.055, 0.04, 8)
        .rotateZ(Math.PI / 2)
        .translate(0.57, 0.3, -0.16),
      0xe1cf9a
    ),
    // Three wheels remain; one bare hub.
    paintGeometry(wheel().translate(0.32, 0.1, 0.28), 0x262220),
    paintGeometry(wheel().translate(0.32, 0.1, -0.28), 0x262220),
    paintGeometry(wheel().translate(-0.33, 0.1, -0.28), 0x262220),
    paintGeometry(
      new THREE.CylinderGeometry(0.065, 0.065, 0.09, 7)
        .rotateX(Math.PI / 2)
        .translate(-0.33, 0.11, 0.27),
      0x4d4038
    ),
    // Rust patch and exposed engine.
    paintGeometry(new THREE.BoxGeometry(0.22, 0.11, 0.03).translate(0.05, 0.24, 0.316), 0x7b4a35),
    paintGeometry(new THREE.BoxGeometry(0.14, 0.06, 0.26).translate(-0.42, 0.4, 0), 0x4d4038),
    paintGeometry(
      new THREE.CylinderGeometry(0.012, 0.012, 0.32, 4).rotateZ(-0.25).translate(-0.5, 0.58, -0.12),
      0x8e8c81
    ),
  ])
}

function buildSuburbBlockGeometry(): THREE.BufferGeometry {
  const house = (
    ox: number,
    oz: number,
    rotation: number,
    scale: number,
    wallColor: number,
    roofColor: number,
    variant: 'intact' | 'collapsed' | 'carport'
  ): THREE.BufferGeometry => {
    const parts = [
      paintGeometry(new THREE.BoxGeometry(0.72, 0.06, 0.56).translate(0, 0.03, 0), 0x716c5f),
      paintGeometry(new THREE.BoxGeometry(0.64, 0.3, 0.48).translate(0, 0.19, 0), wallColor),
      paintGeometry(
        new THREE.BoxGeometry(0.13, 0.19, 0.035).translate(0.14, 0.12, 0.245),
        0x3e3631
      ),
      paintGeometry(
        new THREE.BoxGeometry(0.15, 0.1, 0.035).translate(-0.16, 0.21, 0.245),
        0xc9be9c
      ),
      paintGeometry(new THREE.BoxGeometry(0.035, 0.1, 0.15).translate(0.325, 0.21, 0.02), 0xc9be9c),
      paintGeometry(
        new THREE.BoxGeometry(0.035, 0.1, 0.12).translate(-0.325, 0.21, -0.04),
        0xb9ae8e
      ),
    ]
    if (variant === 'collapsed') {
      parts.push(
        paintGeometry(
          new THREE.BoxGeometry(0.39, 0.07, 0.54).rotateZ(-0.19).translate(-0.18, 0.4, 0),
          roofColor
        ),
        paintGeometry(
          new THREE.BoxGeometry(0.2, 0.045, 0.32).rotateZ(0.32).translate(0.18, 0.35, 0.05),
          roofColor
        ),
        paintGeometry(
          new THREE.BoxGeometry(0.28, 0.05, 0.34).translate(0.05, 0.335, -0.02),
          0x4f4338
        ),
        paintGeometry(
          new THREE.BoxGeometry(0.055, 0.22, 0.055).translate(0.02, 0.22, -0.12),
          0x55483b
        )
      )
    } else {
      parts.push(
        paintGeometry(
          new THREE.ConeGeometry(0.51, 0.2, 4)
            .rotateY(Math.PI / 4)
            .scale(1, 1, 0.8)
            .translate(0, 0.43, 0),
          roofColor
        ),
        paintGeometry(new THREE.BoxGeometry(0.1, 0.22, 0.1).translate(0.2, 0.5, -0.12), 0x766a5a),
        paintGeometry(
          new THREE.BoxGeometry(0.02, 0.28, 0.02).translate(-0.12, 0.66, -0.16),
          0x8d897f
        ),
        paintGeometry(
          new THREE.BoxGeometry(0.22, 0.02, 0.02).translate(-0.12, 0.73, -0.16),
          0x8d897f
        ),
        paintGeometry(
          new THREE.BoxGeometry(0.16, 0.02, 0.02).translate(-0.12, 0.67, -0.16),
          0x8d897f
        )
      )
    }
    if (variant === 'carport') {
      parts.push(
        paintGeometry(new THREE.BoxGeometry(0.06, 0.32, 0.06).translate(0.37, 0.18, 0.2), 0x62584a),
        paintGeometry(
          new THREE.BoxGeometry(0.06, 0.32, 0.06).translate(0.37, 0.18, -0.16),
          0x62584a
        ),
        paintGeometry(
          new THREE.BoxGeometry(0.34, 0.055, 0.5).rotateZ(0.06).translate(0.4, 0.36, 0.02),
          0x66594a
        )
      )
    }
    const merged = mergePainted(parts)
    merged.rotateY(rotation)
    merged.scale(scale, scale, scale)
    merged.translate(ox, 0, oz)
    return merged
  }

  const deadTreeGeometry = () => {
    const parts = [
      paintGeometry(
        new THREE.CylinderGeometry(0.025, 0.06, 0.46, 5).translate(0, 0.23, 0),
        0x5c4f41
      ),
      paintGeometry(
        new THREE.CylinderGeometry(0.015, 0.03, 0.26, 4).rotateZ(-0.7).translate(-0.1, 0.41, 0),
        0x514439
      ),
      paintGeometry(
        new THREE.CylinderGeometry(0.015, 0.03, 0.24, 4).rotateZ(0.75).translate(0.1, 0.45, 0.02),
        0x4c4036
      ),
      paintGeometry(
        new THREE.IcosahedronGeometry(0.14, 0).scale(1, 0.55, 1).translate(-0.02, 0.12, 0.03),
        0x4b523d
      ),
    ]
    return mergePainted(parts).translate(0.02, 0.04, 0.02)
  }

  return mergePainted([
    // Overgrown oval lot, asphalt crescent, broken sidewalk and driveway.
    paintGeometry(
      new THREE.CylinderGeometry(1.38, 1.38, 0.05, 10).scale(1.12, 1, 0.82).translate(0, 0.025, 0),
      0x666a54
    ),
    paintGeometry(
      new THREE.TorusGeometry(0.58, 0.1, 4, 14, Math.PI * 1.35)
        .rotateX(Math.PI / 2)
        .rotateY(-0.45)
        .scale(1.22, 0.3, 0.82)
        .translate(-0.04, 0.07, 0.04),
      0x5d5e56
    ),
    paintGeometry(
      new THREE.TorusGeometry(0.7, 0.032, 4, 14, Math.PI * 1.35)
        .rotateX(Math.PI / 2)
        .rotateY(-0.45)
        .scale(1.22, 0.38, 0.82)
        .translate(-0.04, 0.075, 0.04),
      0xa9a38d
    ),
    paintGeometry(new THREE.BoxGeometry(0.46, 0.04, 0.28).translate(0.86, 0.065, 0.44), 0x595952),
    paintGeometry(
      new THREE.BoxGeometry(0.2, 0.04, 0.12).rotateY(0.3).translate(1.08, 0.068, 0.62),
      0x6e6a5c
    ),
    paintGeometry(
      new THREE.IcosahedronGeometry(0.18, 0).scale(1, 0.5, 1).translate(0.22, 0.1, 0.22),
      0x495a3d
    ),
    // Broken roadside fence.
    paintGeometry(new THREE.BoxGeometry(0.07, 0.3, 0.07).translate(-1.2, 0.16, 0.5), 0x5b4d3e),
    paintGeometry(new THREE.BoxGeometry(0.07, 0.26, 0.07).translate(-1.12, 0.14, 0.78), 0x5b4d3e),
    paintGeometry(new THREE.BoxGeometry(0.34, 0.04, 0.04).translate(-1.14, 0.24, 0.64), 0x645443),
    // Roofless foundation stub at the top of the block.
    paintGeometry(new THREE.BoxGeometry(0.38, 0.06, 0.28).translate(-0.1, 0.06, -0.66), 0x8c8677),
    paintGeometry(new THREE.BoxGeometry(0.34, 0.12, 0.05).translate(-0.1, 0.13, -0.79), 0xafa591),
    paintGeometry(new THREE.BoxGeometry(0.05, 0.12, 0.24).translate(-0.27, 0.13, -0.67), 0xafa591),
    // Three ruined ranch houses: carport ranch, collapsed roof, intact TV antenna.
    house(-0.82, -0.22, 0.35, 0.86, 0xd2c3a0, 0x6f9d92, 'carport'),
    house(0.8, -0.16, -0.38, 0.82, 0xa9b8a8, 0xa96857, 'collapsed'),
    house(0.05, 0.64, 0.08, 0.8, 0xc3927b, 0xb6a57e, 'intact'),
    deadTreeGeometry(),
  ])
}

export const STORY_GEOMETRY_BUILDERS: Record<StoryDetailKind, () => THREE.BufferGeometry> = {
  diner: buildAtomicDinerGeometry,
  billboard: buildAtomicBillboardGeometry,
  bubbleCar: buildBubbleCarGeometry,
  suburbBlock: buildSuburbBlockGeometry,
  redRocket: buildRedRocketGeometry,
}
