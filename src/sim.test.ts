// The simulation's promises: the TCQSM's loads and rates, riders served per door, one at a time per channel,
// everyone where they belong when the doors close and at the end, and tracks the drawing can trust.

import { describe, expect, test } from "bun:test";
import { BODY, overlaps } from "./body.ts";
import { busScene, planView, PX } from "./scene.ts";
import {
  alightTime,
  capacityOf,
  seatsOf,
  standingSpots,
  STANDEE,
  standees,
  standeeSeconds,
  BEHIND,
  BOARD,
  BUSES,
  type BusKey,
  type ChannelLoad,
  DT,
  driveAt,
  dwellOf,
  endOf,
  LEAD,
  loadsOf,
  share,
  TWO_WAY,
  BUSIEST_PERCENT,
  poseAt,
  seatHeading,
  setupOf,
  type RiderSetup,
  QUEUE_COL,
  QUEUE_FRONT,
  QUEUE_ROW,
  RIDER_REACH,
  type Fare,
  FARE_METHODS,
  type FareMethod,
  boardTime,
  type Scenario,
  scenarioOf,
  type Run,
  simulate,
  TAIL,
  TURN,
  type Track,
  VERSIONS,
  type Version,
  WALK,
} from "./sim.ts";

/** The buses the page opens with, whose numbers below are worked by hand. */
type Opening = "xd40" | "urbino";
const KEYS: Opening[] = ["xd40", "urbino"];
const CASES = KEYS.flatMap((key) =>
  VERSIONS.map((version) => ({ key, version })),
);

/** Each run as the page and the exporters make it: both buses simulated to the same end. */
const runs = new Map<string, Run>();
function run(key: BusKey, version: Version): Run {
  const id = `${key} ${version}`;
  let r = runs.get(id);
  if (r === undefined) {
    const scenarios = KEYS.map((k) => scenarioOf(k, version));
    r = simulate(scenarioOf(key, version), endOf(scenarios));
    runs.set(id, r);
  }
  return r;
}

/** The frame at `t`, s. */
const frameAt = (r: Run, t: number): number => Math.round((t - r.t0) / DT);

/** The busiest door's riders off and on, by the TCQSM's Exhibit 6-49 (4th ed., p. 6-78), of 20 each. */
const BUSIEST: Record<number, { off: number; on: number }> = {
  2: { off: 15, on: 12 }, // 75% and 60% of one channel
  6: { off: 10, on: 10 }, // 25% of each of the door's 2 channels, so 50%
};

/**
 * When each bus's doors close, s: its slowest door's riders, off before on, at the TCQSM's rates,
 * 20% slower only for riders whose service overlaps service the other way at the same door.
 * By hand, with 1.75 s per rider and 2.5 s off at the front door:
 * - `xd40` has one channel per door, so there is never an overlap.
 *   Conservative: front (5 off, 8 on) 5 * 2.5 + 8 * 1.75 = 26.5 s; rear (15 off, 12 on) 27 * 1.75 = 47.25 s.
 *   Split: front (5 off, 12 on) 33.5 s; rear (15 off, 8 on) 23 * 1.75 = 40.25 s.
 * - `urbino` conservative: the middle door (10 off, 10 on) in 2 channels, 5 and 5 each way, 5 * 1.75 = 8.75 s off, then 8.75 s on, 17.5 s,
 *   with nobody overlapping, since both channels end getting off together;
 *   the rear door (5 off, 5 on) ends at 9.1 s and the front door, whose riders get off at 2.5 s each, at 11.5 s (see "two-way flow").
 * - `urbino` split: the front door has 5 off and 10 on: channels 0 and 1 get off 3 and 2 riders (free at 7.5 s and 5 s),
 *   the 1st boarder starts at 5 s and overlaps the 5th rider off (both 20%); the 2nd starts at 7.1 s, still overlapping it (8.0 s now);
 *   the other 8 start at 8.0 s and after, 16.2 s in all. The middle door (10 off, 5 on) ends at 8.75 + 3 * 1.75 = 14 s.
 */
const DWELL: Record<Opening, Record<Version, number>> = {
  xd40: { conservative: 47.25, split: 40.25 },
  urbino: { conservative: 17.5, split: 16.2 },
};

interface Channel {
  door: number;
  channel: number;
  /** Seconds per rider getting off here. */
  alight: number;
  off: RiderSetup[];
  on: RiderSetup[];
}

/**
 * Each channel's riders and their turns, door by door, front to back.
 * This relies on the order `setupOf` adds riders in: every channel's riders getting off, channel by channel,
 * then every channel's riders getting on, in the same order; a change to that order fails loudly here.
 */
function channels(r: Run): Channel[] {
  const out: Channel[] = [];
  let next = 0;
  const loads = loadsOf(r.scenario);
  const { riders } = setupOf(r.scenario);
  const take = (n: number): RiderSetup[] => {
    const got = riders.slice(next, next + n);
    next += n;
    return got;
  };
  r.bus.doors.forEach((d, di) => {
    for (let c = 0; c < d.channels; c++) {
      const load = loads[di]?.[c];
      if (load === undefined)
        throw new Error(`no load for door ${di} channel ${c}`);
      out.push({
        door: di,
        channel: c,
        alight: alightTime(r.scenario, d),
        off: take(load.off),
        on: [],
      });
    }
  });
  for (const ch of out) {
    const load = loads[ch.door]?.[ch.channel];
    ch.on = take(load?.on ?? 0);
  }
  const stays = riders.slice(next);
  expect(stays.every((t) => t.kind === "stay")).toBe(true);
  expect(stays.length).toBe(r.scenario.onBoard - r.scenario.alighting);
  return out;
}

/** Where a rider's center crosses the bus's curb-side wall, m from the front, or undefined if it never does. */
function crossing(tr: Track, wall: number): number | undefined {
  for (let i = 1; i < tr.y.length; i++) {
    const a = (tr.y[i - 1] as number) - wall;
    const b = (tr.y[i] as number) - wall;
    if (a === 0 || a * b < 0) return tr.x[i - 1] as number;
  }
  return undefined;
}

/** The hand-written loads the computed ones replaced, for 20 off and 20 on. */
// Urbino `conservative`: the middle door has 10 riders each way, 5 and 5 over its 2 channels,
// and the other doors 5, taken 3 and 2 off (the first free channel, the lower-numbered, takes the next rider on a tie);
// after the 5th rider off starts, the channel free then boards first, so it gets the extra boarder: 2 and 3.
// `split` puts the busiest boarding door at the front (10 on there, 5 at the middle).
// Front door, 5 off and 10 on: off 3 and 2 as above; the boarders' split follows from the times in `DWELL`'s comment.
const URBINO_CONSERVATIVE: ChannelLoad[][] = [
  [
    { off: 3, on: 2 },
    { off: 2, on: 3 },
  ],
  [
    { off: 5, on: 5 },
    { off: 5, on: 5 },
  ],
  [
    { off: 3, on: 2 },
    { off: 2, on: 3 },
  ],
];
const URBINO_SPLIT: ChannelLoad[][] = [
  [
    { off: 3, on: 4 },
    { off: 2, on: 6 },
  ],
  [
    { off: 5, on: 3 },
    { off: 5, on: 2 },
  ],
  [
    { off: 3, on: 2 },
    { off: 2, on: 3 },
  ],
];
const TABLES: Record<Opening, Record<Version, ChannelLoad[][]>> = {
  xd40: {
    conservative: [[{ off: 5, on: 8 }], [{ off: 15, on: 12 }]],
    split: [[{ off: 5, on: 12 }], [{ off: 15, on: 8 }]],
  },
  urbino: { conservative: URBINO_CONSERVATIVE, split: URBINO_SPLIT },
};

const COUNTS = Array.from({ length: 61 }, (_, n) => n);

