// What replacing New York's standard or articulated buses with another of the page's buses would save riders in a year:
// seconds saved per rider, times boardings per bus hour, as a share of every hour on the bus,
// times the hours riders spend on buses of that size, times what an hour is worth.
// The default choices are ours; the others are those of ETA's report "Three Doors Open" (December 17, 2026).

import {
  ALIGHT,
  ALIGHT_FRONT,
  BUSES,
  BUSIEST_DOORS,
  BUSIEST_PERCENT,
  type BusKey,
  boardTime,
  type Door,
  type Fare,
  FRONT_ALIGHT_PERCENT,
  type Scenario,
  TWO_WAY,
  type Version,
  VERSIONS,
} from "./sim.ts";

/** One agency's buses of one kind in a year, as the National Transit Database counts them. */
interface Service {
  /** Unlinked passenger trips. */
  boardings: number;
  passengerMiles: number;
  /** Vehicle revenue miles. */
  busMiles: number;
  /** Vehicle revenue hours. */
  busHours: number;
}

export type Year = 2019 | 2020 | 2021 | 2022 | 2023 | 2024 | 2025;
export const YEARS: Year[] = [2019, 2020, 2021, 2022, 2023, 2024, 2025];

const service = (
  boardings: number,
  passengerMiles: number,
  busMiles: number,
  busHours: number,
): Service => ({ boardings, passengerMiles, busMiles, busHours });

/**
 * Each year's New York City Transit local buses, its Select Bus Service, and MTA Bus's local buses, in that order:
 * NTD agencies 20008 and 20188, modes MB and RB, leaving out express buses (CB).
 * From https://data.transportation.gov/resource/npsm-38gk.json, read on December 23, 2026.
 */
const NTD: Record<Year, Service[]> = {
  2019: [
    service(691_616_614, 1_478_429_570, 86_233_591, 12_215_926),
    service(30_695_695, 57_076_245, 3_382_426, 517_519),
    service(135_080_070, 377_941_829, 26_440_538, 3_302_624),
  ],
  2020: [
    service(403_160_315, 888_168_117, 80_118_986, 11_429_343),
    service(17_648_255, 31_702_817, 3_151_031, 495_948),
    service(72_562_171, 202_709_642, 25_869_531, 3_265_126),
  ],
  2021: [
    service(393_017_794, 925_195_468, 80_849_156, 11_617_289),
    service(15_797_525, 31_595_037, 2_912_306, 445_287),
    service(82_347_804, 230_457_736, 26_106_130, 3_320_622),
  ],
  2022: [
    service(458_602_306, 1_088_139_630, 82_638_609, 11_822_039),
    service(16_646_754, 31_036_519, 3_008_832, 455_509),
    service(100_411_771, 289_073_775, 25_876_153, 3_322_535),
  ],
  2023: [
    service(570_625_248, 1_373_347_948, 83_176_381, 11_879_789),
    service(31_784_162, 55_443_548, 2_979_357, 450_008),
    service(119_571_794, 347_970_662, 25_751_161, 3_318_580),
  ],
  2024: [
    service(647_859_171, 1_196_432_322, 83_110_644, 11_831_472),
    service(35_007_720, 64_823_924, 3_015_946, 454_726),
    service(126_616_665, 363_784_137, 26_142_159, 3_372_210),
  ],
  2025: [
    service(651_521_206, 1_216_206_000, 84_348_953, 12_018_581),
    service(35_310_196, 66_797_655, 3_055_521, 460_330),
    service(134_291_965, 389_851_301, 27_516_221, 3_574_925),
  ],
};

const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);

/** Riders boarding in each hour a bus is in service. */
export const boardingsPerBusHour = (year: Year): number =>
  sum(NTD[year].map((s) => s.boardings)) /
  sum(NTD[year].map((s) => s.busHours));

/** Hours all riders spend on the bus in a year: the average load, passenger miles over bus miles, times the bus hours. */
export const riderHours = (year: Year): number =>
  sum(NTD[year].map((s) => (s.passengerMiles / s.busMiles) * s.busHours));

/**
 * The report's share of the savings that comes from standard buses, their share of New York City Transit's fleet:
 * all but the 1,042 articulated of its 4,054 buses.
 * From https://sites.google.com/view/newyorkcitytransitfanpage/new-york-city-bus/all-active-bus-fleet/mta-new-york-city-bus-fleet.
 */
