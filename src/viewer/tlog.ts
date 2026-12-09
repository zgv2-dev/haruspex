// A .tlog in the browser: [u64 big-endian unix µs][MAVLink v1/v2 packet], over and over. Packets are indexed
// per sender and message, and only decoded when the viewer asks for a moment or a field over time.

import defs from './mavlink-defs.json';
import type { Obj } from './nemesis.ts';

type RawField = [name: string, type: string, len: number, units: string, enumName: string];
const DEFS = defs as unknown as { messages: Record<string, [string, number, RawField[], number]>; enums: Record<string, Record<string, string>>; bitmasks: string[] };
const BITMASKS = new Set(DEFS.bitmasks);

const SIZE: Record<string, number> = { int8_t: 1, uint8_t: 1, char: 1, int16_t: 2, uint16_t: 2, int32_t: 4, uint32_t: 4, float: 4, int64_t: 8, uint64_t: 8, double: 8 };

/** Units the way a crew reads them: metres, volts, amps, degrees. Positions (degE7) only ever reach the screen as MGRS. */
const SCALE: Record<string, [number, string]> = {
  degE7: [1e-7, 'deg'], degE5: [1e-5, 'deg'], mm: [1e-3, 'm'], cm: [1e-2, 'm'], 'mm/s': [1e-3, 'm/s'], 'cm/s': [1e-2, 'm/s'],
  cdeg: [1e-2, 'deg'], cdegC: [1e-2, '°C'], rad: [180 / Math.PI, 'deg'], 'rad/s': [180 / Math.PI, 'deg/s'], mV: [1e-3, 'V'], cA: [1e-2, 'A'],
  'd%': [0.1, '%'], 'c%': [0.01, '%'], cs: [10, 'ms'], ds: [100, 'ms'],
};

export type Field = { name: string; type: string; len: number; off: number; size: number; scale: number; unit: string; enumName: string };
export type Def = { id: number; name: string; crc: number; fields: Field[]; fullLen: number };

const defsById = new Map<number, Def>();
for (const [id, [name, crc, raw]] of Object.entries(DEFS.messages)) {
  let off = 0;
  const fields = raw.map(([fname, type, len, units, enumName]): Field => {
    const size = SIZE[type]!;
    const [scale, unit] = SCALE[units] ?? [1, units];
    // a coordinate pair called x/y in degE7 (MISSION_ITEM_INT and friends) folds to MGRS like lat/lon does
    const name = units === 'degE7' && fname === 'x' ? 'lat' : units === 'degE7' && fname === 'y' ? 'lon' : fname;
    const f = { name, type, len, off, size, scale, unit, enumName };
    off += size * (len || 1);
    return f;
  });
  defsById.set(Number(id), { id: Number(id), name, crc, fields, fullLen: off });
}

/** an enum value's name; for bit flags, the names of the bits that are set */
export const enumLabel = (enumName: string, v: number) => {
  const names = DEFS.enums[enumName];
  if (!names) return undefined;
  if (!BITMASKS.has(enumName)) return names[String(v)];
  if (!Number.isInteger(v) || v < 0) return undefined;
  const set = Object.entries(names).filter(([bit]) => Number(bit) > 0 && Math.floor(v / Number(bit)) % 2 === 1).map(([, n]) => n);
  return set.length ? set.join(' ') : v === 0 ? 'none' : undefined;
};

const COPTER: Record<number, string> = {
  0: 'STABILIZE', 1: 'ACRO', 2: 'ALT_HOLD', 3: 'AUTO', 4: 'GUIDED', 5: 'LOITER', 6: 'RTL', 7: 'CIRCLE', 9: 'LAND', 11: 'DRIFT', 13: 'SPORT',
  14: 'FLIP', 15: 'AUTOTUNE', 16: 'POSHOLD', 17: 'BRAKE', 18: 'THROW', 19: 'AVOID_ADSB', 20: 'GUIDED_NOGPS', 21: 'SMART_RTL', 22: 'FLOWHOLD',
  23: 'FOLLOW', 24: 'ZIGZAG', 25: 'SYSTEMID', 26: 'AUTOROTATE', 27: 'AUTO_RTL', 28: 'TURTLE',
};
const PLANE: Record<number, string> = {
  0: 'MANUAL', 1: 'CIRCLE', 2: 'STABILIZE', 3: 'TRAINING', 4: 'ACRO', 5: 'FBWA', 6: 'FBWB', 7: 'CRUISE', 8: 'AUTOTUNE', 10: 'AUTO', 11: 'RTL',
  12: 'LOITER', 13: 'TAKEOFF', 14: 'AVOID_ADSB', 15: 'GUIDED', 17: 'QSTABILIZE', 18: 'QHOVER', 19: 'QLOITER', 20: 'QLAND', 21: 'QRTL',
  22: 'QAUTOTUNE', 23: 'QACRO', 24: 'THERMAL', 25: 'LOITER_ALT_QLAND',
};
export const modeName = (mavType: number, custom: number) => ((mavType === 1 || (mavType >= 19 && mavType <= 22) ? PLANE : COPTER)[custom] ?? `MODE ${custom}`);

