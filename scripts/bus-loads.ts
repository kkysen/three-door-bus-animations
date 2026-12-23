// How full New York's standard and articulated buses run, from the feed `record-bus-feed.ts` saved,
// and so standard buses' share of the savings, in place of the assumption in `src/savings.ts`
// that both sizes run equally full:
//
//     bun scripts/bus-loads.ts <folder> [first day] [last day]
//
// Days are UTC, as the folder's are, such as `2027-01-04`, and both are counted.

import { join } from "node:path";

export type Size = "standard" | "articulated" | "express";

/**
 * The fleet numbers of the articulated buses and of the express coaches, which the savings leave out; every other is standard.
 * From https://en.wikipedia.org/wiki/MTA_Regional_Bus_Operations_bus_fleet, read on December 23, 2026.
 */
const ARTICULATED: [number, number][] = [
  [1000, 1109],
  [1202, 1289],
  [4710, 4799],
  [4950, 4964],
  [5252, 5620],
  [5770, 6956],
];
const EXPRESS: [number, number][] = [
  [1300, 2020],
  [2195, 2789],
  [3000, 3474],
];

export function sizeOf(bus: number): Size {
  const among = (ranges: [number, number][]): boolean =>
    ranges.some(([from, to]) => bus >= from && bus <= to);
  if (among(ARTICULATED)) return "articulated";
  return among(EXPRESS) ? "express" : "standard";
}

/** A protobuf message's fields by number: its integers, and its strings and messages as bytes. */
type Fields = Map<number, (number | Uint8Array)[]>;

/** Reads one protobuf message, whatever it means; throws if it is cut short. */
function fieldsOf(bytes: Uint8Array): Fields {
  const fields: Fields = new Map();
  let at = 0;
  const varint = (): number => {
    let value = 0;
    for (let place = 1; ; place *= 128) {
      const byte = bytes[at++];
      if (byte === undefined) throw new Error("the message is cut short");
      value += (byte & 127) * place;
      if (byte < 128) return value;
    }
  };
  const skip = (length: number): Uint8Array => {
    if (at + length > bytes.length) throw new Error("the message is cut short");
    at += length;
    return bytes.subarray(at - length, at);
  };
  while (at < bytes.length) {
    const tag = varint();
    const type = tag % 8;
    const number = Math.floor(tag / 8);
    let value: number | Uint8Array;
    if (type === 0) value = varint();
    else if (type === 1) value = skip(8);
    else if (type === 2) value = skip(varint());
    else if (type === 5) value = skip(4);
    else throw new Error(`unknown protobuf wire type ${type}`);
    const same = fields.get(number);
    if (same === undefined) fields.set(number, [value]);
    else same.push(value);
  }
  return fields;
}

const message = (fields: Fields, number: number): Fields | undefined => {
  const value = fields.get(number)?.[0];
  return value instanceof Uint8Array ? fieldsOf(value) : undefined;
};

export interface Sighting {
  bus: number;
  /** Riders aboard; undefined where the bus doesn't say. */
  riders: number | undefined;
}

/** Every bus in one minute's feed: GTFS Realtime's vehicle positions, with the MTA's own field 1006 for the riders. */
export function sightings(feed: Uint8Array): Sighting[] {
  return (fieldsOf(feed).get(2) ?? []).flatMap((entity) => {
    if (!(entity instanceof Uint8Array)) return [];
    const vehicle = message(fieldsOf(entity), 4);
    const id = vehicle && message(vehicle, 8)?.get(1)?.[0];
    if (vehicle === undefined || !(id instanceof Uint8Array)) return [];
    // Such as `MTA NYCT_7113`.
    const bus = /_(\d+)$/.exec(new TextDecoder().decode(id))?.[1];
    if (bus === undefined) return [];
    const load = message(vehicle, 1006);
    const riders = load?.get(1)?.[0] ?? 0;
    return [
      {
        bus: Number(bus),
        riders:
          load === undefined || typeof riders !== "number" ? undefined : riders,
      },
    ];
  });
}

export interface Load {
  buses: Set<number>;
  /** Minutes buses were in the feed, and the minutes they gave a count. */
  minutes: number;
  counted: number;
  /** Riders, summed over the counted minutes. */
  riders: number;
}

export const meanOf = (l: Load): number => l.riders / l.counted;

export interface Loads {
  /** Minutes of the feed read. */
  files: number;
  /** Files that couldn't be read. */
  broken: string[];
  sizes: Record<Size, Load>;
}

/** Adds up every minute saved under `folder` from `first` to `last`, each minute once, however many computers saved it. */
export async function loads(
  folder: string,
  first = "0000-00-00",
  last = "9999-99-99",
): Promise<Loads> {
  const load = (): Load => ({
    buses: new Set(),
    minutes: 0,
    counted: 0,
    riders: 0,
  });
  const out: Loads = {
    files: 0,
    broken: [],
    sizes: { standard: load(), articulated: load(), express: load() },
  };
  const names = await Array.fromAsync(new Bun.Glob("*/*.pb.gz").scan(folder));
  const seen = new Set<string>();
  for (const name of names.sort()) {
    const day = name.slice(0, 10);
    // `2027-01-04/1430`, without the seconds.
    const minute = name.slice(0, 15);
    if (day < first || day > last || seen.has(minute)) continue;
    let all: Sighting[];
    try {
      const saved = await Bun.file(join(folder, name)).bytes();
      all = sightings(Bun.gunzipSync(saved));
    } catch {
      out.broken.push(name);
      continue;
    }
    seen.add(minute);
    out.files++;
    for (const { bus, riders } of all) {
      const size = out.sizes[sizeOf(bus)];
      size.buses.add(bus);
      size.minutes++;
      if (riders === undefined) continue;
      size.counted++;
      size.riders += riders;
    }
  }
  return out;
}

/**
 * Standard buses' share of the savings: what a bus saves grows with the riders boarding it
 * and again with those aboard to save the time, so with the square of its load, for as long as it runs.
 */
export function standardShare({ sizes }: Loads): number {
  const weigh = (l: Load): number => l.minutes * meanOf(l) ** 2;
  const standard = weigh(sizes.standard);
  return standard / (standard + weigh(sizes.articulated));
}

if (import.meta.main) {
  const [folder, first, last] = process.argv.slice(2);
  if (folder === undefined) {
    console.error(
      "usage: bun scripts/bus-loads.ts <folder> [first day] [last day]",
    );
    process.exit(2);
  }
  const all = await loads(folder, first, last);
  console.log(`${all.files} minutes read`);
  if (all.broken.length > 0)
    console.log(`${all.broken.length} files unreadable: ${all.broken}`);
  for (const [size, l] of Object.entries(all.sizes))
    console.log(
      `${size}: ${l.buses.size} buses, ${Math.round(l.minutes / 60)} bus hours, ` +
        `${meanOf(l).toFixed(1)} riders aboard on average, ` +
        `counted ${Math.round((l.counted / l.minutes) * 100)}% of the time`,
    );
  console.log(
    `standard buses' share of the savings: ${(standardShare(all) * 100).toFixed(1)}%`,
  );
}
