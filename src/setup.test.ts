// What `setupOf` promises the planner, 1D only: each door's riders getting off go nearest first,
// the rider in the way of another's home goes earlier, and nobody who stays stands in the way of a rider getting off.

import { describe, expect, test } from "bun:test";
import {
  BUSES,
  capacityOf,
  FARE_METHODS,
  setupOf,
  VERSIONS,
  type BusKey,
  type Fare,
  type FareMethod,
  type Point,
  type Scenario,
} from "./sim.ts";

const KEYS = Object.keys(BUSES) as BusKey[];
const METHODS = Object.keys(FARE_METHODS) as FareMethod[];
const FARES: Fare[] = [
  { policy: "offboard" },
  { policy: "tap" },
  ...METHODS.map((method): Fare => ({ policy: "front", method })),
];
const name = (f: Fare): string =>
  f.policy === "front" ? `front ${f.method}` : f.policy;

/** On-board and alighting loads from light to full, with 1 on board and 1 off among them. */
function loads(bus: BusKey): { onBoard: number; alighting: number }[] {
  const cap = capacityOf(bus);
  const out: { onBoard: number; alighting: number }[] = [];
  for (const onBoard of [1, 8, Math.floor(cap / 2), cap]) {
    for (const alighting of [1, Math.floor(onBoard / 2), onBoard]) {
      if (
        alighting >= 1 &&
        !out.some((l) => l.onBoard === onBoard && l.alighting === alighting)
      )
        out.push({ onBoard, alighting });
    }
  }
  return out;
}

const scenarios = (key: BusKey): Scenario[] =>
  FARES.flatMap((fare) =>
    VERSIONS.flatMap((version) =>
      loads(key).map(({ onBoard, alighting }): Scenario => ({
        bus: key,
        onBoard,
        alighting,
        boarding: 0,
        version,
        fare,
        doors: BUSES[key].doorSets[0]?.id ?? "",
      })),
    ),
  );

describe("setup", () => {
  test.each(KEYS)(
    "%s: turns go nearest first, riders in the way go earlier, and nobody who stays blocks a seat",
    (key) => {
      const failures: string[] = [];
      for (const s of scenarios(key)) {
        const label = `${name(s.fare)} ${s.version} ${s.onBoard}/${s.alighting}`;
        const setup = setupOf(s);
        const aisle = setup.bus.width / 2;
        const isSeat = (p: Point): boolean =>
          setup.bus.seats.some((q) => q.x === p.x && q.y === p.y);
        // `s` is in the way of `w`: in its row, between it and the aisle.
        const inWay = (s: Point, w: Point): boolean =>
          Math.abs(s.x - w.x) < 0.05 &&
          (s.y - aisle) * (w.y - aisle) >= 0 &&
          Math.abs(s.y - aisle) < Math.abs(w.y - aisle) &&
          (Math.abs(s.y - aisle) > 0.01 || isSeat(s));
        const off = setup.riders.filter((r) => r.kind === "off");
        const stay = setup.riders.filter((r) => r.kind === "stay");

        // (a) Within each side of a door's line (5.3), a rider getting off nearer the door never starts later than one farther.
        for (const a of off)
          for (const b of off) {
            const door = setup.lanes[a.lane]?.door;
            if (door === undefined || door !== setup.lanes[b.lane]?.door)
              continue;
            if (a.home.x <= door.x !== b.home.x <= door.x) continue;
            if (Math.abs(a.home.x - door.x) < Math.abs(b.home.x - door.x))
              if (a.start > b.start) failures.push(`${label} a`);
          }

        // (b) Of two riders getting off, one whose home is in the other's way ends no later.
        for (const a of off)
          for (const b of off)
            if (inWay(a.home, b.home))
              if (a.end > b.end) failures.push(`${label} b`);

        // (c) No rider who stays stands in the way of a seat held by a rider getting off.
        for (const t of stay)
          for (const o of off)
            if (isSeat(o.home))
              if (inWay(t.home, o.home)) failures.push(`${label} c`);
      }
      expect(failures).toEqual([]);
    },
  );
});
