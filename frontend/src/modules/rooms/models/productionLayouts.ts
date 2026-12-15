// Coordinates use a 1024-unit artwork width. Crop only the outer padding.
export const tiers = [1, 2, 3] as const
export const sizes = [3, 6, 9] as const

export const rooms = {
  'power-generator': 'Power Generator',
  diner: 'Diner',
  medbay: 'Medbay',
  garden: 'Garden',
  'nuclear-reactor': 'Nuclear Reactor',
  'radio-studio': 'Radio Studio',
  'nuka-cola-bottler': 'Nuka-Cola Bottler',
  'water-purification': 'Water Purification',
  'science-lab': 'Science Lab',
  'water-treatment': 'Water Treatment',
} as const
export type RoomArt = keyof typeof rooms
type Point = [x: number, y: number]
export type Station = [...Point, scale: number]

export interface ProductionLayout {
  cores?: [...Point, radiusX: number, radiusY: number][]
  meter?: [...Point, width: number, height: number]
  reels?: [...Point, radius: number][]
  rollers?: [...Point, pitch: number, count: number]
  crops?: [...Point, width: number][]
  wheel?: [...Point, radius: number]
  leak?: [x: number, joint: number, landing: number]
  drum?: Station
  samples?: [...Point, width: number, height: number]
  spotlight?: [sourceX: number, sourceY: number, targetX: number, targetY: number]
  tables?: Station[]
  jukebox?: Station
  taps?: Station[]
  tanks?: [centerX: number, bottom: number, width: number, height: number][]
  gauge?: Station

  steam?: boolean
  screen?: [centerX: number, centerY: number, width: number, height: number, skew?: number]
  lamps: [centerX: number, centerY: number, width: number][]
  terminals?: [left: number, right: number, y: number]
  vents?: Station[]
  equipmentTop?: number
  ceiling: number
  floor: number
}

type Layouts = Record<(typeof tiers)[number], Record<(typeof sizes)[number], ProductionLayout>>

const generator: Layouts = {
  1: {
    3: {
      screen: [218, 574, 98, 72],
      lamps: [[512, 82, 140]],
      terminals: [468, 791, 292],
      vents: [[606, 700, 1]],
      ceiling: 54,
      floor: 829,
    },
    6: {
      screen: [119, 291, 46, 36],
      lamps: [
        [240, 45, 58],
        [510, 46, 84],
        [805, 45, 58],
      ],
      terminals: [262, 427, 176],
      vents: [[306, 362, 0.52]],
      ceiling: 26,
      floor: 424,
    },
    9: {
      screen: [409, 190, 35, 26],
      lamps: [
        [235, 45, 44],
        [513, 46, 42],
        [793, 45, 43],
      ],
      terminals: [502, 606, 127],
      vents: [[334, 130, 0.34]],
      ceiling: 30,
      floor: 277,
    },
  },
  2: {
    3: {
      screen: [532, 607, 46, 40, -9],
      lamps: [[512, 112, 155]],
      terminals: [240, 458, 315],
      vents: [[670, 697, 0.85]],
      ceiling: 78,
      floor: 834,
    },
    6: {
      screen: [514, 290, 26, 32, -17],
      lamps: [
        [226, 17, 86],
        [508, 17, 84],
        [797, 17, 85],
      ],
      terminals: [124, 224, 145],
      steam: true,
      vents: [
        [319, 402, 0.56],
        [459, 402, 0.49],
      ],
      ceiling: 5,
      floor: 422,
    },
    9: {
      screen: [317, 188, 37, 30],
      lamps: [
        [176, 65, 43],
        [366, 65, 43],
        [654, 65, 43],
        [844, 65, 43],
      ],
      terminals: [168, 237, 129],
      steam: true,
      vents: [
        [554, 271, 0.32],
        [635, 271, 0.35],
        [662, 229, 0.24],
      ],
      ceiling: 56,
      floor: 274,
    },
  },
  3: {
    3: {
      lamps: [
        [518, 53, 138],
        [518, 75, 122],
      ],
      terminals: [382, 664, 349],
      steam: true,
      vents: [
        [373, 867, 1.14],
        [111, 863, 0.7],
      ],
      ceiling: 24,
      floor: 887,
    },
    6: {
      screen: [443, 248, 19, 18],
      lamps: [
        [244, 43, 71],
        [478, 43, 54],
        [781, 43, 71],
      ],
      terminals: [219, 333, 170],
      steam: true,
      vents: [
        [207, 398, 0.7],
        [565, 386, 0.68],
        [73, 416, 0.34],
      ],
      ceiling: 22,
      floor: 427,
    },
    9: {
      screen: [320, 164, 42, 32],
      lamps: [
        [142, 43, 39],
        [324, 46, 44],
        [518, 43, 40],
        [683, 46, 43],
        [879, 43, 44],
      ],
      terminals: [205, 271, 110],
      steam: true,
      vents: [
        [393, 259, 0.34],
        [479, 259, 0.36],
        [721, 247, 0.36],
      ],
      ceiling: 31,
      floor: 264,
    },
  },
}

