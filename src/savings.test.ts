// Checks the savings against the published report's own numbers and the page's own dwells.

import { describe, expect, test } from "bun:test";
import {
  boardingsPerBusHour,
  doorSeconds,
  OURS,
  parseChoices,
  REPORTS,
  reportSeconds,
  riderHours,
  savings,
  together,
  withChoices,
} from "./savings.ts";
import { type BusKey, dwellOf, type Fare, scenarioOf } from "./sim.ts";

const OFF: Fare = { policy: "offboard" };
const TAP: Fare = { policy: "tap" };
const FRONT: Fare = { policy: "front", method: "smartCard" };

describe("the report's method", () => {
  // The report's table "Boarding and Alighting Times per Passenger", as published:
  // separate then same stops, for off-board, tap, and front-door fares.
  test.each([
    [2, 1, [2.36, 2.1, 2.96, 2.75, 4.06, 2.75]],
    [3, 1, [1.58, 1.4, 2.03, 2.2, 3.54, 2.75]],
    [6, 2, [0.88, 0.7, 1.13, 1.1, 2.09, 1.38]],
    [8, 2, [0.66, 0.53, 0.84, 0.83, 1.98, 1.38]],
  ])("%d channels match its table", (channels, front, table) => {
    const ours = [OFF, TAP, FRONT].flatMap((fare) => {
      const r = reportSeconds(channels, front, fare, true);
      return [r.separateStops, r.sameStops];
    });
    ours.forEach((x, i) => {
      // Within its rounding.
      expect(Math.abs(x - (table[i] ?? 0))).toBeLessThan(0.0051);
    });
  });

  test("with its articulated buses added, it gives the published 5.0 to 6.6 million hours", () => {
    const standard = savings(
      scenarioOf("xd40", "split"),
      scenarioOf("urbino", "split"),
      REPORTS,
    );
    const articulated = savings(
      scenarioOf("xd60", "split"),
      scenarioOf("urbino18", "split"),
      REPORTS,
    );
    const both = together(standard, articulated, REPORTS).hours;
    expect(both.low / 1e6).toBeCloseTo(5.0, 1);
    expect(both.high / 1e6).toBeCloseTo(6.6, 1);
  });

  test("the federal counts give its 2019 figures", () => {
    expect(boardingsPerBusHour(2019)).toBeCloseTo(53.5, 1);
    expect(Math.round(riderHours(2019))).toBe(265_376_229);
  });
});

describe("our method", () => {
  test.each(["xd40", "urbino"] as BusKey[])(
    "%s takes as long per rider as the page's stop",
    (bus) => {
      // At 20 off and 20 on, these shares come to whole riders, so the stop is exactly 20 trips.
      for (const fare of [OFF, TAP]) {
        const s = { ...scenarioOf(bus, "conservative"), fare };
        expect(doorSeconds(bus, fare, "conservative")).toBeCloseTo(
          dwellOf(s) / 20,
          1,
        );
      }
      const front = { ...scenarioOf(bus, "split"), fare: FRONT };
      expect(
        Math.abs(doorSeconds(bus, FRONT, "split") - dwellOf(front) / 20),
      ).toBeLessThan(0.1);
    },
  );

  test("split on/off is never slower than the page's stop by more than a rider", () => {
    for (const bus of ["xd40", "urbino"] as const)
      for (const fare of [OFF, TAP]) {
        const s = { ...scenarioOf(bus, "split"), fare };
        expect(
          Math.abs(doorSeconds(bus, fare, "split") * 20 - dwellOf(s)),
        ).toBeLessThan(2.75);
      }
  });

  test("swapping the buses turns the savings into a loss of the same size", () => {
    const a = { ...scenarioOf("xd40", "split"), fare: TAP };
    const b = { ...scenarioOf("urbino", "split"), fare: TAP };
    const there = savings(a, b, OURS);
    const back = savings(b, a, OURS);
    expect(there.dollars.low).toBeGreaterThan(0);
    expect(back.dollars.low).toBeCloseTo(-there.dollars.high, 3);
  });
});

describe("articulated buses", () => {
  const xd60 = { ...scenarioOf("xd60", "split"), fare: TAP };
  const urbino18 = { ...scenarioOf("urbino18", "split"), fare: TAP };

  test("the Novas' wider front door makes today's buses faster, and so the savings smaller", () => {
    const mixed = savings(xd60, urbino18, OURS);
    const narrow = savings(xd60, urbino18, { ...OURS, narrowDoors: true });
    expect(mixed.before.high).toBeLessThan(narrow.before.high);
    expect(mixed.dollars.low).toBeGreaterThan(0);
    expect(mixed.dollars.high).toBeLessThan(narrow.dollars.high);
  });

  test("a bus is only replaced by one of its size", () => {
    expect(() => savings(xd60, scenarioOf("urbino", "split"), OURS)).toThrow();
  });
});

test("choices survive the URL, and ours leave nothing in it", () => {
  const search = "?embed&b=xd40.20.20.20.tap.s";
  expect(parseChoices(withChoices(search, REPORTS))).toEqual(REPORTS);
  const own = { ...OURS, stops: "own" as const, hourValue: 25 };
  expect(parseChoices(withChoices(search, own))).toEqual(own);
  expect(
    [...new URLSearchParams(withChoices(search, OURS)).keys()].sort(),
  ).toEqual(["b", "embed"]);
  expect(parseChoices("?year=1999&stops=x&value=-3")).toEqual(OURS);
});