describe("loads", () => {
  test.each(CASES)(
    "$key $version: 20 off and 20 on give the hand-written table",
    ({ key, version }) => {
      expect(loadsOf(scenarioOf(key, version))).toEqual(TABLES[key][version]);
    },
  );

  test.each(CASES)(
    "$key $version: totals match the counts and the busiest door's share holds within a rider",
    ({ key, version }) => {
      // Exhibit 6-49 per channel, so the busiest door has that share in each of its channels.
      const percent = { 2: { off: 75, on: 60 }, 6: { off: 50, on: 50 } };
      for (const alighting of COUNTS) {
        for (const boarding of [0, 1, 7, 20, 33, 60]) {
          const doors = loadsOf({
            bus: key,
            onBoard: alighting,
            alighting,
            boarding,
            version,
            fare: { policy: "offboard" },
            doors: scenarioOf(key, version).doors,
          }).map((d) => ({
            off: d.reduce((n, l) => n + l.off, 0),
            on: d.reduce((n, l) => n + l.on, 0),
          }));
          const p = percent[doors.length === 2 ? 2 : 6];
          const offs = doors.map((d) => d.off);
          const ons = doors.map((d) => d.on);
          expect(offs.reduce((a, b) => a + b, 0)).toBe(alighting);
          expect(ons.reduce((a, b) => a + b, 0)).toBe(boarding);
          expect(
            Math.abs(Math.max(...offs) - (alighting * p.off) / 100),
          ).toBeLessThanOrEqual(1);
          expect(
            Math.abs(Math.max(...ons) - (boarding * p.on) / 100),
          ).toBeLessThanOrEqual(1);
          // The other doors differ by at most a rider.
          for (const xs of [offs, ons]) {
            const rest = [...xs].sort((a, b) => a - b).slice(0, -1);
            expect(Math.max(...rest) - Math.min(...rest)).toBeLessThanOrEqual(
              1,
            );
          }
        }
      }
    },
  );

  test.each(CASES)(
    "$key $version: the busiest door never has fewer riders than another",
    ({ key, version }) => {
      const doorsOf = (
        alighting: number,
        boarding: number,
      ): { off: number[]; on: number[] } => {
        const doors = loadsOf({
          bus: key,
          onBoard: alighting,
          alighting,
          boarding,
          version,
          fare: { policy: "offboard" },
          doors: scenarioOf(key, version).doors,
        });
        return {
          off: doors.map((d) => d.reduce((n, l) => n + l.off, 0)),
          on: doors.map((d) => d.reduce((n, l) => n + l.on, 0)),
        };
      };
      const at = (xs: number[]): number => xs.indexOf(Math.max(...xs));
      const usual = doorsOf(20, 20);
      const want = { off: at(usual.off), on: at(usual.on) };
      for (const n of COUNTS) {
        for (const m of [0, 1, 7, 20, 33, 60]) {
          for (const [alighting, boarding] of [
            [n, m],
            [m, n],
          ] as const) {
            const { off, on } = doorsOf(alighting, boarding);
            expect(off[want.off]).toBe(Math.max(...off));
            expect(on[want.on]).toBe(Math.max(...on));
          }
        }
      }
    },
  );

  test("share: the busiest channel is never beaten, for 2, 3, 4, and 6 channels", () => {
    for (const channels of [2, 3, 4, 6]) {
      const p = BUSIEST_PERCENT[channels];
      expect(p).toBeDefined();
      for (const percent of [p?.off ?? 0, p?.on ?? 0]) {
        for (const total of COUNTS) {
          for (let busiest = 0; busiest < channels; busiest++) {
            const xs = share(total, channels, busiest, percent);
            expect(xs.length).toBe(channels);
            expect(xs.reduce((a, b) => a + b, 0)).toBe(total);
            expect(xs[busiest]).toBe(Math.max(...xs));
            const rest = xs.filter((_, i) => i !== busiest);
            expect(Math.max(...rest) - Math.min(...rest)).toBeLessThanOrEqual(
              1,
            );
          }
        }
      }
    }
  });

  test("share: Exhibit 6-49's 3 and 4 channel rows", () => {
    expect(BUSIEST_PERCENT[3]).toEqual({ off: 45, on: 45 });
    expect(BUSIEST_PERCENT[4]).toEqual({ off: 35, on: 35 });
    expect(share(20, 3, 1, 45)).toEqual([6, 9, 5]);
    expect(share(20, 4, 1, 35)).toEqual([5, 7, 4, 4]);
  });

  test.each(CASES)(
    "$key $version: no riders either way still runs",
    ({ key, version }) => {
      for (const [alighting, boarding] of [
        [0, 0],
        [0, 5],
        [5, 0],
      ] as const) {
        const s: Scenario = {
          bus: key,
          onBoard: alighting,
          alighting,
          boarding,
          version,
          fare: { policy: "offboard" },
          doors: scenarioOf(key, version).doors,
        };
        expect(dwellOf(s)).toBeGreaterThanOrEqual(0);
        expect(simulate(s, endOf([s])).tracks.length).toBe(
          alighting + boarding,
        );
      }
    },
  );

  test.each(CASES)(
    "$key $version: one per channel, 20 off and 20 on",
    ({ key, version }) => {
      const bus = BUSES[key];
      const load = loadsOf(scenarioOf(key, version));
      expect(load.length).toBe(bus.doors.length);
      bus.doors.forEach((d, di) => {
        expect(load[di]?.length).toBe(d.channels);
      });
      const all = load.flat();
      expect(all.reduce((n, l) => n + l.off, 0)).toBe(20);
      expect(all.reduce((n, l) => n + l.on, 0)).toBe(20);
    },
  );

  test.each(CASES)(
    "$key $version: the busiest door's shares match Exhibit 6-49, per channel",
    ({ key, version }) => {
      const doors = loadsOf(scenarioOf(key, version)).map((d) => ({
        off: d.reduce((n, l) => n + l.off, 0),
        on: d.reduce((n, l) => n + l.on, 0),
      }));
      const expected = BUSIEST[doors.length === 2 ? 2 : 6];
      expect(expected).toBeDefined();
      expect(Math.max(...doors.map((l) => l.off))).toBe(expected?.off ?? -1);
      expect(Math.max(...doors.map((l) => l.on))).toBe(expected?.on ?? -1);
      // With 3 doors, the other riders spread evenly over the other two: 25% each.
      if (doors.length === 3) {
        expect(doors.map((d) => d.off).sort((a, b) => a - b)).toEqual([
          5, 5, 10,
        ]);
        expect(doors.map((d) => d.on).sort((a, b) => a - b)).toEqual([
          5, 5, 10,
        ]);
        // The middle door is the busiest off in both versions and on in `conservative`; `split` boards at the front.
        expect(doors[1]?.off).toBe(10);
        expect(doors[version === "split" ? 0 : 1]?.on).toBe(10);
      }
    },
  );

  test.each(KEYS)(
    "%s: conservative crowds one door both ways, split two",
    (key) => {
      const busiest = (version: Version): { off: number; on: number } => {
        const doors = loadsOf(scenarioOf(key, version)).map((d) => ({
          off: d.reduce((n, l) => n + l.off, 0),
          on: d.reduce((n, l) => n + l.on, 0),
        }));
        const off = doors.map((d) => d.off);
        const on = doors.map((d) => d.on);
        const max = (xs: number[]): number => Math.max(...xs);
        // The busiest door is a single one, so which it is means something.
        expect(off.filter((x) => x === max(off)).length).toBe(1);
        expect(on.filter((x) => x === max(on)).length).toBe(1);
        return { off: off.indexOf(max(off)), on: on.indexOf(max(on)) };
      };
      const c = busiest("conservative");
      expect(c.off).toBe(c.on);
      const s = busiest("split");
      expect(s.off).not.toBe(s.on);
    },
  );
});