const diner: Layouts = {
  1: {
    3: { ceiling: 33, floor: 794, lamps: [[635, 251, 105]], tables: [[635, 593, 2.56]] },
    6: {
      ceiling: 71,
      floor: 419,
      lamps: [
        [358, 152, 53],
        [819, 152, 53],
      ],
      tables: [
        [342, 328, 1.14],
        [821, 328, 1.14],
      ],
    },
    9: {
      ceiling: 38,
      floor: 263,
      lamps: [
        [137, 97, 24],
        [225, 97, 24],
        [571, 97, 24],
        [885, 97, 24],
      ],
      tables: [
        [572, 206, 0.74],
        [878, 205, 0.74],
      ],
    },
  },
  2: {
    3: { ceiling: 63, floor: 819, lamps: [[684, 247, 114]], tables: [[687, 645, 2.68]] },
    6: {
      ceiling: 6,
      floor: 403,
      lamps: [
        [201, 116, 52],
        [457, 116, 52],
        [861, 116, 52],
      ],
      tables: [
        [155, 306, 1.02],
        [518, 306, 1.02],
        [818, 306, 1.02],
      ],
    },
    9: {
      ceiling: 6,
      floor: 248,
      lamps: [
        [154, 72, 30],
        [307, 72, 30],
        [453, 80, 22],
        [575, 72, 30],
        [899, 72, 30],
      ],
      tables: [
        [571, 191, 0.77],
        [890, 192, 0.77],
      ],
    },
  },
  3: {
    3: {
      ceiling: 47,
      floor: 856,
      lamps: [[638, 226, 100]],
      jukebox: [945, 584, 2.33],
      tables: [[649, 649, 2.33]],
    },
    6: {
      ceiling: 77,
      floor: 407,
      lamps: [
        [214, 172, 34],
        [352, 170, 47],
        [837, 165, 47],
      ],
      tables: [
        [356, 319, 1.14],
        [828, 321, 1.06],
      ],
    },
    9: {
      ceiling: 20,
      floor: 240,
      jukebox: [58, 175, 0.97],
      taps: [
        [93, 143, 1.1],
        [126, 143, 1.1],
        [161, 143, 1.1],
      ],
      lamps: [
        [183, 84, 34],
        [287, 84, 34],
        [455, 85, 34],
        [646, 85, 34],
        [899, 85, 34],
      ],
      tables: [
        [454, 188, 0.76],
        [667, 188, 0.76],
        [867, 188, 0.76],
      ],
    },
  },
}

