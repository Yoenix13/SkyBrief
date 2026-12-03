/**
 * Weather map modes: what each one shows, where the data comes from, and how it is coloured.
 *
 * "Observed" modes come from real measurements (radar, airport reports, SIGMETs) and only
 * exist where those are made. "Model" modes come from a global forecast model (Open-Meteo),
 * so they cover the whole world, oceans included.
 */

export type WxMode =
  | 'off'
  | 'radar'
  | 'categories'
  | 'sigmets'
  | 'wind'
  | 'temp'
  | 'clouds'
  | 'precip'
  | 'pressure'
  | 'visibility'
  | 'freezing'
  | 'cape';

export type WxLevel = 'sfc' | 850 | 700 | 500 | 300 | 250 | 200;

export const LEVELS: { id: WxLevel; label: string; hint: string }[] = [
  { id: 'sfc', label: 'SFC', hint: 'Surface (10 m above ground for wind, 2 m for temperature)' },
  { id: 850, label: 'FL050', hint: '850 hPa ≈ 5,000 ft' },
  { id: 700, label: 'FL100', hint: '700 hPa ≈ 10,000 ft' },
  { id: 500, label: 'FL180', hint: '500 hPa ≈ 18,000 ft' },
  { id: 300, label: 'FL300', hint: '300 hPa ≈ 30,000 ft' },
  { id: 250, label: 'FL340', hint: '250 hPa ≈ 34,000 ft: typical airliner cruise' },
  { id: 200, label: 'FL390', hint: '200 hPa ≈ 39,000 ft' },
];

export const levelLabel = (l: WxLevel) => LEVELS.find((x) => x.id === l)?.label ?? '';

/** Colour stops: [value, colour]. Alpha in the colour is allowed (#rrggbbaa). */
export type Stops = [number, string][];

export interface FieldSpec {
  /** Open-Meteo "current" variables to fetch. For wind: speed then direction. */
  vars: (level: WxLevel) => string[];
  /** Converts the first variable to the unit shown. */
  convert?: (v: number) => number;
  unit: string;
  stops: Stops;
  /** Ticks under the legend bar. */
  ticks: number[];
  /** Write numbers on the map at this spacing of the grid (0 = none). */
  labels: boolean;
  format: (v: number) => string;
  /** Draw lines every `step` units (isobars, isotherms…). */
  contour?: number;
}

export interface ModeInfo {
  id: WxMode;
  label: string;
  group: 'Observed' | 'Forecast model';
  icon: string;
  /** One line for the menu. */
  short: string;
  /** What the colours mean, in plain words (legend card). */
  explain: string;
  /** Why a pilot cares. */
  why: string;
  levels?: boolean;
  field?: FieldSpec;
  source: string;
}

const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