describe("two-way flow", () => {
  const off = { policy: "offboard" } as const;
  const ride = (
    bus: BusKey,
    alighting: number,
    boarding: number,
    fare: Fare = off,
  ): Scenario => ({
    bus,
    onBoard: alighting,
    alighting,
    boarding,
    version: "conservative",
    fare,
    doors: scenarioOf(bus, "conservative").doors,
  });
  const starts = (tracks: RiderSetup[]): number[] => tracks.map((t) => t.start);

  test("a door with one channel never takes the 20%, whatever the mix", () => {
    // The `xd40`'s doors have one channel: rear 6 off and 6 on is (6 + 6) * 1.75 = 21 s, not 25.2 s.
    // Conservative gives the rear 75% of 8 off (6) and 60% of 10 on (6), the front 2 and 4.
    const s = ride("xd40", 8, 10);
    expect(loadsOf(s).flat()).toEqual([
      { off: 2, on: 4 },
      { off: 6, on: 6 },
    ]);
    // Front 2 * 2.5 + 4 * 1.75 = 12 s.
    expect(dwellOf(s)).toBeCloseTo(21, 9);
  });

  test("a door whose channels end getting off together has nobody against the flow", () => {
    // `urbino`, 20 off and 20 on: the middle door has 10 and 10, so 5 off in each channel, both done at 8.75 s,
    // and then 5 on in each, 8.75 s more: 17.5 s, with no 20% anywhere.
    const r = simulate(ride("urbino", 20, 20), 40);
    const [, middle] = channels(r).filter((c) => c.door === 1);
    expect(starts(middle?.off ?? [])).toEqual([0, 1.75, 3.5, 5.25, 7]);
    expect(starts(middle?.on ?? [])).toEqual([8.75, 10.5, 12.25, 14, 15.75]);
    expect(dwellOf(ride("urbino", 20, 20))).toBeCloseTo(17.5, 9);
  });

  test("a free channel boards while the other finishes its last rider off, and only those two take the 20%", () => {
    // `urbino`'s rear door, 5 off and 5 on at 1.75 s each. Channel 0 takes the 1st, 3rd, and 5th rider off, channel 1 the 2nd and 4th:
    //   off: ch 0 at 0, 1.75, 3.5; ch 1 at 0, 1.75 (free at 3.5 s).
    // Nobody is left to get off once the 5th starts, at 3.5 s, so channel 1, free then, boards the 1st rider while channel 0 is still on the 5th:
    // those two overlap, so each takes 1.75 * 1.2 = 2.1 s: the 5th off ends at 5.6 s, the 1st boarder at 5.6 s.
    // Then nobody overlaps: boarders 2 and 3 start at 5.6 s (channels 0 and 1), 4 and 5 at 7.35 s, and everyone is through at 9.1 s.
    const r = simulate(ride("urbino", 20, 20), 40);
    const [ch0, ch1] = channels(r).filter((c) => c.door === 2);
    expect(starts(ch0?.off ?? [])).toEqual([0, 1.75, 3.5]);
    expect(starts(ch1?.off ?? [])).toEqual([0, 1.75]);
    expect(starts(ch1?.on ?? [])).toEqual([3.5, 5.6, 7.35]);
    expect(starts(ch0?.on ?? [])).toEqual([5.6, 7.35]);
    // Its last rider is through at 7.35 + 1.75 = 9.1 s, well before the middle door's 17.5 s.
  });

  test("a door with no riders one way never takes the 20%", () => {
    // 20 off and none on at `urbino`: the middle door has 10 off, 5 in each channel, 5 * 1.75 s.
    expect(dwellOf(ride("urbino", 20, 0))).toBeCloseTo(8.75, 9);
    // 0 off and 20 on: 5 in each channel of the middle door.
    expect(dwellOf(ride("urbino", 0, 20))).toBeCloseTo(8.75, 9);
  });
});

describe("dwell", () => {
  test.each(CASES)(
    "$key $version: the doors close when expected",
    ({ key, version }) => {
      expect(run(key, version).dwell).toBeCloseTo(DWELL[key][version], 9);
    },
  );

  test.each(VERSIONS)("%s: the three-door bus is quicker", (version) => {
    expect(run("urbino", version).dwell).toBeLessThan(
      run("xd40", version).dwell,
    );
  });

  test.each(VERSIONS)(
    "%s: both runs end a few seconds after the slower bus leaves",
    (version) => {
      const end = Math.max(...KEYS.map((k) => run(k, version).dwell)) + TAIL;
      for (const key of KEYS) {
        const r = run(key, version);
        expect(r.end).toBeCloseTo(end, 9);
        for (const tr of r.tracks)
          expect(tr.x.length).toBe(
            Math.ceil(end / DT) + Math.round(LEAD / DT) + 1,
          );
      }
    },
  );
});

describe("determinism", () => {
  test.each(CASES)(
    "$key $version: the same riders every time",
    ({ key, version }) => {
      const end = run(key, version).end;
      // Other runs first, so any state one run leaves behind shows up here.
      for (const other of CASES)
        simulate(scenarioOf(other.key, other.version), end);
      const again = simulate(scenarioOf(key, version), end);
      const first = run(key, version);
      expect(again.dwell).toBe(first.dwell);
      expect(again.tracks).toEqual(first.tracks);
    },
  );
});

/**
 * Checks door service against the rules, from the riders' start times alone:
 * - each channel lets one rider go at a time, back to back, each taking `base` s, or `base * TWO_WAY` s;
 * - the 20% is taken by exactly those riders whose time overlaps a rider going the other way through another channel of the door
 *   (a rider last in their channel has no next start, so their end is only bounded: by `base` below and `base * TWO_WAY` above);
 * - without `front` boarding, nobody boards at a door until every rider getting off there has started;
 * - the doors close within the slowest channel's last rider's possible end times, and not before any rider's nominal end.
 * Returns the bounds the dwell must lie in.
 */
function checkService(
  r: Run,
  bt: number,
  front: boolean,
): { lo: number; hi: number } {
  interface Turn {
    off: boolean;
    start: number;
    base: number;
    next: number | undefined;
    ch: number;
  }
  const byDoor = new Map<number, Turn[]>();
  for (const ch of channels(r)) {
    const turns: Turn[] = [
      ...ch.off.map((t) => ({ off: true, start: t.start, base: ch.alight })),
      ...ch.on.map((t) => ({ off: false, start: t.start, base: bt })),
    ]
      .sort((a, b) => a.start - b.start)
      .map((t, i, all) => ({
        ...t,
        next: all[i + 1]?.start,
        ch: ch.channel,
      }));
    byDoor.set(ch.door, [...(byDoor.get(ch.door) ?? []), ...turns]);
  }
  let lo = 0;
  let hi = 0;
  for (const turns of byDoor.values()) {
    // Surely and possibly overlapping, from the bounds of each end.
    const ends = (t: Turn): { min: number; max: number } =>
      t.next === undefined
        ? { min: t.start + t.base, max: t.start + t.base * TWO_WAY }
        : { min: t.next, max: t.next };
    const meets = (a: Turn, b: Turn, bound: "min" | "max"): boolean =>
      a.start < ends(b)[bound] - 1e-9 && b.start < ends(a)[bound] - 1e-9;
    for (const t of turns) {
      const gap = t.next === undefined ? undefined : t.next - t.start;
      if (gap !== undefined) {
        const slow = Math.abs(gap - t.base * TWO_WAY) < 1e-9;
        expect(slow || Math.abs(gap - t.base) < 1e-9).toBe(true);
        const others = turns.filter((o) => o.off !== t.off);
        if (slow) expect(others.some((o) => meets(t, o, "max"))).toBe(true);
        else expect(others.some((o) => meets(t, o, "min"))).toBe(false);
      } else {
        lo = Math.max(lo, t.start + t.base);
        hi = Math.max(hi, t.start + t.base * TWO_WAY);
      }
    }
    const offs = turns.filter((t) => t.off).map((t) => t.start);
    const ons = turns.filter((t) => !t.off).map((t) => t.start);
    if (!front && offs.length > 0 && ons.length > 0)
      expect(Math.max(...offs)).toBeLessThanOrEqual(Math.min(...ons) + 1e-9);
  }
  return { lo, hi };
}