const water: Layouts = {
  1: {
    3: { ceiling: 72, floor: 884, lamps: [[270, 116, 107]], tanks: [[303, 761, 58, 172]] },
    6: {
      ceiling: 23,
      floor: 411,
      equipmentTop: 186,
      lamps: [
        [586, 52, 38],
        [916, 52, 38],
      ],
      tanks: [
        [138, 329, 58, 33],
        [769, 369, 57, 33],
      ],
    },
    9: {
      ceiling: 9,
      floor: 232,
      lamps: [
        [99, 23, 16],
        [402, 23, 16],
        [621, 23, 18],
        [866, 23, 25],
      ],
      tanks: [
        [105, 191, 24, 20],
        [503, 216, 27, 19],
      ],
    },
  },
  2: {
    3: {
      ceiling: 81,
      floor: 868,
      lamps: [[279, 151, 63]],
      tanks: [
        [205, 598, 86, 88],
        [358, 598, 86, 88],
        [563, 482, 74, 77],
      ],
    },
    6: {
      ceiling: 28,
      floor: 397,
      equipmentTop: 153,
      lamps: [
        [148, 55, 14],
        [595, 58, 30],
        [905, 58, 32],
      ],
      tanks: [
        [113, 316, 51, 39],
        [185, 357, 56, 80],
      ],
    },
    9: {
      ceiling: 41,
      floor: 265,
      lamps: [
        [77, 53, 23],
        [405, 53, 23],
        [619, 53, 23],
        [851, 53, 23],
      ],
      tanks: [
        [80, 217, 35, 20],
        [130, 229, 36, 30],
        [509, 245, 28, 18],
      ],
    },
  },
  3: {
    3: { ceiling: 88, floor: 868, lamps: [[445, 170, 102]], gauge: [628, 365, 2.33] },
    6: {
      ceiling: 7,
      floor: 436,
      equipmentTop: 160,
      lamps: [
        [158, 27, 63],
        [462, 26, 72],
        [735, 27, 68],
        [984, 25, 61],
      ],
      tanks: [[778, 378, 76, 43]],
    },
    9: {
      ceiling: 38,
      floor: 261,
      lamps: [
        [147, 50, 30],
        [510, 52, 69],
        [875, 50, 30],
      ],
      tanks: [
        [490, 241, 58, 39],
        [900, 131, 25, 47],
        [900, 188, 30, 46],
      ],
    },
  },
}

const medbay: Layouts = {
  1: {
    3: {
      ceiling: 117,
      floor: 861,
      lamps: [[509, 197, 144]],
      screen: [123, 600, 56, 53],
    },
    6: {
      ceiling: 32,
      floor: 416,
      lamps: [
        [237, 59, 65],
        [787, 59, 65],
      ],
      screen: [749, 259, 29, 23],
      spotlight: [425, 187, 457, 317],
    },
    9: {
      ceiling: 47,
      floor: 272,
      lamps: [
        [177, 69, 32],
        [500, 69, 31],
        [836, 69, 32],
      ],
      screen: [295, 187, 40, 27],
      spotlight: [617, 143, 623, 204],
    },
  },
  2: {
    3: {
      ceiling: 77,
      floor: 792,
      lamps: [[512, 133, 123]],
      screen: [432, 531, 72, 53],
    },
    6: {
      ceiling: 44,
      floor: 391,
      lamps: [
        [259, 68, 64],
        [768, 68, 64],
      ],
      screen: [585, 275, 32, 17],
      spotlight: [476, 185, 433, 299],
    },
    9: {
      ceiling: 43,
      floor: 273,
      lamps: [
        [180, 60, 32],
        [495, 60, 31],
        [821, 60, 32],
      ],
      screen: [117, 157, 44, 20],
      spotlight: [624, 145, 617, 203],
    },
  },
  3: {
    3: {
      ceiling: 59,
      floor: 859,
      lamps: [[512, 211, 120]],
      screen: [912, 533, 32, 61],
    },
    6: {
      ceiling: 9,
      floor: 376,
      lamps: [
        [255, 41, 56],
        [783, 41, 56],
      ],
      screen: [983, 136, 17, 23],
      spotlight: [413, 139, 387, 284],
    },
    9: {
      ceiling: 35,
      floor: 247,
      lamps: [
        [185, 49, 32],
        [497, 49, 31],
        [825, 49, 32],
      ],
      screen: [109, 176, 39, 20],
      spotlight: [603, 103, 592, 179],
    },
  },
}

