import { expect, test } from "bun:test";
import { busState, m } from "./scene.ts";
import { endOf, scenarioOf, simulate } from "./sim.ts";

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