export const FLEET_SHARE = 1 - 1042 / 4054;

/**
 * Yearly miles of New York City Transit's and MTA Bus's active buses, and the riders each holds, seated and standing,
 * averaged over those miles: the 2025 federal inventory, https://data.transportation.gov/resource/ifzt-j53d.json,
 * its vehicle types `Bus` (all 40 ft) and `Articulated Bus` (all 60 ft).
 */
const STANDARD = { miles: 97_515_026, riders: 70.5 };
const ARTICULATED = { miles: 28_263_197, riders: 113.9 };

/**
 * Our share of the savings that comes from standard buses, 60%, if both sizes run equally full and equally fast.
 * What a bus saves grows with the riders boarding it and again with the riders aboard to save the time,
 * so with the square of how many it carries, next to the average bus's.
 */
export const STANDARD_SHARE = ((): number => {
  const run = STANDARD.miles / (STANDARD.miles + ARTICULATED.miles);
  const average = run * STANDARD.riders + (1 - run) * ARTICULATED.riders;
  return run * (STANDARD.riders / average) ** 2;
})();

export const isArticulated = (bus: BusKey): boolean =>
  BUSES[bus].joint !== undefined;

/** The share of all buses' savings that `choices` gives buses of `bus`'s size: standard, or articulated, the rest. */
export function sizeShare(bus: BusKey, choices: Choices): number {
  const standard = choices.byFleet ? FLEET_SHARE : STANDARD_SHARE;
  return isArticulated(bus) ? 1 - standard : standard;
}

/** Where riders use the doors of a bus, for the rate at which they do. */
interface Doorway {
  doors: Pick<Door, "channels" | "front">[];
  busiest: (typeof BUSIEST_DOORS)[BusKey];
}

const doorwayOf = (bus: BusKey): Doorway => ({
  doors: BUSES[bus].doors,
  busiest: BUSIEST_DOORS[bus],
});

/**
 * New York's other articulated bus, the Nova LFS Artic, which the page doesn't show: a wide front door and two narrow ones.
 * Nova offers doors 35 or 47 in wide (https://novabus.com/wp-content/uploads/2017/09/2018_LFS_ARTIC_EN_REV.pdf),
 * and photos of New York's, scaled by the axles' published places (Altoona report PTI-BT-R0803, p. 8),
 * have doorways, frames included, 50 in wide at the front and 38 to 42 in at the others:
 * https://commons.wikimedia.org/wiki/File:New_York_City_Transit_NovaBus_LFS_1254_M15_SBS.JPG of 2010's,
 * and bus 5439 of 2017's.
 * The busiest doors are the Xcelsior 60's.
 */
const NOVA: Doorway = {
  doors: [
    { channels: 2, front: true },
    { channels: 1, front: false },
    { channels: 1, front: false },
  ],
  busiest: BUSIEST_DOORS.xd60,
};

/** Novas' share of the miles New York's active articulated buses run, in the same inventory as `ARTICULATED`. */
export const NOVA_SHARE = 0.461;

/**
 * What an hour of a rider's time is worth, dollars: the MTA's $15 in 2000 (https://www.mta.info/document/23156#page=17),
 * grown with US GDP per person, $36,330 in 2000 and $94,128 in 2026, to $38.86.
 */
export const HOUR_VALUE = 39;

/**
 * How riders use the stops:
 * - `range`: as the page's buses do, from each one's Different on/off to its Same on/off;
 * - `own`: as each of the page's buses is set to;
 * - `report`: as in the report, from "same stops", where half the channels board while the other half empty,
 *   to "separate stops", where riders get on at some stops and off at others.
 */
export type Stops = "range" | "own" | "report";

export interface Choices {
  year: Year;
  stops: Stops;
  /** Whether the report's "same stops" times take 20% longer, though each channel there goes only one way. */
  slowdown: boolean;
  /** Whether to span everyone paying before boarding and everyone tapping on board, rather than use each bus's fares. */
  bothFares: boolean;
  /** Whether standard buses' share of the savings is their share of the fleet, however many riders they carry. */
  byFleet: boolean;
  /** Whether every articulated bus New York has now takes one rider at a time at each door, Novas too. */
  narrowDoors: boolean;
  /** Dollars. */
  hourValue: number;
}

export const OURS: Choices = {
  year: 2025,
  stops: "range",
  slowdown: false,
  bothFares: false,
  byFleet: false,
  narrowDoors: false,
  hourValue: HOUR_VALUE,
};

