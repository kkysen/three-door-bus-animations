// The simulation's promises: the TCQSM's loads and rates, riders served one at a time per channel,
// everyone where they belong when the doors close and at the end, and tracks the drawing can trust.

import { describe, expect, test } from "bun:test";
import { BUS_VIEW, busScene, PX } from "./scene.ts";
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
  loadsOf,
  share,
  twoWayFactor,
  TWO_WAY,
  BUSIEST_PERCENT,
  poseAt,
  seatHeading,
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

const KEYS: BusKey[] = ["xd40", "urbino"];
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
const frameAt = (t: number): number => Math.round(t / DT);

/** The busiest channel's riders off and on, by the TCQSM's Exhibit 6-49 (4th ed., p. 6-78), of 20 each. */
const BUSIEST: Record<number, { off: number; on: number }> = {
  2: { off: 15, on: 12 }, // 75% and 60%
  6: { off: 5, on: 5 }, // 25% each
};

/**
 * When each bus's doors close, s: its busiest channel's riders off, then on, at the TCQSM's rates,
 * 20% slower in a channel where over 25% of the flow is against the main flow (4th ed., Step 5, p. 6-79).
 * By hand, with 1.75 s per rider and 2.5 s off at the front door:
 * - `xd40` conservative: front (5 off, 8 on) 26.5 s * 1.2 = 31.8 s; rear (15 off, 12 on) 47.25 s * 1.2 = 56.7 s.
 * - `xd40` split: front (5 off, 12 on) 33.5 s * 1.2 = 40.2 s; rear (15 off, 8 on) 40.25 s * 1.2 = 48.3 s.
 * - `urbino` conservative: busiest (5, 5) 17.5 s * 1.2 = 21 s; the others (3, 3) 10.5 s * 1.2 = 12.6 s.
 * - `urbino` split: (3, 5) and (5, 3) 14 s * 1.2 = 16.8 s; the others 12.6 s.
 * Every channel has under a quarter of its flow in neither direction, so all are adjusted.
 */
const DWELL: Record<BusKey, Record<Version, number>> = {
  xd40: { conservative: 56.7, split: 48.3 },
  urbino: { conservative: 21, split: 16.8 },
};

interface Channel {
  door: number;
  channel: number;
  /** Seconds per rider getting off here. */
  alight: number;
  off: Track[];
  on: Track[];
}

/**
 * Each channel's riders, door by door, front to back.
 * This relies on the order `simulate` adds riders in: every channel's riders getting off, channel by channel,
 * then every channel's riders getting on, in the same order; a change to that order fails loudly here.
 */