export const MODES: ModeInfo[] = [
  {
    id: 'radar',
    label: 'Radar',
    group: 'Observed',
    icon: 'radar',
    short: 'Rain and snow seen by ground radars',
    explain:
      'Precipitation measured by weather radars in the last few minutes: green is light rain, yellow moderate, red heavy, purple extreme (often hail). Only where radars exist: mostly Europe, North America, Japan, Australia. Use "Precipitation" for the whole world.',
    why: 'Shows showers and storm cells right now, the way they look on an aircraft weather radar.',
    source: 'RainViewer',
  },
  {
    id: 'categories',
    label: 'Flight categories',
    group: 'Observed',
    icon: 'doc',
    short: 'VFR / IFR at airports, from METARs',
    explain:
      'Each dot is an airport weather report (METAR) from the last hour, coloured by flight category from its cloud ceiling and visibility. Click an airport for the full report.',
    why: 'The quickest way to see where you can fly by sight (VFR) and where instruments are needed (IFR).',
    source: 'aviationweather.gov',
  },
  {
    id: 'sigmets',
    label: 'SIGMETs',
    group: 'Observed',
    icon: 'shield',
    short: 'Official warnings: storms, turbulence, icing, ash',
    explain:
      'Areas where a meteorological office has issued a SIGMET: a warning of weather dangerous to all aircraft. Hover an area for its levels, validity and the original text.',
    why: 'These are the hazards airlines plan around: thunderstorms, severe turbulence, severe icing, volcanic ash.',
    source: 'aviationweather.gov',
  },
  {
    id: 'wind',
    label: 'Wind',
    group: 'Forecast model',
    icon: 'wind',
    short: 'Wind speed and direction, with moving particles',
    explain:
      'The particles drift with the wind; the colour is its speed in knots. Pick a flight level: at FL340 the purple bands are jet streams, rivers of wind over 100 kt.',
    why: 'Headwind or tailwind changes flight time and fuel; strong surface wind means crosswind landings.',
    levels: true,
    source: 'Open-Meteo',
    field: {
      vars: (l) => (l === 'sfc' ? ['wind_speed_10m', 'wind_direction_10m'] : [`wind_speed_${l}hPa`, `wind_direction_${l}hPa`]),
      unit: 'kt',
      stops: [
        [0, '#2a3f7a'],
        [10, '#2f74c0'],
        [20, '#2bb3a0'],
        [35, '#6fc24f'],
        [50, '#e3c547'],
        [70, '#e8873a'],
        [100, '#d6435d'],
        [140, '#b046d8'],
        [180, '#f0d8ff'],
      ],
      ticks: [0, 20, 50, 100, 140, 180],
      labels: true,
      format: (v) => nf.format(v),
    },
  },
  {
    id: 'temp',
    label: 'Temperature',
    group: 'Forecast model',
    icon: 'temp',
    short: 'Air temperature at the surface or aloft',
    explain:
      'Air temperature in °C. The white line is 0 °C. Aloft it is far colder: around −55 °C at airliner cruise levels.',
    why: 'Hot air means longer take-off runs; temperatures between 0 and −20 °C in cloud mean icing.',
    levels: true,
    source: 'Open-Meteo',
    field: {
      vars: (l) => [l === 'sfc' ? 'temperature_2m' : `temperature_${l}hPa`],
      unit: '°C',
      stops: [
        [-70, '#f0d8ff'],
        [-55, '#9a5cf0'],
        [-40, '#4c56d8'],
        [-20, '#2f8fdc'],
        [-5, '#53c6e0'],
        [0, '#e9f5f2'],
        [5, '#6fd19a'],
        [15, '#c9d34a'],
        [25, '#ec9c37'],
        [35, '#d8424f'],
        [45, '#8f1d3a'],
      ],
      ticks: [-60, -40, -20, 0, 20, 40],
      labels: true,
      format: (v) => nf.format(v),
      contour: 0,
    },
  },
  {
    id: 'clouds',
    label: 'Clouds',
    group: 'Forecast model',
    icon: 'cloud',
    short: 'How much of the sky is covered',
    explain: 'Total cloud cover, all levels together: clear where the map shows through, white where the sky is overcast.',
    why: 'Overcast skies mean flying in cloud on instruments, and no view of the ground.',
    source: 'Open-Meteo',
    field: {
      vars: () => ['cloud_cover'],
      unit: '%',
      stops: [
        [0, '#dfe7f200'],
        [20, '#dfe7f210'],
        [50, '#dfe7f255'],
        [80, '#e8eef8a0'],
        [100, '#f4f7fcd0'],
      ],
      ticks: [0, 25, 50, 75, 100],
      labels: false,
      format: (v) => nf.format(v),
    },
  },
  {
    id: 'precip',
    label: 'Precipitation',
    group: 'Forecast model',
    icon: 'cloud',
    short: 'Rain and snow everywhere, oceans included',
    explain: 'Rain or snow rate in millimetres per hour from the forecast model, so it covers the whole world, including where there is no radar.',
    why: 'Heavy rain lowers visibility; bands of heavy precipitation often mean embedded storms.',
    source: 'Open-Meteo',
    field: {
      vars: () => ['precipitation'],
      convert: (v) => v * 4, // 15-minute total → rate per hour
      unit: 'mm/h',
      stops: [
        [0, '#3aa0ff00'],
        [0.1, '#3aa0ff00'],
        [0.3, '#3aa0ff66'],
        [1, '#2f7fe0b0'],
        [3, '#2bbf6ac8'],
        [8, '#e6c840d8'],
        [20, '#e5553ae0'],
        [50, '#c63fd8e8'],
      ],
      ticks: [0.3, 1, 3, 8, 20, 50],
      labels: false,
      format: (v) => (v < 10 ? v.toFixed(1) : nf.format(v)),
    },
  },
  {
    id: 'pressure',
    label: 'Pressure',
    group: 'Forecast model',
    icon: 'compass',
    short: 'Highs, lows and isobars (QNH at sea level)',
    explain:
      'Air pressure reduced to sea level, in hectopascals. The lines (isobars) are every 4 hPa: wind blows along them, stronger where they are close together. Blue is low pressure (unsettled), red is high (settled).',
    why: 'Pressure sets your altimeter (QNH). Flying from high to low pressure without resetting it, you are lower than you think.',
    source: 'Open-Meteo',
    field: {
      vars: () => ['pressure_msl'],
      unit: 'hPa',
      stops: [
        [960, '#5a3fc0'],
        [980, '#3366cc'],
        [1000, '#3d9ecf'],
        [1013, '#8fb6c9'],
        [1025, '#d79a5a'],
        [1040, '#d0503f'],
      ],
      ticks: [970, 990, 1013, 1040],
      labels: true,
      format: (v) => nf.format(v),
      contour: 4,
    },
  },
  {
    id: 'visibility',
    label: 'Visibility',
    group: 'Forecast model',
    icon: 'sun',
    short: 'Fog, mist and haze',
    explain: 'How far you can see at the surface, in kilometres. Clear areas are over 10 km; yellow, red and purple mark mist and fog.',
    why: 'Below 5 km VFR flight is limited; below 1.5 km it usually isn\'t allowed at all.',
    source: 'Open-Meteo',
    field: {
      vars: () => ['visibility'],
      convert: (m) => m / 1000,
      unit: 'km',
      stops: [
        [0, '#b03fd8e0'],
        [0.8, '#c63fd8d0'],
        [1.5, '#e5553ac8'],
        [3, '#e88a3ab0'],
        [5, '#e6c84090'],
        [8, '#e6c84030'],
        [10, '#e6c84000'],
      ],
      ticks: [0, 1.5, 3, 5, 8, 10],
      labels: false,
      format: (v) => (v < 10 ? v.toFixed(1) : '10+'),
    },
  },
  {
    id: 'freezing',
    label: 'Freezing level',
    group: 'Forecast model',
    icon: 'altitude',
    short: 'Altitude where the air reaches 0 °C',
    explain:
      'The altitude, in feet, where the temperature drops to 0 °C. Above it, cloud and rain can ice up an aircraft. Purple means freezing close to the ground.',
    why: 'In cloud above this altitude, ice builds on wings and propellers: light aircraft must stay below it.',
    source: 'Open-Meteo',
    field: {
      vars: () => ['freezing_level_height'],
      convert: (m) => m * 3.28084,
      unit: 'ft',
      stops: [
        [0, '#9a5cf0'],
        [2000, '#4c56d8'],
        [5000, '#2f8fdc'],
        [8000, '#2bb3a0'],
        [11000, '#c9d34a'],
        [14000, '#ec9c37'],
        [17000, '#d8424f'],
      ],
      ticks: [0, 4000, 8000, 12000, 16000],
      labels: true,
      format: (v) => (v < 1000 ? nf.format(Math.round(v / 100) * 100) : `${(v / 1000).toFixed(v < 10_000 ? 1 : 0)}k`),
    },
  },
  {
    id: 'cape',
    label: 'Thunderstorms',
    group: 'Forecast model',
    icon: 'info',
    short: 'Where storms can grow (CAPE)',
    explain:
      'CAPE: the energy available to a rising bubble of air, in J/kg. Above about 1,000 storms can build quickly; above 2,500 they can be severe. It shows potential, not storms that already exist.',
    why: 'Thunderstorms bring severe turbulence, hail, icing and wind shear: aircraft fly around them.',
    source: 'Open-Meteo',
    field: {
      vars: () => ['cape'],
      unit: 'J/kg',
      stops: [
        [0, '#e6c84000'],
        [150, '#e6c84000'],
        [400, '#e6c84070'],
        [1000, '#e88a3ab8'],
        [2500, '#d6435dd8'],
        [4000, '#b046d8e8'],
      ],
      ticks: [0, 500, 1000, 2500, 4000],
      labels: false,
      format: (v) => nf.format(v),
    },
  },
];

