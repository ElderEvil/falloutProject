<script setup lang="ts">
/** Hand-drawn region vignettes for the illustrated-atlas prototype. */
defineProps<{ regionId: string; hatchId: string; stippleId: string }>()

const JUNIPER_PINES: readonly [number, number, number][] = [
  [228, 190, 0.95],
  [258, 236, 0.75],
  [196, 264, 0.8],
  [458, 198, 1.1],
  [488, 250, 0.82],
  [550, 228, 0.95],
  [576, 300, 0.72],
  [412, 422, 0.78],
  [304, 432, 0.9],
  [232, 392, 0.72],
  [466, 330, 1.05],
  [574, 372, 0.65],
]

const RUST_STACKS: readonly { x: number; top: number; width: number }[] = [
  { x: 742, top: 252, width: 20 },
  { x: 868, top: 222, width: 24 },
  { x: 958, top: 272, width: 17 },
]

const MARSH_REEDS: readonly [number, number, number][] = [
  [1205, 286, 1],
  [1224, 300, 0.8],
  [1262, 388, 1.1],
  [1290, 402, 0.8],
  [1380, 360, 0.9],
  [1402, 342, 1.05],
  [1452, 300, 0.85],
  [1468, 318, 0.65],
  [1348, 442, 0.9],
  [1370, 450, 0.7],
]

const ASH_CRACKS: readonly string[] = [
  'M 208 650 C 250 670 284 664 320 694',
  'M 320 694 C 360 728 394 738 444 730',
  'M 420 610 C 462 622 490 654 520 668',
  'M 250 792 C 292 782 330 798 372 834',
  'M 392 534 C 420 552 444 550 474 564',
]

const STACK_BLOCKS: readonly { x: number; y: number; w: number; h: number }[] = [
  { x: 1120, y: 560, w: 72, h: 122 },
  { x: 1200, y: 506, w: 84, h: 94 },
  { x: 1300, y: 482, w: 64, h: 86 },
  { x: 1382, y: 530, w: 82, h: 132 },
  { x: 1440, y: 598, w: 52, h: 104 },
  { x: 1136, y: 720, w: 88, h: 128 },
  { x: 1260, y: 760, w: 104, h: 96 },
  { x: 1386, y: 708, w: 74, h: 134 },
]

const STACK_WINDOWS: readonly [number, number][] = [
  [1136, 590],
  [1158, 590],
  [1136, 626],
  [1158, 626],
  [1220, 534],
  [1244, 534],
  [1220, 568],
  [1320, 512],
  [1404, 562],
  [1428, 562],
  [1404, 600],
  [1456, 632],
  [1158, 756],
  [1182, 756],
  [1284, 790],
  [1308, 790],
  [1410, 742],
]
</script>

