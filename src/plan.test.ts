// The planner's promises, 1D only: the TCQSM's times hold at every door, riders on the aisle line keep apart,
// everyone aboard ends in a place of their own, and planning a stop takes milliseconds.

import { describe, expect, test } from "bun:test";
import { planned } from "./plan.ts";
import {
  BOARD,
  BUSES,
  capacityOf,
  mostBoarding,
  dwellOf,
  DT,
  LEAD,
  loadsOf,
  scenarioOf,
  setupOf,
  standingSpots,
  VERSIONS,
  WALK,
  type BusKey,
  type Fare,
  type Scenario,
  type Track,
} from "./sim.ts";

const KEYS = Object.keys(BUSES) as BusKey[];
// The fastest and slowest front-door fares, and both all-door ones.
const FARES: Fare[] = [
  { policy: "offboard" },
  { policy: "tap" },
  { policy: "front", method: "inspection" },
  { policy: "front", method: "magneticCard" },
];
/** Seconds after the doors close by when everyone has settled, on any load. */
const SETTLED = 26;
/** Two riders on the aisle line are at least this far apart along it, m: the closest two rows are 0.36 m apart. */
const APART = 0.35;

/** Two doors' stretches of an articulated bus's aisle are this far apart, m: `MEET` in `plan.ts`, less rounding. */
const CLEAR = 0.354;

/** Loads from empty to full each way, with small and crush ones among them. */
function loads(bus: BusKey): [number, number, number][] {
  const cap = capacityOf(bus);
  const out = new Map<string, [number, number, number]>();
  for (const onBoard of [0, 1, 11, 17, 20, 35, 49, 56, 63, 70, cap - 1, cap])
    for (const alighting of [0, 1, 7, 20, 42, onBoard - 1, onBoard]) {
      if (alighting < 0 || alighting > onBoard) continue;
      const room = Math.min(cap - onBoard + alighting, mostBoarding(bus));
      for (const boarding of [0, 1, 8, 14, 35, 59, 75, room])
        if (boarding <= room)
          out.set([onBoard, alighting, boarding].join("/"), [
            onBoard,
            alighting,
            boarding,
          ]);
    }
  // Loads where a boarder waits for the next door's, and others come up behind them.
  for (const load of [
    [23, 17, 13],
    [35, 7, 23],
    [41, 2, 18],
    [53, 12, 18],
    [59, 12, 18],
  ] satisfies [number, number, number][])
    out.set(load.join("/"), load);
  return [...out.values()];
}

const CASES = KEYS.flatMap((key) =>
  FARES.flatMap((fare) =>
    // The front-door fares ignore the version.
    (fare.policy === "front" ? VERSIONS.slice(0, 1) : VERSIONS).map(
      (version) => ({
        key,
        fare,
        version,
        name: `${key} ${fare.policy === "front" ? fare.method : fare.policy} ${version}`,
      }),
    ),
  ),
);

/** How far a rider moves in the step to frame `k`, m. */
const moved = (tr: Track, k: number): number =>
  Math.hypot(
    (tr.x[k] as number) - (tr.x[k - 1] as number),
    (tr.y[k] as number) - (tr.y[k - 1] as number),
  );

