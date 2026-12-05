// Writes the curated driver files in data/drivers/ from values transcribed from
// manufacturer pages (retrieved 2026-12-05). Every value keeps its source.
// Run: node scripts/curated-drivers.mjs
// Values are copied as printed and only converted to SI. Inch dimensions are
// converted (1 in = 25.4 mm). Nothing is computed here: missing values are left
// out and derived by the app where an exact relation exists.
import { mkdirSync, writeFileSync } from 'node:fs';

const DATE = '2026-12-05';
const IN = 0.0254;

// Field → [group, param, factor to SI, unit]
const MAP = {
  fs: ['ts', 'fs', 1, 'Hz'],
  re: ['ts', 're', 1, 'ohm'],
  le: ['ts', 'le', 1e-3, 'H'],
  qms: ['ts', 'qms', 1, ''],
  qes: ['ts', 'qes', 1, ''],
  qts: ['ts', 'qts', 1, ''],
  vas: ['ts', 'vas', 1e-3, 'm^3'],
  sd: ['ts', 'sd', 1e-4, 'm^2'],
  xmax: ['ts', 'xmax', 1e-3, 'm'],
  bl: ['ts', 'bl', 1, 'T*m'],
  mms: ['ts', 'mms', 1e-3, 'kg'],
  cms: ['ts', 'cms', 1e-3, 'm/N'],
  z: ['electrical', 'zNominal', 1, 'ohm'],
  power: ['electrical', 'powerRms', 1, 'W'],
  size: ['mechanical', 'nominalSize', IN, 'm'],
  outer: ['mechanical', 'outerDiameter', 1e-3, 'm'],
  cutout: ['mechanical', 'cutoutDiameter', 1e-3, 'm'],
  depth: ['mechanical', 'depth', 1e-3, 'm'],
};

/**
 * v: values in datasheet units (mm, g, L, cm², mH, mm/N; inches for `size`).
 * sens: [dB, condition]. srcType: manufacturer | retailer.
 */
