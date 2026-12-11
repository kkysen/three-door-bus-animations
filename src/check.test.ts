// The checker's violation kinds on small hand-built tracks, and one run of today's motion.

import { describe, expect, test } from "bun:test";
import {
  checkRun,
  countByKind,
  sweepsOf,
  type CheckOptions,
  type Stretch,
  type Violation,
  type ViolationKind,
} from "./check.ts";
import {
  BUSES,
  DT,
  endOf,
  scenarioOf,
  simulate,
  type Bus,
  type Door,
  type BusKey,
  type Run,
  type Track,
} from "./sim.ts";

const bus: Bus = BUSES.xd40;
const aisle = bus.width / 2;
const SEAT = Math.PI;

/** A track from `[x, y]` per frame, facing `heading`, fully shown. */
function track(points: [number, number][], heading = 0, opacity = 1): Track {
  return {
    kind: "on",
    start: 0,
    x: Float32Array.from(points.map((p) => p[0])),
    y: Float32Array.from(points.map((p) => p[1])),
    heading: new Float32Array(points.length).fill(heading),
    opacity: new Float32Array(points.length).fill(opacity),
  };
}

const runOf = (tracks: Track[], dwell = 0): Run => ({
  scenario: scenarioOf("xd40", "conservative"),
  bus,
  dwell,
  t0: 0,
  end: 1,
  tracks,
});

const open = { spots: [] };

/** The violations of one kind, so a test of one rule ignores a hand-built track ending mid-aisle. */
const only = (
  run: Run,
  kind: ViolationKind,
  options: CheckOptions = open,
): Violation[] =>
  checkRun(run, bus, { ...open, ...options }).filter((v) => v.kind === kind);

describe("overlap", () => {
  test("two riders in the aisle, 0.2 m apart along their heading, overlap only while they are", () => {
    const run = runOf([
      track([
        [5, aisle],
        [5, aisle],
      ]),
      track([
        [5.2, aisle],
        [6, aisle],
      ]),
    ]);
    const vs = checkRun(run, bus, open).filter((v) => v.kind === "overlap");
    expect(vs.map((v) => v.frame)).toEqual([0]);
    expect(vs[0]?.riders).toEqual([0, 1]);
  });

  test("riders a body apart, or one not yet shown, do not", () => {
    const run = runOf([
      track([[5, aisle]]),
      track([[6, aisle]]),
      track([[5, aisle]], 0, 0),
    ]);
    expect(only(run, "overlap")).toEqual([]);
  });

  test("two riders both in their seats are exempt, one in a seat is not", () => {
    const s0 = bus.seats[0];
    const s1 = bus.seats[1];
    if (s0 === undefined || s1 === undefined) throw new Error("no seats");
    const both = runOf([
      track([[s0.x, s0.y]], SEAT),
      track([[s0.x, s0.y]], SEAT),
    ]);
    expect(
      checkRun(both, bus, open).filter((v) => v.kind === "overlap"),
    ).toEqual([]);
    const one = runOf([
      track([[s1.x, s1.y]], SEAT),
      track([[s1.x + 0.1, s1.y]], SEAT),
    ]);
    expect(
      checkRun(one, bus, open).filter((v) => v.kind === "overlap").length,
    ).toBe(1);
  });
});

describe("unplaced", () => {
  test("mid-aisle at the last frame is flagged; a seat, a spot, and off the bus are not", () => {
    const seat = bus.seats[0];
    if (seat === undefined) throw new Error("no seats");
    const spot = { x: 5, y: aisle };
    const run = runOf([
      track([[8, aisle]]),
      track([[seat.x, seat.y]]),
      track([[spot.x + 0.05, spot.y]]),
      track([[3, bus.width + 2]]),
    ]);
    // Spread out so nothing overlaps.
    const vs = checkRun(run, bus, { spots: [spot] });
    expect(vs.map((v) => [v.kind, v.riders])).toEqual([["unplaced", [0]]]);
  });
});