function channels(r: Run): Channel[] {
  const out: Channel[] = [];
  let next = 0;
  const loads = loadsOf(r.scenario);
  const take = (n: number): Track[] => {
    const got = r.tracks.slice(next, next + n);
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
  const stays = r.tracks.slice(next);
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
const TABLES: Record<BusKey, Record<Version, ChannelLoad[][]>> = {
  xd40: {
    conservative: [[{ off: 5, on: 8 }], [{ off: 15, on: 12 }]],
    split: [[{ off: 5, on: 12 }], [{ off: 15, on: 8 }]],
  },
  urbino: {
    conservative: [
      [
        { off: 3, on: 3 },
        { off: 3, on: 3 },
      ],
      [
        { off: 5, on: 5 },
        { off: 3, on: 3 },
      ],
      [
        { off: 3, on: 3 },
        { off: 3, on: 3 },
      ],
    ],
    split: [
      [
        { off: 3, on: 3 },
        { off: 3, on: 3 },
      ],
      [
        { off: 3, on: 5 },
        { off: 5, on: 3 },
      ],
      [
        { off: 3, on: 3 },
        { off: 3, on: 3 },
      ],
    ],
  },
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
    "$key $version: totals match the counts and the busiest share holds within a rider",
    ({ key, version }) => {
      const percent = { 2: { off: 75, on: 60 }, 6: { off: 25, on: 25 } };
      for (const alighting of COUNTS) {
        for (const boarding of [0, 1, 7, 20, 33, 60]) {
          const all = loadsOf({
            bus: key,
            onBoard: alighting,
            alighting,
            boarding,
            version,
            fare: { policy: "offboard" },
          }).flat();
          const p = percent[all.length === 2 ? 2 : 6];
          const offs = all.map((l) => l.off);
          const ons = all.map((l) => l.on);
          expect(offs.reduce((a, b) => a + b, 0)).toBe(alighting);
          expect(ons.reduce((a, b) => a + b, 0)).toBe(boarding);
          expect(
            Math.abs(Math.max(...offs) - (alighting * p.off) / 100),
          ).toBeLessThanOrEqual(1);
          expect(
            Math.abs(Math.max(...ons) - (boarding * p.on) / 100),
          ).toBeLessThanOrEqual(1);
          // The others differ by at most a rider.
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
    "$key $version: the busiest channel never has fewer riders than another",
    ({ key, version }) => {
      const at = (xs: number[]): number => xs.indexOf(Math.max(...xs));
      const usual = loadsOf(scenarioOf(key, version)).flat();
      const want = {
        off: at(usual.map((l) => l.off)),
        on: at(usual.map((l) => l.on)),
      };
      for (const n of COUNTS) {
        for (const m of [0, 1, 7, 20, 33, 60]) {
          for (const [alighting, boarding] of [
            [n, m],
            [m, n],
          ] as const) {
            const all = loadsOf({
              bus: key,
              onBoard: alighting,
              alighting,
              boarding,
              version,
              fare: { policy: "offboard" },
            }).flat();
            const offs = all.map((l) => l.off);
            const ons = all.map((l) => l.on);
            expect(offs[want.off]).toBe(Math.max(...offs));
            expect(ons[want.on]).toBe(Math.max(...ons));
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
    "$key $version: the busiest channel's shares match Exhibit 6-49",
    ({ key, version }) => {
      const all = loadsOf(scenarioOf(key, version)).flat();
      const expected = BUSIEST[all.length];
      expect(expected).toBeDefined();
      expect(Math.max(...all.map((l) => l.off))).toBe(expected?.off ?? -1);
      expect(Math.max(...all.map((l) => l.on))).toBe(expected?.on ?? -1);
      // With 6 channels, the other riders spread evenly over the other five.
      if (all.length === 6) {
        const offs = all.map((l) => l.off).sort((a, b) => a - b);
        const ons = all.map((l) => l.on).sort((a, b) => a - b);
        expect(offs).toEqual([3, 3, 3, 3, 3, 5]);
        expect(ons).toEqual([3, 3, 3, 3, 3, 5]);
      }
    },
  );

  test.each(KEYS)(
    "%s: conservative crowds one channel both ways, split two",
    (key) => {
      const busiest = (version: Version): { off: number; on: number } => {
        const all = loadsOf(scenarioOf(key, version)).flat();
        const off = all.map((l) => l.off);
        const on = all.map((l) => l.on);
        // The busiest channel is a single one, so which it is means something.
        const max = (xs: number[]): number => Math.max(...xs);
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
  test("a channel at exactly 25% against the main flow is not adjusted, just above is", () => {
    expect(twoWayFactor({ off: 3, on: 1 })).toBe(1);
    expect(twoWayFactor({ off: 1, on: 3 })).toBe(1);
    expect(twoWayFactor({ off: 30, on: 10 })).toBe(1);
    expect(twoWayFactor({ off: 7, on: 3 })).toBe(TWO_WAY);
    expect(twoWayFactor({ off: 11, on: 4 })).toBe(TWO_WAY);
    expect(twoWayFactor({ off: 5, on: 5 })).toBe(TWO_WAY);
    expect(twoWayFactor({ off: 5, on: 0 })).toBe(1);
    expect(twoWayFactor({ off: 0, on: 0 })).toBe(1);
  });

  test("the dwell follows the rule: 6 off and 2 on in a channel is at 25%, 6 off and 3 on is not", () => {
    // The `xd40` at 8 off and 4 on: front 2 and 2, rear 6 and 2 (2 of 8 is exactly 25%).
    const at = {
      bus: "xd40",
      onBoard: 8,
      alighting: 8,
      boarding: 4,
      version: "conservative",
      fare: { policy: "offboard" },
    } as const;
    expect(loadsOf(at).flat()).toEqual([
      { off: 2, on: 2 },
      { off: 6, on: 2 },
    ]);
    // Rear: 8 * 1.75 s, not adjusted; front: (2 * 2.5 + 2 * 1.75) * 1.2 = 10.2 s.
    expect(dwellOf(at)).toBeCloseTo(14, 9);
    // One more boarding: rear 6 and 3 is over 25%, so (6 + 3) * 1.75 * 1.2 = 18.9 s.
    const over = { ...at, boarding: 5 };
    expect(loadsOf(over).flat()[1]).toEqual({ off: 6, on: 3 });
    expect(dwellOf(over)).toBeCloseTo(18.9, 9);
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
          expect(tr.x.length).toBe(Math.ceil(end / DT) + 1);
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

describe("service", () => {
  test.each(CASES)(
    "$key $version: each channel lets riders go one at a time, off before on",
    ({ key, version }) => {
      const r = run(key, version);
      let finish = 0;
      for (const ch of channels(r)) {
        const offStarts = ch.off.map((tr) => tr.start);
        const onStarts = ch.on.map((tr) => tr.start);
        expect(ch.off.every((tr) => tr.kind === "off")).toBe(true);
        expect(ch.on.every((tr) => tr.kind === "on")).toBe(true);
        const f = twoWayFactor({ off: ch.off.length, on: ch.on.length });
        offStarts.forEach((s, k) => {
          expect(s).toBeCloseTo(k * ch.alight * f, 9);
        });
        const firstOn = ch.off.length * ch.alight * f;
        onStarts.forEach((s, k) => {
          expect(s).toBeCloseTo(firstOn + k * BOARD * f, 9);
        });
        for (const s of [...offStarts, ...onStarts])
          expect(s).toBeLessThan(r.dwell);
        finish = Math.max(finish, firstOn + ch.on.length * BOARD * f);
      }
      // The busiest channel's last rider is through just as the doors close.
      expect(finish).toBeCloseTo(r.dwell, 9);
    },
  );

  test.each(CASES)(
    "$key $version: each rider goes through their own channel's door",
    ({ key, version }) => {
      const r = run(key, version);
      const wall = r.bus.width;
      for (const ch of channels(r)) {
        const door = r.bus.doors[ch.door];
        if (door === undefined) throw new Error(`no door ${ch.door}`);
        for (const tr of [...ch.off, ...ch.on]) {
          const x = crossing(tr, wall);
          expect(x).toBeDefined();
          const along = (x ?? Number.NaN) - door.x;
          // Through the door's clear width, shoulders and all.
          expect(Math.abs(along) + RIDER_REACH).toBeLessThanOrEqual(
            door.w / 2 + 1e-3,
          );
          // At a double door, channel 0 is the half nearer the front.
          if (door.channels === 2) {
            expect(Math.sign(along)).toBe(ch.channel === 0 ? -1 : 1);
          }
        }
      }
    },
  );
});

describe("where riders end up", () => {
  test.each(CASES)(
    "$key $version: riders getting on are inside when the doors close",
    ({ key, version }) => {
      const r = run(key, version);
      const i = frameAt(r.dwell);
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
      // No two riders in one place: seats are 0.45 m apart, standing spots 0.5 m.
      places.forEach((p, a) => {
        places.slice(a + 1).forEach((q) => {
          expect(Math.hypot(p.x - q.x, p.y - q.y)).toBeGreaterThan(0.4);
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
      const front = back - BUS_VIEW.width / PX;
      const top = -0.25;
      const bottom = BUS_VIEW.height / PX - 0.25;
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
          expect(step).toBeLessThanOrEqual(WALK * 1.6 * DT + eps);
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
    "$key $version: no rider moves before their turn or waiting rider walks off",
    ({ key, version }) => {
      const r = run(key, version);
      for (const tr of r.tracks) {
        const i = frameAt(tr.start);
        // Before their turn, a rider may shuffle up in line, but never crosses the bus's curb-side wall.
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
          const t = k * DT;
          const p = poseAt(r, i, t);
          const shift = tr.kind === "on" ? driveAt(r, t) : 0;
          expect(p.x).toBeCloseTo((tr.x[k] as number) - shift, 5);
          expect(p.y).toBeCloseTo(tr.y[k] as number, 5);
          expect(p.opacity).toBeCloseTo(tr.opacity[k] as number, 5);
        }
        // A quarter step apart, a rider moves no faster than they walk plus the bus drives.
        for (let t = 0; t < r.end; t += h) {
          const a = poseAt(r, i, t);
          const b = poseAt(r, i, t + h);
          const bus = Math.max(0, driveAt(r, t + h) - driveAt(r, t));
          expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeLessThanOrEqual(
            WALK * 1.6 * h + bus + 1e-4,
          );
        }
      });
    },
  );

  test("holds the last sample after the end and the first before the start", () => {
    const r = run("urbino", "conservative");
    const last = (r.tracks[0]?.x.length ?? 1) - 1;
    r.tracks.forEach((tr, i) => {
      const before = poseAt(r, i, -5);
      expect(before.x).toBeCloseTo(tr.x[0] as number, 5);
      expect(before.y).toBeCloseTo(tr.y[0] as number, 5);
      const after = poseAt(r, i, r.end + 5);
      expect(after.y).toBeCloseTo(tr.y[last] as number, 5);
      if (tr.kind === "off")
        expect(after.x).toBeCloseTo(tr.x[last] as number, 5);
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
    "$key $name: dwell is the slowest channel's time, and its last rider finishes then",
    ({ key, fare }) => {
      for (const alighting of SIM_OFF) {
        for (const boarding of SIM_ON) {
          const s = at(key, alighting, boarding, fare);
          const r = simulate(s, endOf([s]));
          const bt = boardTime(fare) + standeeSeconds(s);
          expect(r.tracks.length).toBe(alighting + boarding);
          let finish = 0;
          for (const ch of channels(r)) {
            const counted = twoWayFactor({
              off: ch.off.length,
              on: ch.on.length,
            });
            // Under `front`, the front door's alighting channel takes `TWO_WAY` when neither factor agrees with its final counts,
            // which shows in when the rider after its first rider off starts: one rider's time, with the factor, after the doors open.
            const probe =
              ch.off.length > 1 ? ch.off[1]?.start : ch.on[0]?.start;
            const f =
              fare.policy === "front" &&
              ch.door === 0 &&
              ch.off.length > 0 &&
              probe !== undefined &&
              Math.abs(probe - ch.alight * TWO_WAY) < 1e-9
                ? TWO_WAY
                : counted;
            const offEnd = ch.off.length * ch.alight * f;
            ch.off.forEach((tr, k) => {
              expect(tr.start).toBeCloseTo(k * ch.alight * f, 9);
            });
            let free = offEnd;
            for (const tr of ch.on) {
              // One at a time: a rider starts once the one before is through.
              expect(tr.start).toBeGreaterThanOrEqual(free - 1e-9);
              free = tr.start + bt * f;
            }
            finish = Math.max(finish, free);
            if (fare.policy !== "front") {
              // Hand-computed: off then on at its rates, one after another.
              const t = (ch.off.length * ch.alight + ch.on.length * bt) * f;
              expect(free).toBeCloseTo(t, 9);
              if (ch.on.length > 0)
                expect(ch.on[0]?.start).toBeCloseTo(offEnd, 9);
            }
            if (fare.policy === "front" && ch.door > 0)
              expect(ch.on.length).toBe(0);
          }
          expect(finish).toBeCloseTo(r.dwell, 9);
          expect(finish).toBeCloseTo(dwellOf(s), 9);
          // The boarders each end inside the bus, at their own spot.
          // (The last to board is still walking in at the doors' closing, so spots are compared at the end.)
          const i = frameAt(r.dwell);
          const last = frameAt(r.end);
          const ons = r.tracks.filter((t) => t.kind === "on");
          ons.forEach((a, j) => {
            expect(a.x[i] as number).toBeGreaterThan(0);
            expect(a.x[i] as number).toBeLessThan(r.bus.length);
            expect(a.y[i] as number).toBeGreaterThan(0);
            expect(a.y[i] as number).toBeLessThan(r.bus.width - 0.25);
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
    // `tap`, `xd40`, 20 off and 20 on, conservative: front (5 off, 8 on) and rear (15 off, 12 on) are both over 25% against the flow.
    // Front (5 * 2.5 + 8 * 2.75) * 1.2 = 34.5 * 1.2 = 41.4 s; rear (15 * 1.75 + 12 * 2.75) * 1.2 = 59.25 * 1.2 = 71.1 s.
    expect(dwellOf(at("xd40", 20, 20, { policy: "tap" }))).toBeCloseTo(71.1, 9);
    // `offboard` is `tap` at 1.75 s: rear (26.25 + 21) * 1.2 = 56.7 s, as before.
    expect(dwellOf(at("xd40", 20, 20, { policy: "offboard" }))).toBeCloseTo(
      56.7,
      9,
    );
    // `front` with visual inspection, `xd40`, 20 off and 8 on: 5 off at the front, 15 at the rear.
    // Front, 5 off and 8 on, 5 of 13 is over 25%: (5 * 2.5 + 8 * 2.0) * 1.2 = 28.5 * 1.2 = 34.2 s.
    // Rear, 15 off and none on: 15 * 1.75 = 26.25 s.
    const inspect = at("xd40", 20, 8, {
      policy: "front",
      method: "inspection",
    });
    expect(loadsOf(inspect).flat()).toEqual([
      { off: 5, on: 8 },
      { off: 15, on: 0 },
    ]);
    expect(dwellOf(inspect)).toBeCloseTo(34.2, 9);
    // `front` with exact change, `urbino`, 8 off and 6 on: 2 off at the front's second channel (non-farebox),
    // the other 6 over 4 channels as 1, 1, 2, 2 (the larger counts nearest the rear), which take 1.75 s each, so 3.5 s at most.
    // The first channel (farebox) boards from 0 and the second after its 2 alighters.
    // With no two-way factor the second channel would be free at 2 * 2.5 = 5 s,
    // but with 2 of its 4 riders against the flow (over 25%) it is 5 * 1.2 = 6 s, and boarding takes 4.5 * 1.2 = 5.4 s.
    // Boarders, each taking the channel free first (the farebox one on a tie):
    //   1st: channel 0 at 0 s, free at 4.5; 2nd: channel 0 at 4.5, free at 9;
    //   3rd: channel 1 at 6 (a switch: channel 0 is busy until 9), free at 11.4;
    //   4th: channel 0 at 9, free at 13.5; 5th: channel 1 at 11.4, free at 16.8;
    //   6th: channel 0 at 13.5, free at 18 s.
    // Channel 1 has 2 off and 2 on, so the 1.2 is right; channel 0 is the slowest, at 4 * 4.5 = 18 s.
    const urbino = at("urbino", 8, 6, {
      policy: "front",
      method: "exactChange",
    });
    expect(loadsOf(urbino)[0]).toEqual([
      { off: 0, on: 4 },
      { off: 2, on: 2 },
    ]);
    expect(dwellOf(urbino)).toBeCloseTo(18, 9);
    const r = simulate(urbino, endOf([urbino]));
    const ch = channels(r).slice(0, 2);
    expect(ch[0]?.on.map((t) => t.start)).toEqual([0, 4.5, 9, 13.5]);
    expect(ch[1]?.on[0]?.start).toBeCloseTo(6, 9);
    expect(ch[1]?.on[1]?.start).toBeCloseTo(11.4, 9);
    expect(r.dwell).toBeCloseTo(18, 9);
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
  ): Scenario => ({ bus, onBoard, alighting, boarding, version, fare });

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
    // 35 aboard, 20 off and 20 on, nobody stands: the defaults' 56.7 s, the rear channel's (15 * 1.75 + 12 * 1.75) * 1.2.
    expect(dwellOf(ride("xd40", 35, 20, 20, fare))).toBeCloseTo(56.7, 9);
    // 36 aboard, so one stands: 0.5 s more per rider, before the two-way factor.
    // Rear (15 off, 12 on): (15 * (1.75 + 0.5) + 12 * (1.75 + 0.5)) * 1.2 = 60.75 * 1.2 = 72.9 s;
    // front (5 off, 8 on): (5 * (2.5 + 0.5) + 8 * (1.75 + 0.5)) * 1.2 = 33 * 1.2 = 39.6 s.
    expect(dwellOf(ride("xd40", 36, 20, 20, fare))).toBeCloseTo(72.9, 9);
    // 40 aboard sat everyone with the 40 seats drawn before, at 56.7 s; with 35, 5 stand, so 72.9 s.
    expect(dwellOf(ride("xd40", 40, 20, 20, fare))).toBeCloseTo(72.9, 9);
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
    "$name: riders who stay never move, and riders on find their own places",
    ({ s }) => {
      // At crush loads riders getting on squeeze past those standing slowly, and the last can still be walking in
      // when the drawing ends, so this runs on 20 s more: what matters here is that nobody stalls for good.
      const r = simulate(s, endOf([s]) + 20);
      expect(r.tracks.length).toBe(s.onBoard + s.boarding);
      const stays = r.tracks.filter((t) => t.kind === "stay");
      expect(stays.length).toBe(s.onBoard - s.alighting);
      for (const tr of stays) {
        for (let i = 0; i < tr.x.length; i++) {
          expect(tr.x[i]).toBe(tr.x[0] as number);
          expect(tr.y[i]).toBe(tr.y[0] as number);
          expect(tr.opacity[i]).toBe(1);
        }
        expect(tr.x[0] as number).toBeGreaterThan(0);
        expect(tr.x[0] as number).toBeLessThan(r.bus.length);
        expect(tr.y[0] as number).toBeGreaterThan(0);
        expect(tr.y[0] as number).toBeLessThan(r.bus.width);
      }
      const i = frameAt(r.dwell);
      const last = frameAt(r.end);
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
      // Nobody sits beyond a rider who stays in a row, so nobody getting off or on walks through one:
      // riders getting off where they start, and riders getting on where they end.
      const aisle = r.bus.width / 2;
      const others = [
        ...r.tracks
          .filter((t) => t.kind === "off")
          .map((t) => ({ x: t.x[0] as number, y: t.y[0] as number })),
        ...ons.map((t) => ({ x: t.x[last] as number, y: t.y[last] as number })),
      ];
      for (const st of stays) {
        const sx = st.x[0] as number;
        const sy = (st.y[0] as number) - aisle;
        for (const o of others) {
          const oy = o.y - aisle;
          const beyond =
            Math.abs(o.x - sx) < 0.05 &&
            sy * oy >= 0 &&
            Math.abs(sy) < Math.abs(oy);
          expect(beyond).toBe(false);
        }
      }
      // Nobody stalls: by the end, every rider getting on has reached a seat or a standing spot and stopped there.
      const bus = BUSES[s.bus];
      const allPlaces = [...bus.seats, ...standingSpots(bus)];
      for (const tr of ons) {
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
          for (let i = 0; i * DT < tr.start && i < tr.x.length; i++) {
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
          const waiting = ons.filter((t) => i * DT < t.start);
          for (const o of offs) {
            // Walking away: its turn has come, it is off the bus, and it still shows.
            if (i * DT < o.start || (o.y[i] as number) <= W) continue;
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
        // At most six rows deep, the deepest standing `5 * QUEUE_ROW` behind the front row.
        const deepest = Math.max(W, ...ons.map((t) => t.y[0] as number));
        expect(deepest, at).toBeLessThanOrEqual(
          W + QUEUE_FRONT + 5 * QUEUE_ROW + 1e-4,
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
            .filter((t) => i * DT < t.start)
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
        const shut = Math.round(r.dwell / DT);
        for (const t of ons)
          expect(t.y[shut] as number, at).toBeLessThan(W - 0.25);
      }
    },
    120_000,
  );
});