export const REPORTS: Choices = {
  year: 2019,
  stops: "report",
  slowdown: true,
  bothFares: true,
  byFleet: true,
  narrowDoors: true,
  hourValue: HOUR_VALUE,
};

/**
 * Seconds a bus stands at stops for each rider's trip, once on and once off, by the page's own rules:
 * the busiest door's riders off, then on, without rounding riders to whole ones and with nobody standing.
 */
export const doorSeconds = (
  key: BusKey,
  fare: Fare,
  version: Version,
): number => secondsAt(doorwayOf(key), fare, version);

function secondsAt(
  { doors, busiest: { same, split } }: Doorway,
  fare: Fare,
  version: Version,
): number {
  const board = boardTime(fare);
  if (fare.policy === "front") {
    const offFront = FRONT_ALIGHT_PERCENT / 100;
    return Math.max(
      ...doors.map((d) => {
        if (!d.front)
          return ((1 - offFront) / (doors.length - 1) / d.channels) * ALIGHT;
        const off = offFront * ALIGHT_FRONT;
        if (d.channels === 1) return off + board;
        // One channel empties while the others board, both slowed as they pass, then every channel boards.
        const both = off * TWO_WAY;
        const boarded = ((d.channels - 1) * off) / board;
        return both + (Math.max(0, 1 - boarded) * board) / d.channels;
      }),
    );
  }
  const channels = sum(doors.map((d) => d.channels));
  const percent = BUSIEST_PERCENT[channels];
  if (percent === undefined)
    throw new Error(`no busiest channel share for ${channels} channels`);
  const busiest = version === "split" ? split : { off: same, on: same };
  /** The share of riders going one way who use each channel of door `i`. */
  const perChannel = (i: number, door: number, share: number): number => {
    if (i === door) return share / 100;
    const rest = 1 - (share / 100) * (doors[door]?.channels ?? 1);
    return rest / (doors.length - 1) / (doors[i]?.channels ?? 1);
  };
  return Math.max(
    ...doors.map(
      (d, i) =>
        perChannel(i, busiest.off, percent.off) *
          (d.front ? ALIGHT_FRONT : ALIGHT) +
        perChannel(i, busiest.on, percent.on) * board,
    ),
  );
}

/** Seconds for each rider's trip as the report has them, for a bus of `channels` in all and `front` at the front door. */
export function reportSeconds(
  channels: number,
  front: number,
  fare: Fare,
  slowdown: boolean,
): { sameStops: number; separateStops: number } {
  const board = boardTime(fare);
  // The manual's table stops at 6 channels; past it, the report scales the last share down.
  const share = BUSIEST_PERCENT[channels] ?? {
    off: (6 / channels) * 25,
    on: (6 / channels) * 25,
  };
  const off = (ALIGHT * share.off) / 100;
  if (fare.policy === "front")
    return {
      sameStops: board / front,
      // Two channels at one door: 60% of riders take the busier.
      separateStops: board * (front > 1 ? 0.6 : 1) + off,
    };
  const oneWay = fare.policy === "tap" && channels === 2;
  return {
    sameStops: ((board * 2) / channels) * (slowdown && !oneWay ? TWO_WAY : 1),
    separateStops: (board * share.on) / 100 + off,
  };
}

/** Seconds for each rider's trip in each case `choices` spans, in the same order for every bus, with `s`'s fares. */
function tripSeconds(
  { doors, busiest }: Doorway,
  s: Scenario,
  choices: Choices,
): number[] {
  const fares: Fare[] = choices.bothFares
    ? [{ policy: "offboard" }, { policy: "tap" }]
    : [s.fare];
  return fares.flatMap((fare) => {
    if (choices.stops === "report") {
      const front = doors.find((d) => d.front)?.channels ?? 1;
      const channels = sum(doors.map((d) => d.channels));
      const r = reportSeconds(channels, front, fare, choices.slowdown);
      return [r.sameStops, r.separateStops];
    }
    if (choices.stops === "own")
      return [secondsAt({ doors, busiest }, fare, s.version)];
    return VERSIONS.map((v) => secondsAt({ doors, busiest }, fare, v));
  });
}