const D = [
  // ---- Dayton Audio (daytonaudio.com product pages)
  {
    brand: 'Dayton Audio',
    model: 'PC83-8',
    kind: 'fullrange',
    url: 'https://daytonaudio.com/product/1541/pc83-8-3-full-range-poly-cone-driver',
    v: {
      fs: 82.1,
      re: 6.8,
      le: 0.38,
      qms: 3.68,
      qes: 0.76,
      qts: 0.63,
      sd: 30.2,
      xmax: 2.0,
      bl: 3.5,
      mms: 2.7,
      cms: 1.4,
      z: 8,
      power: 30,
      size: 3,
      outer: 83,
      cutout: 77,
      depth: 50,
    },
    sens: [83.8, '2.83 V / 1 m'],
    notes: 'Vas is printed only as 0.06 ft³; derived from Cms and Sd.',
  },
  {
    brand: 'Dayton Audio',
    model: 'PC83-4',
    kind: 'fullrange',
    url: 'https://daytonaudio.com/product/1540/pc83-4-3-full-range-poly-cone-driver',
    v: {
      fs: 80.1,
      re: 3.9,
      le: 0.38,
      qms: 3.41,
      qes: 0.64,
      qts: 0.54,
      sd: 30.2,
      xmax: 2.0,
      bl: 2.9,
      mms: 2.7,
      cms: 1.47,
      z: 4,
      power: 30,
      size: 3,
      outer: 83,
      cutout: 77,
      depth: 50,
    },
    sens: [86.8, '2.83 V / 1 m'],
    notes: 'Vas is printed only as 0.07 ft³; derived from Cms and Sd.',
  },
  {
    brand: 'Dayton Audio',
    model: 'ND105-8',
    kind: 'woofer',
    url: 'https://daytonaudio.com/product/56/nd105-8-4-aluminum-cone-midbass-driver-8-ohm',
    v: {
      fs: 66.6,
      re: 7.7,
      le: 1.25,
      qms: 5.57,
      qes: 0.74,
      qts: 0.66,
      vas: 2.97,
      sd: 51.5,
      xmax: 4.0,
      bl: 5.44,
      mms: 6.8,
      cms: 0.84,
      z: 8,
      power: 30,
      size: 4,
      outer: 105,
      cutout: 93,
      depth: 67,
    },
    sens: [82.7, '2.83 V / 1 m'],
  },
  {
    brand: 'Dayton Audio',
    model: 'RS100-8',
    kind: 'fullrange',
    url: 'https://daytonaudio.com/product/90/rs100-8-4-reference-full-range-driver-8-ohm',
    v: {
      fs: 92.2,
      re: 6.4,
      le: 0.5,
      qms: 2.37,
      qes: 0.76,
      qts: 0.58,
      vas: 1.43,
      sd: 35.3,
      xmax: 3.5,
      bl: 4.2,
      mms: 3.63,
      cms: 0.82,
      z: 8,
      power: 30,
      size: 4,
      outer: 98,
      cutout: 77.2,
      depth: 51,
    },
    sens: [84.6, '2.83 V / 1 m'],
  },
  {
    brand: 'Dayton Audio',
    model: 'DC160-8',
    kind: 'woofer',
    url: 'https://daytonaudio.com/product/22/dc160-8-6-1-2-classic-woofer-8-ohm',
    v: {
      fs: 35.7,
      re: 6.6,
      le: 2.26,
      qms: 3.46,
      qes: 0.38,
      qts: 0.34,
      vas: 17.9,
      sd: 134.8,
      xmax: 3.15,
      bl: 10.7,
      mms: 29.3,
      cms: 0.68,
      z: 8,
      power: 50,
      size: 6.5,
      outer: 165,
      cutout: 144.6,
      depth: 82.2,
    },
    sens: [86.1, '2.83 V / 1 m'],
    notes: 'The page highlights say 34 Hz; the specification table (used here) says 35.7 Hz.',
  },
  {
    brand: 'Dayton Audio',
    model: 'RS150-8',
    kind: 'woofer',
    url: 'https://daytonaudio.com/product/98/rs150-8-6-reference-woofer-8-ohm',
    v: {
      fs: 47.8,
      re: 6.3,
      le: 0.55,
      qms: 1.66,
      qes: 0.43,
      qts: 0.34,
      vas: 16.6,
      sd: 85,
      xmax: 4.0,
      bl: 5.59,
      mms: 7.4,
      cms: 1.63,
      z: 8,
      power: 40,
      size: 6,
      outer: 150,
      cutout: 121.5,
      depth: 73.5,
    },
    sens: [88.7, '2.83 V / 1 m'],
  },
  {
    brand: 'Dayton Audio',
    model: 'RS180-8',
    kind: 'woofer',
    url: 'https://daytonaudio.com/product/101/rs180-8-7-reference-woofer-8-ohm',
    v: {
      fs: 35.7,
      re: 6.4,
      le: 0.73,
      qms: 1.22,
      qes: 0.42,
      qts: 0.31,
      vas: 24.4,
      sd: 124.7,
      xmax: 6.0,
      bl: 7.82,
      mms: 17.9,
      cms: 1.12,
      z: 8,
      power: 60,
      size: 7,
      outer: 180.5,
      cutout: 146,
      depth: 81,
    },
    sens: [87.1, '2.83 V / 1 m'],
  },
  {
    brand: 'Dayton Audio',
    model: 'RS225-8',
    kind: 'woofer',
    url: 'https://daytonaudio.com/product/104/rs225-8-8-reference-woofer-8-ohm',
    v: {
      fs: 28.3,
      re: 6.5,
      le: 0.86,
      qms: 1.46,
      qes: 0.51,
      qts: 0.38,
      vas: 56.8,
      sd: 213.8,
      xmax: 7.0,
      bl: 9.05,
      mms: 35.8,
      cms: 0.88,
      z: 8,
      power: 80,
      size: 8,
      outer: 223,
      cutout: 184,
      depth: 89,
    },
    sens: [86.8, '2.83 V / 1 m'],
  },
  {
    brand: 'Dayton Audio',
    model: 'RSS265HF-4',
    kind: 'woofer',
    url: 'https://daytonaudio.com/product/118/rss265hf-4-10-reference-hf-subwoofer-4-ohm',
    v: {
      fs: 25.6,
      re: 3.5,
      le: 0.96,
      qms: 3.06,
      qes: 0.53,
      qts: 0.45,
      vas: 54,
      sd: 356.3,
      xmax: 12.3,
      bl: 11.43,
      mms: 120,
      cms: 0.32,
      z: 4,
      power: 350,
      size: 10,
      outer: 266,
      cutout: 235,
      depth: 136.5,
    },
    sens: [87.8, '2.83 V / 1 m'],
  },
  {
    brand: 'Dayton Audio',
    model: 'UMII12-22',
    kind: 'woofer',
    url: 'https://daytonaudio.com/product/2064/umii12-22-ultimax-ii-12-dvc-subwoofer-2-ohms-per-coil',
    v: {
      fs: 31,
      re: 4.2,
      le: 0.66,
      qms: 2.75,
      qes: 0.71,
      qts: 0.56,
      vas: 53,
      sd: 528,
      xmax: 22,
      bl: 14.8,
      mms: 189,
      cms: 0.133,
      z: 4,
      power: 800,
      size: 12,
      outer: 285.3,
      cutout: 200,
      depth: 179.3,
    },
    sens: [88.6, '2.83 V / 1 m'],
    notes:
      'Dual 2 Ω voice coils; parameters measured with the coils in series (4 Ω). Successor of the UM12-22. The cutout (200 mm) is printed as such on the page.',
  },

  // ---- Visaton (visaton.de product pages). Re = "Gleichstromwiderstand Rdc".
  {
    brand: 'Visaton',
    model: 'FR 10 (8 Ω)',
    kind: 'fullrange',
    url: 'https://www.visaton.de/de/produkte/chassis/breitband-systeme/fr-10-8-ohm',
    v: {
      fs: 90,
      re: 7.2,
      le: 0.2,
      qms: 2.29,
      qes: 0.95,
      qts: 0.67,
      vas: 2.3,
      sd: 50,
      xmax: 4,
      bl: 4.6,
      mms: 5.7,
      z: 8,
      power: 30,
      size: 4,
      cutout: 100,
    },
    sens: [86, '1 W / 1 m'],
    notes:
      'Xmax is the "Grenzauslenkung" (limit excursion, ±4 mm). Power is the nominal rating. Outer diameter and depth are not printed on the page. The published Qes (0.95) is 15 % below the value implied by Bl, Mms and Re (1.1), possibly because Mms excludes the air load; the published Q values are used.',
  },
  {
    brand: 'Visaton',
    model: 'W 170 S (8 Ω)',
    kind: 'woofer',
    url: 'https://www.visaton.de/de/produkte/chassis/tieftoener/w-170-s-8-ohm',
    v: {
      fs: 36,
      re: 5.9,
      le: 1.2,
      qms: 2.43,
      qes: 0.66,
      qts: 0.52,
      vas: 38,
      sd: 129,
      xmax: 10,
      bl: 5.4,
      mms: 13,
      z: 8,
      power: 50,
      size: 6.5,
      cutout: 148,
    },
    sens: [86, '1 W / 1 m'],
    notes:
      'Xmax is the "Grenzauslenkung" (limit excursion, ±10 mm), likely above the linear excursion. Power is the nominal rating. Outer diameter and depth are not printed on the page.',
  },

  // ---- SB Acoustics (sbacoustics.com product pages).
  // Xmax: the pages print "Linear coil travel (p-p)"; the one-way value (half) is given as derived.
  {
    brand: 'SB Acoustics',
    model: 'SB15NRX2C30-8',
    kind: 'woofer',
    url: 'https://sbacoustics.com/product/5in-sb15nrx2c30-8-norex/',
    v: {
      fs: 36.5,
      re: 5.9,
      le: 0.14,
      qms: 3.48,
      qes: 0.37,
      qts: 0.34,
      vas: 20,
      sd: 82,
      bl: 5.75,
      mms: 9.1,
      cms: 2.1,
      z: 8,
      power: 50,
      size: 5,
    },
    linearTravelPP: 10,
    sens: [86.5, '2.83 V / 1 m'],
    notes:
      'Power: rated power handling, IEC 268-5. Mounting dimensions are only in the drawing: estimated until confirmed.',
  },
  {
    brand: 'SB Acoustics',
    model: 'SB17NRX2C35-8',
    kind: 'woofer',
    url: 'https://sbacoustics.com/product/6in-sb17nrx2c35-8-norex/',
    v: {
      fs: 36.5,
      re: 5.7,
      le: 0.15,
      qms: 4.55,
      qes: 0.47,
      qts: 0.42,
      vas: 27,
      sd: 118,
      bl: 6.25,
      mms: 13.9,
      cms: 1.37,
      z: 8,
      power: 50,
      size: 6,
    },
    linearTravelPP: 11,
    sens: [87, '2.83 V / 1 m'],
    notes:
      'Power: rated power handling, IEC 268-5. Mounting dimensions are only in the drawing: estimated until confirmed.',
  },
  {
    brand: 'SB Acoustics',
    model: 'SB23NRXS45-8',
    kind: 'woofer',
    url: 'https://sbacoustics.com/product/8in-sb23nrxs45-8-norex/',
    v: {
      fs: 27,
      re: 5.6,
      le: 0.6,
      qms: 5.4,
      qes: 0.41,
      qts: 0.38,
      vas: 94,
      sd: 216,
      bl: 7.5,
      mms: 24.5,
      cms: 1.42,
      z: 8,
      power: 60,
      size: 8,
    },
    linearTravelPP: 13,
    sens: [88.5, '2.83 V / 1 m'],
    notes:
      'Power: rated power handling, IEC 268-5. Mounting dimensions are only in the drawing: estimated until confirmed.',
  },

  // ---- Faital Pro (official datasheets, 8 Ω versions)
  {
    brand: 'Faital Pro',
    model: '3FE22 (8 Ω)',
    kind: 'fullrange',
    url: 'https://en.toutlehautparleur.com/media/catalog/product/datasheet/faital/3FE22-8.pdf',
    v: {
      fs: 110,
      re: 6.2,
      le: 0.15,
      qms: 5,
      qes: 0.5,
      qts: 0.45,
      vas: 0.95,
      sd: 30.2,
      xmax: 1.83,
      bl: 4.5,
      mms: 2.46,
      cms: 0.78,
      z: 8,
      power: 20,
      size: 3,
      outer: 105.6,
      cutout: 73.6,
      depth: 46,
    },
    sens: [91, '1 W / 1 m'],
    notes:
      'Power: AES. Overall diameter printed as 105.6/81 mm (square flange); the larger value is used.',
  },
  {
    brand: 'Faital Pro',
    model: '12PR320 (8 Ω)',
    kind: 'woofer',
    url: 'https://faitalpro.com/products/files/12PR320/8/12PR320_datasheet_8.pdf',
    v: {
      fs: 42,
      re: 5.3,
      le: 0.67,
      qms: 7.8,
      qes: 0.39,
      qts: 0.37,
      vas: 113.3,
      sd: 539,
      xmax: 7.37,
      bl: 13.5,
      mms: 51.4,
      z: 8,
      power: 300,
      size: 12,
      outer: 316,
      cutout: 282,
      depth: 135,
    },
    sens: [97, '1 W / 1 m'],
    notes: 'Power: AES. Professional woofer, high efficiency.',
  },

  // ---- Scan-Speak (family listing on scan-speak.dk; datasheet PDFs not readable)
  {
    brand: 'Scan-Speak',
    model: '15W/8530K00',
    kind: 'woofer',
    url: 'https://www.scan-speak.dk/product-families/revelator/',
    srcType: 'manufacturer',
    v: { fs: 39, re: 5.9, qts: 0.39, vas: 16, sd: 95, bl: 6.6, z: 8, size: 6 },
    sens: [86, ''],
    notes:
      'From the Scan-Speak family listing, which gives Qt (used as Qts) but not Qes, Qms, Mms or Xmax: these are derived where possible. No Xmax: excursion limits are not checked. Mounting dimensions estimated.',
  },
  {
    brand: 'Scan-Speak',
    model: '18W/8531G00',
    kind: 'woofer',
    url: 'https://www.scan-speak.dk/product-families/revelator/',
    v: {
      fs: 28,
      re: 5.8,
      qts: 0.36,
      vas: 58.2,
      sd: 150,
      bl: 6.8,
      z: 8,
      size: 7,
      outer: 182,
      cutout: 156,
      depth: 77,
    },
    extraSources: {
      madisound: {
        type: 'retailer',
        label: 'Madisound (mounting dimensions)',
        url: 'https://www.madisoundspeakerstore.com/scanspeak-woofers-6-7/scanspeak-revelator-18w/8531g-00-7-mid-woofer-8-ohm/',
      },
    },
    mechSource: 'madisound',
    sens: [87, ''],
    notes:
      'T/S from the Scan-Speak family listing (Qt used as Qts; Qes, Qms, Mms derived). No Xmax: excursion limits are not checked. Mounting dimensions from Madisound.',
  },
  // ---- Tweeters (lot 3). Closed back: no box. Few publish Mms or Bl; the app
  // models them from Fs, Qts and the sensitivity, and an FRD replaces the model.
  {
    brand: 'Dayton Audio',
    model: 'ND25FA-4',
    kind: 'tweeter',
    url: 'https://www.daytonaudio.com/product/1196/nd25fa-4-1-soft-dome-neodymium-tweeter-4-ohm',
    v: {
      fs: 1350,
      re: 3.2,
      le: 0.03,
      qms: 3.87,
      qes: 2.61,
      qts: 1.56,
      sd: 7.5,
      z: 4,
      power: 20,
      size: 1,
      outer: 66,
      cutout: 45,
      depth: 35.9,
    },
    sens: [90, '2.83 V / 1 m'],
    notes: 'Usable from 2.5 kHz (maker). Compact faceplate for close driver spacing.',
  },
  {
    brand: 'Dayton Audio',
    model: 'DC28F-8',
    kind: 'tweeter',
    url: 'https://www.daytonaudio.com/product/29/dc28f-8-1-1-8-silk-dome-tweeter-8-ohm',
    v: {
      fs: 834,
      re: 5.4,
      le: 0.09,
      qms: 0.81,
      qes: 1.33,
      qts: 0.5,
      sd: 6.6,
      z: 8,
      power: 50,
      size: 1.125,
      outer: 110,
      cutout: 74,
      depth: 40,
    },
    sens: [89, '1 W / 1 m'],
    back: 'closed',
    notes:
      'Usable from 1.3 kHz; crossover from 1.8 kHz (maker). Le measured at 10 kHz. Damped rear chamber (closed back).',
  },
  {
    brand: 'SB Acoustics',
    model: 'SB26STAC-C000-4',
    kind: 'tweeter',
    url: 'https://sbacoustics.com/product/sb26stac-c000-4/',
    v: {
      fs: 750,
      re: 3.2,
      le: 0.04,
      qms: 3.0,
      qes: 1.78,
      qts: 1.12,
      sd: 6.2,
      bl: 1.6,
      mms: 0.3,
      z: 4,
      power: 120,
      size: 1,
      outer: 100,
      cutout: 70,
      depth: 33.2,
    },
    linearTravelPP: 1.2,
    sens: [91.5, '2.83 V / 1 m'],
    back: 'closed',
    notes:
      'Dimensions from the datasheet drawing: cutout = rear body diameter, depth behind the faceplate. Power rated with a 2.6 kHz 12 dB/oct high-pass.',
  },
];

