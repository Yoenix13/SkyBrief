/** One aircraft, normalised from an OpenSky state vector. SI units, as OpenSky sends them. */
export interface Aircraft {
  icao24: string;
  callsign: string | null;
  /** Country of registration (OpenSky only; empty when unknown). */
  originCountry: string;
  /** Registration and ICAO type code (adsb.lol only). */
  registration?: string | null;
  typeCode?: string | null;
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

export type FeedStatus = 'connecting' | 'live' | 'stale' | 'rate-limited' | 'error';