/** `tripSeconds` on the buses being replaced: all like `s`, or, for the Xcelsior 60, New York's mix of it and the Nova. */
function oldSeconds(s: Scenario, choices: Choices): number[] {
  const own = tripSeconds(doorwayOf(s.bus), s, choices);
  if (!isMixed(s.bus, choices)) return own;
  const nova = tripSeconds(NOVA, s, choices);
  return own.map((x, i) => (1 - NOVA_SHARE) * x + NOVA_SHARE * (nova[i] ?? x));
}

/** Whether `bus`, being replaced, stands for New York's mix of articulated buses. */
export const isMixed = (bus: BusKey, choices: Choices): boolean =>
  bus === "xd60" && !choices.narrowDoors;

/** The least and the most something comes to over the cases. */
export interface Range {
  low: number;
  high: number;
}

export const rangeOf = (xs: number[]): Range => ({
  low: Math.min(...xs),
  high: Math.max(...xs),
});

const times = (r: Range, k: number): Range => ({
  low: r.low * k,
  high: r.high * k,
});

/** Each step from one bus's seconds per rider to a year's savings over another; negative where it is slower. */
export interface Savings {
  before: Range;
  after: Range;
  perRider: Range;
  perBusHour: Range;
  /** Of all the time riders spend on the bus, from 0 to 1. */
  shareOfTime: Range;
  hours: Range;
  dollars: Range;
  /** `hours` in each case the choices span, in the same order for every pair of buses. */
  cases: number[];
}

/** What replacing every bus of `from`'s size, all like it, with ones like `to`, of the same size, saves in a year. */
export function savings(
  from: Scenario,
  to: Scenario,
  choices: Choices,
): Savings {
  if (isArticulated(from.bus) !== isArticulated(to.bus))
    throw new Error(`${from.bus} and ${to.bus} are different sizes`);
  const before = oldSeconds(from, choices);
  const after = tripSeconds(doorwayOf(to.bus), to, choices);
  const cases = before.map((b, i) => b - (after[i] ?? b));
  const perRider = rangeOf(cases);
  const perBusHour = times(perRider, boardingsPerBusHour(choices.year));
  const shareOfTime = times(perBusHour, 1 / 3600);
  const saved = riderHours(choices.year) * sizeShare(from.bus, choices);
  const hours = times(shareOfTime, saved);
  return {
    before: rangeOf(before),
    after: rangeOf(after),
    perRider,
    perBusHour,
    shareOfTime,
    hours,
    dollars: times(hours, choices.hourValue),
    cases: cases.map(
      (x) => ((x * boardingsPerBusHour(choices.year)) / 3600) * saved,
    ),
  };
}

/** What replacing both sizes of bus saves in a year: riders use both the same way, so each case adds up on its own. */
export function together(
  a: Savings,
  b: Savings,
  choices: Choices,
): Pick<Savings, "hours" | "dollars"> {
  const hours = rangeOf(a.cases.map((x, i) => x + (b.cases[i] ?? 0)));
  return { hours, dollars: times(hours, choices.hourValue) };
}

const isStops = (v: string | null): v is Stops =>
  v === "range" || v === "own" || v === "report";

/** The choices in a URL's query string, ours where one is missing or not understood. */
export function parseChoices(search: string): Choices {
  const params = new URLSearchParams(search);
  const stops = params.get("stops");
  const value = params.get("value") ?? "";
  return {
    year: YEARS.find((y) => String(y) === params.get("year")) ?? OURS.year,
    stops: isStops(stops) ? stops : OURS.stops,
    slowdown: params.has("slowdown"),
    bothFares: params.has("bothfares"),
    byFleet: params.has("byfleet"),
    narrowDoors: params.has("narrowdoors"),
    hourValue: /^\d{1,4}$/.test(value) ? Number(value) : OURS.hourValue,
  };
}

/** `search` with `choices` in it, leaving out those that are ours, its other parameters kept. */
export function withChoices(search: string, choices: Choices): string {
  const params = new URLSearchParams(search);
  const set = (key: string, value: string | null): void => {
    if (value === null) params.delete(key);
    else params.set(key, value);
  };
  const changed = (value: string | number, ours: string | number) =>
    value === ours ? null : String(value);
  set("year", changed(choices.year, OURS.year));
  set("stops", changed(choices.stops, OURS.stops));
  set("slowdown", choices.slowdown ? "" : null);
  set("bothfares", choices.bothFares ? "" : null);
  set("byfleet", choices.byFleet ? "" : null);
  set("narrowdoors", choices.narrowDoors ? "" : null);
  set("value", changed(choices.hourValue, OURS.hourValue));
  return `?${params}`;
}
