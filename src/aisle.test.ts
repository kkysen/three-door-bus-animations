import { expect, test } from "bun:test";
import { BUSES } from "./sim.ts";
import {
  classify,
  FOLLOW_GAP,
  HALF_DEPTH,
  PASS_WIDTH,
  shifted,
  SQUEEZE_WIDTH,
  speedFactor,
  stretchesOf,
  stand,
  Table,
  walk,
  type Stretch,
} from "./aisle.ts";

const wide: Stretch[] = [{ x0: 0, x1: 10, width: 1.2 }];
const withSingle: Stretch[] = [
  { x0: 0, x1: 4, width: 1.2 },
  { x0: 4, x1: 6, width: 0.5 },
  { x0: 6, x1: 10, width: 1.2 },
];
const narrow: Stretch[] = [{ x0: 0, x1: 10, width: 0.5 }];
const squeezed: Stretch[] = [{ x0: 0, x1: 10, width: 0.76 }];
const reach = FOLLOW_GAP + 2 * HALF_DEPTH;

test("stretches classify at the section 2 thresholds, and the squeeze speed factor follows the curve", () => {
  expect(classify(PASS_WIDTH)).toBe("pass");
  expect(classify(PASS_WIDTH - 1e-6)).toBe("squeeze");
  expect(classify(SQUEEZE_WIDTH)).toBe("squeeze");
  expect(classify(SQUEEZE_WIDTH - 1e-6)).toBe("single");
  expect(PASS_WIDTH).toBeCloseTo(0.96);
  expect(SQUEEZE_WIDTH).toBeCloseTo(0.56);
  expect(speedFactor(1.5)).toBe(1);
  expect(speedFactor(0.96)).toBe(1);
  expect(speedFactor(0.76)).toBeCloseTo(0.75);
  expect(speedFactor(0.56)).toBeCloseTo(0.5);
  expect(speedFactor(0.55)).toBe(0);
});

test("a follower closing to under the follow gap conflicts, and stopping exactly at it does not", () => {
  const table = new Table(wide);
  table.book(walk("a", 0, 2, 8, 1));
  const tooClose = walk("b", 0, 2 - reach + 0.05, 8 - reach + 0.05, 1);
  const [c] = table.conflicts(tooClose);
  expect(c?.with.rider).toBe("a");
  expect(c?.kind).toBe("follow");
  expect(table.conflicts(walk("b", 0, 2 - reach, 8 - reach, 1))).toEqual([]);
  expect(
    table.conflicts(walk("b", 0, 2 - reach - 0.5, 8 - reach - 0.5, 1)),
  ).toEqual([]);
});

test("a faster follower catches up and conflicts at the moment the gap closes", () => {
  const table = new Table(wide);
  table.book(walk("a", 0, 3, 9, 1));
  const [c] = table.conflicts(walk("b", 0, 0, 9, 2));
  // Gap closes when 2t = 3 + t - reach.
  expect(c?.t).toBeCloseTo(3 - reach);
});

test("bookings that do not overlap in time never conflict, and touching ends do not either", () => {
  const table = new Table(wide);
  table.book(walk("a", 0, 0, 5, 1));
  expect(table.conflicts(walk("b", 6, 5, 6, 1))).toEqual([]);
  expect(table.conflicts(walk("b", 5, 5, 6, 1))).toEqual([]);
  expect(table.conflicts(walk("b", 4.9, 5, 6, 1))).toHaveLength(1);
});

test("a rider does not conflict with their own earlier booking", () => {
  const table = new Table(wide);
  table.book(stand("a", 0, 5, 4));
  expect(table.conflicts(stand("a", 0, 5, 4))).toEqual([]);
});

test("two standing riders never conflict, even 0.45 m apart or on the same spot", () => {
  const table = new Table(narrow);
  table.book(stand("a", 0, 10, 5));
  expect(table.conflicts(stand("b", 0, 10, 5.45))).toEqual([]);
  expect(table.conflicts(stand("b", 0, 10, 5))).toEqual([]);
  expect(table.earliestFree(stand("b", 0, 10, 5.45))).toBe(0);
  // A walker in the same single-file stretch still conflicts with a stander.
  expect(table.conflicts(walk("w", 0, 0, 9, 1))[0]?.with.rider).toBe("a");
});