// ---------------------------------------------------------------- reading

const crcAcc = (crc: number, b: number) => {
  let tmp = b ^ (crc & 0xff);
  tmp = (tmp ^ (tmp << 4)) & 0xff;
  return ((crc >> 8) ^ (tmp << 8) ^ (tmp << 3) ^ (tmp >> 4)) & 0xffff;
};

/** Every packet one sender sent of one message: when, and where its payload sits in the file. */
export type Stream = { key: string; label: string; sysid: number; compid: number; msgid: number; def?: Def; t: number[]; at: number[]; len: number[] };

const MIN_US = 946684800n * 1_000_000n;
const MAX_US = 4102444800n * 1_000_000n;
const GCS_TYPE = 6;
const AUTOPILOT_INVALID = 8;

export class Tlog {
  streams = new Map<string, Stream>();
  byLabel = new Map<string, Stream>();
  start = Infinity;
  end = -Infinity;
  /** the vehicle's system id: the sender of autopilot heartbeats with the most packets */
  vehicle = 1;
  mavType = 2;
  private scratch = new DataView(new ArrayBuffer(512));

  /** the bytes read so far; packets point into it */
  buf = new Uint8Array(0);
  private size = 0;
  private scanned = 0;

  /** a whole file at once */
  constructor(bytes?: Uint8Array) {
    if (bytes) this.feed(bytes, true);
  }

  /** more of the file as it arrives (sizeHint: the whole file's size, so the buffer grows once) */
  feed(chunk: Uint8Array, done = false, sizeHint = 0) {
    if (this.size + chunk.length > this.buf.length) {
      const next = new Uint8Array(Math.max(sizeHint, this.size + chunk.length, this.buf.length * 2));
      next.set(this.buf.subarray(0, this.size));
      this.buf = next;
    }
    this.buf.set(chunk, this.size);
    this.size += chunk.length;
    this.scan(done);
    // a resync can land on bytes that only look like a packet; with no definition to check their CRC, a message
    // id seen just a few times is that noise, not something the vehicle sent. Only decided once the file is all in.
    if (done) for (const [k, s] of this.streams) if (!s.def && s.t.length < 10) this.streams.delete(k);
    this.pickVehicle();
    this.label();
  }

  private scan(done: boolean) {
    const buf = this.buf, size = this.size;
    const dv = new DataView(buf.buffer, 0, size);
    let i = this.scanned;
    // a packet is at most 8 + 280 bytes; near the end of what's arrived, wait for more unless the file is done
    const stop = done ? size - 16 : size - 300;
    while (i + 16 <= size && i <= stop) {
      const us = dv.getBigUint64(i, false);
      const at = i + 8;
      const magic = buf[at];
      if (us < MIN_US || us > MAX_US || (magic !== 0xfd && magic !== 0xfe)) {
        i++;
        continue;
      }
      const end = this.packet(buf, at, Number(us / 1000n), size);
      if (end === null && !done && at + 280 > size) break;
      i = end ?? i + 1;
    }
    this.scanned = i;
  }