export const modeInfo = (m: WxMode) => MODES.find((x) => x.id === m) ?? null;

export const CATEGORY_NAMES = ['VFR', 'MVFR', 'IFR', 'LIFR'] as const;
export const CATEGORY_COLORS = ['#3ddc84', '#4c9cff', '#ff5a5f', '#d36bff'];
export const CATEGORY_TEXT = [
  'VFR: ceiling above 3,000 ft and visibility over 5 SM',
  'Marginal VFR: ceiling 1,000–3,000 ft or visibility 3–5 SM',
  'IFR: ceiling 500–1,000 ft or visibility 1–3 SM',
  'Low IFR: ceiling below 500 ft or visibility under 1 SM',
];

export const SIGMET_COLORS: Record<string, string> = {
  TS: '#ff4d5e',
  CONVECTIVE: '#ff4d5e',
  TURB: '#ffa53d',
  ICE: '#4cd3ff',
  ICING: '#4cd3ff',
  VA: '#d36bff',
  MTW: '#ffe14d',
  TC: '#ff3dc8',
  DS: '#c9a26b',
  SS: '#c9a26b',
};
export const SIGMET_NAMES: Record<string, string> = {
  TS: 'Thunderstorms',
  CONVECTIVE: 'Thunderstorms',
  TURB: 'Turbulence',
  ICE: 'Icing',
  ICING: 'Icing',
  VA: 'Volcanic ash',
  MTW: 'Mountain waves',
  TC: 'Tropical cyclone',
  DS: 'Dust storm',
  SS: 'Sand storm',
};