describe("sweep", () => {
  const door: Door = {
    x: 3,
    w: 1.2,
    leaves: 2,
    channels: 2,
    front: false,
    type: "inward",
  };
  const sweeps = sweepsOf([door], bus.width);

  test("a rider in the leaf's quarter circle at the close is flagged", () => {
    const run = runOf(
      [track([[2.6, bus.width - 0.3]], 0), track([[8, aisle]], 0)],
      DT,
    );
    const vs = checkRun(run, bus, { ...open, sweeps });
    expect(vs.filter((v) => v.kind === "sweep").map((v) => v.riders)).toEqual([
      [0],
    ]);
  });

  test("a rider who has left by the close is fine, and one clear of the sweep is fine", () => {
    const run = runOf([
      track([[2.6, bus.width - 0.3]], 0),
      track([[8, aisle]]),
    ]);
    // Two frames long, closing at frame 1: the rider leaves the sweep at frame 1.
    const leaves = runOf(
      [
        track([
          [2.6, bus.width - 0.3],
          [8, aisle],
        ]),
      ],
      DT,
    );
    expect(only(leaves, "sweep", { sweeps })).toEqual([]);
    expect(only(run, "sweep", { sweeps, closeFrame: 0 }).length).toBe(1);
    const clear = runOf([track([[3, aisle]])]);
    expect(only(clear, "sweep", { sweeps, closeFrame: 0 })).toEqual([]);
  });

  test("outward doors have no sweep", () => {
    expect(sweepsOf([{ ...door, type: "outward" }], bus.width)).toEqual([]);
  });
});

describe("head-on", () => {
  const narrow: Stretch[] = [{ x0: 4, x1: 6, width: 0.5 }];
  const walk = (from: number, to: number): [number, number][] =>
    [0, 1, 2].map((k) => [from + ((to - from) * k) / 2, aisle]);

  test("opposite directions in a single-file stretch are flagged", () => {
    const run = runOf([track(walk(4.5, 5.1)), track(walk(5.4, 4.8), SEAT)]);
    const vs = checkRun(run, bus, { ...open, stretches: narrow }).filter(
      (v) => v.kind === "head-on",
    );
    expect(vs.map((v) => [v.frame, ...v.riders])).toEqual([
      [0, 1, 0],
      [1, 1, 0],
    ]);
  });

  test("the same direction, a wide stretch, or one outside is not", () => {
    const same = runOf([track(walk(4.5, 5.1)), track(walk(5.4, 5.9))]);
    expect(
      checkRun(same, bus, { ...open, stretches: narrow }).filter(
        (v) => v.kind === "head-on",
      ),
    ).toEqual([]);
    const opposed = runOf([track(walk(4.5, 5.1)), track(walk(5.4, 4.8))]);
    const wide: Stretch[] = [{ x0: 4, x1: 6, width: 0.7 }];
    const elsewhere: Stretch[] = [{ x0: 8, x1: 9, width: 0.5 }];
    for (const stretches of [wide, elsewhere])
      expect(
        checkRun(opposed, bus, { ...open, stretches }).filter(
          (v) => v.kind === "head-on",
        ),
      ).toEqual([]);
  });
});

describe("today's motion", () => {
  for (const key of ["xd40", "urbino"] as BusKey[]) {
    test(`${key}, default scenario: the checker finds overlaps and reports the counts`, () => {
      const scenario = scenarioOf(key, "conservative");
      const run = simulate(scenario, endOf([scenario]));
      const b = BUSES[key];
      const sweeps = sweepsOf(b.doors, b.width);
      const vs = checkRun(run, b, { sweeps });
      const counts = countByKind(vs);
      console.log(`${key} violations by kind: ${JSON.stringify(counts)}`);
      expect(counts.overlap).toBeGreaterThan(0);
    });
  }
});