// Passive radiators. sd cm², mms g (incl. air load), cms mm/N, xmax mm, vas L.
const PR = [
  {
    brand: 'Dayton Audio',
    model: 'ND65-PR',
    url: 'https://daytonaudio.com/product/1552/nd65-pr-2-1-2-aluminum-cone-passive-radiator',
    v: { fs: 73, qms: 2.69, vas: 0.5, sd: 15.6, xmax: 5, mms: 3.2, cms: 1.45, size: 2.5 },
    inch: { outer: 2.52, cutout: 2.05, depth: 1.89 },
    notes:
      'Supplied: one 4.3 g disk weight and a wing nut on a threaded rod. Maximum added mass not published.',
  },
  {
    brand: 'Dayton Audio',
    model: 'ND90-PR',
    url: 'https://daytonaudio.com/product/1553/nd90-pr-3-1-2-aluminum-cone-passive-radiator',
    v: { fs: 53.8, qms: 6.15, vas: 1.5, sd: 31.2, xmax: 9, mms: 8.1, cms: 1.09, size: 3.5 },
    inch: { outer: 4.07, cutout: 3.35, depth: 2.39 },
    notes:
      'Supplied: two 7.3 g disk weights and a wing nut on a threaded rod. Maximum added mass not published.',
  },
  {
    brand: 'Dayton Audio',
    model: 'DS90-PR',
    url: 'https://daytonaudio.com/product/1584/ds90-pr-3-designer-series-passive-radiator',
    v: {
      fs: 42.4,
      qms: 5.9,
      vas: 3.5,
      sd: 31.2,
      xmax: 4,
      mms: 5.5,
      cms: 2.55,
      size: 3,
      outer: 92.2,
      cutout: 70.1,
      depth: 21.84,
    },
    notes:
      'Built-in mass disc; rear M5 threaded hole for extra weights. Maximum added mass not published.',
  },
  {
    brand: 'Dayton Audio',
    model: 'DS215-PR',
    url: 'https://daytonaudio.com/product/129/ds215-pr-8-designer-series-passive-radiator',
    v: {
      fs: 23.3,
      qms: 7.34,
      vas: 43.1,
      sd: 211.2,
      xmax: 11,
      mms: 68.8,
      cms: 0.68,
      size: 8,
      outer: 216,
      cutout: 180,
      depth: 58,
    },
    notes:
      'Xmax printed as 11 mm in the table and 10 mm in the text; 11 mm used. Built-in mass disc; M5 hole for extra weights. Maximum added mass not published.',
  },
  {
    brand: 'Dayton Audio',
    model: 'DSA215-PR',
    url: 'https://daytonaudio.com/product/1591/dsa215-pr-8-designer-series-aluminum-cone-passive-radiator',
    v: {
      fs: 25.6,
      qms: 7.66,
      vas: 36.7,
      sd: 211.2,
      xmax: 11,
      mms: 67,
      cms: 0.58,
      size: 8,
      outer: 215.9,
      cutout: 178.05,
      depth: 58.42,
    },
    notes: 'Built-in mass disc; rear M5 screw for extra weights. Maximum added mass not published.',
  },
  {
    brand: 'Dayton Audio',
    model: 'RSS210-PR',
    url: 'https://www.daytonaudio.com/product/1906/rss210-pr-8-aluminum-cone-passive-radiator',
    v: { fs: 19.5, qms: 10.7, vas: 39.2, sd: 213, xmax: 20, mms: 110, cms: 0.61, size: 8 },
    notes:
      'Supplied: four 75 g disk weights on a threaded rod with lock nut. Mounting dimensions not printed: estimated.',
  },
  {
    brand: 'SB Acoustics',
    model: 'SB12PAC-00',
    url: 'https://sbacoustics.com/product/4in-sb12pac-00-aluminium/',
    v: { fs: 33, qms: 12.4, vas: 4.3, sd: 50, xmax: 9, mms: 19.2, cms: 1.21, size: 4 },
    notes:
      'Xmax is the maximum mechanical excursion (Xmech ±9 mm). OEM only (minimum order 100). Mounting dimensions only in the drawing: estimated.',
  },
  {
    brand: 'SB Acoustics',
    model: 'SB13PFCR-00',
    url: 'https://sbacoustics.com/product/5-sb13pfcr-00-paper/',
    v: { fs: 23, qms: 5.9, vas: 14.2, sd: 87, xmax: 10, mms: 36, cms: 1.33, size: 5 },
    notes:
      'Xmax is the maximum mechanical excursion (Xmech ±10 mm). Adjustable moving mass. Mounting dimensions only in the drawing: estimated.',
  },
  {
    brand: 'SB Acoustics',
    model: 'SB16PFCR-00',
    url: 'https://sbacoustics.com/product/6in-sb16pfcr-00-paper/',
    v: { fs: 22, qms: 4.4, vas: 30, sd: 124, xmax: 10, mms: 38, cms: 1.4, size: 6 },
    notes:
      'Xmax is the maximum mechanical excursion (Xmech ±10 mm). Mounting dimensions only in the drawing: estimated.',
  },
  {
    brand: 'SB Acoustics',
    model: 'SB20PFCR-00',
    url: 'https://sbacoustics.com/product/6-sb20pfcr-00-paper/',
    v: { fs: 20, qms: 6.8, vas: 55, sd: 216, xmax: 11, mms: 76.7, cms: 0.83, size: 8 },
    notes:
      'Xmax is the maximum mechanical excursion (Xmech ±11 mm). Mounting dimensions only in the drawing: estimated.',
  },
  {
    brand: 'SB Acoustics',
    model: 'SB15SFCR-00',
    url: 'https://sbacoustics.com/product/5x8in-sb15sfcr-00/',
    v: { fs: 21, qms: 2.7, vas: 41.8, sd: 178, xmax: 11, mms: 62, cms: 0.93 },
    notes:
      '5 × 8″ racetrack. Xmax is the maximum mechanical excursion (Xmech ±11 mm). Outer size only in the drawing: treated as round, estimated.',
  },
];