const scienceLab: Layouts = {
  1: {
    3: {
      ceiling: 155,
      floor: 837,
      lamps: [[512, 205, 112]],
      screen: [464, 611, 37, 27],
      spotlight: [739, 613, 672, 656],
      samples: [669, 637, 80, 37],
    },
    6: {
      ceiling: 60,
      floor: 412,
      lamps: [
        [176, 77, 61],
        [821, 77, 61],
      ],
      screen: [325, 271, 48, 28],
      samples: [263, 308, 29, 15],
    },
    9: {
      ceiling: 16,
      floor: 264,
      lamps: [
        [173, 33, 80],
        [511, 33, 80],
        [849, 33, 80],
      ],
      screen: [237, 172, 35, 21],
      spotlight: [579, 187, 579, 208],
      samples: [99, 192, 24, 12],
    },
  },
  2: {
    3: {
      ceiling: 131,
      floor: 827,
      lamps: [[512, 179, 147]],
      screen: [840, 576, 48, 37, -13],
      spotlight: [592, 531, 552, 627],
      samples: [555, 637, 104, 27],
    },
    6: {
      ceiling: 72,
      floor: 401,
      lamps: [
        [192, 107, 55],
        [836, 107, 55],
      ],
      spotlight: [749, 281, 768, 316],
      samples: [761, 329, 49, 12],
    },
    9: {
      ceiling: 60,
      floor: 252,
      lamps: [
        [111, 72, 32],
        [512, 72, 33],
        [908, 72, 32],
      ],
      screen: [765, 148, 21, 35],
      spotlight: [535, 180, 531, 205],
      samples: [529, 209, 32, 9],
    },
  },
  3: {
    3: {
      ceiling: 107,
      floor: 877,
      lamps: [[523, 187, 160]],
      screen: [243, 509, 83, 64],
      drum: [670, 385, 2.67],
      samples: [333, 568, 40, 24],
    },
    6: {
      ceiling: 83,
      floor: 395,
      lamps: [
        [176, 109, 48],
        [785, 109, 48],
      ],
      drum: [748, 190, 1.33],
      samples: [483, 293, 35, 21],
    },
    9: {
      ceiling: 55,
      floor: 237,
      lamps: [
        [112, 68, 29],
        [513, 68, 29],
        [915, 68, 29],
      ],
      drum: [617, 119, 0.88],
      samples: [349, 180, 19, 13],
    },
  },
}

const garden: Layouts = {
  1: {
    3: {
      ceiling: 72,
      floor: 792,
      lamps: [[512, 99, 181]],
      crops: [
        [683, 728, 235],
        [461, 723, 139],
      ],
    },
    6: {
      ceiling: 25,
      floor: 392,
      lamps: [
        [315, 59, 104],
        [787, 59, 97],
      ],
      crops: [
        [223, 353, 73],
        [809, 352, 125],
      ],
    },
    9: {
      ceiling: 15,
      floor: 259,
      lamps: [
        [220, 31, 61],
        [512, 32, 52],
        [811, 32, 55],
      ],
      crops: [
        [537, 232, 77],
        [884, 189, 61],
      ],
    },
  },
  2: {
    3: { ceiling: 157, floor: 811, lamps: [[515, 189, 176]], crops: [[547, 701, 336]] },
    6: {
      ceiling: 35,
      floor: 399,
      lamps: [
        [269, 61, 109],
        [785, 61, 111],
      ],
      crops: [
        [104, 353, 95],
        [800, 348, 152],
      ],
    },
    9: {
      ceiling: 67,
      floor: 261,
      lamps: [
        [211, 80, 53],
        [511, 80, 59],
        [816, 80, 51],
      ],
      crops: [
        [519, 240, 88],
        [773, 187, 71],
      ],
    },
  },
  3: {
    3: { ceiling: 56, floor: 837, lamps: [[512, 93, 195]], crops: [[568, 643, 339]] },
    6: {
      ceiling: 20,
      floor: 400,
      lamps: [
        [289, 47, 104],
        [805, 47, 85],
      ],
      crops: [
        [264, 328, 169],
        [808, 315, 151],
      ],
    },
    9: {
      ceiling: 68,
      floor: 263,
      lamps: [
        [211, 81, 59],
        [513, 81, 57],
        [817, 81, 57],
      ],
      crops: [
        [519, 216, 105],
        [863, 173, 75],
      ],
      wheel: [748, 187, 49],
    },
  },
}

const purification: Layouts = {
  1: {
    3: {
      ceiling: 64,
      floor: 848,
      lamps: [[515, 115, 272]],
      leak: [571, 362, 568],
    },
    6: {
      ceiling: 52,
      floor: 416,
      lamps: [
        [248, 79, 161],
        [777, 79, 161],
      ],
      leak: [275, 194, 327],
      equipmentTop: 180,
    },
    9: {
      ceiling: 11,
      floor: 265,
      lamps: [
        [193, 24, 93],
        [508, 24, 93],
        [843, 24, 93],
      ],
      leak: [211, 100, 220],
    },
  },
  2: {
    3: {
      ceiling: 64,
      floor: 845,
      lamps: [[512, 115, 205]],
      leak: [663, 666, 731],
    },
    6: {
      ceiling: 40,
      floor: 419,
      lamps: [
        [289, 65, 101],
        [777, 65, 104],
      ],
      leak: [72, 362, 412],
      equipmentTop: 180,
    },
    9: {
      ceiling: 64,
      floor: 267,
      lamps: [
        [195, 71, 73],
        [509, 71, 75],
        [845, 71, 69],
      ],
      leak: [49, 235, 264],
    },
  },
  3: {
    3: {
      ceiling: 53,
      floor: 869,
      lamps: [[517, 69, 197]],
      leak: [333, 268, 550],
    },
    6: {
      ceiling: 41,
      floor: 428,
      lamps: [
        [308, 63, 113],
        [800, 63, 115],
      ],
      leak: [63, 362, 421],
      equipmentTop: 180,
    },
    9: {
      ceiling: 7,
      floor: 265,
      lamps: [
        [184, 16, 85],
        [511, 16, 87],
        [852, 16, 85],
      ],
      leak: [44, 220, 261],
    },
  },
}