<template>
  <g class="region-artwork" :class="`region-artwork--${regionId}`">
    <template v-if="regionId === 'juniper'">
      <path
        class="watercourse"
        d="M 250 132 C 286 188 262 250 310 288 C 356 326 344 380 392 422 C 408 434 420 444 428 454"
      />
      <path
        class="watercourse-glint"
        d="M 250 132 C 286 188 262 250 310 288 C 356 326 344 380 392 422 C 408 434 420 444 428 454"
      />
      <g v-for="[x, y, scale] in JUNIPER_PINES" :key="`${x}-${y}`" class="pine">
        <g :transform="`translate(${x} ${y}) scale(${scale})`">
          <path class="pine-low" d="M 0 -10 L 20 18 H -20 Z" />
          <path class="pine-mid" d="M 0 -26 L 15 6 H -15 Z" />
          <path class="pine-top" d="M 0 -40 L 10 -12 H -10 Z" />
          <rect class="pine-trunk" x="-2.5" y="16" width="5" height="12" />
        </g>
      </g>
      <g class="ruin-roofs">
        <path d="M 352 322 L 378 294 L 402 322 Z" />
        <path d="M 402 322 L 426 302 L 448 322 Z" />
        <path d="M 356 322 H 444 V 360 H 356 Z" />
        <path class="ink-cut" d="M 378 322 V 360 M 410 322 V 360 M 426 336 H 440" />
      </g>
      <path class="ground-line" d="M 180 356 C 232 370 274 360 318 390" />
      <path class="ground-line" d="M 542 390 C 572 398 600 388 626 356" />
      <path class="stipple" d="M 180 280 H 610 V 430 H 180 Z" :fill="`url(#${stippleId})`" />
    </template>

    <template v-else-if="regionId === 'rust'">
      <path
        class="ground-line"
        d="M 690 392 C 760 372 840 388 930 370 C 1010 354 1070 372 1110 338"
      />
      <g class="foundry-skyline">
        <rect x="720" y="352" width="52" height="56" />
        <path d="M 772 352 L 804 326 L 804 352 L 836 326 L 836 408 H 720 V 352 Z" />
        <rect x="836" y="338" width="92" height="70" />
        <path d="M 928 408 V 360 H 976 V 332 H 1012 V 408 Z" />
        <g v-for="stack in RUST_STACKS" :key="stack.x">
          <rect :x="stack.x" :y="stack.top" :width="stack.width" :height="408 - stack.top" />
          <rect
            class="stack-band"
            :x="stack.x - 3"
            :y="stack.top + 20"
            :width="stack.width + 6"
            height="7"
          />
        </g>
        <circle cx="1032" cy="382" r="24" />
        <rect x="1008" y="382" width="48" height="26" />
        <path
          class="ink-cut"
          d="M 754 408 V 376 H 786 V 408 M 860 370 H 884 V 392 H 860 Z M 920 408 V 380 H 948"
        />
      </g>
      <g class="smoke">
        <path d="M 752 250 C 730 224 760 204 742 180 C 728 160 752 146 774 140" />
        <path d="M 880 220 C 860 194 890 174 872 148 C 856 128 884 116 912 110" />
        <path d="M 966 270 C 952 248 976 232 966 210 C 958 194 978 184 994 178" />
      </g>
      <g class="crane">
        <path d="M 1038 408 V 276 M 1038 282 H 1090 M 1090 282 V 320 M 1038 300 L 1062 282" />
        <path class="ink-cut" d="M 1060 282 V 314 M 1076 282 V 314" />
      </g>
      <path class="stipple" d="M 690 180 H 1080 V 410 H 690 Z" :fill="`url(#${stippleId})`" />
    </template>

    <template v-else-if="regionId === 'saltmarsh'">
      <path
        class="tidal-channel"
        d="M 1160 260 C 1224 300 1250 268 1298 314 C 1344 358 1346 398 1404 420 C 1444 436 1480 418 1520 432"
      />
      <path
        class="tidal-channel tidal-channel--thin"
        d="M 1248 204 C 1266 252 1230 292 1268 342 C 1302 388 1320 430 1324 474"
      />
      <path
        class="tidal-channel tidal-channel--thin"
        d="M 1416 170 C 1396 228 1420 276 1386 326 C 1362 360 1380 392 1392 422"
      />
      <g class="marsh-islands">
        <path
          d="M 1200 342 C 1224 330 1256 336 1268 356 C 1262 382 1232 392 1212 378 C 1198 368 1194 350 1200 342 Z"
        />
        <path
          d="M 1290 388 C 1320 372 1360 380 1372 408 C 1362 436 1318 442 1294 424 C 1282 414 1282 396 1290 388 Z"
        />
        <path
          d="M 1400 340 C 1428 326 1464 334 1476 358 C 1464 382 1424 386 1404 366 C 1396 358 1396 346 1400 340 Z"
        />
        <path d="M 1438 224 C 1460 216 1484 224 1490 242 C 1480 260 1452 264 1438 248 Z" />
      </g>
      <g v-for="[x, y, scale] in MARSH_REEDS" :key="`${x}-${y}`" class="reeds">
        <path
          :transform="`translate(${x} ${y}) scale(${scale})`"
          d="M 0 0 C -4 -16 -10 -24 -6 -36 M 8 2 C 4 -12 8 -22 4 -32 M 16 4 C 14 -8 20 -16 18 -28"
        />
      </g>
      <g class="stilt-hut">
        <path d="M 1350 344 H 1390 V 364 H 1350 Z" />
        <path d="M 1342 344 L 1370 322 L 1398 344 Z" />
        <path class="ink-cut" d="M 1358 364 V 386 M 1382 364 V 386 M 1358 374 H 1382" />
      </g>
      <g class="marsh-boat">
        <path d="M 1262 430 C 1282 442 1310 442 1330 430 L 1322 424 H 1268 Z" />
        <path class="ink-cut" d="M 1296 424 V 400 M 1296 404 L 1312 414" />
      </g>
      <g class="water-ripples">
        <path d="M 1186 226 C 1200 220 1214 220 1228 226" />
        <path d="M 1440 458 C 1458 450 1476 450 1494 458" />
        <path d="M 1158 404 C 1174 396 1192 396 1208 404" />
      </g>
    </template>

    <template v-else-if="regionId === 'ashen'">
      <g class="craters">
        <ellipse cx="345" cy="700" rx="122" ry="74" />
        <ellipse cx="345" cy="700" rx="82" ry="48" />
        <ellipse class="crater-core" cx="345" cy="700" rx="40" ry="22" />
        <ellipse cx="252" cy="812" rx="62" ry="34" />
        <ellipse class="crater-core" cx="252" cy="812" rx="24" ry="12" />
        <ellipse cx="492" cy="590" rx="74" ry="40" />
        <ellipse class="crater-core" cx="492" cy="590" rx="30" ry="15" />
        <ellipse cx="488" cy="792" rx="48" ry="26" />
      </g>
      <g class="ash-cracks">
        <path v-for="(d, i) in ASH_CRACKS" :key="i" :d="d" />
      </g>
      <g class="glass-shards">
        <path d="M 270 662 L 278 638 L 288 664 Z" />
        <path d="M 404 724 L 416 698 L 422 726 Z" />
        <path d="M 520 646 L 528 628 L 534 650 Z" />
        <path d="M 300 762 L 306 744 L 314 764 Z" />
      </g>
      <g class="wind-lines">
        <path d="M 184 604 C 242 588 294 600 348 584" />
        <path d="M 388 556 C 444 548 494 560 540 544" />
        <path d="M 196 748 C 240 734 282 746 326 730" />
      </g>
      <path class="stipple" d="M 160 500 H 580 V 860 H 160 Z" :fill="`url(#${stippleId})`" />
    </template>

    <template v-else-if="regionId === 'divide'">
      <path
        class="dry-wash"
        d="M 690 498 C 714 558 694 604 738 652 C 782 700 760 754 802 804 C 826 838 858 858 896 878"
      />
      <path
        class="dry-wash dry-wash--edge"
        d="M 704 498 C 730 558 712 604 754 650 C 798 698 778 752 820 800 C 842 832 872 850 908 868"
      />
      <g class="mesas">
        <path d="M 598 738 L 612 660 H 654 L 672 738 Z" />
        <path d="M 616 660 L 628 620 H 646 L 654 660" />
        <path d="M 950 782 L 964 704 H 1008 L 1028 782 Z" />
        <path d="M 974 704 L 986 666 H 1002 L 1010 704" />
      </g>
      <g class="chalk-ledges">
        <path d="M 704 560 C 756 546 800 552 840 536" />
        <path d="M 878 556 C 930 544 968 548 1004 532" />
        <path d="M 648 790 C 700 774 744 790 790 780" />
        <path d="M 900 830 C 950 816 982 822 1014 800" />
      </g>
      <g class="scrub">
        <path d="M 694 588 l -6 -12 l 6 6 l 5 -12 l 2 12 l 8 -6 l -6 12" />
        <path d="M 940 620 l -6 -12 l 6 6 l 5 -12 l 2 12 l 8 -6 l -6 12" />
        <path d="M 858 848 l -6 -12 l 6 6 l 5 -12 l 2 12 l 8 -6 l -6 12" />
        <path d="M 628 690 l -5 -10 l 5 5 l 4 -10 l 2 10 l 7 -5 l -5 10" />
      </g>
    </template>

    <template v-else-if="regionId === 'stackyards'">
      <g class="stack-blocks">
        <rect
          v-for="(block, i) in STACK_BLOCKS"
          :key="i"
          :x="block.x"
          :y="block.y"
          :width="block.w"
          :height="block.h"
          :rx="3"
        />
      </g>
      <g class="stack-windows">
        <rect v-for="([x, y], i) in STACK_WINDOWS" :key="i" :x="x" :y="y" width="10" height="14" />
      </g>
      <g class="stack-scaffold">
        <path d="M 1184 480 V 900 M 1184 520 H 1240 M 1184 610 H 1240 M 1184 700 H 1200" />
        <path d="M 1328 462 V 880 M 1328 540 H 1382 M 1328 630 H 1382 M 1328 720 H 1360" />
        <path d="M 1072 620 H 1512 M 1072 660 H 1512" />
        <path
          class="ink-cut"
          d="M 1200 520 L 1184 570 M 1184 610 L 1200 650 M 1360 540 L 1328 590 M 1328 630 L 1360 670"
        />
      </g>
      <path class="stack-wire" d="M 1120 560 C 1190 596 1250 590 1400 566" />
      <path class="stack-wire" d="M 1188 540 C 1260 520 1340 520 1430 528" />
      <path class="stipple" d="M 1090 480 H 1500 V 880 H 1090 Z" :fill="`url(#${stippleId})`" />
      <path class="hatch" d="M 1090 480 H 1500 V 880 H 1090 Z" :fill="`url(#${hatchId})`" />
    </template>
  </g>