const slug = (s) =>
  s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9._]+/g, '-')
    .replace(/^-+|-+$/g, '');

function build(item, kind) {
  const src = item.srcType ?? 'manufacturer';
  const d = {
    schemaVersion: 1,
    id: `${slug(item.brand)}/${slug(item.model)}`,
    brand: item.brand,
    model: item.model,
    kind,
    license: 'CC-BY-4.0',
    sources: {
      maker: { type: src, label: `${item.brand} product page`, url: item.url, retrievedAt: DATE },
      ...(item.extraSources ?? {}),
    },
    ts: {},
    electrical: {},
    mechanical: {},
  };
  for (const [k, raw] of Object.entries(item.v)) {
    const [group, param, f, unit] = MAP[k];
    const source =
      group === 'mechanical' && item.mechSource && k !== 'size' ? item.mechSource : 'maker';
    d[group][param] = {
      value: Number((raw * f).toPrecision(6)),
      unit,
      source,
      status: 'published',
    };
  }
  for (const [k, raw] of Object.entries(item.inch ?? {})) {
    const [group, param, , unit] = MAP[k];
    d[group][param] = {
      value: Number((raw * IN).toPrecision(6)),
      unit,
      source: 'maker',
      status: 'published',
    };
  }
  if (item.linearTravelPP) {
    d.ts.xmax = {
      value: (item.linearTravelPP / 2) * 1e-3,
      unit: 'm',
      source: 'maker',
      status: 'derived',
    };
  }
  if (item.sens) {
    d.electrical.sensitivity = {
      value: item.sens[0],
      unit: item.sens[1] ? `dB SPL @ ${item.sens[1]}` : 'dB SPL',
      source: 'maker',
      status: 'published',
    };
  }
  if (item.back) d.back = item.back;
  if (item.notes) d.notes = item.notes;
  if (item.linearTravelPP) {
    d.notes =
      `${d.notes ?? ''} Xmax = half of the published linear coil travel (${item.linearTravelPP} mm p-p).`.trim();
  }
  return d;
}

const root = new URL('../data/drivers/', import.meta.url);
let n = 0;
for (const [items, kindOf] of [
  [D, (i) => i.kind],
  [PR, () => 'passive-radiator'],
]) {
  for (const item of items) {
    const d = build(item, kindOf(item));
    const [brand, file] = d.id.split('/');
    mkdirSync(new URL(`${brand}/`, root), { recursive: true });
    writeFileSync(new URL(`${brand}/${file}.json`, root), `${JSON.stringify(d, null, 2)}\n`);
    n++;
  }
}
console.log(`${n} files written`);