  private packet(buf: Uint8Array, at: number, time: number, size: number): number | null {
    const v2 = buf[at] === 0xfd;
    const head = v2 ? 10 : 6;
    if (at + head > size) return null;
    const len = buf[at + 1]!;
    const sig = v2 && buf[at + 2]! & 0x01 ? 13 : 0;
    const end = at + head + len + 2 + sig;
    if (end > size) return null;
    const sysid = buf[at + (v2 ? 5 : 3)]!;
    const compid = buf[at + (v2 ? 6 : 4)]!;
    const msgid = v2 ? buf[at + 7]! | (buf[at + 8]! << 8) | (buf[at + 9]! << 16) : buf[at + 5]!;
    const def = defsById.get(msgid);
    if (def) {
      let crc = 0xffff;
      for (let j = at + 1; j < at + head + len; j++) crc = crcAcc(crc, buf[j]!);
      crc = crcAcc(crc, def.crc);
      if (crc !== (buf[at + head + len]! | (buf[at + head + len + 1]! << 8))) return null;
    }
    const key = `${sysid}:${compid}:${msgid}`;
    let s = this.streams.get(key);
    if (!s) this.streams.set(key, (s = { key, label: '', sysid, compid, msgid, def, t: [], at: [], len: [] }));
    s.t.push(time);
    s.at.push(at + head);
    s.len.push(len);
    if (time < this.start) this.start = time;
    if (time > this.end) this.end = time;
    return end;
  }

  private pickVehicle() {
    let best = -1;
    this.byLabel.clear();
    for (const s of this.streams.values()) {
      if (s.msgid !== 0 || s.t.length <= best) continue;
      const hb = this.decode(s, 0);
      if (hb.autopilot === AUTOPILOT_INVALID || hb.type === GCS_TYPE) continue;
      best = s.t.length;
      this.vehicle = s.sysid;
      this.mavType = hb.type as number;
    }
  }

  /** names in the tree: the message name, with the sender added where it's not the vehicle's autopilot */
  private label() {
    for (const s of this.streams.values()) {
      const name = s.def?.name ?? `MSG ${s.msgid}`;
      s.label = s.sysid === this.vehicle && s.compid === 1 ? name : s.sysid === this.vehicle ? `${name} c${s.compid}` : `${name} ${s.sysid}:${s.compid}`;
      this.byLabel.set(s.label, s);
    }
  }

  stream(sysid: number, compid: number, name: string) {
    for (const s of this.streams.values()) if (s.sysid === sysid && s.compid === compid && s.def?.name === name) return s;
    return undefined;
  }

  /** index of the stream's last packet at or before t, -1 when none */
  at(s: Stream, t: number) {
    let lo = 0, hi = s.t.length - 1, found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (s.t[mid]! <= t) (found = mid), (lo = mid + 1);
      else hi = mid - 1;
    }
    return found;
  }

  /** the payload zero-padded to the full length, as MAVLink 2 trims trailing zeros */
  private payload(s: Stream, i: number) {
    const full = s.def?.fullLen ?? s.len[i]!;
    const view = full <= this.scratch.byteLength ? this.scratch : new DataView(new ArrayBuffer(full));
    const bytes = new Uint8Array(view.buffer, 0, full);
    bytes.fill(0);
    bytes.set(this.buf.subarray(s.at[i]!, s.at[i]! + Math.min(s.len[i]!, full)));
    return view;
  }

  private read(v: DataView, f: Field, j: number): number | null {
    const o = f.off + j * f.size;
    let x: number;
    switch (f.type) {
      case 'int8_t': x = v.getInt8(o); break;
      case 'uint8_t': case 'char': x = v.getUint8(o); break;
      case 'int16_t': x = v.getInt16(o, true); break;
      case 'uint16_t': x = v.getUint16(o, true); if (x === 0xffff) return null; break;
      case 'int32_t': x = v.getInt32(o, true); break;
      case 'uint32_t': x = v.getUint32(o, true); if (x === 0xffffffff) return null; break;
      case 'float': x = v.getFloat32(o, true); break;
      case 'double': x = v.getFloat64(o, true); break;
      case 'int64_t': x = Number(v.getBigInt64(o, true)); break;
      default: x = Number(v.getBigUint64(o, true));
    }
    // -1 is "not measured" for currents, charge and energy; INT16_MAX for temperatures
    if (x === -1 && ['A', '%', 'hJ', 'mAh'].includes(f.unit) && f.type.startsWith('int')) return null;
    if (x === 0x7fff && f.type === 'int16_t' && f.unit === '°C') return null;
    if (!Number.isFinite(x)) return null;
    return f.scale === 1 ? x : x * f.scale;
  }

  private text(v: DataView, f: Field) {
    let out = '';
    for (let j = 0; j < f.len; j++) {
      const c = v.getUint8(f.off + j);
      if (!c) break;
      out += String.fromCharCode(c);
    }
    return out;
  }

  /** one packet as an object; arrays become 1, 2, 3… so motors and cells read by number */
  decode(s: Stream, i: number): Obj {
    const out: Obj = {};
    if (!s.def) {
      out.length = s.len[i];
      return out;
    }
    const v = this.payload(s, i);
    for (const f of s.def.fields) {
      if (f.type === 'char') out[f.name] = f.len ? this.text(v, f) : String.fromCharCode(v.getUint8(f.off));
      else if (f.len) {
        const arr: Obj = {};
        for (let j = 0; j < f.len; j++) arr[String(j + 1)] = this.read(v, f, j);
        out[f.name] = arr;
      } else out[f.name] = this.read(v, f, 0);
    }
    return out;
  }

  /** one field (or one array slot, or the lowest of an array) over the whole file */
  series(s: Stream, field: string, slot?: string): [number, number | null][] {
    const f = s.def?.fields.find((x) => x.name === field);
    if (!f || f.type === 'char') return [];
    const out: [number, number | null][] = [];
    for (let i = 0; i < s.t.length; i++) {
      const v = this.payload(s, i);
      let x: number | null;
      if (!f.len) x = this.read(v, f, 0);
      else if (slot === 'min') {
        x = null;
        for (let j = 0; j < f.len; j++) {
          const y = this.read(v, f, j);
          if (y != null && (x == null || y < x)) x = y;
        }
      } else x = this.read(v, f, Number(slot ?? 1) - 1);
      out.push([s.t[i]!, x]);
    }
    return out;
  }

  field(s: Stream, name: string) {
    return s.def?.fields.find((f) => f.name === name);
  }
}