</template>

<style scoped>
.region-artwork {
  --ink: var(--color-terrain-road-paint);
  --ink-soft: var(--color-terrain-ink);
  pointer-events: none;
}

.region-artwork * {
  vector-effect: non-scaling-stroke;
}

.pine-top,
.pine-mid,
.pine-low {
  fill: var(--pine-fill, var(--color-terrain-forest));
  stroke: var(--ink);
  stroke-width: 1.1;
  stroke-linejoin: round;
}

.pine-top {
  fill: var(--pine-fill, var(--color-terrain-forest));
}

.pine-low {
  fill: color-mix(
    in srgb,
    var(--pine-fill, var(--color-terrain-forest)) 82%,
    var(--color-surface-sunken)
  );
}

.pine-trunk {
  fill: var(--color-terrain-rail-bed);
  stroke: var(--ink);
  stroke-width: 1;
}

.watercourse {
  fill: none;
  stroke: var(--color-terrain-river);
  stroke-width: 16;
  stroke-linecap: round;
  opacity: 0.8;
}

.watercourse-glint {
  fill: none;
  stroke: var(--color-terrain-water);
  stroke-width: 5;
  stroke-linecap: round;
  opacity: 0.8;
  transform: translate(2px, 1px);
}

.ruin-roofs {
  fill: color-mix(in srgb, var(--color-terrain-ruins) 70%, var(--color-surface-sunken));
  stroke: var(--ink);
  stroke-width: 1.4;
}