// ---- colour lookup ---------------------------------------------------------------------

const parse = (c: string): [number, number, number, number] => {
  const h = c.slice(1);
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
    h.length >= 8 ? parseInt(h.slice(6, 8), 16) : 255,
  ];
};

/** RGBA for a value, interpolated between stops. */
export function colorAt(stops: Stops, v: number): [number, number, number, number] {
  if (v <= stops[0][0]) return parse(stops[0][1]);
  for (let i = 1; i < stops.length; i++) {
    if (v <= stops[i][0]) {
      const [v0, c0] = stops[i - 1];
      const [v1, c1] = stops[i];
      const t = (v - v0) / (v1 - v0);
      const a = parse(c0);
      const b = parse(c1);
      return [0, 1, 2, 3].map((k) => Math.round(a[k] + (b[k] - a[k]) * t)) as [number, number, number, number];
    }
  }
  return parse(stops[stops.length - 1][1]);
}

/** CSS gradient for the legend bar, spread evenly between the first and last stop. */
export function gradientCss(stops: Stops): string {
  const lo = stops[0][0];
  const hi = stops[stops.length - 1][0];
  const parts = stops.map(([v, c]) => {
    const [r, g, b, a] = parse(c);
    // Show transparent stops as faint so the bar is still readable.
    return `rgba(${r},${g},${b},${Math.max(a / 255, 0.12).toFixed(2)}) ${(((v - lo) / (hi - lo)) * 100).toFixed(1)}%`;
  });
  return `linear-gradient(90deg, ${parts.join(', ')})`;
}