describe("service", () => {
  test.each(CASES)(
    "$key $version: each door serves its riders one channel at a time, off before on",
    ({ key, version }) => {
      const r = run(key, version);
      const { lo, hi } = checkService(r, BOARD, false);
      expect(r.dwell).toBeGreaterThanOrEqual(lo - 1e-9);
      expect(r.dwell).toBeLessThanOrEqual(hi + 1e-9);
      for (const tr of r.tracks) expect(tr.start).toBeLessThan(r.dwell);
    },
  );

  test.each(CASES)(
    "$key $version: each door's riders go through it, within a channel's lane",
    ({ key, version }) => {
      const r = run(key, version);
      const wall = r.bus.width;
      const through = r.bus.doors.map(() => ({ off: 0, on: 0 }));
      for (const tr of r.tracks) {
        if (tr.kind === "stay") continue;
        const x = crossing(tr, wall) ?? Number.NaN;
        const di = r.bus.doors.findIndex(
          // Through the door's clear width, shoulders and all.
          (d) => Math.abs(x - d.x) + RIDER_REACH <= d.w / 2 + 1e-3,
        );
        const n = through[di];
        if (n === undefined) throw new Error(`through the wall at ${x} m`);
        n[tr.kind]++;
      }
      expect(through).toEqual(
        loadsOf(r.scenario).map((d) => ({
          off: d.reduce((n, c) => n + c.off, 0),
          on: d.reduce((n, c) => n + c.on, 0),
        })),
      );
    },
  );
});

describe("where riders end up", () => {
  test.each(CASES)(
    "$key $version: riders getting on are inside when the doors close",
    ({ key, version }) => {
      const r = run(key, version);
      const i = frameAt(r, r.dwell);
      for (const tr of r.tracks.filter((t) => t.kind === "on")) {
        const x = tr.x[i] as number;
        const y = tr.y[i] as number;
        expect(x).toBeGreaterThan(0);
        expect(x).toBeLessThan(r.bus.length);
        expect(y).toBeGreaterThan(0);
        // Not just over the threshold: far enough in that the doors close behind their shoulders.
        expect(y).toBeLessThan(r.bus.width - 0.25);
      }
    },
  );

  test.each(CASES)(
    "$key $version: at the end, riders off have faded and riders on each have a place",
    ({ key, version }) => {
      const r = run(key, version);
      const last = r.tracks[0]?.x.length ?? 0;
      expect(last).toBeGreaterThan(0);
      const at = last - 1;
      for (const tr of r.tracks.filter((t) => t.kind === "off"))
        expect(tr.opacity[at]).toBe(0);
      const places = r.tracks
        .filter((t) => t.kind === "on")
        .map((tr) => ({ x: tr.x[at] as number, y: tr.y[at] as number }));
      expect(places.length).toBe(20);
      for (const p of places) {
        expect(p.x - RIDER_REACH).toBeGreaterThan(0);
        expect(p.x + RIDER_REACH).toBeLessThan(r.bus.length);
        expect(p.y).toBeGreaterThan(0);
        expect(p.y).toBeLessThan(r.bus.width);
      }
      // No two riders in one place: the closest two standing spots are 0.38 m apart.
      places.forEach((p, a) => {
        places.slice(a + 1).forEach((q) => {
          expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThan(0.35);
        });
      });
    },
  );

  test.each(CASES)(
    "$key $version: riders stay in the drawing while they show",
    ({ key, version }) => {
      const r = run(key, version);
      // The drawing shows the bus's length from `BEHIND` behind its rear, mirrored, its top `OY` (0.25 m) above the bus.
      const back = r.bus.length + BEHIND;
      const view = planView([r]);
      const front = back - view.width / PX;
      const top = -0.25;
      const bottom = view.height / PX - 0.25;
      for (const tr of r.tracks) {
        for (let i = 0; i < tr.x.length; i++) {
          if ((tr.opacity[i] as number) <= 0) continue;
          const x = tr.x[i] as number;
          const y = tr.y[i] as number;
          expect(x + RIDER_REACH).toBeLessThanOrEqual(back + 1e-4);
          expect(x - RIDER_REACH).toBeGreaterThanOrEqual(front);
          expect(y - RIDER_REACH).toBeGreaterThanOrEqual(top);
          expect(y + RIDER_REACH).toBeLessThanOrEqual(bottom);
        }
      }
    },
  );
});

describe("tracks", () => {
  test.each(CASES)(
    "$key $version: finite, walked at walking pace, turned at turning pace",
    ({ key, version }) => {
      const r = run(key, version);
      // Float32 samples of positions up to about 15 m are good to about 1e-6 m.
      const eps = 1e-4;
      for (const tr of r.tracks) {
        for (const series of [tr.x, tr.y, tr.heading, tr.opacity])
          expect(series.every(Number.isFinite)).toBe(true);
        for (let i = 1; i < tr.x.length; i++) {
          const step = Math.hypot(
            (tr.x[i] as number) - (tr.x[i - 1] as number),
            (tr.y[i] as number) - (tr.y[i - 1] as number),
          );
          expect(step).toBeLessThanOrEqual(WALK * DT + 1e-3);
          expect(
            Math.abs((tr.heading[i] as number) - (tr.heading[i - 1] as number)),
          ).toBeLessThanOrEqual(TURN * DT + eps);
        }
      }
    },
  );

  test.each(CASES)(
    "$key $version: riders on stay in view, riders off only fade out",
    ({ key, version }) => {
      const r = run(key, version);
      for (const tr of r.tracks) {
        if (tr.kind === "on") {
          expect(tr.opacity.every((o) => o === 1)).toBe(true);
          continue;
        }
        expect(tr.opacity[0]).toBe(1);
        for (let i = 1; i < tr.opacity.length; i++)
          expect(tr.opacity[i]).toBeLessThanOrEqual(
            tr.opacity[i - 1] as number,
          );
      }
    },
  );

  test.each(CASES)(
    "$key $version: no rider crosses the threshold before their time",
    ({ key, version }) => {
      const r = run(key, version);
      for (const tr of r.tracks) {
        const i = Math.floor((tr.start - r.t0) / DT);
        // Before it, a rider walks up to the door, but never crosses the bus's curb-side wall.
        const side = Math.sign((tr.y[0] as number) - r.bus.width);
        for (let j = 0; j < i; j++)
          expect(Math.sign((tr.y[j] as number) - r.bus.width)).toBe(side);
      }
    },
  );
});

describe("seated riders", () => {
  test.each(CASES)(
    "$key $version: end facing the way their seat does",
    ({ key, version }) => {
      const r = run(key, version);
      const bus = BUSES[key];
      let seated = 0;
      for (const tr of r.tracks) {
        const last = tr.x.length - 1;
        const x = tr.x[last] as number;
        const y = tr.y[last] as number;
        const seat = bus.seats.find(
          (s) => Math.abs(s.x - x) < 1e-3 && Math.abs(s.y - y) < 1e-3,
        );
        if (seat === undefined || tr.opacity[last] === 0) continue;
        seated++;
        const diff =
          (tr.heading[last] as number) - seatHeading(seat, bus.width / 2);
        expect(
          Math.abs(Math.atan2(Math.sin(diff), Math.cos(diff))),
        ).toBeLessThan(1e-3);
      }
      expect(seated).toBeGreaterThan(0);
    },
  );
});