.ruin-roofs .ink-cut,
.ink-cut {
  fill: none;
  stroke: var(--ink-soft);
  stroke-width: 1.3;
  opacity: 0.65;
}

.ground-line,
.chalk-ledges path,
.wind-lines path,
.water-ripples path,
.ash-cracks path {
  fill: none;
  stroke: var(--ink);
  stroke-width: 1.2;
  stroke-linecap: round;
  opacity: 0.28;
  stroke-dasharray: 18 10 4 9;
}

.foundry-skyline {
  fill: color-mix(in srgb, var(--color-terrain-ruins) 60%, var(--color-surface-sunken));
  stroke: var(--ink);
  stroke-width: 1.4;
}

.foundry-skyline .stack-band {
  fill: var(--color-family-industry);
  opacity: 0.6;
  stroke: none;
}

.foundry-skyline .ink-cut {
  fill: none;
}

.smoke path,
.crane path,
.stack-scaffold path,
.stack-wire {
  fill: none;
  stroke: var(--ink);
  stroke-width: 1.2;
  stroke-linecap: round;
  opacity: 0.5;
}

.smoke path {
  stroke-dasharray: 2 7;
  opacity: 0.42;
  stroke-width: 2.2;
}

.crane path {
  opacity: 0.65;
  stroke-width: 1.6;
}