describe("plan", () => {
  // The planner fills a row from its deepest place, so a place partly in front of another row's would be walked through.
  test.each(KEYS)(
    "%s: places on a side share a row or stand clear of it",
    (key) => {
      const bus = BUSES[key];
      const aisle = bus.width / 2;
      const spots = standingSpots(bus).filter((p) => p.y !== aisle);
      for (const p of spots)
        for (const q of [...bus.seats, ...spots]) {
          if ((p.y - aisle) * (q.y - aisle) <= 0) continue;
          const apart = Math.abs(p.x - q.x);
          if (apart > 0)
            expect(
              apart,
              `standing at ${p.x} m, beside a place at ${q.x} m`,
            ).toBeGreaterThan(0.37);
        }
    },
  );

  const times: number[] = [];

  test.each(CASES)(
    "$name: doors keep their times, riders keep apart, and everyone gets a place",
    ({ key, fare, version }) => {
      for (const [onBoard, alighting, boarding] of loads(key)) {
        const s: Scenario = {
          ...scenarioOf(key, version),
          fare,
          onBoard,
          alighting,
          boarding,
        };
        const at = `${onBoard} aboard, ${alighting} off, ${boarding} on`;
        const setup = setupOf(s);
        const D = dwellOf(s);
        const before = performance.now();
        const { tracks, trips, settled } = planned(setup, D + SETTLED);
        times.push(performance.now() - before);
        const { bus } = setup;
        const W = bus.width;
        const aisle = W / 2;

        // Each door takes its share each way, and its last rider off leaves when the TCQSM has them leave.
        expect(tracks.length, at).toBe(onBoard + boarding);
        expect(trips.length, at).toBe(alighting + boarding);
        loadsOf(s).forEach((channels, d) => {
          const mine = trips.filter((t) => t.door === d);
          const offs = mine.filter((t) => t.off);
          // On a very full articulated bus, a rider or two may get off at the next door instead.
          expect(
            Math.abs(offs.length - channels.reduce((n, c) => n + c.off, 0)),
            at,
          ).toBeLessThanOrEqual(bus.joint === undefined ? 0 : 2);
          expect(mine.length - offs.length, at).toBe(
            channels.reduce((n, c) => n + c.on, 0),
          );
          if (offs.length > 0)
            expect(Math.max(...offs.map((t) => t.cross)), at).toBeCloseTo(
              Math.max(
                ...setup.riders
                  .filter(
                    (r) =>
                      r.kind === "off" &&
                      setup.lanes[r.lane]?.door === bus.doors[d],
                  )
                  .map((r) => r.end),
              ),
              9,
            );
        });
        // On an articulated bus, each door's riders keep to a stretch of the aisle of their own, off and on:
        // the argument that nobody meets another door's riders rests on this.
        if (bus.joint !== undefined)
          for (const off of fare.policy === "front" ? [true] : [true, false]) {
            let end = -Infinity;
            for (const d of bus.doors.keys()) {
              const used = trips
                .filter((t) => t.off === off && t.door === d)
                .flatMap((t) => [t.laneX, t.row]);
              if (used.length === 0) continue;
              expect(
                Math.min(...used) - end,
                `${at}: door ${d}'s stretch, ${off ? "off" : "on"}`,
              ).toBeGreaterThan(CLEAR);
              end = Math.max(...used);
            }
          }
        // Nobody waits for a place beyond the bus's rear.
        for (const t of trips)
          expect(t.row, `${at}: rider ${t.rider}`).toBeLessThan(bus.length);
        // Each rider's track crosses the threshold when their trip says, from the doors opening to their closing.
        for (const t of trips) {
          expect(t.cross, at).toBeGreaterThanOrEqual(0);
          expect(t.cross, at).toBeLessThanOrEqual(D);
          const tr = tracks[t.rider] as Track;
          const k = tr.y.findIndex((y) => (t.off ? y > W : y < W));
          expect(
            Math.abs(k * DT - LEAD - t.cross),
            `${at}: rider ${t.rider} at the door`,
          ).toBeLessThanOrEqual(DT + 1e-6);
        }

        const frames = tracks[0]?.x.length ?? 0;
        for (let k = 1; k < frames; k++) {
          const t = k * DT - LEAD;
          const line: { tr: Track; x: number; moves: boolean }[] = [];
          for (const tr of tracks) {
            const step = moved(tr, k);
            if (step > WALK * DT + 1e-3)
              throw new Error(`${at}: a rider jumps at ${t.toFixed(2)} s`);
            if (
              (tr.y[k] as number) < W &&
              Math.abs((tr.y[k] as number) - aisle) < 0.3
            )
              line.push({ tr, x: tr.x[k] as number, moves: step > 1e-5 });
          }
          line.sort((a, b) => a.x - b.x);
          line.forEach((a, n) => {
            const b = line[n + 1];
            if (b === undefined || b.x - a.x >= APART) return;
            // Everyone may walk sideways past a rider who stays on the line (5.6),
            // and someone at rest may be a little closer.
            if (a.tr.kind === "stay" || b.tr.kind === "stay") return;
            if (!(a.moves && b.moves) && b.x - a.x > 0.3) return;
            throw new Error(
              `${at}: riders ${(b.x - a.x).toFixed(2)} m apart on the line at ${t.toFixed(2)} s, ${a.x.toFixed(2)} m from the front`,
            );
          });
        }

        // Everyone off has faded out, and everyone aboard has settled in their own seat or standing place.
        expect(settled - D, at).toBeLessThan(SETTLED);
        const places = [...bus.seats, ...standingSpots(bus)];
        const taken = new Set<number>();
        for (const tr of tracks) {
          const last = frames - 1;
          if (tr.kind === "off") {
            expect(tr.opacity[last], at).toBe(0);
            continue;
          }
          const place = places.findIndex(
            (p) =>
              Math.hypot(
                p.x - (tr.x[last] as number),
                p.y - (tr.y[last] as number),
              ) < 1e-3,
          );
          expect(place, `${at}: a rider has no place`).toBeGreaterThanOrEqual(
            0,
          );
          expect(taken.has(place), `${at}: two riders in one place`).toBe(
            false,
          );
          taken.add(place);
        }
      }
    },
    120_000,
  );

  // A door with less to do doesn't wait for the busiest one.
  test.each(KEYS.flatMap((key) => VERSIONS.map((v) => [key, v] as const)))(
    "%s %s: each door starts boarding within a rider's time of its last one off",
    (key, version) => {
      const s = scenarioOf(key, version);
      const { trips } = planned(setupOf(s), dwellOf(s));
      for (const door of BUSES[key].doors.keys()) {
        const cross = (off: boolean): number[] =>
          trips
            .filter((t) => t.door === door && t.off === off)
            .map((t) => t.cross);
        expect(
          Math.min(...cross(false)) - Math.max(...cross(true)),
          `door ${door}`,
        ).toBeLessThan(BOARD);
      }
    },
  );

  // Fast enough to replan on every setting change.
  test("planning a stop takes under 50 ms", () => {
    const sorted = times.toSorted((a, b) => a - b);
    expect(sorted.length).toBeGreaterThan(0);
    expect(sorted[Math.floor(sorted.length / 2)]).toBeLessThan(50);
  });
});