describe("poseAt", () => {
  test.each(CASES)(
    "$key $version: matches the samples and moves smoothly between them",
    ({ key, version }) => {
      const r = run(key, version);
      const h = DT / 4;
      r.tracks.forEach((tr, i) => {
        for (let k = 0; k < tr.x.length; k += 7) {
          const t = r.t0 + k * DT;
          const p = poseAt(r, i, t);
          const shift = tr.kind === "on" ? driveAt(r, t) : 0;
          expect(p.x).toBeCloseTo((tr.x[k] as number) - shift, 5);
          expect(p.y).toBeCloseTo(tr.y[k] as number, 5);
          expect(p.opacity).toBeCloseTo(tr.opacity[k] as number, 5);
        }
        // A quarter step apart, a rider moves no faster than they walk plus the bus drives.
        for (let t = r.t0; t < r.end; t += h) {
          const a = poseAt(r, i, t);
          const b = poseAt(r, i, t + h);
          const bus = Math.max(0, driveAt(r, t + h) - driveAt(r, t));
          expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeLessThanOrEqual(
            WALK * h + bus + 1e-3,
          );
        }
      });
    },
  );

  test("holds the last sample after the end and the first before the start", () => {
    const r = run("urbino", "conservative");
    const last = (r.tracks[0]?.x.length ?? 1) - 1;
    r.tracks.forEach((tr, i) => {
      const before = poseAt(r, i, r.t0 - 5);
      expect(before.x).toBeCloseTo(tr.x[0] as number, 5);
      expect(before.y).toBeCloseTo(tr.y[0] as number, 5);
      const after = poseAt(r, i, r.end + 5);
      expect(after.y).toBeCloseTo(tr.y[last] as number, 5);
      if (tr.kind === "off")
        expect(after.x).toBeCloseTo(tr.x[last] as number, 5);
    });
  });

  test("starts at the pull-in, `t0 = -LEAD`, and nobody goes through a door until they open at 0", () => {
    const r = run("urbino", "conservative");
    expect(r.t0).toBe(-LEAD);
    expect(frameAt(r, 0)).toBe(Math.round(LEAD / DT));
    r.tracks.forEach((tr, i) => {
      for (let t = r.t0; t <= 0; t += DT)
        expect(poseAt(r, i, t).y > r.bus.width).toBe(tr.kind === "on");
    });
  });

  test("throws for a rider who is not there", () => {
    const r = run("xd40", "split");
    expect(() => poseAt(r, r.tracks.length, 0)).toThrow();
  });
});

describe("fare policies", () => {
  const METHODS = Object.keys(FARE_METHODS) as FareMethod[];
  const FARES: Fare[] = [
    { policy: "offboard" },
    { policy: "tap" },
    ...METHODS.map((method): Fare => ({ policy: "front", method })),
  ];
  const name = (f: Fare): string =>
    f.policy === "front" ? `front ${f.method}` : f.policy;
  const FARE_CASES = KEYS.flatMap((key) =>
    FARES.map((fare) => ({ key, fare, name: name(fare) })),
  );
  // Riders getting on all pick a place when the first of them boards, so boarders beyond the seats free then
  // and the standing room (up to about 30 in the Urbino at the front door) have nowhere to go.
  const SIM_OFF = [0, 1, 7, 20, 40];
  const SIM_ON = [0, 1, 7, 20];

  const at = (
    bus: BusKey,
    alighting: number,
    boarding: number,
    fare: Fare,
    version: Version = "conservative",
  ): Scenario => ({
    bus,
    onBoard: alighting,
    alighting,
    boarding,
    version,
    fare,
    doors: scenarioOf(bus, version).doors,
  });

  test("Exhibit 6-4's boarding times", () => {
    expect(
      Object.fromEntries(
        METHODS.map((m) => [m, FARE_METHODS[m].seconds] as const),
      ),
    ).toEqual({
      inspection: 2.0,
      ticket: 3.0,
      exactChange: 4.5,
      validator: 4.0,
      magneticCard: 5.0,
      smartCard: 2.75,
    });
    expect(boardTime({ policy: "offboard" })).toBe(BOARD);
    expect(boardTime({ policy: "tap" })).toBe(2.75);
    expect(boardTime({ policy: "front", method: "exactChange" })).toBe(4.5);
  });

  test.each(FARE_CASES)(
    "$key $name: totals match for 0 to 40 off and on, boarding only at the front door under front",
    ({ key, fare }) => {
      for (const version of VERSIONS) {
        for (let alighting = 0; alighting <= 40; alighting++) {
          for (const boarding of [0, 1, 7, 20, 40]) {
            const s = at(key, alighting, boarding, fare, version);
            const loads = loadsOf(s);
            const all = loads.flat();
            expect(all.reduce((n, l) => n + l.off, 0)).toBe(alighting);
            expect(all.reduce((n, l) => n + l.on, 0)).toBe(boarding);
            if (fare.policy !== "front") continue;
            for (const door of loads.slice(1))
              for (const l of door) expect(l.on).toBe(0);
            const atFront = (loads[0] ?? []).reduce((n, l) => n + l.off, 0);
            // 25% at the front door, rounded to the nearest rider.
            expect(atFront).toBe(Math.round(alighting / 4));
            expect(Math.abs(atFront - alighting * 0.25)).toBeLessThanOrEqual(
              0.5,
            );
            // The rest are spread evenly over the other doors' channels.
            const rest = loads.slice(1).flatMap((d) => d.map((l) => l.off));
            expect(Math.max(...rest) - Math.min(...rest)).toBeLessThanOrEqual(
              1,
            );
          }
        }
      }
    },
  );

  test("front ignores the version", () => {
    for (const key of KEYS) {
      const fare: Fare = { policy: "front", method: "ticket" };
      expect(loadsOf(at(key, 20, 20, fare, "split"))).toEqual(
        loadsOf(at(key, 20, 20, fare, "conservative")),
      );
    }
  });

  test.each(FARE_CASES)(
    "$key $name: doors serve per the rules, and the dwell is the slowest channel's end",
    ({ key, fare }) => {
      for (const alighting of SIM_OFF) {
        for (const boarding of SIM_ON) {
          const s = at(key, alighting, boarding, fare);
          const r = simulate(s, endOf([s]));
          const bt = boardTime(fare) + standeeSeconds(s);
          expect(r.tracks.length).toBe(alighting + boarding);
          // Door by door, the rules hold; the dwell is one of the slowest last rider's two possible ends.
          const { lo, hi } = checkService(r, bt, fare.policy === "front");
          expect(r.dwell).toBeGreaterThanOrEqual(lo - 1e-9);
          expect(r.dwell).toBeLessThanOrEqual(hi + 1e-9);
          if (fare.policy === "front")
            for (const ch of channels(r))
              if (ch.door > 0) expect(ch.on.length).toBe(0);
          expect(r.dwell).toBeCloseTo(dwellOf(s), 9);
          // The boarders each end inside the bus, at their own spot.
          // (The last to board is still walking in at the doors' closing, so spots are compared at the end.)
          const i = frameAt(r, r.dwell);
          const last = frameAt(r, r.end);
          const ons = r.tracks.filter((t) => t.kind === "on");
          ons.forEach((a, j) => {
            expect(a.x[i] as number).toBeGreaterThan(0);
            expect(a.x[i] as number).toBeLessThan(r.bus.length);
            expect(a.y[i] as number).toBeGreaterThan(0);
            // Inside the bus's width by 0.1 m, not the 0.25 m of the default runs: with no 20%, a lone rider
            // getting on after one getting off (1 and 1) has 1.75 s to cross the door, and is 8 to 10 cm short of 0.25 m.
            expect(
              a.y[i] as number,
              `${key} ${alighting} off ${boarding} on`,
            ).toBeLessThan(r.bus.width - 0.1);
            const x = a.x[last] as number;
            const y = a.y[last] as number;
            for (const b of ons.slice(j + 1))
              expect(
                Math.hypot(
                  x - (b.x[last] as number),
                  y - (b.y[last] as number),
                ),
              ).toBeGreaterThan(0.05);
          });
        }
      }
    },
  );

  test("hand-computed dwell times", () => {
    // `tap`, `xd40`, 20 off and 20 on, conservative: one channel per door, so no 20% anywhere.
    // Front (5 * 2.5 + 8 * 2.75) = 34.5 s; rear (15 * 1.75 + 12 * 2.75) = 59.25 s (it was 71.1 s with the 20%).
    expect(dwellOf(at("xd40", 20, 20, { policy: "tap" }))).toBeCloseTo(
      59.25,
      9,
    );
    // `offboard` is `tap` at 1.75 s: rear 26.25 + 21 = 47.25 s (it was 56.7 s).
    expect(dwellOf(at("xd40", 20, 20, { policy: "offboard" }))).toBeCloseTo(
      47.25,
      9,
    );
    // `front` with visual inspection, `xd40`, 20 off and 8 on: 5 off at the front, 15 at the rear.
    // Front door, one channel: 5 off then 8 on, (5 * 2.5 + 8 * 2.0) = 28.5 s (it was 34.2 s with the 20%).
    // Rear, 15 off and none on: 15 * 1.75 = 26.25 s.
    const inspect = at("xd40", 20, 8, {
      policy: "front",
      method: "inspection",
    });
    expect(loadsOf(inspect).flat()).toEqual([
      { off: 5, on: 8 },
      { off: 15, on: 0 },
    ]);
    expect(dwellOf(inspect)).toBeCloseTo(28.5, 9);
    // `front` with exact change, `xd40`, 20 off and 20 on: 5 * 2.5 + 20 * 4.5 = 102.5 s, as before.
    expect(
      dwellOf(at("xd40", 20, 20, { policy: "front", method: "exactChange" })),
    ).toBeCloseTo(102.5, 9);
    // `front` with exact change, `urbino`, 8 off and 6 on: 2 off at the front door's second channel (non-farebox),
    // the other 6 over the 2 other doors, 3 each (1 and 2 over each door's channels), at 1.75 s each, so 3.5 s at most.
    // The first channel (farebox) boards from 0 at the same time as the second takes its riders off,
    // so the 20% applies to the overlapping riders only (each 4.5 s boarding or 2.5 s off, times 1.2):
    //   channel 1: 1st off at 0 (overlaps the 1st boarder), 3.0 s; 2nd off at 3.0, until 6.0 s (overlaps the 1st boarder, until 5.4 s);
    //   channel 0: 1st boarder 0 to 5.4 s; the 2nd starts at 5.4 s, as nobody is left to get off, but the 2nd off ends at 6.0, so it overlaps: 5.4 to 10.8 s;
    //   3rd boarder: channel 1 at 6.0 s (nobody going the other way), until 10.5 s; 4th: channel 1 at 10.5 s, until 15.0 s;
    //   5th: channel 0 at 10.8 s, until 15.3 s; 6th: channel 1 at 15.0 s, until 19.5 s.
    // It was 18 s.
    const urbino = at("urbino", 8, 6, {
      policy: "front",
      method: "exactChange",
    });
    expect(loadsOf(urbino)[0]).toEqual([
      { off: 0, on: 3 },
      { off: 2, on: 3 },
    ]);
    expect(dwellOf(urbino)).toBeCloseTo(19.5, 9);
    const r = simulate(urbino, endOf([urbino]));
    const ch = channels(r).slice(0, 2);
    expect(ch[0]?.on.map((t) => t.start)[1]).toBeCloseTo(5.4, 9);
    expect(ch[0]?.on.map((t) => t.start)[2]).toBeCloseTo(10.8, 9);
    expect(ch[1]?.off.map((t) => t.start)).toEqual([0, 3]);
    expect(ch[1]?.on.map((t) => t.start)).toEqual([6, 10.5, 15]);
    expect(r.dwell).toBeCloseTo(19.5, 9);
  });
});