const reactor: Layouts = {
  1: {
    3: { ceiling: 99, floor: 803, lamps: [[440, 149, 251]], cores: [[451, 488, 157, 88]] },
    6: {
      ceiling: 75,
      floor: 401,
      lamps: [
        [253, 99, 121],
        [735, 99, 79],
      ],
      cores: [
        [327, 233, 87, 107],
        [735, 233, 41, 93],
        [817, 233, 41, 93],
      ],
    },
    9: {
      ceiling: 61,
      floor: 259,
      lamps: [
        [193, 72, 85],
        [512, 72, 72],
        [851, 72, 73],
      ],
      cores: [
        [180, 188, 31, 16],
        [248, 188, 31, 16],
        [489, 168, 36, 25],
      ],
    },
  },
  2: {
    3: {
      ceiling: 91,
      floor: 789,
      lamps: [[440, 149, 253]],
      cores: [
        [488, 421, 75, 173],
        [659, 421, 75, 173],
      ],
    },
    6: {
      ceiling: 73,
      floor: 395,
      lamps: [
        [299, 88, 85],
        [643, 91, 44],
        [740, 87, 63],
      ],
      cores: [
        [232, 271, 43, 28],
        [332, 271, 43, 28],
        [700, 240, 36, 32],
      ],
    },
    9: {
      ceiling: 72,
      floor: 263,
      lamps: [
        [164, 80, 64],
        [515, 80, 76],
        [847, 80, 79],
      ],
      cores: [
        [251, 164, 64, 59],
        [512, 171, 21, 51],
        [563, 171, 21, 51],
      ],
    },
  },
  3: {
    3: {
      ceiling: 117,
      floor: 827,
      lamps: [[411, 165, 235]],
      cores: [
        [267, 477, 88, 152],
        [419, 477, 83, 152],
        [592, 477, 83, 152],
        [752, 477, 88, 152],
        [512, 699, 205, 112],
      ],
    },
    6: {
      ceiling: 75,
      floor: 397,
      lamps: [
        [337, 92, 52],
        [681, 92, 49],
      ],
      cores: [
        [216, 215, 121, 89],
        [535, 265, 88, 65],
        [681, 265, 91, 87],
        [827, 265, 88, 65],
      ],
    },
    9: {
      ceiling: 60,
      floor: 264,
      lamps: [
        [167, 71, 73],
        [273, 71, 84],
        [513, 71, 76],
        [816, 71, 75],
      ],
      cores: [
        [160, 143, 88, 59],
        [373, 184, 80, 69],
        [476, 184, 67, 81],
        [583, 184, 80, 72],
      ],
    },
  },
}

