import type { TrackDefinition, TrackId } from '../core/Contracts';

// Relative grades are normalized against the surveyed drop by TrackSurface.
function turns(rows: [number, number, number, number][]): TrackDefinition['turns'] {
  return rows.map(([t, x, halfWidth, steepness]) => ({ t, x, halfWidth, steepness }));
}

export const TRACKS: Record<TrackId, TrackDefinition> = {
  sunnegga: {
    id: 'sunnegga',
    name: 'Sunnegga Glacier',
    subtitle: 'Широкий солнечный склон для спокойного карвинга',
    inspiration: 'Zermatt, Switzerland',
    difficulty: 'Green',
    length: 1200, verticalDrop: 190, baseHalfWidth: 24,
    defaultWeather: 'sun', seed: 0x51a9, giftCount: 38,
    turns: turns([
      [0, 0, 22, 1.1], [0.08, 2, 23, 0.9], [0.17, 15, 25, 0.78],
      [0.25, 10, 22, 1.24], [0.34, -9, 21, 1.08], [0.43, -18, 26, 0.74],
      [0.54, 2, 23, 1.25], [0.63, 17, 21, 1], [0.72, 9, 25, 0.78],
      [0.81, -12, 22, 1.29], [0.9, -8, 23, 1.02], [1, 0, 24, 0.82],
    ]),
    jumps: [
      { zStart: 265, zPeak: 284, zEnd: 296, xOffset: 0, width: 16, height: 1.35 },
      { zStart: 617, zPeak: 638, zEnd: 651, xOffset: -7, width: 15, height: 1.55 },
      { zStart: 958, zPeak: 980, zEnd: 994, xOffset: 6, width: 17, height: 1.8 },
    ],
    iceZones: [],
  },
  arlberg: {
    id: 'arlberg',
    name: 'Arlberg Pine Slalom',
    subtitle: 'Средний лесной слалом с дугами среди елей и сосен',
    inspiration: 'St. Anton am Arlberg, Austria',
    difficulty: 'Blue',
    length: 1400, verticalDrop: 310, baseHalfWidth: 17,
    defaultWeather: 'snow', seed: 0xa71b, giftCount: 48,
    turns: turns([
      [0, 0, 16, 1.15], [0.05, 0, 17, 1.02], [0.12, -23, 16, 0.86],
      [0.2, 9, 15, 1.28], [0.26, 31, 18, 0.83], [0.35, -14, 16, 1.12],
      [0.41, -30, 15, 1.18], [0.5, 14, 16, 0.8], [0.56, 27, 18, 1.19],
      [0.64, -8, 16, 1], [0.7, -25, 15, 0.84], [0.8, 25, 17, 1.29],
      [0.88, 5, 16, 0.88], [0.94, -10, 17, 1.07], [1, 0, 19, 0.81],
    ]),
    jumps: [
      { zStart: 247, zPeak: 268, zEnd: 281, xOffset: 5, width: 13, height: 1.8 },
      { zStart: 530, zPeak: 554, zEnd: 569, xOffset: -4, width: 15, height: 2.1 },
      { zStart: 774, zPeak: 797, zEnd: 812, xOffset: 0, width: 14, height: 2 },
      { zStart: 1098, zPeak: 1123, zEnd: 1139, xOffset: 6, width: 14, height: 2.35 },
    ],
    iceZones: [],
  },
  streif: {
    id: 'streif',
    name: 'Streif Storm Drop',
    subtitle: 'Крутые сбросы, большие трамплины и участки льда',
    inspiration: 'Kitzbühel, Austria',
    difficulty: 'Red',
    length: 1600, verticalDrop: 440, baseHalfWidth: 17,
    defaultWeather: 'blizzard', seed: 0x57e1f, giftCount: 58,
    turns: turns([
      [0, 0, 17, 0.9], [0.045, 1, 18, 0.84], [0.08, 7, 17, 2.2],
      [0.115, 10, 20, 1.45], [0.18, -19, 17, 0.62], [0.24, -23, 16, 0.93],
      [0.28, -11, 18, 1.85], [0.32, 8, 19, 1.13], [0.4, 35, 16, 0.63],
      [0.46, 4, 17, 1.16], [0.5, -12, 19, 1.74], [0.56, -34, 17, 0.79],
      [0.62, -5, 15, 0.72], [0.675, 18, 17, 1.55], [0.71, 23, 19, 1.23],
      [0.78, -16, 16, 0.61], [0.84, -28, 17, 1.07], [0.875, -9, 18, 1.98],
      [0.91, 4, 20, 0.95], [1, 0, 19, 0.69],
    ]),
    jumps: [
      { zStart: 91, zPeak: 117, zEnd: 136, xOffset: 0, width: 20, height: 2.9 },
      { zStart: 415, zPeak: 444, zEnd: 464, xOffset: -6, width: 17, height: 3.2 },
      { zStart: 752, zPeak: 781, zEnd: 802, xOffset: 4, width: 18, height: 3.4 },
      { zStart: 1060, zPeak: 1086, zEnd: 1105, xOffset: -4, width: 17, height: 2.8 },
      { zStart: 1360, zPeak: 1391, zEnd: 1413, xOffset: 5, width: 19, height: 3.7 },
    ],
    iceZones: [
      { zStart: 163, zEnd: 233 }, { zStart: 485, zEnd: 578 },
      { zStart: 872, zEnd: 970 }, { zStart: 1175, zEnd: 1260 },
      { zStart: 1445, zEnd: 1510 },
    ],
  },
  matterhorn: {
    id: 'matterhorn',
    name: 'Matterhorn Ice Tunnel',
    subtitle: 'Виражи у ледника и сияющий ледяной тоннель сквозь скалу',
    inspiration: 'Zermatt · Matterhorn Glacier, Switzerland',
    difficulty: 'Blue',
    length: 1500, verticalDrop: 345, baseHalfWidth: 17,
    defaultWeather: 'sun', seed: 0x7a4c, giftCount: 52,
    turns: turns([
      [0, 0, 17, 1.05], [0.06, 4, 18, 0.95], [0.14, 28, 17, 1.18],
      [0.21, 34, 18, 1.32], [0.29, -8, 16, 1.05], [0.36, -24, 18, 0.95],
      [0.42, -20, 19, 0.92], [0.48, -14, 18, 0.98], [0.56, 26, 17, 1.3],
      [0.64, 32, 16, 0.92], [0.72, -16, 17, 1.28], [0.8, -34, 18, 0.9],
      [0.88, 14, 17, 1.34], [0.94, 8, 18, 1.0], [1, 0, 19, 0.85],
    ]),
    jumps: [
      { zStart: 255, zPeak: 282, zEnd: 300, xOffset: 4, width: 16, height: 2.35 },
      { zStart: 785, zPeak: 813, zEnd: 832, xOffset: -4, width: 16, height: 2.5 },
      { zStart: 1040, zPeak: 1068, zEnd: 1087, xOffset: 3, width: 16, height: 2.6 },
      { zStart: 1280, zPeak: 1309, zEnd: 1329, xOffset: -3, width: 17, height: 2.85 },
    ],
    iceZones: [
      { zStart: 545, zEnd: 715 },
      { zStart: 1125, zEnd: 1215 },
    ],
    tunnels: [
      { zStart: 560, zEnd: 700, kind: 'ice', height: 9.5 },
    ],
  },
  eiger: {
    id: 'eiger',
    name: 'Eiger Gorge Hairpins',
    subtitle: 'Экстремальные шпильки, два скальных тоннеля в горе и трамплины',
    inspiration: 'Grindelwald · Eiger North Face, Switzerland',
    difficulty: 'Red',
    length: 1750, verticalDrop: 490, baseHalfWidth: 16,
    defaultWeather: 'snow', seed: 0xe19e, giftCount: 64,
    turns: turns([
      [0, 0, 16, 1.05], [0.05, 6, 17, 1.15], [0.1, 32, 16, 1.55],
      [0.16, -26, 15, 0.9], [0.21, -40, 16, 1.05], [0.24, -34, 17, 0.95],
      [0.28, -28, 17, 0.95], [0.32, -20, 17, 1.1], [0.39, 36, 16, 1.45],
      [0.45, 40, 15, 0.88], [0.52, -34, 16, 1.5], [0.58, -42, 16, 0.92],
      [0.64, -14, 17, 0.98], [0.68, -6, 17, 0.96], [0.72, 4, 17, 1.05],
      [0.79, 38, 16, 1.55], [0.85, -24, 15, 0.95], [0.91, 18, 17, 1.6],
      [0.96, 4, 18, 0.95], [1, 0, 18, 0.8],
    ]),
    jumps: [
      { zStart: 145, zPeak: 173, zEnd: 193, xOffset: 0, width: 18, height: 2.9 },
      { zStart: 635, zPeak: 665, zEnd: 686, xOffset: -5, width: 17, height: 3.2 },
      { zStart: 880, zPeak: 910, zEnd: 931, xOffset: 5, width: 17, height: 3.3 },
      { zStart: 1350, zPeak: 1381, zEnd: 1403, xOffset: -4, width: 18, height: 3.5 },
      { zStart: 1550, zPeak: 1582, zEnd: 1605, xOffset: 4, width: 18, height: 3.7 },
    ],
    iceZones: [
      { zStart: 245, zEnd: 335 },
      { zStart: 730, zEnd: 815 },
      { zStart: 1015, zEnd: 1095 },
      { zStart: 1435, zEnd: 1515 },
    ],
    tunnels: [
      { zStart: 420, zEnd: 540, kind: 'rock', height: 9.0 },
      { zStart: 1120, zEnd: 1255, kind: 'rock', height: 9.0 },
    ],
  },
  vallee_blanche: {
    id: 'vallee_blanche',
    name: 'Vallée Blanche Glacier',
    subtitle: 'Панорамный спуск по леднику Монблана с широкими дугами и ледяным гротом',
    inspiration: 'Chamonix · Mont Blanc, France',
    difficulty: 'Green',
    length: 1550, verticalDrop: 245, baseHalfWidth: 24,
    defaultWeather: 'sun', seed: 0xc4a0, giftCount: 46,
    turns: turns([
      [0, 0, 23, 1.0], [0.07, 4, 24, 0.92], [0.16, 22, 25, 0.85],
      [0.25, 16, 24, 1.15], [0.35, -14, 25, 0.96], [0.44, -26, 24, 0.88],
      [0.54, -8, 22, 1.05], [0.60, -2, 21, 0.98], [0.67, 8, 23, 1.02],
      [0.76, 26, 25, 1.12], [0.85, 6, 24, 0.94], [0.93, -12, 24, 1.04],
      [1, 0, 25, 0.82],
    ]),
    jumps: [
      { zStart: 315, zPeak: 337, zEnd: 351, xOffset: 4, width: 17, height: 1.45 },
      { zStart: 690, zPeak: 713, zEnd: 728, xOffset: -5, width: 17, height: 1.65 },
      { zStart: 1185, zPeak: 1209, zEnd: 1225, xOffset: 5, width: 18, height: 1.85 },
    ],
    iceZones: [
      { zStart: 850, zEnd: 985 },
    ],
    tunnels: [
      { zStart: 865, zEnd: 970, kind: 'ice', height: 9.8 },
    ],
  },
  bellunese: {
    id: 'bellunese',
    name: 'La Bellunese Marmolada',
    subtitle: '«Королева Доломит» — скоростной ледниковый гигантский слалом',
    inspiration: 'Dolomites · Arabba, Italy',
    difficulty: 'Blue',
    length: 1650, verticalDrop: 375, baseHalfWidth: 18,
    defaultWeather: 'sun', seed: 0xbe11, giftCount: 54,
    turns: turns([
      [0, 0, 18, 1.12], [0.06, -5, 19, 1.04], [0.14, -32, 18, 1.24],
      [0.22, -16, 17, 0.92], [0.31, 28, 19, 1.28], [0.39, 36, 18, 0.88],
      [0.48, -12, 17, 1.18], [0.56, -34, 18, 1.02], [0.65, 10, 17, 1.26],
      [0.73, 34, 18, 0.92], [0.82, -18, 17, 1.22], [0.91, 14, 18, 1.05],
      [1, 0, 20, 0.84],
    ]),
    jumps: [
      { zStart: 270, zPeak: 294, zEnd: 310, xOffset: -4, width: 16, height: 2.1 },
      { zStart: 640, zPeak: 666, zEnd: 683, xOffset: 5, width: 16, height: 2.35 },
      { zStart: 1035, zPeak: 1062, zEnd: 1080, xOffset: -3, width: 16, height: 2.5 },
      { zStart: 1380, zPeak: 1408, zEnd: 1427, xOffset: 4, width: 17, height: 2.7 },
    ],
    iceZones: [
      { zStart: 140, zEnd: 235 },
      { zStart: 880, zEnd: 965 },
    ],
  },
  saslong: {
    id: 'saslong',
    name: 'Saslong Camel Humps',
    subtitle: 'Кубок мира в Валь-Гардене: легендарные «верблюжьи горбы» и лесные волны',
    inspiration: 'Val Gardena · South Tyrol, Italy',
    difficulty: 'Blue',
    length: 1450, verticalDrop: 350, baseHalfWidth: 17,
    defaultWeather: 'snow', seed: 0x5a51, giftCount: 52,
    turns: turns([
      [0, 0, 17, 1.18], [0.06, 6, 17, 1.08], [0.13, 28, 16, 1.25],
      [0.21, -8, 17, 0.94], [0.29, -28, 17, 1.15], [0.37, -14, 18, 1.22],
      [0.45, 22, 17, 1.08], [0.53, 30, 16, 0.90], [0.62, -20, 16, 1.32],
      [0.70, 16, 16, 1.18], [0.78, -24, 17, 0.96], [0.86, 20, 17, 1.28],
      [0.94, -6, 18, 1.02], [1, 0, 19, 0.85],
    ]),
    jumps: [
      { zStart: 245, zPeak: 268, zEnd: 283, xOffset: 4, width: 15, height: 2.15 },
      // Iconic back-to-back Camel Humps!
      { zStart: 495, zPeak: 519, zEnd: 535, xOffset: -3, width: 16, height: 2.45 },
      { zStart: 565, zPeak: 590, zEnd: 606, xOffset: 3, width: 16, height: 2.65 },
      { zStart: 925, zPeak: 951, zEnd: 968, xOffset: -4, width: 15, height: 2.4 },
      { zStart: 1205, zPeak: 1232, zEnd: 1250, xOffset: 5, width: 16, height: 2.75 },
    ],
    iceZones: [
      { zStart: 760, zEnd: 845 },
      { zStart: 1065, zEnd: 1145 },
    ],
  },
  lauberhorn: {
    id: 'lauberhorn',
    name: 'Lauberhorn World Cup',
    subtitle: 'Самый длинный скоростной спуск Кубка мира: Hundschopf, Kernen-S и скальный тоннель',
    inspiration: 'Wengen · Jungfrau, Switzerland',
    difficulty: 'Red',
    length: 1900, verticalDrop: 510, baseHalfWidth: 16,
    defaultWeather: 'sun', seed: 0x1a0b, giftCount: 68,
    turns: turns([
      [0, 0, 17, 0.96], [0.05, 4, 17, 1.12], [0.11, -18, 16, 1.72],
      [0.17, -28, 17, 0.92], [0.24, 18, 16, 1.38], [0.31, 38, 16, 0.86],
      [0.37, -32, 15, 1.62], [0.43, -38, 16, 0.94], [0.51, 22, 17, 1.24],
      [0.57, 14, 17, 0.98], [0.63, 18, 17, 0.96], [0.69, 24, 17, 1.18],
      [0.76, -26, 16, 1.54], [0.83, 30, 16, 1.36], [0.90, -22, 16, 1.48],
      [0.95, 8, 18, 1.05], [1, 0, 19, 0.82],
    ]),
    jumps: [
      { zStart: 175, zPeak: 204, zEnd: 224, xOffset: 0, width: 18, height: 3.1 },
      { zStart: 515, zPeak: 544, zEnd: 564, xOffset: 5, width: 17, height: 3.2 },
      { zStart: 865, zPeak: 895, zEnd: 916, xOffset: -4, width: 17, height: 3.35 },
      { zStart: 1410, zPeak: 1441, zEnd: 1463, xOffset: 4, width: 18, height: 3.5 },
      { zStart: 1670, zPeak: 1702, zEnd: 1724, xOffset: -4, width: 18, height: 3.65 },
    ],
    iceZones: [
      { zStart: 270, zEnd: 355 },
      { zStart: 655, zEnd: 760 },
      { zStart: 1270, zEnd: 1365 },
      { zStart: 1540, zEnd: 1625 },
    ],
    tunnels: [
      { zStart: 1090, zEnd: 1210, kind: 'rock', height: 9.2 },
    ],
  },
  le_tunnel: {
    id: 'le_tunnel',
    name: 'Le Tunnel · Alpe d\'Huez',
    subtitle: 'Знаменитый тоннель сквозь скалу на 3300 м и крутой ледниковый сброс в ущелье',
    inspiration: 'Pic Blanc · Alpe d\'Huez, France',
    difficulty: 'Red',
    length: 1650, verticalDrop: 480, baseHalfWidth: 16,
    defaultWeather: 'blizzard', seed: 0x704e, giftCount: 60,
    turns: turns([
      [0, 0, 17, 1.02], [0.06, -4, 17, 0.96], [0.13, -10, 17, 0.94],
      [0.20, -14, 17, 0.96], [0.25, -8, 17, 1.85], [0.32, 32, 16, 1.52],
      [0.39, -30, 15, 0.95], [0.47, 26, 16, 1.64], [0.54, 38, 16, 0.90],
      [0.62, -34, 16, 1.56], [0.70, -12, 15, 1.08], [0.78, 34, 16, 1.62],
      [0.86, -24, 16, 1.38], [0.93, 12, 17, 1.12], [1, 0, 18, 0.82],
    ]),
    jumps: [
      { zStart: 425, zPeak: 455, zEnd: 476, xOffset: 0, width: 18, height: 3.15 },
      { zStart: 760, zPeak: 791, zEnd: 813, xOffset: -5, width: 17, height: 3.35 },
      { zStart: 1110, zPeak: 1141, zEnd: 1163, xOffset: 5, width: 17, height: 3.45 },
      { zStart: 1415, zPeak: 1447, zEnd: 1470, xOffset: -4, width: 18, height: 3.7 },
    ],
    iceZones: [
      { zStart: 380, zEnd: 418 },
      { zStart: 615, zEnd: 710 },
      { zStart: 955, zEnd: 1055 },
      { zStart: 1275, zEnd: 1365 },
    ],
    tunnels: [
      { zStart: 215, zEnd: 355, kind: 'rock', height: 9.0 },
    ],
  },
  mausefalle: {
    id: 'mausefalle',
    name: 'Hahnenkamm Mausefalle',
    subtitle: 'Экстремальный сброс 85%, огромные мега-трамплины и ледяные шпильки Кубка мира',
    inspiration: 'Kitzbühel · Mausefalle 85%, Austria',
    difficulty: 'Black',
    length: 1850, verticalDrop: 620, baseHalfWidth: 15,
    defaultWeather: 'sun', seed: 0x85fa, giftCount: 70,
    turns: turns([
      [0, 0, 16, 1.05], [0.04, 3, 16, 2.45], [0.09, 14, 15, 2.15],
      [0.15, -34, 15, 1.48], [0.21, -40, 15, 1.12], [0.27, 26, 15, 1.88],
      [0.33, 42, 15, 1.35], [0.39, -28, 14, 1.92], [0.46, -42, 15, 1.18],
      [0.52, 18, 15, 2.25], [0.58, 36, 16, 1.20], [0.64, 24, 16, 1.05],
      [0.71, -38, 14, 1.95], [0.78, 34, 15, 1.75], [0.85, -30, 15, 2.10],
      [0.92, 16, 16, 1.45], [1, 0, 18, 0.90],
    ]),
    jumps: [
      { zStart: 120, zPeak: 148, zEnd: 170, xOffset: 0, width: 19, height: 4.1 },
      { zStart: 430, zPeak: 462, zEnd: 486, xOffset: -4, width: 17, height: 3.9 },
      { zStart: 760, zPeak: 793, zEnd: 818, xOffset: 4, width: 17, height: 4.25 },
      { zStart: 1095, zPeak: 1126, zEnd: 1150, xOffset: -3, width: 17, height: 3.8 },
      { zStart: 1380, zPeak: 1414, zEnd: 1440, xOffset: 4, width: 18, height: 4.4 },
      { zStart: 1645, zPeak: 1678, zEnd: 1704, xOffset: 0, width: 19, height: 4.35 },
    ],
    iceZones: [
      { zStart: 205, zEnd: 315 },
      { zStart: 560, zEnd: 670 },
      { zStart: 910, zEnd: 1015 },
      { zStart: 1245, zEnd: 1345 },
      { zStart: 1525, zEnd: 1615 },
    ],
    tunnels: [
      { zStart: 1030, zEnd: 1160, kind: 'rock', height: 9.2 },
    ],
  },
  bellevarde: {
    id: 'bellevarde',
    name: 'Face de Bellevarde',
    subtitle: 'Олимпийский чёрный спуск: отвесные виражи в метель и двойной тоннель сквозь хребет',
    inspiration: 'Val d\'Isère · Olympic Downhill, France',
    difficulty: 'Black',
    length: 1950, verticalDrop: 665, baseHalfWidth: 14.5,
    defaultWeather: 'blizzard', seed: 0xb311, giftCount: 74,
    turns: turns([
      [0, 0, 15, 1.15], [0.05, -6, 15, 2.35], [0.11, -38, 14, 1.85],
      [0.18, 34, 14, 1.72], [0.24, 42, 15, 1.25], [0.30, 18, 15, 1.10],
      [0.37, -36, 14, 2.15], [0.44, -44, 14, 1.38], [0.51, 30, 14, 2.05],
      [0.58, 44, 15, 1.42], [0.65, -34, 14, 1.98], [0.72, -16, 15, 1.15],
      [0.78, 38, 14, 2.25], [0.85, -34, 14, 1.82], [0.92, 18, 16, 1.35],
      [1, 0, 18, 0.88],
    ]),
    jumps: [
      { zStart: 165, zPeak: 196, zEnd: 220, xOffset: -2, width: 17, height: 3.9 },
      { zStart: 475, zPeak: 508, zEnd: 534, xOffset: 4, width: 17, height: 4.2 },
      { zStart: 865, zPeak: 899, zEnd: 925, xOffset: -4, width: 17, height: 4.35 },
      { zStart: 1185, zPeak: 1218, zEnd: 1244, xOffset: 4, width: 17, height: 4.15 },
      { zStart: 1510, zPeak: 1545, zEnd: 1572, xOffset: -3, width: 18, height: 4.5 },
      { zStart: 1745, zPeak: 1779, zEnd: 1806, xOffset: 2, width: 18, height: 4.4 },
    ],
    iceZones: [
      { zStart: 270, zEnd: 380 },
      { zStart: 615, zEnd: 740 },
      { zStart: 970, zEnd: 1085 },
      { zStart: 1320, zEnd: 1445 },
      { zStart: 1625, zEnd: 1720 },
    ],
    tunnels: [
      { zStart: 545, zEnd: 665, kind: 'rock', height: 9.0 },
      { zStart: 1335, zEnd: 1455, kind: 'ice', height: 9.4 },
    ],
  },
  aiguille_midi: {
    id: 'aiguille_midi',
    name: 'Aiguille du Midi Chute',
    subtitle: 'Вертикальный кулуар Монблана 3842 м: серпантины, два ледяных грота и гигантские пролёты',
    inspiration: 'Chamonix · Mont Blanc 3842 m, France',
    difficulty: 'Black',
    length: 2100, verticalDrop: 740, baseHalfWidth: 14.5,
    defaultWeather: 'snow', seed: 0x3842, giftCount: 80,
    turns: turns([
      [0, 0, 15, 1.25], [0.05, 8, 15, 2.50], [0.11, 44, 14, 1.90],
      [0.18, -36, 14, 2.15], [0.24, -46, 15, 1.32], [0.31, 24, 15, 1.65],
      [0.37, 34, 15, 1.05], [0.44, -40, 14, 2.25], [0.51, 38, 14, 2.05],
      [0.58, 46, 14, 1.40], [0.65, -42, 14, 2.18], [0.72, -24, 15, 1.12],
      [0.79, 42, 14, 2.30], [0.86, -38, 14, 1.95], [0.93, 20, 16, 1.45],
      [1, 0, 18, 0.90],
    ]),
    jumps: [
      { zStart: 145, zPeak: 178, zEnd: 204, xOffset: 2, width: 18, height: 4.3 },
      { zStart: 460, zPeak: 494, zEnd: 521, xOffset: -4, width: 17, height: 4.45 },
      { zStart: 880, zPeak: 915, zEnd: 942, xOffset: 4, width: 17, height: 4.6 },
      { zStart: 1215, zPeak: 1250, zEnd: 1277, xOffset: -4, width: 17, height: 4.35 },
      { zStart: 1580, zPeak: 1616, zEnd: 1644, xOffset: 3, width: 18, height: 4.75 },
      { zStart: 1835, zPeak: 1872, zEnd: 1900, xOffset: -2, width: 19, height: 4.8 },
    ],
    iceZones: [
      { zStart: 250, zEnd: 365 },
      { zStart: 635, zEnd: 790 },
      { zStart: 1005, zEnd: 1125 },
      { zStart: 1385, zEnd: 1525 },
      { zStart: 1705, zEnd: 1810 },
      { zStart: 1935, zEnd: 2025 },
    ],
    tunnels: [
      { zStart: 650, zEnd: 785, kind: 'ice', height: 9.5 },
      { zStart: 1400, zEnd: 1530, kind: 'ice', height: 9.5 },
    ],
  },
  starspire: {
    id: 'starspire', name: 'Звёздный Альпбург',
    subtitle: 'Узкие извилистые улочки высокогорного замка, горные обрывы, прыжок через разрушенный мост, мёртвая петля и Рождественская площадь',
    inspiration: 'Высокогорный замок · Старые альпийские улочки · Мёртвая петля',
    difficulty: 'Green', length: 1800, verticalDrop: 395, baseHalfWidth: 15.5,
    defaultWeather: 'snow', seed: 0x57a2, giftCount: 64, theme: 'magic_town', twilight: true,
    turns: turns([
      [0, 0, 16.0, 0.78],
      [95, 0, 15.5, 0.88],
      [220, 24, 15.5, 0.94],    // twisty right canyon bend into Old Town
      [355, -30, 16.0, 0.94],   // sweeping left cliffside belvedere overlook (#1, right abyss!)
      [460, 4, 15.5, 0.92],     // winding back toward broken stone viaduct
      [505, 0, 15.5, 0.90],     // straight launch into Broken Bridge Jump (z = 535)
      [565, 0, 16.0, 0.90],     // clean landing abutment
      [665, -17, 18.0, 0.88],   // sweeping left dive under Steam Train Viaduct
      [780, 15, 20.5, 0.78],    // festive Ice Skating Piazza
      [855, 15, 20.0, 0.80],
      [960, -24, 16.0, 0.94],   // Christmas Market Alley with vendors & Ferris Wheel
      [1075, 18, 16.0, 0.94],   // sweeping right cliffside cornice (#2, left abyss!)
      [1160, 24, 16.0, 0.92],
      [1250, 0, 16.0, 0.90],    // Grand Boulevard straight into Golden Loop-the-Loop (zEntry = 1320)
      [1370, 0, 16.0, 0.88],    // loop exit straight
      [1445, -14, 16.0, 0.90],  // twisty lower old town S-bend
      [1505, 0, 16.0, 0.88],    // launch into Clockwork Arch Jump (z = 1525)
      [1565, 0, 16.5, 0.86],
      [1650, 16, 18.5, 0.84],   // final festive curve into the Square
      [1720, 0, 27.0, 0.72],    // wide open Grand Christmas Celebration Square approach
      [1800, 0, 32.0, 0.60],
    ]).map(p => ({ ...p, t: p.t / 1800 })),
    iceZones: [{ zStart: 735, zEnd: 845 }],
    cliffOverlooks: [
      { zStart: 270, zEnd: 405, side: 1, depth: 34 },   // dizzying right mountain gorge overlook #1
      { zStart: 1060, zEnd: 1185, side: -1, depth: 36 }, // dizzying left mountain gorge overlook #2
    ],
    jumps: [
      { zStart: 495, zPeak: 513, zEnd: 522, xOffset: 0, width: 22, height: 1.0 },
      { zStart: 1488, zPeak: 1503, zEnd: 1512, xOffset: 0, width: 22, height: 1.0 },
    ],
    loops: [{ zEntry: 1320, radius: 15.5, shift: 9 }],
    clockTowers: [
      { z: 535, halfWidth: 10.5, kind: 'bridge' },
      { z: 1525, halfWidth: 10.5, kind: 'clock' },
    ],
  },
};

export const TRACK_LIST: TrackDefinition[] = [
  TRACKS.sunnegga,
  TRACKS.vallee_blanche,
  TRACKS.arlberg,
  TRACKS.matterhorn,
  TRACKS.bellunese,
  TRACKS.saslong,
  TRACKS.streif,
  TRACKS.eiger,
  TRACKS.lauberhorn,
  TRACKS.le_tunnel,
  TRACKS.mausefalle,
  TRACKS.bellevarde,
  TRACKS.aiguille_midi,
  TRACKS.starspire,
];
