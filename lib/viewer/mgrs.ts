import { forward, toPoint } from 'mgrs';

/**
 * Decimal degrees → formatted MGRS, e.g. "36T YT 16256 95572".
 * Returns null for missing or out-of-range coordinates.
 */
export const formatMgrs = (lat: number | null | undefined, lon: number | null | undefined, accuracy = 5): string | null => {
  if (lat == null || lon == null || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  try {
    const raw = forward([lon, lat], accuracy);
    const match = raw.match(/^(\d{1,2})([C-X])([A-Z]{2})(\d+)$/);
    if (!match) return raw;
    const zone = match[1]!;
    const band = match[2]!;
    const square = match[3]!;
    const digits = match[4]!;
    const half = Math.ceil(digits.length / 2);
    return `${zone}${band} ${square} ${digits.slice(0, half)} ${digits.slice(half)}`;
  } catch {
    return null;
  }
};

/**
 * Typed text → lat/lon. Takes MGRS with or without spaces ("36TYT1625695572", "36t yt 1625 9557"),
 * or a decimal "lat, lon" pair pasted from a map. Returns null when it is neither.
 */
export const parseCoord = (text: string): { lat: number; lon: number } | null => {
  const s = text.trim();
  const pair = s.match(/^(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)$/);
  if (pair) {
    const lat = Number(pair[1]);
    const lon = Number(pair[2]);
    return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null;
  }
  const compact = s.replace(/\s+/g, '').toUpperCase();
  const mgrs = compact.match(/^(\d{1,2}[C-X][A-Z]{2})(\d*)$/);
  if (!mgrs || mgrs[2]!.length % 2) return null;
  try {
    const [lon, lat] = toPoint(compact);
    return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon } : null;
  } catch {
    return null;
  }
};

type Sample = readonly [at: number, lat: number, lon: number];

/** Where the vehicle was at `at`, interpolated between the two nearest samples; null outside the track or across a gap over `maxGapMs`. */
export const positionAt = (samples: readonly Sample[], at: number, maxGapMs = 30_000): { lat: number; lon: number } | null => {
  if (!samples.length || at < samples[0]![0] || at > samples.at(-1)![0]) return null;
  let lo = 0;
  let hi = samples.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (samples[mid]![0] <= at) lo = mid;
    else hi = mid;
  }
  const a = samples[lo]!;
  const b = samples[hi]!;
  if (b[0] - a[0] > maxGapMs) return null;
  const k = b[0] === a[0] ? 0 : (at - a[0]) / (b[0] - a[0]);
  return { lat: a[1] + (b[1] - a[1]) * k, lon: a[2] + (b[2] - a[2]) * k };
};

/**
 * GPS that stopped but kept reporting: when jammed, ArduPilot holds the last position (EKF constant-position mode),
 * so the track repeats exactly the same lat/lon. Three or more identical samples around `at` mean no real fix there.
 */
export const isFrozen = (samples: readonly Sample[], at: number, windowMs = 5_000): boolean => {
  const near = samples.filter((p) => Math.abs(p[0] - at) <= windowMs);
  return near.length >= 3 && near.every((p) => p[1] === near[0]![1] && p[2] === near[0]![2]);
};