describe("riders on board", () => {
  const POLICIES: Fare[] = [
    { policy: "offboard" },
    { policy: "tap" },
    { policy: "front", method: "ticket" },
  ];
  const ride = (
    bus: BusKey,
    onBoard: number,
    alighting: number,
    boarding: number,
    fare: Fare,
    version: Version = "conservative",
  ): Scenario => ({
    bus,
    onBoard,
    alighting,
    boarding,
    version,
    fare,
    doors: scenarioOf(bus, version).doors,
  });

  test("each bus's capacity is its seats and standing spots, as its source gives them", () => {
    // Altoona's report on bus 1211-P (p. 5): 36 seats with the driver's, 6 of them folding, and 45 standing.
    expect(seatsOf("xd40")).toBe(35);
    expect(standingSpots(BUSES.xd40).length).toBe(45);
    expect(capacityOf("xd40")).toBe(80);
    // Solaris's UITP 2023 sheet for the Urbino 12 electric: 21 seats, up to 77 passengers, so 56 standing by subtraction.
    expect(seatsOf("urbino")).toBe(21);
    expect(standingSpots(BUSES.urbino).length).toBe(56);
    expect(capacityOf("urbino")).toBe(77);
  });

  test.each(KEYS)(
    "%s: standing spots are on the floor, apart, and clear of the seats and the driver",
    (key) => {
      const bus = BUSES[key];
      const spots = standingSpots(bus);
      for (const p of spots) {
        expect(p.x - RIDER_REACH).toBeGreaterThan(0);
        expect(p.x + RIDER_REACH).toBeLessThanOrEqual(bus.length);
        expect(p.y - RIDER_REACH).toBeGreaterThanOrEqual(0);
        expect(p.y + RIDER_REACH).toBeLessThanOrEqual(bus.width);
        // Behind the front door, where the driver sits.
        expect(p.x).toBeGreaterThan(bus.doors[0]?.x ?? 0);
        for (const s of bus.seats)
          expect(Math.hypot(p.x - s.x, p.y - s.y)).toBeGreaterThan(0.4);
      }
      spots.forEach((p, a) => {
        for (const q of spots.slice(a + 1))
          expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThan(0.37);
      });
    },
  );

  test("fewer on board than get off, or more than fit, throws", () => {
    const fare: Fare = { policy: "offboard" };
    const few = ride("xd40", 5, 6, 0, fare);
    expect(() => dwellOf(few)).toThrow(/fewer than the 6 getting off/);
    expect(() => simulate(few, 10)).toThrow(/fewer than the 6 getting off/);
    // Too many as the bus arrives, and too many as it leaves.
    expect(() => dwellOf(ride("xd40", 81, 0, 0, fare))).toThrow(
      /capacity of 80/,
    );
    const after = ride("urbino", 75, 0, 5, fare);
    expect(() => dwellOf(after)).toThrow(/capacity of 77/);
    expect(() => simulate(after, 10)).toThrow(/capacity of 77/);
  });

  test("the standee surcharge applies exactly when anyone stands", () => {
    const fare: Fare = { policy: "offboard" };
    // The `xd40` has 35 seats: 35 aboard sit, 36 do not, whether on arriving or on leaving.
    expect(standees(ride("xd40", 35, 20, 20, fare))).toBe(false);
    expect(standees(ride("xd40", 36, 20, 20, fare))).toBe(true);
    expect(standees(ride("xd40", 30, 20, 25, fare))).toBe(false);
    expect(standees(ride("xd40", 30, 20, 26, fare))).toBe(true);
    // 35 aboard, 20 off and 20 on, nobody stands: the defaults' 47.25 s, the rear door's 15 * 1.75 + 12 * 1.75.
    // 36 aboard, so one stands: 0.5 s more per rider.
    // Rear (15 off, 12 on): 15 * (1.75 + 0.5) + 12 * (1.75 + 0.5) = 60.75 s;
    // front (5 off, 8 on): 5 * (2.5 + 0.5) + 8 * (1.75 + 0.5) = 33 s.
    expect(dwellOf(ride("xd40", 36, 20, 20, fare))).toBeCloseTo(60.75, 9);
    // 40 aboard sat everyone with the 40 seats drawn before; with 35, 5 stand, so 60.75 s.
    expect(dwellOf(ride("xd40", 40, 20, 20, fare))).toBeCloseTo(60.75, 9);
    expect(STANDEE).toBe(0.5);
  });

  // For each bus and policy: nobody staying, the seats just full, one standing, the bus full after the stop,
  // and full both arriving and leaving, every seat and standing spot taken.
  const CROWDS = KEYS.flatMap((bus) =>
    POLICIES.flatMap((fare) => {
      const alighting = 10;
      const boarding = 15;
      const seats = seatsOf(bus);
      const full = capacityOf(bus) - boarding + alighting;
      return [alighting, seats, seats + 1, full]
        .map((onBoard) => ({
          name: `${bus} ${fare.policy} ${onBoard} aboard`,
          s: ride(bus, onBoard, alighting, boarding, fare),
        }))
        .concat({
          name: `${bus} ${fare.policy} full, 15 off and 15 on`,
          s: ride(bus, capacityOf(bus), 15, 15, fare),
        });
    }),
  ).concat([
    {
      // Many boarders at one door, more than the places free as the first of them boards.
      name: "urbino front, 40 boarding at the front door",
      s: ride("urbino", 20, 20, 40, { policy: "front", method: "ticket" }),
    },
    {
      name: "xd40 offboard split, full on arriving",
      s: ride("xd40", 80, 30, 30, { policy: "offboard" }, "split"),
    },
    {
      name: "urbino offboard split, full on arriving and leaving",
      s: ride("urbino", 77, 40, 40, { policy: "offboard" }, "split"),
    },
  ]);

  test.each(CROWDS)(
    "$name: riders who stay stay aboard, and everyone aboard finds their own place",
    ({ s }) => {
      // At crush loads riders getting on squeeze past those standing slowly, and the last can still be walking in
      // when the drawing ends, so this runs on 20 s more: what matters here is that nobody stalls for good.
      const r = simulate(s, endOf([s]) + 20);
      expect(r.tracks.length).toBe(s.onBoard + s.boarding);
      const stays = r.tracks.filter((t) => t.kind === "stay");
      expect(stays.length).toBe(s.onBoard - s.alighting);
      for (const tr of stays) {
        // They may move into a place left free, but not off the bus.
        for (let i = 0; i < tr.x.length; i++) {
          expect(tr.x[i] as number).toBeGreaterThan(0);
          expect(tr.x[i] as number).toBeLessThan(r.bus.length);
          expect(tr.y[i] as number).toBeGreaterThan(0);
          expect(tr.y[i] as number).toBeLessThan(r.bus.width);
          expect(tr.opacity[i]).toBe(1);
        }
      }
      const i = frameAt(r, r.dwell);
      const last = frameAt(r, r.end);
      const ons = r.tracks.filter((t) => t.kind === "on");
      for (const tr of ons) {
        // Inside when the doors close.
        expect(tr.x[i] as number).toBeGreaterThan(0);
        expect(tr.x[i] as number).toBeLessThan(r.bus.length);
        expect(tr.y[i] as number).toBeGreaterThan(0);
        expect(tr.y[i] as number).toBeLessThan(r.bus.width - 0.25);
      }
      // At the end, everyone aboard has a place of their own.
      // The closest two places are 0.4 m apart: the `xd40`'s last standing spot and the rear bench's middle seat.
      const places = [...stays, ...ons].map((tr) => ({
        x: tr.x[last] as number,
        y: tr.y[last] as number,
      }));
      places.forEach((p, a) => {
        for (const q of places.slice(a + 1))
          expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThan(0.35);
      });
      // Nobody getting off starts beyond a rider who stays in a row, so none walks through one.
      const aisle = r.bus.width / 2;
      const others = r.tracks
        .filter((t) => t.kind === "off")
        .map((t) => ({ x: t.x[0] as number, y: t.y[0] as number }));
      for (const st of stays) {
        const sx = st.x[0] as number;
        const sy = (st.y[0] as number) - aisle;
        for (const o of others) {
          const oy = o.y - aisle;
          const beyond =
            Math.abs(o.x - sx) < 0.05 &&
            // Whoever is on the line itself is passed sideways.
            Math.abs(sy) > 0.01 &&
            sy * oy >= 0 &&
            Math.abs(sy) < Math.abs(oy);
          expect(beyond).toBe(false);
        }
      }
      // Nobody stalls: by the end, everyone aboard has reached a seat or a standing spot and stopped there.
      const bus = BUSES[s.bus];
      const allPlaces = [...bus.seats, ...standingSpots(bus)];
      for (const tr of [...stays, ...ons]) {
        const x = tr.x[last] as number;
        const y = tr.y[last] as number;
        expect(tr.x[last - 1]).toBe(x);
        expect(tr.y[last - 1]).toBe(y);
        const placed = allPlaces.some(
          (p) => Math.hypot(p.x - x, p.y - y) < 1e-3,
        );
        expect(placed).toBe(true);
      }
      expect(r.dwell).toBeCloseTo(dwellOf(s), 9);
    },
  );
});