// ---------------------------------------------------------------- what the viewer shows

/** The tabs: what a crew looks for after a bad flight, each message in the group they'd look for it in. */
export const GROUPS: { id: string; names: string[] }[] = [
  { id: 'position', names: ['GLOBAL_POSITION_INT', 'GPS_RAW_INT', 'GPS2_RAW', 'GPS_STATUS', 'GPS_RTK', 'GPS2_RTK', 'LOCAL_POSITION_NED', 'HOME_POSITION', 'GPS_GLOBAL_ORIGIN', 'VFR_HUD', 'TERRAIN_REPORT', 'NAV_CONTROLLER_OUTPUT', 'WIND', 'RANGEFINDER', 'DISTANCE_SENSOR', 'POSITION_TARGET_GLOBAL_INT', 'ALTITUDE'] },
  { id: 'attitude', names: ['ATTITUDE', 'ATTITUDE_QUATERNION', 'AHRS', 'AHRS2', 'AHRS3', 'ATTITUDE_TARGET'] },
  { id: 'power', names: ['SYS_STATUS', 'BATTERY_STATUS', 'BATTERY2', 'POWER_STATUS', 'HWSTATUS', 'SMART_BATTERY_INFO'] },
  { id: 'motors', names: ['SERVO_OUTPUT_RAW', 'ESC_TELEMETRY_1_TO_4', 'ESC_TELEMETRY_5_TO_8', 'ESC_TELEMETRY_9_TO_12', 'ESC_STATUS', 'ESC_INFO', 'GENERATOR_STATUS', 'EFI_STATUS'] },
  { id: 'rc', names: ['RC_CHANNELS', 'RC_CHANNELS_RAW', 'RC_CHANNELS_SCALED', 'RADIO_STATUS', 'RADIO', 'RC_CHANNELS_OVERRIDE'] },
  { id: 'ekf', names: ['EKF_STATUS_REPORT', 'VIBRATION', 'ESTIMATOR_STATUS', 'MAG_CAL_REPORT', 'MAG_CAL_PROGRESS'] },
  { id: 'sensors', names: ['RAW_IMU', 'SCALED_IMU', 'SCALED_IMU2', 'SCALED_IMU3', 'SCALED_PRESSURE', 'SCALED_PRESSURE2', 'SCALED_PRESSURE3', 'SENSOR_OFFSETS', 'HIGHRES_IMU'] },
  { id: 'mission', names: ['MISSION_CURRENT', 'MISSION_ITEM_REACHED', 'MISSION_ITEM', 'MISSION_ITEM_INT', 'MISSION_COUNT', 'MISSION_ACK', 'MISSION_REQUEST', 'MISSION_REQUEST_INT', 'FENCE_STATUS', 'RALLY_POINT'] },
  { id: 'gimbal', names: ['MOUNT_STATUS', 'MOUNT_ORIENTATION', 'GIMBAL_DEVICE_ATTITUDE_STATUS', 'GIMBAL_MANAGER_STATUS', 'GIMBAL_DEVICE_INFORMATION', 'CAMERA_FEEDBACK', 'CAMERA_INFORMATION'] },
  { id: 'system', names: ['HEARTBEAT', 'EXTENDED_SYS_STATE', 'STATUSTEXT', 'COMMAND_ACK', 'MEMINFO', 'SYSTEM_TIME', 'AUTOPILOT_VERSION', 'TIMESYNC', 'MCU_STATUS'] },
];
/** the vehicle's other messages, then what other senders (the GCS) sent */
// in the order a fault gets chased: where it was, what the EKF thought, the pack, the motors, the stick, what it said
export const TABS = ['position', 'ekf', 'power', 'motors', 'rc', 'attitude', 'messages', 'params', 'mission', 'gimbal', 'system', 'sensors', 'other', 'gcs'] as const;
const groupOf = new Map(GROUPS.flatMap((g) => g.names.map((n) => [n, g.id] as const)));

