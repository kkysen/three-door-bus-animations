// The page's buses as settings: what each bus starts as, and the limits its riders are kept within.

import {
  BUSES,
  type BusKey,
  capacityOf,
  FARE_METHODS,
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

/** The buses the page shows with no settings given: today's two, conservative. */
export const defaultScenarios = (): Scenario[] =>
  (["xd40", "urbino"] as const).map((bus) => scenarioOf(bus, "conservative"));

/** `v` as a whole number from 0 to `max`, 0 if it is not a number. */
function within(v: number, max: number): number {
  return Number.isFinite(v) ? Math.min(max, Math.max(0, Math.round(v))) : 0;
}

/**
 * `s` with its riders kept to what `simulate` takes: on board at most the bus's capacity,
 * getting off at most those on board, and getting on at most the places left.
 */
export function clampRiders(s: Scenario): Scenario {
  const capacity = capacityOf(s.bus);
  const onBoard = within(s.onBoard, capacity);
  const alighting = within(s.alighting, onBoard);
  const boarding = within(s.boarding, capacity - onBoard + alighting);
  return { ...s, onBoard, alighting, boarding };
}