.crane .ink-cut {
  fill: none;
  stroke: var(--ink-soft);
  stroke-width: 1.2;
}

.tidal-channel {
  fill: none;
  stroke: var(--color-terrain-river);
  stroke-width: 18;
  stroke-linecap: round;
  opacity: 0.55;
}

.tidal-channel--thin {
  stroke-width: 8;
  opacity: 0.42;
}

.marsh-islands path {
  fill: color-mix(in srgb, var(--color-terrain-forest) 72%, var(--color-terrain-water));
  stroke: var(--ink);
  stroke-width: 1.2;
  opacity: 0.9;
}

.reeds path {
  fill: none;
  stroke: var(--ink);
  stroke-width: 1.25;
  stroke-linecap: round;
  opacity: 0.5;
}

.stilt-hut path,
.marsh-boat path {
  fill: color-mix(in srgb, var(--color-terrain-ruins) 70%, var(--color-surface-sunken));
  stroke: var(--ink);
  stroke-width: 1.4;
}

.stilt-hut .ink-cut,
.marsh-boat .ink-cut {
  fill: none;
  stroke: var(--ink-soft);
  stroke-width: 1.2;
  opacity: 0.7;
}

.craters ellipse {
  fill: color-mix(in srgb, var(--color-gray-600) 58%, var(--color-surface-sunken));
  stroke: var(--ink);
  stroke-width: 1.5;
  opacity: 0.78;
}

.craters .crater-core {
  fill: color-mix(in srgb, var(--color-gray-300) 45%, var(--color-surface-sunken));
  stroke-width: 1;
  opacity: 0.85;
}

.glass-shards path {
  fill: color-mix(in srgb, var(--color-info) 35%, transparent);
  stroke: var(--ink);
  stroke-width: 1.1;
  opacity: 0.7;
}

.dry-wash {
  fill: none;
  stroke: color-mix(in srgb, var(--color-terrain-road-paint) 55%, transparent);
  stroke-width: 14;
  stroke-linecap: round;
  opacity: 0.5;
}

.dry-wash--edge {
  stroke: var(--ink);
  stroke-width: 1.6;
  opacity: 0.35;
  stroke-dasharray: 12 9 3 8;
  transform: translate(4px, 0);
}

.mesas path {
  fill: color-mix(in srgb, var(--color-terrain-hills) 80%, var(--color-surface-sunken));
  stroke: var(--ink);
  stroke-width: 1.6;
}

.scrub path {
  fill: none;
  stroke: var(--ink);
  stroke-width: 1.4;
  stroke-linecap: round;
  opacity: 0.5;
}

.stack-blocks rect {
  fill: color-mix(in srgb, var(--color-terrain-ruins) 62%, var(--color-surface-sunken));
  stroke: var(--ink);
  stroke-width: 1.4;
  opacity: 0.88;
}

.stack-windows rect {
  fill: var(--color-caps);
  opacity: 0.36;
}

.stack-scaffold path {
  opacity: 0.45;
  stroke-width: 1.1;
}

.stack-scaffold .ink-cut {
  fill: none;
}

.stack-wire {
  stroke-dasharray: 3 6;
  opacity: 0.38;
}

.hatch {
  opacity: 0.24;
}

.stipple {
  opacity: 0.55;
}
</style>