export const tabOf = (log: Tlog, s: Stream) => {
  if (s.sysid !== log.vehicle) return 'gcs';
  if (s.def?.name === 'PARAM_VALUE') return 'params';
  return groupOf.get(s.def?.name ?? '') ?? 'other';
};

/** Every parameter the vehicle reported, in time order; the value at a moment is the newest report before it. */
export const paramReports = (log: Tlog) => {
  const out: { t: number; id: string; value: number }[] = [];
  const s = log.stream(log.vehicle, 1, 'PARAM_VALUE');
  if (!s) return out;
  for (let i = 0; i < s.t.length; i++) {
    const v = log.decode(s, i);
    out.push({ t: s.t[i]!, id: String(v.param_id), value: v.param_value as number });
  }
  return out;
};

export type TlogMessage = { t: number; severity: number; text: string };
export const statusTexts = (log: Tlog): TlogMessage[] => {
  const s = log.stream(log.vehicle, 1, 'STATUSTEXT');
  if (!s) return [];
  return s.t.map((t, i) => {
    const v = log.decode(s, i);
    return { t, severity: v.severity as number, text: String(v.text) };
  });
};

/** The FC's own position about once a second, and whether the GPS had a 3D fix at that moment. */
export const fcTrack = (log: Tlog) => {
  const out: { at: number; lat: number; lon: number; alt: number; dim: boolean }[] = [];
  const pos = log.stream(log.vehicle, 1, 'GLOBAL_POSITION_INT');
  if (!pos) return out;
  const gps = log.stream(log.vehicle, 1, 'GPS_RAW_INT');
  const fix = gps ? log.series(gps, 'fix_type') : [];
  // before the GPS first had a 3D fix (or the EKF got an origin some other way) the FC reports wherever its
  // memory says, often another continent; the track starts there
  const origin = log.stream(log.vehicle, 1, 'GPS_GLOBAL_ORIGIN')?.t[0] ?? Infinity;
  const firstFix = fix.find(([, f]) => (f ?? 0) >= 3)?.[0] ?? Infinity;
  const from = Math.min(origin, firstFix);
  let fi = -1;
  for (let i = 0; i < pos.t.length; i++) {
    const t = pos.t[i]!;
    if (t < from) continue;
    const prev = out.at(-1);
    if (prev && t - prev.at < 1000) continue;
    const v = log.decode(pos, i);
    const lat = v.lat as number, lon = v.lon as number;
    if (!lat && !lon) continue;
    while (fi + 1 < fix.length && fix[fi + 1]![0] <= t) fi++;
    out.push({ at: t, lat, lon, alt: (v.relative_alt as number) ?? 0, dim: !gps || fi < 0 || (fix[fi]![1] ?? 0) < 3 });
  }
  return out;
};
