// The planner's promises, 1D only: riders going the same way keep `GAP` along the aisle,
// every rider getting off reaches the door at their door time and is off the bus, faded out, by the end,
// and planning a stop takes milliseconds.

import { describe, expect, test } from "bun:test";
import { GAP, planned, type AisleLeg } from "./plan.ts";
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

/** Whether two legs count as going the same way: the same direction, or either of zero length. */
const sameWay = (a: AisleLeg, b: AisleLeg): boolean =>
  a.dir === 0 || b.dir === 0 || a.dir === b.dir;

describe("plan", () => {
  const times: number[] = [];

  test.each(KEYS)(
    "%s: riders keep their gap, reach the door on time, and leave the bus faded out",
    (key) => {
      for (const s of scenarios(key)) {
        const label = `${name(s.fare)} ${s.version} ${s.onBoard}/${s.alighting}`;
        const setup = setupOf(s);
        const before = performance.now();
        const { tracks, legs } = planned(setup, dwellOf(s) + TAIL);
        times.push(performance.now() - before);
        const W = setup.bus.width;
        expect(tracks.length).toBe(setup.riders.length);

        // (a) Any two riders going the same way are at least `GAP` apart along the aisle on every frame both are in it,
        // and each rider's track is where its leg says on those frames.
        for (const leg of legs) {
          const tr = tracks[leg.rider];
          if (tr === undefined) throw new Error("no track");
          for (
            let k = Math.max(0, leg.up);
            k <= leg.arrive && k < tr.x.length;
            k++
          )
            expect(
              Math.abs((tr.x[k] as number) - (leg.x[k - leg.up] as number)),
              `${label} rider ${leg.rider} frame ${k}`,
            ).toBeLessThan(1e-4);
        }
        for (const [n, a] of legs.entries())
          for (const b of legs.slice(n + 1)) {
            if (!sameWay(a, b)) continue;
            for (
              let k = Math.max(a.up, b.up);
              k <= Math.min(a.arrive, b.arrive);
              k++
            ) {
              const d = Math.abs(
                (a.x[k - a.up] as number) - (b.x[k - b.up] as number),
              );
              if (d < GAP - 1e-6)
                throw new Error(
                  `${label}: riders ${a.rider} and ${b.rider} are ${d.toFixed(3)} m apart at frame ${k}`,
                );
            }
          }

        setup.riders.forEach((p, i) => {
          if (p.kind !== "off") return;
          const tr = tracks[i];
          if (tr === undefined) throw new Error("no track");
          // (b) The first frame at the door is within one `DT` of the rider's door time.
          const door = tr.y.findIndex((y) => y >= W - 1e-4);
          expect(
            door,
            `${label} rider ${i} reaches the door`,
          ).toBeGreaterThanOrEqual(0);
          expect(
            Math.abs(-LEAD + door * DT - p.end),
            `${label} rider ${i} door time`,
          ).toBeLessThanOrEqual(DT + 1e-6);
          // (c) Off the bus and faded out by the end.
          const last = tr.x.length - 1;
          expect(
            tr.y[last] as number,
            `${label} rider ${i} off the bus`,
          ).toBeGreaterThan(W);
          expect(tr.opacity[last], `${label} rider ${i} faded`).toBe(0);
        });
      }
    },
    120000,
  );

  // (d) Fast enough to replan on every setting change: the median stop over every scenario above.
  test("planning a stop takes under 50 ms", () => {
    expect(times.length).toBeGreaterThan(0);
    const sorted = [...times].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] as number;
    const worst = sorted[sorted.length - 1] as number;
    console.log(
      `plan: median ${median.toFixed(2)} ms, worst ${worst.toFixed(2)} ms over ${sorted.length} stops`,
    );
    expect(median).toBeLessThan(50);
  });
});
