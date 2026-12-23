import { describe, expect, test } from "bun:test";
import { animateBusPlan, PAUSE } from "./export.ts";
import {
  busScene,
  busState,
  type El,
  fareDevicesOf,
  leafBox,
  leafRect,
  type LeafState,
  m,
  polesOf,
} from "./scene.ts";
import {
  DOOR_CLOSE,
  DT,
  endOf,
  type Fare,
  scenarioOf,
  simulate,
} from "./sim.ts";

test("everyone aboard comes in with the bus as it pulls in, and riders waiting to board stay put", () => {
  const s = { ...scenarioOf("xd40", "split"), onBoard: 40 };
  const run = simulate(s, endOf([s]));
  const kinds = new Set(run.tracks.map((t) => t.kind));
  expect(kinds).toEqual(new Set(["off", "on", "stay"]));
  const away = 5;
  const parked = busState(run, 0);
  const coming = busState(run, 0, { away, shut: 1 });
  run.tracks.forEach((track, i) => {
    const dx = (coming.riders[i]?.x ?? NaN) - (parked.riders[i]?.x ?? NaN);
    expect(dx).toBeCloseTo(track.kind === "on" ? 0 : m(away), 1);
  });
});

describe.each(["xd40", "urbino"] as const)("%s's door leaves", (key) => {
  const s = scenarioOf(key, "split");
  const run = simulate(s, endOf([s]));
  const W = run.bus.width;
  const wall = m(W);
  const slack = 0.05;

  /** Each leaf's box at `shut`, with its door. */
  const boxes = (shut: number) => {
    // `doorsShutAt` is 0 until the dwell ends and 1 once the doors have closed, so sample at those moments.
    const t = shut === 1 ? run.dwell + 10 : 0;
    const state = busState(run, t);
    return run.bus.doors.flatMap((d, di) =>
      [-1, 1].map((side, si) => {
        const l = state.leaves[di * 2 + si] as LeafState;
        return { d, side, box: leafBox(leafRect(d, side, W), l) };
      }),
    );
  };

  test("lie inside the body when an inward door is open, and outside it otherwise", () => {
    expect(run.bus.doors.map((d) => d.type).length).toBeGreaterThan(0);
    for (const { d, box } of boxes(0)) {
      if (d.type === "inward") expect(box.y1).toBeLessThanOrEqual(wall + slack);
      else expect(box.y0).toBeGreaterThanOrEqual(wall - slack);
      // Clear of the opening, along the wall, for the leaves that slide.
      if (d.type === "plug") {
        const lo = m(d.x - d.w / 2);
        const hi = m(d.x + d.w / 2);
        expect(box.x1 <= lo + slack || box.x0 >= hi - slack).toBe(true);
      }
    }
  });

  test("slide into the wall, clear of the opening, as pocket doors", () => {
    const pocket = {
      ...run,
      bus: {
        ...run.bus,
        doors: run.bus.doors.map((d) => ({ ...d, type: "pocket" as const })),
      },
    };
    const state = busState(pocket, 0);
    pocket.bus.doors.forEach((d, di) =>
      [-1, 1].forEach((side, si) => {
        const l = state.leaves[di * 2 + si] as LeafState;
        const box = leafBox(leafRect(d, side, W), l);
        expect(box.y0).toBeCloseTo(m(W - 0.07), 1);
        expect(box.y1).toBeCloseTo(m(W + 0.07), 1);
        const lo = m(d.x - d.w / 2);
        const hi = m(d.x + d.w / 2);
        expect(box.x1 <= lo + slack || box.x0 >= hi - slack).toBe(true);
      }),
    );
  });

  test("lie flush across the opening when shut", () => {
    for (const { d, side, box } of boxes(1)) {
      const r = leafRect(d, side, W);
      expect(box.x0).toBeCloseTo(r.x, 1);
      expect(box.x1).toBeCloseTo(r.x + r.width, 1);
      expect(box.y0).toBeCloseTo(m(W - 0.07), 1);
      expect(box.y1).toBeCloseTo(m(W + 0.07), 1);
    }
  });

  test("are drawn in the exported SVG as the page draws them, at a few times", () => {
    const scene = busScene(run, "test", key);
    const end = endOf([s]);
    const clock = {
      times: Array.from({ length: Math.round(end / DT) + 1 }, (_, k) => k * DT),
      dur: end + PAUSE,
    };
    const stateAt = (t: number) => busState(run, t);
    animateBusPlan(
      scene,
      run,
      clock,
      clock.times.map(stateAt),
      stateAt(end),
      10,
    );
    scene.leaves.forEach((leaf, i) => {
      const anim = leaf.children.find(
        (c): c is El => typeof c !== "string" && c.tag === "animateTransform",
      ) as El;
      expect(anim).toBeDefined();
      expect(anim.attrs.type).toBe(stateAt(0).leaves[i]?.kind);
      const keys = String(anim.attrs.keyTimes).split(";").map(Number);
      const vals = String(anim.attrs.values)
        .split(";")
        .map((v) => v.split(" ").map(Number));
      for (const t of [
        0,
        run.dwell,
        run.dwell + DOOR_CLOSE * 0.3,
        run.dwell + DOOR_CLOSE * 0.6,
        end,
      ]) {
        const at = t / clock.dur;
        let k = keys.findIndex((x) => x >= at);
        if (k < 0) k = keys.length - 1;
        const k0 = Math.max(0, k - 1);
        const span = (keys[k] as number) - (keys[k0] as number);
        const f = span === 0 ? 1 : (at - (keys[k0] as number)) / span;
        const want = stateAt(t).leaves[i]?.values as number[];
        const got = (vals[k0] as number[]).map(
          (v, d) => v + (((vals[k] as number[])[d] as number) - v) * f,
        );
        got.forEach((v, d) => expect(v).toBeCloseTo(want[d] as number, 0));
      }
    });
  });
});

describe.each(["xd40", "urbino"] as const)("%s's interior", (key) => {
  const s = scenarioOf(key, "split");
  const { bus } = simulate(s, endOf([s]));
  // Half a rider's shoulders, m.
  const HALF = 0.24;

  test("has readers and fareboxes only where riders pay", () => {
    const devices = (fare: Fare) => fareDevicesOf({ ...s, fare }, bus);
    expect(devices({ policy: "offboard" })).toEqual([]);
    expect(devices({ policy: "front", method: "inspection" })).toEqual([]);

    const taps = devices({ policy: "tap" });
    expect(taps.every((f) => f.kind === "reader")).toBe(true);
    for (const d of bus.doors)
      expect(taps.filter((f) => Math.abs(f.x - d.x) < d.w).length).toBe(
        d.channels,
      );

    for (const [method, kind] of [
      ["exactChange", "farebox"],
      ["smartCard", "reader"],
    ] as const)
      expect(devices({ policy: "front", method }).map((f) => f.kind)).toEqual([
        kind,
      ]);
  });

  test("keeps poles and fare devices out of riders' way", () => {
    const things = [
      ...polesOf(bus),
      ...fareDevicesOf({ ...s, fare: { policy: "tap" } }, bus),
    ];
    for (const { x, y } of things) {
      expect(Math.abs(y - bus.width / 2)).toBeGreaterThan(HALF);
      // Only the curb side's could stand in a door's way in.
      if (y < bus.width / 2) continue;
      for (const d of bus.doors)
        expect(Math.abs(x - d.x)).toBeGreaterThan(d.w / 2);
    }
  });
});
