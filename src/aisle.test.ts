import { expect, test } from "bun:test";
import { BUSES } from "./sim.ts";
import {
  classify,
  PASS_WIDTH,
  SQUEEZE_WIDTH,
  speedFactor,
  stretchesOf,
} from "./aisle.ts";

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
