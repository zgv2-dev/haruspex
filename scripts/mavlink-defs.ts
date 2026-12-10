// Builds web/src/mavlink-defs.json from ArduPilot's MAVLink dialect (ardupilotmega.xml and what it includes):
// every message's fields in wire order with CRC_EXTRA, units and enum names, so the tlog viewer can read any
// message a vehicle or GCS sent. Run: bun scripts/mavlink-defs.ts

const BASE = 'https://raw.githubusercontent.com/ArduPilot/mavlink/master/message_definitions/v1.0/';
const OUT = new URL('../lib/viewer/mavlink-defs.json', import.meta.url);

const SIZE: Record<string, number> = {
  int8_t: 1, uint8_t: 1, char: 1, uint8_t_mavlink_version: 1,
  int16_t: 2, uint16_t: 2,
  int32_t: 4, uint32_t: 4, float: 4,
  int64_t: 8, uint64_t: 8, double: 8,
};

const attrs = (s: string) => Object.fromEntries([...s.matchAll(/(\w+)="([^"]*)"/g)].map((m) => [m[1]!, m[2]!]));

const files = new Map<string, string>();
const load = async (name: string) => {
  if (files.has(name)) return;
  const res = await fetch(BASE + name);
  if (!res.ok) throw new Error(`${name}: ${res.status}`);
  const xml = (await res.text()).replace(/<!--[\s\S]*?-->/g, '');
  files.set(name, xml);
  for (const m of xml.matchAll(/<include>\s*([\w.]+)\s*<\/include>/g)) await load(m[1]!);
};
await load('ardupilotmega.xml');

const crcAcc = (crc: number, b: number) => {
  let tmp = b ^ (crc & 0xff);
  tmp = (tmp ^ (tmp << 4)) & 0xff;
  return ((crc >> 8) ^ (tmp << 8) ^ (tmp << 3) ^ (tmp >> 4)) & 0xffff;
};
const crcStr = (crc: number, s: string) => [...s].reduce((c, ch) => crcAcc(c, ch.charCodeAt(0)), crc);

type Field = [name: string, type: string, len: number, units: string, enumName: string];
const messages: Record<number, [name: string, crcExtra: number, fields: Field[], extFrom: number]> = {};
const enumsUsed = new Set<string>();
const enums: Record<string, Record<number, string>> = {};
/** enums whose values are bit flags: a field holds several at once */
const bitmasks: string[] = [];

for (const xml of files.values()) {
  for (const m of xml.matchAll(/<message\s+([^>]*)>([\s\S]*?)<\/message>/g)) {
    const { id, name } = attrs(m[1]!);
    const [base, ext = ''] = m[2]!.split(/<extensions\s*\/>/);
    const parse = (part: string) =>
      [...part.matchAll(/<field\s+([^>]*)>/g)].map((f): Field => {
        const a = attrs(f[1]!);
        const arr = a.type!.match(/^(\w+)\[(\d+)\]$/);
        const type = arr ? arr[1]! : a.type!;
        if (a.enum && !a.display) enumsUsed.add(a.enum);
        return [a.name!, type === 'uint8_t_mavlink_version' ? 'uint8_t' : type, arr ? Number(arr[2]) : 0, a.units ?? '', a.enum && !a.display ? a.enum : ''];
      });
    // wire order: base fields by type size, largest first (stable), extensions after in their XML order
    const fields = parse(base!).map((f, i) => ({ f, i })).sort((a, b) => SIZE[b.f[1]]! - SIZE[a.f[1]]! || a.i - b.i).map((x) => x.f);
    let crc = crcStr(0xffff, `${name} `);
    for (const [fname, type, len] of fields) {
      crc = crcStr(crc, `${type} ${fname} `);
      if (len) crc = crcAcc(crc, len);
    }
    const extFields = parse(ext);
    messages[Number(id)] = [name!, (crc & 0xff) ^ (crc >> 8), [...fields, ...extFields], fields.length];
  }
}

const value = (v: string) => (v.includes('**') ? 2 ** Number(v.split('**')[1]) : Number(v));
for (const xml of files.values()) {
  for (const m of xml.matchAll(/<enum\s+([^>]*)>([\s\S]*?)<\/enum>/g)) {
    const a = attrs(m[1]!);
    if (!enumsUsed.has(a.name!)) continue;
    if (a.bitmask === 'true' && !bitmasks.includes(a.name!)) bitmasks.push(a.name!);
    const out = (enums[a.name!] ??= {});
    for (const e of m[2]!.matchAll(/<entry\s+([^>]*?)\/?>/g)) {
      const ea = attrs(e[1]!);
      if (ea.value === undefined || !ea.name) continue;
      out[value(ea.value)] = ea.name.startsWith(`${a.name}_`) ? ea.name.slice(a.name!.length + 1) : ea.name;
    }
  }
}
// what every entry of an enum starts with says nothing (EKF_ATTITUDE, EKF_VELOCITY_HORIZ…): cut it
for (const names of Object.values(enums)) {
  const all = Object.values(names);
  if (all.length < 2) continue;
  let cut = all[0]!.slice(0, all[0]!.lastIndexOf('_') + 1);
  while (cut && !all.every((n) => n.startsWith(cut) && n.length > cut.length)) cut = cut.slice(0, cut.slice(0, -1).lastIndexOf('_') + 1);
  if (cut) for (const k of Object.keys(names)) names[Number(k)] = names[Number(k)]!.slice(cut.length);
}
// a field naming an enum no file defines keeps a plain number
for (const msg of Object.values(messages)) for (const f of msg[2]) if (f[4] && !enums[f[4]]) f[4] = '';

await Bun.write(OUT, JSON.stringify({ messages, enums, bitmasks }));
console.log(`${Object.keys(messages).length} messages, ${Object.keys(enums).length} enums → ${OUT.pathname}`);
