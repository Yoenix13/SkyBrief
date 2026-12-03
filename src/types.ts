/** One aircraft, normalised from an OpenSky state vector. SI units, as OpenSky sends them. */
export interface Aircraft {
  icao24: string;
  callsign: string | null;
  /** Country of registration (OpenSky only; empty when unknown). */
  originCountry: string;
  /** Registration and ICAO type code (adsb.lol only). */
  registration?: string | null;
  typeCode?: string | null;
  /** Full type name when the feed has it, e.g. "AIRBUS A-320". */
  typeName?: string | null;
  /** Flagged as military in the feed's aircraft database. */
  military?: boolean;
  lat: number;
  lon: number;
  /** Barometric altitude, metres. */
  baroAltitude: number | null;
  /** Geometric (GNSS) altitude, metres. */
  geoAltitude: number | null;
  /** Ground speed, m/s. */
  velocity: number | null;
  /** True track, degrees clockwise from north. */
  track: number | null;
  /** Vertical rate, m/s (positive = climbing). */
  verticalRate: number | null;
  onGround: boolean;
  squawk: string | null;
  /** Unix seconds of the last message received from this aircraft. */
  lastContact: number;
  /** Where the data came from, e.g. "adsb.lol" or "OpenSky Network". */
  dataSource: string;
  /** How the position was obtained, e.g. "ADS-B", "MLAT", "TIS-B". */
  positionSource?: string | null;
  /** Extra Mode S / ADS-B data, only for aircraft that broadcast it (adsb.lol). */
  details?: AircraftDetails;
}

/** Aviation units as broadcast: knots, feet, degrees, °C, hPa. Missing = not broadcast. */
export interface AircraftDetails {
  ias?: number;
  tas?: number;
  mach?: number;
  windDir?: number;
  windSpeed?: number;
  oat?: number;
  tat?: number;
  trueHeading?: number;
  magHeading?: number;
  selectedAltitude?: number;
  qnh?: number;
  /** Emitter category, e.g. "A3" (large aircraft). */
  category?: string;
}

export interface BBox {
  lamin: number;
  lomin: number;
  lamax: number;
  lomax: number;
}

/** Area a point-and-radius source (adsb.lol) actually covered. */
export interface Coverage {
  lat: number;
  lon: number;
  radiusNm: number;
}

/** Which part of the view has live data (sources that answer per circle). */
export interface CoverageInfo {
  circles: Coverage[];
  /** False when the view is too large to cover: only the area nearest the centre has traffic. */
  complete: boolean;
}

export type FeedStatus = 'connecting' | 'live' | 'stale' | 'rate-limited' | 'error';

/** What the side panel shows: an aircraft, an airport, or a briefing for any point on Earth. */
export type Selection =
  | { kind: 'aircraft'; id: string }
  | { kind: 'airport'; airport: import('./data/airports').Airport }
  | { kind: 'point'; lat: number; lon: number; source: 'map' | 'gps' | 'search'; name?: string };
