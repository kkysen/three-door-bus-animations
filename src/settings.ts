// The page's buses as settings: what each bus starts as, and the limits its riders are kept within.

import {
  BUSES,
  type BusKey,
  capacityOf,
  mostBoarding,
  FARE_METHODS,
  type Fare,
  type FareMethod,
  type Scenario,
  scenarioOf,
  VERSIONS,
  type Version,
} from "./sim.ts";

export const isBusKey = (v: string): v is BusKey => Object.hasOwn(BUSES, v);
export const isVersion = (v: string): v is Version =>
  VERSIONS.some((w) => w === v);
export const isFareMethod = (v: string): v is FareMethod =>
  Object.hasOwn(FARE_METHODS, v);

/** The method a bus pays by when its fare policy is first set to `front`. */
export const DEFAULT_METHOD: FareMethod = "smartCard";

/** The fares a bus starts with: a tap at every door, which the MTA plans for 2027. */
const DEFAULT_FARE: Fare = { policy: "tap" };

/** The buses the page shows with no settings given: today's two, split, with a tap at every door. */
export const defaultScenarios = (): Scenario[] =>
  (["xd40", "urbino"] as const).map((bus) => ({
    ...scenarioOf(bus, "split"),
    fare: DEFAULT_FARE,
  }));

/** `v` as a whole number from 0 to `max`, 0 if it is not a number. */
function within(v: number, max: number): number {
  return Number.isFinite(v) ? Math.min(max, Math.max(0, Math.round(v))) : 0;
}

/**
 * `s` with its riders kept to what `simulate` takes: on board at most the bus's capacity,
 * getting off at most those on board, and getting on at most the places left, or as many as the bus lets on at one stop.
 */
export function clampRiders(s: Scenario): Scenario {
  const capacity = capacityOf(s.bus);
  const onBoard = within(s.onBoard, capacity);
  const alighting = within(s.alighting, onBoard);
  const boarding = within(
    s.boarding,
    Math.min(capacity - onBoard + alighting, mostBoarding(s.bus)),
  );
  return { ...s, onBoard, alighting, boarding };
}

/** Each fare method's code in a URL. */
const METHOD_CODES: Record<FareMethod, string> = {
  inspection: "visual",
  ticket: "ticket",
  exactChange: "cash",
  validator: "validator",
  magneticCard: "magstripe",
  smartCard: "smart",
};

const VERSION_CODES: Record<Version, string> = {
  conservative: "c",
  split: "s",
};

/**
 * `s` as a URL's `b` value: `bus.onBoard.alighting.boarding.fare.crowding`, e.g. `xd40.20.20.20.off.c`,
 * then the doors' configuration if it is not the bus's first: `urbino.20.20.20.off.c.inward`.
 */
export function formatBus(s: Scenario): string {
  const fare =
    s.fare.policy === "offboard"
      ? "off"
      : s.fare.policy === "tap"
        ? "tap"
        : `front-${METHOD_CODES[s.fare.method]}`;
  return [
    s.bus,
    s.onBoard,
    s.alighting,
    s.boarding,
    fare,
    VERSION_CODES[s.version],
    ...(s.doors === BUSES[s.bus].doorSets[0]?.id ? [] : [s.doors]),
  ].join(".");
}

/** The key in `codes` whose code is `code`, if any. */
function decode<K extends string>(
  codes: Record<K, string>,
  code: string | undefined,
): K | undefined {
  return (Object.keys(codes) as K[]).find((k) => codes[k] === code);
}

/** A URL's `b` value as a scenario, each field missing or not understood taking its default, its riders clamped. */
export function parseBus(value: string): Scenario {
  const [bus, onBoard, alighting, boarding, fare, version, doors] =
    value.split(".");
  const key = bus !== undefined && isBusKey(bus) ? bus : "xd40";
  const base = scenarioOf(key, decode(VERSION_CODES, version) ?? "split");
  const count = (v: string | undefined, d: number): number =>
    v !== undefined && /^\d+$/.test(v) ? Number(v) : d;
  const method = fare?.startsWith("front-")
    ? decode(METHOD_CODES, fare.slice("front-".length))
    : undefined;
  const set = BUSES[key].doorSets.find((d) => d.id === doors);
  return clampRiders({
    ...base,
    doors: set?.id ?? base.doors,
    onBoard: count(onBoard, base.onBoard),
    alighting: count(alighting, base.alighting),
    boarding: count(boarding, base.boarding),
    fare:
      fare === "off"
        ? { policy: "offboard" }
        : fare === "front"
          ? { policy: "front", method: DEFAULT_METHOD }
          : method !== undefined
            ? { policy: "front", method }
            : DEFAULT_FARE,
  });
}

/** What a page's URL sets: its buses, whether it is embedded, and whether its controls are hidden. */
export interface Settings {
  scenarios: Scenario[];
  embed: boolean;
  lock: boolean;
}

/** The settings in a URL's query string; with no buses given, the default two. */
export function parseSettings(search: string): Settings {
  const params = new URLSearchParams(search);
  const given = params.getAll("b").map(parseBus);
  return {
    scenarios: given.length > 0 ? given : defaultScenarios(),
    embed: params.has("embed"),
    lock: params.has("lock"),
  };
}

/** `search` with its buses set to `scenarios`, its other parameters kept, written readably: `?embed&b=xd40.20.20.20.off.c`. */
export function formatSearch(search: string, scenarios: Scenario[]): string {
  const kept = [...new URLSearchParams(search)].filter(([k]) => k !== "b");
  const parts = [
    ...kept.map(([k, v]) =>
      v === ""
        ? encodeURIComponent(k)
        : `${encodeURIComponent(k)}=${encodeURIComponent(v)}`,
    ),
    ...scenarios.map((s) => `b=${formatBus(s)}`),
  ];
  return parts.length > 0 ? `?${parts.join("&")}` : "";
}