describe("crowds waiting to board", () => {
  /** Whether a rider getting on is still in the crowd at frame `i`, in its front row or behind. */
  const waits = (r: Run, tr: Track, i: number): boolean =>
    (tr.y[i] as number) >= r.bus.width + QUEUE_FRONT - 1e-3;
  // Every policy, and for those that use it every version; the `front` policy's lines don't depend on how riders pay,
  // which sets only how fast the line moves once the front door's riders getting off are through.
  const LINES = KEYS.flatMap((key) => [
    ...VERSIONS.flatMap((version) =>
      (["offboard", "tap"] as const).map((policy) => ({
        key,
        version,
        fare: { policy } as Fare,
      })),
    ),
    {
      key,
      version: VERSIONS[0] as Version,
      fare: { policy: "front", method: "smartCard" } as Fare,
    },
  ]);
  /** Every boarding count the bus allows, with up to the default stop's 20 riders getting off. */
  const stops = (key: BusKey, version: Version, fare: Fare): Scenario[] =>
    Array.from({ length: capacityOf(key) + 1 }, (_, boarding) => {
      const alighting = Math.min(20, capacityOf(key) - boarding);
      return {
        bus: key,
        onBoard: alighting,
        alighting,
        boarding,
        version,
        doors: scenarioOf(key, version).doors,
        fare,
      };
    });

  test.each(LINES)(
    "$key $fare.policy $version: riders waiting to board stand on the drawn sidewalk, clear of riders getting off",
    ({ key, version, fare }) => {
      for (const s of stops(key, version, fare)) {
        const r = simulate(s, endOf([s]));
        // The plan as drawn, from the drawing itself: its viewBox, the bus `BEHIND` from its left edge, mirrored,
        // and its top 0.25 m above the bus; the sidewalk starts at the curb, 0.35 m past the bus's side.
        const [, , w, h] = String(busScene(r, "").svg.attrs.viewBox)
          .split(" ")
          .map(Number);
        const back = r.bus.length + BEHIND;
        const front = back - (w as number) / PX;
        const bottom = (h as number) / PX - 0.25;
        const curb = r.bus.width + 0.35;
        // The farthest any waiting rider's shoulders reach each way.
        let [left, right, top, low] = [
          Infinity,
          -Infinity,
          Infinity,
          -Infinity,
        ];
        for (const tr of r.tracks.filter((t) => t.kind === "on")) {
          for (let i = 0; i < tr.x.length && waits(r, tr, i); i++) {
            const x = tr.x[i] as number;
            const y = tr.y[i] as number;
            left = Math.min(left, x - RIDER_REACH);
            right = Math.max(right, x + RIDER_REACH);
            top = Math.min(top, y - RIDER_REACH);
            low = Math.max(low, y + RIDER_REACH);
          }
        }
        const at = `${s.boarding} on`;
        expect(right, at).toBeLessThanOrEqual(back);
        expect(left, at).toBeGreaterThanOrEqual(front);
        expect(top, at).toBeGreaterThanOrEqual(curb);
        expect(low, at).toBeLessThanOrEqual(bottom);
        // Riders getting off walk away a rider's width, `2 * RIDER_REACH`, center to center, clear of riders waiting:
        // two riders this far apart don't touch shoulders.
        const W = r.bus.width;
        const ons = r.tracks.filter((t) => t.kind === "on");
        const offs = r.tracks.filter((t) => t.kind === "off");
        let closest = Infinity;
        for (let i = 0; i < (r.tracks[0]?.x.length ?? 0); i++) {
          const waiting = ons.filter((t) => waits(r, t, i));
          for (const o of offs) {
            // Walking away: it is off the bus, and it still shows.
            if ((o.y[i] as number) <= W) continue;
            if ((o.opacity[i] as number) <= 0) continue;
            for (const q of waiting)
              closest = Math.min(
                closest,
                Math.hypot(
                  (o.x[i] as number) - (q.x[i] as number),
                  (o.y[i] as number) - (q.y[i] as number),
                ),
              );
          }
        }
        expect(closest, at).toBeGreaterThanOrEqual(2 * RIDER_REACH);
      }
    },
    120_000,
  );

  test.each(LINES)(
    "$key $fare.policy $version: crowds grow wide rather than deep, one per door, and riders in them never walk through each other",
    ({ key, version, fare }) => {
      for (const s of stops(key, version, fare)) {
        const r = simulate(s, endOf([s]));
        const W = r.bus.width;
        const at = `${s.boarding} on`;
        const ons = r.tracks.filter((t) => t.kind === "on");
        // At most seven rows deep, the deepest standing `6 * QUEUE_ROW` behind the front row:
        // the busiest door's half of the riders no longer fits `QUEUE_ROWS` rows in its share of the sidewalk.
        const deepest = Math.max(W, ...ons.map((t) => t.y[0] as number));
        expect(deepest, at).toBeLessThanOrEqual(
          W + QUEUE_FRONT + 6 * QUEUE_ROW + 1e-4,
        );
        // Each door with riders boarding has one crowd, its columns shoulder to shoulder,
        // apart from the next door's by more than a column's spacing: crowds neither merge nor break up.
        const xs = [...new Set(ons.map((t) => (t.x[0] as number).toFixed(3)))]
          .map(Number)
          .sort((a, b) => a - b);
        const crowds =
          xs.length === 0
            ? 0
            : 1 +
              xs
                .slice(1)
                .filter((x, i) => x - (xs[i] as number) > QUEUE_COL + 0.01)
                .length;
        const doors = loadsOf(s).filter((d) => d.some((c) => c.on > 0)).length;
        expect(crowds, at).toBe(doors);
        // Stepping forward as the crowd shortens, waiting riders keep apart, center to center,
        // by more than a rider's body is wide (0.28 m across the shoulders' narrow way, as drawn):
        // nobody walks through the rider ahead.
        let closest = Infinity;
        for (let i = 0; i < (r.tracks[0]?.x.length ?? 0); i++) {
          const waiting = ons
            .filter((t) => waits(r, t, i))
            .map((t) => ({ x: t.x[i] as number, y: t.y[i] as number }))
            .sort((a, b) => a.x - b.x);
          waiting.forEach((p, j) => {
            for (let k = j + 1; k < waiting.length; k++) {
              const q = waiting[k] as { x: number; y: number };
              if (q.x - p.x >= closest) break;
              closest = Math.min(closest, Math.hypot(q.x - p.x, q.y - p.y));
            }
          });
        }
        expect(closest, at).toBeGreaterThanOrEqual(0.4);
        // However far along the curb a rider waited, it is aboard, the doors closing behind its shoulders, when they close.
        const shut = frameAt(r, r.dwell);
        for (const t of ons)
          expect(t.y[shut] as number, at).toBeLessThan(W - 0.25);
      }
    },
    120_000,
  );
});