test("a rider does not conflict with their own earlier booking", () => {
  const table = new Table(wide);
  table.book(stand("a", 0, 5, 4));
  expect(table.conflicts(stand("a", 0, 5, 4))).toEqual([]);
});

test("head-on in a pass stretch is fine, but head-on through a single-file stretch conflicts", () => {
  const open = new Table(wide);
  open.book(walk("a", 0, 0, 10, 1));
  expect(open.conflicts(walk("b", 0, 10, 0, 1))).toEqual([]);

  const narrow = new Table(withSingle);
  narrow.book(walk("a", 0, 0, 10, 1));
  const [c] = narrow.conflicts(walk("b", 0, 10, 0, 1));
  expect(c?.kind).toBe("single");
  // b first comes within HALF_DEPTH of the single stretch's far edge at x = 6.14, t = 3.86.
  expect(c?.t).toBeCloseTo(10 - (6 + HALF_DEPTH));
});

test("opposed riders in the same single-file stretch conflict even when far apart, same direction does not", () => {
  const table = new Table(withSingle);
  table.book(walk("a", 0, 3.5, 6.5, 1));
  expect(table.conflicts(walk("b", 0, 6.5, 3.5, 1))).toHaveLength(1);
  // Same way, one stretch-length behind: allowed.
  expect(table.conflicts(walk("c", 0, 0, 3, 1))).toEqual([]);
  // Opposite way but done with the stretch before a enters it: allowed.
  expect(table.conflicts(walk("d", 0, 4.5, 1, 1))).toHaveLength(1);
  expect(table.conflicts(walk("d", 5, 4.5, 1, 1))).toEqual([]);
});

test("a standing rider in a single-file stretch blocks anyone walking through their spot, but not past it in time", () => {
  const table = new Table(narrow);
  table.book(stand("s", 0, 10, 5));
  expect(table.conflicts(walk("w", 0, 0, 9, 1))[0]?.with.rider).toBe("s");
  expect(table.conflicts(walk("w", 0, 0, 5 - reach, 1))[0]?.kind).toBe("single");
  expect(table.conflicts(walk("w", 10, 0, 9, 1))).toEqual([]);
});

test("a standing rider in a single-file stretch blocks a walker even far from them", () => {
  const table = new Table(withSingle);
  table.book(stand("s", 0, 10, 4.2));
  expect(table.conflicts(walk("w", 0, 9, 5.5, 1))[0]?.kind).toBe("single");
});

test("a standing rider in a passing stretch does not affect a walker", () => {
  const table = new Table(wide);
  table.book(stand("s", 0, 10, 5));
  expect(table.conflicts(walk("w", 0, 0, 9, 1))).toEqual([]);
  expect(table.conflicts(walk("w", 0, 9, 0, 1))).toEqual([]);
  expect(table.earliestFree(walk("w", 0, 0, 9, 1))).toBe(0);
  expect(table.slowZones()).toEqual([]);
});

test("a standing rider in a squeeze stretch lets a walker pass without waiting, in a slow zone", () => {
  const table = new Table(squeezed);
  table.book(stand("s", 0, 10, 5));
  expect(table.conflicts(walk("w", 0, 0, 9, 1))).toEqual([]);
  expect(table.earliestFree(walk("w", 0, 9, 0, 1))).toBe(0);
  const [z] = table.slowZones();
  expect(table.slowZones()).toHaveLength(1);
  expect(z?.factor).toBeCloseTo(0.75);
  expect(z?.x0).toBeCloseTo(5 - 2 * HALF_DEPTH);
  expect(z?.x1).toBeCloseTo(5 + 2 * HALF_DEPTH);
  expect([z?.t0, z?.t1]).toEqual([0, 10]);
});

test("a stander in a single-file stretch has no slow zone and a stander elsewhere does not block a walker in it", () => {
  const table = new Table(withSingle);
  table.book(stand("s", 0, 10, 2));
  expect(table.slowZones()).toEqual([]);
  expect(table.conflicts(walk("w", 0, 9, 3, 1))).toEqual([]);
  expect(table.conflicts(walk("w", 0, 9, 0, 1))).toEqual([]);
});