const radio: Layouts = {
  1: {
    3: { ceiling: 56, floor: 747, lamps: [[448, 109, 264]], meter: [680, 541, 77, 35] },
    6: {
      ceiling: 32,
      floor: 417,
      lamps: [
        [459, 76, 49],
        [739, 76, 49],
      ],
      meter: [871, 308, 33, 15],
    },
    9: {
      ceiling: 69,
      floor: 265,
      lamps: [
        [177, 80, 28],
        [308, 80, 28],
        [725, 80, 29],
        [851, 80, 28],
      ],
      meter: [568, 208, 23, 11],
    },
  },
  2: {
    3: {
      ceiling: 61,
      floor: 837,
      lamps: [[509, 160, 192]],
      meter: [563, 619, 141, 27],
      reels: [
        [205, 347, 16],
        [243, 347, 16],
      ],
    },
    6: {
      ceiling: 36,
      floor: 408,
      lamps: [
        [235, 72, 47],
        [488, 72, 55],
        [852, 72, 47],
      ],
      meter: [827, 315, 84, 13],
      reels: [
        [416, 280, 8],
        [436, 280, 8],
      ],
    },
    9: {
      ceiling: 71,
      floor: 265,
      lamps: [
        [175, 79, 21],
        [308, 79, 27],
        [723, 79, 27],
        [872, 79, 20],
      ],
      meter: [525, 211, 49, 9],
      reels: [
        [763, 217, 12],
        [796, 217, 12],
      ],
    },
  },
  3: {
    3: {
      ceiling: 51,
      floor: 845,
      lamps: [[515, 96, 301]],
      meter: [629, 573, 91, 19],
      reels: [
        [461, 288, 32],
        [555, 288, 32],
        [648, 288, 32],
        [549, 501, 29],
      ],
    },
    6: {
      ceiling: 135,
      floor: 349,
      lamps: [
        [161, 145, 32],
        [407, 144, 37],
        [873, 149, 113],
      ],
      meter: [128, 301, 41, 8],
      reels: [
        [388, 267, 8],
        [408, 267, 8],
      ],
    },
    9: {
      ceiling: 61,
      floor: 263,
      lamps: [
        [180, 72, 33],
        [313, 72, 29],
        [719, 72, 25],
        [867, 72, 25],
      ],
      meter: [143, 175, 36, 7],
      reels: [
        [415, 183, 8],
        [429, 183, 8],
      ],
    },
  },
}

const bottler: Layouts = {
  1: {
    3: {
      ceiling: 56,
      floor: 869,
      lamps: [
        [195, 117, 72],
        [515, 117, 72],
        [827, 117, 69],
      ],
      rollers: [424, 720, 53.33, 7],
    },
    6: {
      ceiling: 39,
      floor: 453,
      lamps: [
        [219, 61, 52],
        [585, 60, 48],
        [883, 60, 45],
      ],
      rollers: [549, 371, 32.53, 7],
    },
    9: {
      ceiling: 32,
      floor: 260,
      lamps: [
        [127, 51, 23],
        [389, 51, 23],
        [643, 51, 24],
        [869, 51, 24],
      ],
      rollers: [592, 233, 13.33, 8],
    },
  },
  2: {
    3: {
      ceiling: 67,
      floor: 851,
      lamps: [
        [203, 112, 69],
        [827, 112, 72],
      ],
      rollers: [208, 696, 48.27, 10],
      tanks: [[509, 501, 123, 67]],
    },
    6: {
      ceiling: 5,
      floor: 399,
      lamps: [
        [165, 23, 47],
        [589, 23, 48],
        [908, 23, 44],
      ],
      rollers: [667, 325, 24.67, 10],
      tanks: [[787, 236, 60, 44]],
    },
    9: {
      ceiling: 61,
      floor: 264,
      lamps: [
        [144, 72, 19],
        [599, 72, 20],
      ],
      rollers: [436, 221, 16.13, 10],
      tanks: [[511, 173, 43, 28]],
    },
  },
  3: {
    3: {
      ceiling: 69,
      floor: 869,
      lamps: [
        [77, 104, 37],
        [229, 197, 80],
        [749, 197, 83],
        [936, 104, 37],
      ],
      rollers: [331, 699, 45.33, 9],
      tanks: [[512, 496, 240, 144]],
    },
    6: {
      ceiling: 17,
      floor: 417,
      lamps: [
        [183, 40, 32],
        [583, 40, 31],
        [873, 40, 32],
      ],
      rollers: [667, 344, 22.67, 11],
      tanks: [[785, 224, 113, 88]],
    },
    9: {
      ceiling: 17,
      floor: 256,
      lamps: [
        [133, 47, 23],
        [415, 37, 20],
        [597, 56, 25],
        [861, 35, 23],
      ],
      rollers: [456, 217, 21.33, 8],
      tanks: [[532, 145, 76, 52]],
    },
  },
}

export const productionLayouts = {
  'nuclear-reactor': reactor,
  'radio-studio': radio,
  'nuka-cola-bottler': bottler,
  garden,
  'water-purification': purification,
  'power-generator': generator,
  diner,
  'water-treatment': water,
  medbay,
  'science-lab': scienceLab,
}