describe("riders at rest", () => {
  test.each(KEYS)(
    "no two riders' ovals overlap at the start or the end of a full %s, except two seated or two waiting outside",
    (key) => {
      const s: Scenario = {
        bus: key,
        onBoard: capacityOf(key),
        alighting: 20,
        boarding: 20,
        version: "conservative",
        fare: { policy: "offboard" },
        doors: scenarioOf(key, "conservative").doors,
      };
      // Long enough for everyone to have settled, some after the bus is out of sight.
      const r = simulate(s, endOf([s]) + 20);
      const seats = BUSES[key].seats;
      const last = (r.tracks[0]?.x.length ?? 1) - 1;
      for (const i of [0, last]) {
        const here = r.tracks
          .filter((tr) => (tr.opacity[i] as number) > 0)
          .map((tr) => {
            const x = tr.x[i] as number;
            const y = tr.y[i] as number;
            return {
              pose: { x, y, h: tr.heading[i] as number },
              outside: y > r.bus.width,
              seated: seats.some((p) => Math.hypot(p.x - x, p.y - y) < 1e-3),
            };
          });
        const bad: string[] = [];
        for (let a = 0; a < here.length; a++)
          for (let b = a + 1; b < here.length; b++) {
            const p = here[a] as (typeof here)[number];
            const q = here[b] as (typeof here)[number];
            if (p.seated && q.seated) continue;
            // The crowd waiting to board is spaced 0.46 m, so shoulders there may touch by about 2 cm.
            if (i === 0 && p.outside && q.outside) continue;
            if (overlaps(p.pose, BODY, q.pose, BODY, 0))
              bad.push(
                `frame ${i}: (${p.pose.x.toFixed(2)}, ${p.pose.y.toFixed(2)}, h ${p.pose.h.toFixed(2)}) ` +
                  `(${q.pose.x.toFixed(2)}, ${q.pose.y.toFixed(2)}, h ${q.pose.h.toFixed(2)})`,
              );
          }
        expect(bad).toEqual([]);
      }
    },
    60_000,
  );
});

test("articulated buses wait as long as their busiest door, by hand", () => {
  const dwell = (bus: BusKey, version: Version): number =>
    dwellOf(scenarioOf(bus, version));
  // 45% of 20 is 9 riders each way at the second door, then 9 on at the front after 6 off there.
  expect(dwell("xd60", "conservative")).toBeCloseTo(9 * 1.75 + 9 * 1.75, 6);
  expect(dwell("xd60", "split")).toBeCloseTo(6 * 2.5 + 9 * 1.75, 6);
  // 2 channels at 18.75% of 20 are 8 riders, 4 in each; the front door lets 4 off.
  for (const bus of ["urbino18", "urbino18-42"] as const) {
    expect(dwell(bus, "conservative")).toBeCloseTo(4 * 1.75 + 4 * 1.75, 6);
    expect(dwell(bus, "split")).toBeCloseTo(2 * 2.5 + 4 * 1.75, 6);
  }
});