test("earliestFree is 0 when clear and otherwise exactly the wait behind a slower walker", () => {
  const table = new Table(wide);
  expect(table.earliestFree(walk("b", 0, 0, 5, 1))).toBe(0);
  table.book(walk("a", 0, 2, 8, 1));
  // b starts at 2 too, so must start reach later to keep the gap.
  const b = walk("b", 0, 2, 8, 1);
  const wait = table.earliestFree(b);
  expect(wait).toBeCloseTo(reach);
  expect(table.conflicts(shifted(b, wait))).toEqual([]);
  expect(table.conflicts(shifted(b, wait - 0.01))).not.toEqual([]);
});

test("earliestFree waits for a standing rider in a single-file stretch to leave", () => {
  const table = new Table(narrow);
  table.book(stand("s", 1, 7, 5));
  const b = walk("b", 0, 0, 9, 1);
  const wait = table.earliestFree(b);
  // The stander holds the whole single-file stretch until t = 7.
  expect(wait).toBeCloseTo(7);
  expect(table.conflicts(shifted(b, wait))).toEqual([]);
});

test("earliestFree for a head-on walker waits until the single-file stretch is clear", () => {
  const table = new Table(withSingle);
  table.book(walk("a", 0, 0, 10, 1));
  const b = walk("b", 0, 10, 0, 1);
  const wait = table.earliestFree(b);
  expect(wait).toBeGreaterThan(0);
  expect(table.conflicts(shifted(b, wait))).toEqual([]);
  expect(table.conflicts(shifted(b, wait - 0.01))).not.toEqual([]);
  // a leaves the stretch's far edge (6 + HALF_DEPTH) at t = 6.14; b is at that edge at t = 3.86 + wait.
  expect(wait).toBeCloseTo(6 + HALF_DEPTH - (10 - (6 + HALF_DEPTH)));
});

test("earliestFree clears several bookings, including a multi-point path", () => {
  const table = new Table(withSingle);
  table.book(walk("a", 0, 0, 10, 1));
  table.book(stand("s", 12, 20, 8));
  const b = {
    rider: "b",
    dir: -1 as const,
    points: [
      { t: 0, x: 10 },
      { t: 3, x: 7 },
      { t: 5, x: 7 },
      { t: 9, x: 3 },
    ],
  };
  const wait = table.earliestFree(b);
  expect(table.conflicts(shifted(b, wait))).toEqual([]);
  if (wait > 0)
    expect(table.conflicts(shifted(b, wait - 0.01))).not.toEqual([]);
});

const near = (a: number, b: number, tol = 0.01): boolean =>
  Math.abs(a - b) <= tol;

test("between forward seat rows the aisle is 0.645 m on the Xcelsior and 0.61 m on the Urbino", () => {
  const xd = stretchesOf(BUSES.xd40);
  expect(xd.some((s) => near(s.width, 0.645) && s.x1 - s.x0 > 1)).toBe(true);
  const ur = stretchesOf(BUSES.urbino);
  expect(ur.some((s) => near(s.width, 0.61) && s.x1 - s.x0 > 1)).toBe(true);
});

test("door wells are passing stretches", () => {
  for (const bus of Object.values(BUSES))
    for (const d of bus.doors) {
      const st = stretchesOf(bus).find((s) => s.x0 <= d.x && d.x <= s.x1);
      expect(st).toBeDefined();
      expect(classify(st?.width ?? 0)).toBe("pass");
    }
});

test("stretches cover the aisle without gaps, and neighbours differ in width", () => {
  for (const bus of Object.values(BUSES)) {
    const st = stretchesOf(bus);
    expect(st.length).toBeGreaterThan(0);
    for (let k = 1; k < st.length; k++) {
      expect(st[k]?.x0).toBeCloseTo(st[k - 1]?.x1 ?? NaN, 9);
      expect(st[k]?.width).not.toBeCloseTo(st[k - 1]?.width ?? NaN, 6);
    }
  }
});
