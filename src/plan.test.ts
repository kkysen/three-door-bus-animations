// The planner's promises, 1D only: no two bookings in the aisle conflict,
// and every rider getting off reaches the door at their door time and is off the bus, faded out, by the end.

import { describe, expect, test } from "bun:test";
import { planned } from "./plan.ts";
import {
  BUSES,
  capacityOf,
  dwellOf,
  DT,
  FARE_METHODS,
  LEAD,
  setupOf,
  TAIL,
  VERSIONS,
  type BusKey,
  type Fare,
  type FareMethod,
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
      loads(key).map(
        ({ onBoard, alighting }): Scenario => ({
          bus: key,
          onBoard,
          alighting,
          boarding: 0,
          version,
          fare,
          doors: BUSES[key].doorSets[0]?.id ?? "",
        }),
      ),
    ),
  );

describe("plan", () => {
  test.each(KEYS)(
    "%s: no conflicts, riders reach the door on time, and leave the bus faded out",
    (key) => {
      for (const s of scenarios(key)) {
        const label = `${name(s.fare)} ${s.version} ${s.onBoard}/${s.alighting}`;
        const setup = setupOf(s);
        const { tracks, table, spots } = planned(setup, dwellOf(s) + TAIL);
        const W = setup.bus.width;
        expect(tracks.length).toBe(setup.riders.length);

        // (a) No booking conflicts with any other (standers never conflict with each other).
        for (const b of table.all())
          expect(table.conflicts(b), `${label} ${b.rider}`).toEqual([]);

        // (d) Riders in one lane never wait at the same point at overlapping times.
        for (const [a, o] of spots.entries())
          for (const q of spots.slice(a + 1))
            if (o.lane === q.lane && o.from < q.to && q.from < o.to)
              expect(Math.abs(o.y - q.y), `${label} lane ${o.lane}`).toBeGreaterThan(1e-6);

        setup.riders.forEach((p, i) => {
          if (p.kind !== "off") return;
          const tr = tracks[i];
          if (tr === undefined) throw new Error("no track");
          // (b) The first frame at the door is within one `DT` of the rider's door time.
          const door = tr.y.findIndex((y) => y >= W - 1e-4);
          expect(door, `${label} rider ${i} reaches the door`).toBeGreaterThanOrEqual(0);
          expect(
            Math.abs(-LEAD + door * DT - p.end),
            `${label} rider ${i} door time`,
          ).toBeLessThanOrEqual(DT + 1e-6);
          // (c) Off the bus and faded out by the end.
          const last = tr.x.length - 1;
          expect(tr.y[last] as number, `${label} rider ${i} off the bus`).toBeGreaterThan(W);
          expect(tr.opacity[last], `${label} rider ${i} faded`).toBe(0);
        });
      }
    },
    120000,
  );
});
