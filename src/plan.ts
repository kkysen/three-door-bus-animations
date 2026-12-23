// Plans every rider's motion through a stop, by section 5 of `docs/aisle-model.md`.
// Riders are first staged, before the first frame, so nobody who stays is in the way.
// Then each door's riders get off nearest first and get on farthest first, one way at a time along each arm of the aisle,
// at evenly spaced times that keep the TCQSM's last exit and dwell.
// Last, riders left on the aisle line or in a door's well move into the places still free.
// It reads only positions along the aisle and in from it, never bodies, and never searches for conflicts.

import { FOLLOW_GAP, BODY_WIDTH } from "./aisle.ts";
import {
  alightTime,
  BEHIND,
  boardTime,
  DT,
  dwellOf,
  LEAD,
  RIDER_REACH,
  seatHeading,
  STAND_HEADING,
  standeeSeconds,
  standingSpots,
  STRIDE,
  TURN,
  WALK,
  type Door,
  type Point,
  type RiderSetup,
  type Seat,
  type Setup,
  type Track,
} from "./sim.ts";

/** Centre to centre, m, that two riders going the same way along the aisle keep: shoulders plus the follow gap. */
export const GAP = BODY_WIDTH + FOLLOW_GAP;
/** Walking speed sideways between two riders standing on either side of the aisle line, m/s. */
const SIDEWAYS = 0.65;
/** How long before the doors start to close the last boarder is through, s: long enough to clear an inward door's leaves. */
const LAST_ON = 0.75;
/** How far inside the door, m, a rider stops in its well: clear of an inward door's leaves. */
const WELL_STOP = 0.77;
/** Least time between a rider going out through a channel and one coming in through it, s. */
const TURNAROUND = 0.65;
/** Riders of two doors using rows closer than this along the bus, m, take turns: places 0.36 m or more apart don't. */
const MEET = 0.355;
/** Least time between two doors' riders stepping onto the aisle line from rows that meet, s. */
const CUT_APART = 0.7;
/** How many more or fewer riders than its TCQSM share a door of an articulated bus may let off, where no other plan keeps two doors' riders apart. */
const MOST_MOVED = 2;
/** What a rider using another door costs, over any number moved before the first frame. */
const MOVED = 1000;
/** The most riders getting off who stand on the line of an articulated bus, beyond those with no other place, to keep to their own doors. */
const MOST_LINED = 4;
/** Least time between a door's exits, s, where it lets off more than its share: the most a row needs, by 5.4. */
const LEAST_EVERY = 0.65;
/** Time to step off the aisle line, s. */
const OFF_LINE = 0.45;
/** Two places in a row, on the same side, are this close along the bus, m, as in `setupOf`. */
const SAME_ROW = 0.05;
/** How near the aisle line, m, a rider is in the way of others on it. */
const ON_LINE = 0.3;
/** A standing place this close to the aisle line, m, narrows it. */
const INNER = 0.4;
/** Spacing of the grid the speed profiles are integrated on, m. */
const GRID = 0.01;
/** How far past the door a rider steps before walking away along the curb, m. */
const STEP_OUT = 0.5;
/** How fast a rider who has walked off fades out, per second. */
const FADE = 0.8;
/** Positions this close, m, count as equal. */
const EPS = 1e-9;

/** A walk along a polyline, from rest to rest. */
interface Walk {
  pts: Point[];
  /** Distance to each point of `pts`, m. */
  cum: number[];
  ds: number;
  /** Time from the start at each grid point, s. */
  tau: Float64Array;
}

/** The fastest walk along `points`, at most `cap(p)` m/s at `p`, speeding up and slowing at `STRIDE`. */
function walkOf(points: Point[], cap: (p: Point) => number): Walk {
  const pts: Point[] = [];
  const cum: number[] = [];
  for (const q of points) {
    const a = pts[pts.length - 1];
    const d = a === undefined ? 0 : Math.hypot(q.x - a.x, q.y - a.y);
    if (a !== undefined && d <= EPS) continue;
    cum.push((cum[cum.length - 1] ?? 0) + d);
    pts.push(q);
  }
  const total = cum[cum.length - 1] ?? 0;
  const n = Math.max(2, Math.ceil(total / GRID));
  const ds = total / n;
  const walk: Walk = { pts, cum, ds, tau: new Float64Array(n + 1) };
  const v2 = new Float64Array(n + 1);
  for (let i = 1; i <= n; i++)
    v2[i] = Math.min(
      cap(pointAt(walk, i * ds)) ** 2,
      (v2[i - 1] as number) + 2 * STRIDE * ds,
    );
  v2[n] = 0;
  for (let i = n - 1; i >= 0; i--)
    v2[i] = Math.min(v2[i] as number, (v2[i + 1] as number) + 2 * STRIDE * ds);
  for (let i = 0; i < n; i++) {
    const v = Math.sqrt(v2[i] as number) + Math.sqrt(v2[i + 1] as number);
    walk.tau[i + 1] = (walk.tau[i] as number) + (v > 0 ? (2 * ds) / v : 0);
  }
  return walk;
}

const lengthOf = (w: Walk): number => w.cum[w.cum.length - 1] ?? 0;
const durationOf = (w: Walk): number => w.tau[w.tau.length - 1] as number;

/** The point `d` m along a walk. */
function pointAt(w: Walk, d: number): Point {
  const n = w.pts.length;
  if (n === 1) return w.pts[0] as Point;
  let seg = 0;
  while (seg < n - 2 && d > (w.cum[seg + 1] as number)) seg++;
  const a = w.pts[seg] as Point;
  const b = w.pts[seg + 1] as Point;
  const c = w.cum[seg] as number;
  const u = Math.min(
    1,
    Math.max(0, (d - c) / ((w.cum[seg + 1] as number) - c)),
  );
  return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
}

/** The time from the start of a walk to reaching `d` m along it. */
function timeTo(w: Walk, d: number): number {
  if (w.ds <= 0) return 0;
  const last = w.tau.length - 1;
  const u = Math.min(last, Math.max(0, d / w.ds));
  const i = Math.min(last - 1, Math.floor(u));
  const f = u - i;
  return (w.tau[i] as number) * (1 - f) + (w.tau[i + 1] as number) * f;
}

/** The distance along a walk reached `t` s after its start. */
function distanceAt(w: Walk, t: number): number {
  const last = w.tau.length - 1;
  if (t <= 0 || w.ds <= 0) return 0;
  if (t >= durationOf(w)) return w.ds * last;
  let lo = 0;
  let hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((w.tau[mid] as number) <= t) lo = mid;
    else hi = mid;
  }
  const t0 = w.tau[lo] as number;
  const t1 = w.tau[hi] as number;
  return w.ds * (lo + (t1 > t0 ? (t - t0) / (t1 - t0) : 0));
}

/** A seat or standing place off the aisle line, or the middle of the rear bench. */
interface Place extends Point {
  seat: Seat | null;
  /** The part of the aisle it opens onto: from door `region` to the next door, or to the back. */
  region: number;
  stack: Stack;
}

/** The places on one side of a row, from the aisle inward: each is reached through those before it. */
interface Stack {
  x: number;
  region: number;
  places: Place[];
}

/** Where a rider is between walks. */
type Spot = Place | { x: number; y: number; stack: null };

/** One walk of a rider, and when it starts, s. */
interface Move {
  walk: Walk;
  start: number;
  /** The heading they end at rest in. */
  face: number;
}

/** A rider getting off or on: their walk between a spot aboard and the door, and when they are in the aisle. */
export interface Trip {
  rider: number;
  off: boolean;
  door: number;
  /** When they cross the door's threshold, s. */
  cross: number;
  /** Where along the bus their aisle walk is: at the door's lane, and at their row. */
  laneX: number;
  row: number;
  /** When they set out from their row or lane onto the aisle line, and when they have left it. */
  from: number;
  to: number;
}

interface Exit extends Trip {
  spot: Spot;
  walk: Walk;
  start: number;
}

/** How a two-armed door orders its riders: by turns, or one arm (toward the front, -1, or the back, 1) entirely first. */
type ArmOrder = 0 | -1 | 1;

/** Merges a door's two arms, each already in order: by turns, or one arm entirely first. */
function mergeArms<T>(left: T[], right: T[], order: ArmOrder): T[] {
  if (order < 0) return [...left, ...right];
  if (order > 0) return [...right, ...left];
  const out: T[] = [];
  const [a, b] = left.length >= right.length ? [left, right] : [right, left];
  // Spread the shorter arm evenly through the longer.
  let n = 0;
  a.forEach((r, i) => {
    out.push(r);
    while (n < b.length && (n + 1) * a.length <= (i + 1) * b.length)
      out.push(b[n++] as T);
  });
  return out;
}

const clamp = (v: number, lo: number, hi: number): number =>
  Math.max(lo, Math.min(hi, v));

/** The tracks of `setup`'s riders from `-LEAD` to `end`, each rider's trip through a door, and when the last of them settles, s. */
export function planned(
  setup: Setup,
  end: number,
): { tracks: Track[]; trips: Trip[]; settled: number } {
  const { bus, scenario, riders } = setup;
  const W = bus.width;
  const aisle = W / 2;
  const doors: Door[] = bus.doors;
  const nd = doors.length;
  const D = dwellOf(scenario);
  const lanesOf = doors.map((d) =>
    setup.lanes.filter((l) => l.door === d).map((l) => l.laneX),
  );
  /** The channel on a door's front (-1) or back (1) side; a front door only sends riders back. */
  const laneFor = (d: number, side: -1 | 1): number => {
    const xs = lanesOf[d] as number[];
    return (side < 0 ? xs[0] : xs[xs.length - 1]) as number;
  };
  const regionOf = (x: number): number =>
    Math.max(
      0,
      doors.findLastIndex((d) => x >= d.x),
    );

  // ---- Places ----
  const stacks: Stack[] = [];
  const onLine = (p: Point): boolean => Math.abs(p.y - aisle) < 0.01;
  const spotsAll = standingSpots(bus);
  /** Standing places on the aisle line itself. */
  const lineSpots = spotsAll.filter(onLine);
  const benchX = bus.seats.find(onLine)?.x;
  const sideSpots: { p: Point; seat: Seat | null }[] = [
    ...bus.seats.map((s) => ({ p: s, seat: s })),
    ...spotsAll.filter((p) => !onLine(p)).map((p) => ({ p, seat: null })),
  ];
  sideSpots.sort(
    (a, b) =>
      Math.abs(a.p.y - aisle) - Math.abs(b.p.y - aisle) || a.p.y - b.p.y,
  );
  const places: Place[] = [];
  for (const { p, seat } of sideSpots) {
    let stack = stacks.find(
      (s) =>
        Math.abs(s.x - p.x) < SAME_ROW &&
        // The rear bench is one stack, as its middle seat is in everyone's way.
        (p.x === benchX ||
          ((s.places[0] as Place).y - aisle) * (p.y - aisle) > 0),
    );
    if (stack === undefined) {
      stack = { x: p.x, region: regionOf(p.x), places: [] };
      stacks.push(stack);
    }
    const place: Place = {
      x: p.x,
      y: p.y,
      seat,
      region: stack.region,
      stack,
    };
    stack.places.push(place);
    places.push(place);
  }
  const isInner = (p: Place): boolean =>
    p.seat === null && Math.abs(p.y - aisle) < INNER;
  /** The standing place across the aisle line from an inner one, if there is one. */
  const acrossOf = new Map<Place, Place>();
  for (const p of places)
    if (isInner(p)) {
      const q = places.find(
        (o) =>
          o !== p &&
          isInner(o) &&
          Math.abs(o.x - p.x) < MEET &&
          (o.y - aisle) * (p.y - aisle) < 0,
      );
      if (q !== undefined) acrossOf.set(p, q);
    }

  // ---- Staging (5.6): where everyone is as the page opens ----
  const holder = new Map<Place, number>();
  /** Riders on the aisle line, and where. */
  const line = new Map<number, number>();
  const stays = (i: number | undefined): boolean =>
    i !== undefined && riders[i]?.kind === "stay";
  riders.forEach((r, i) => {
    if (r.kind === "on") return;
    const p = places.find((q) => q.x === r.home.x && q.y === r.home.y);
    if (p === undefined) line.set(i, r.home.x);
    else holder.set(p, i);
  });
  const put = (p: Place, i: number | undefined): void => {
    if (i === undefined) holder.delete(p);
    else holder.set(p, i);
  };
  /** Moves the riders who stay behind the others in their stack, each group keeping its order. */
  const sortStack = (s: Stack): void => {
    const who = s.places.map((p) => holder.get(p));
    const sorted = [...who.filter((i) => !stays(i)), ...who.filter(stays)];
    s.places.forEach((p, k) => put(p, sorted[k]));
  };
  stacks.forEach(sortStack);
  /** The place in a stack the next rider who stays would take: the deepest not held by one. */
  const nextStay = (s: Stack): Place | undefined =>
    s.places.findLast((p) => !stays(holder.get(p)));
  /** Whether a rider who stays at `p` would face another across the aisle line. */
  const wouldFace = (p: Place): boolean => {
    const q = acrossOf.get(p);
    return q !== undefined && stays(holder.get(q));
  };
  /** The best place for one more rider who stays, near `x`: not facing another, then free, then nearest. */
  const stayPlace = (
    x: number,
    ok: (s: Stack) => boolean,
  ): Place | undefined => {
    let best: Place | undefined;
    let least = Infinity;
    for (const s of stacks) {
      if (!ok(s)) continue;
      const p = nextStay(s);
      if (p === undefined) continue;
      const cost =
        (wouldFace(p) ? 1000 : 0) +
        (holder.has(p) ? 100 : 0) +
        Math.abs(p.x - x);
      if (cost < least) {
        least = cost;
        best = p;
      }
    }
    return best;
  };
  // Riders who stay leave the line, trading places with a rider getting off if no place is free.
  for (const [i, x] of line) {
    if (!stays(i)) continue;
    const p = stayPlace(x, () => true);
    if (p === undefined) continue;
    const other = holder.get(p);
    line.delete(i);
    holder.set(p, i);
    if (other !== undefined) line.set(other, x);
  }

  // ---- Door counts and times (5.2) ----
  const doorOf = (r: RiderSetup): number =>
    doors.indexOf(setup.lanes[r.lane]?.door as Door);
  const offCount = doors.map(
    (_, d) => riders.filter((r) => r.kind === "off" && doorOf(r) === d).length,
  );
  const boarders = doors.map((_, d) =>
    riders
      .map((r, i) => ({ r, i }))
      .filter(({ r }) => r.kind === "on" && doorOf(r) === d)
      .sort((a, b) => a.r.start - b.r.start || a.r.lane - b.r.lane)
      .map(({ i }) => i),
  );
  const onCount = boarders.map((b) => b.length);
  const lastOff = doors.map((_, d) =>
    Math.max(
      0,
      ...riders
        .filter((r) => r.kind === "off" && doorOf(r) === d)
        .map((r) => r.end),
    ),
  );
  /** When each door's own riders are all through, by the TCQSM: `D` at the slowest door. */
  const ownEnd = doors.map((_, d) =>
    Math.max(0, ...riders.filter((r) => doorOf(r) === d).map((r) => r.end)),
  );
  const offEvery = doors.map((d) => alightTime(scenario, d) / d.channels);
  const onEvery = doors.map(
    (d) => (boardTime(scenario.fare) + standeeSeconds(scenario)) / d.channels,
  );
  const frontOnly = scenario.fare.policy === "front";

  // ---- Room in each region ----
  /** Where a region's stretch of the aisle line starts and ends: the lanes on either side of it. */
  const benchFront = (benchX ?? bus.length) - 0.45;
  const spanOf = doors.map((_, r) => ({
    lo: laneFor(r, 1),
    hi: r + 1 < nd ? laneFor(r + 1, -1) : benchFront,
  }));
  /** Stops on the line, `GAP` apart and clear of both lanes. */
  const stopsIn = spanOf.map(({ lo, hi }, r) =>
    Math.max(0, Math.floor((hi - lo) / GAP + EPS) - (r + 1 < nd ? 1 : 0)),
  );
  const lineStays = [...line].filter(([i]) => stays(i)).map(([, x]) => x);
  /** The `n` stops nearest a door's lane on the line, `GAP` apart, clear of riders who stay there. */
  const stopsFrom = (d: number, side: -1 | 1, n: number): number[] => {
    const out: number[] = [];
    for (let k = 1; out.length < n; k++) {
      const x = laneFor(d, side) + side * GAP * k;
      if (lineStays.every((q) => Math.abs(q - x) >= BODY_WIDTH)) out.push(x);
    }
    return out;
  };
  const freeIn = (): number[] =>
    doors.map(
      (_, r) =>
        places.filter((p) => p.region === r && !stays(holder.get(p))).length,
    );
  const extraOff = stopsIn.map((n, r) =>
    Math.max(0, n - lineStays.filter((x) => regionOf(x) === r).length),
  );
  // Boarders may also stop in the well, one in each channel.
  const extraOn = extraOff.map(
    (n, r) => n + (r === 0 ? (lanesOf[0]?.length ?? 1) : 1),
  );
  /** Whether `counts` riders per door fit in `room` per region, each door using the regions on either side of it. */
  const fits = (counts: number[], room: number[]): boolean => {
    let spare = 0;
    for (let d = 0; d < nd; d++) {
      const rest = Math.max(0, (counts[d] as number) - (d === 0 ? 0 : spare));
      if (rest > (room[d] as number)) return false;
      spare = (room[d] as number) - rest;
    }
    return true;
  };
  const roomy = (free: number[]): boolean => {
    const on = free.map((m, r) => m + (extraOn[r] as number));
    return (
      fits(
        offCount,
        free.map((m, r) => m + (extraOff[r] as number)),
      ) &&
      (frontOnly
        ? (onCount[0] ?? 0) <= on.reduce((a, b) => a + b, 0)
        : fits(onCount, on))
    );
  };
  const free0 = freeIn();
  if (!roomy(free0)) {
    // The nearest split of the riders who stay between regions that leaves every door its room (5.6, rule 3).
    const caps = doors.map(
      (_, r) => places.filter((p) => p.region === r).length,
    );
    const total = free0.reduce((a, b) => a + b, 0);
    let best: number[] | undefined;
    let least = Infinity;
    const each = (r: number, left: number, acc: number[]): void => {
      if (r === nd - 1) {
        const m = [...acc, left];
        if (left > (caps[r] as number)) return;
        const moved = m.reduce(
          (n, v, q) => n + Math.abs(v - (free0[q] as number)),
          0,
        );
        if (moved < least && roomy(m)) {
          least = moved;
          best = m;
        }
        return;
      }
      for (let v = 0; v <= Math.min(left, caps[r] as number); v++)
        each(r + 1, left - v, [...acc, v]);
    };
    each(0, total, []);
    if (best === undefined)
      throw new Error("no split of the riders who stay leaves every door room");
    const want = best;
    for (let now = freeIn(); ; now = freeIn()) {
      const short = now.findIndex((v, r) => v < (want[r] as number));
      if (short < 0) break;
      const over = now.findIndex((v, r) => v > (want[r] as number));
      // The rider who stays nearest the aisle in the region short of room, the one facing another first.
      const from = stacks
        .filter((s) => s.region === short)
        .map((s) => s.places.find((p) => stays(holder.get(p))))
        .filter((p) => p !== undefined)
        .sort(
          (a, b) =>
            Number(wouldFace(b)) - Number(wouldFace(a)) ||
            (short < over ? b.x - a.x : a.x - b.x),
        )[0];
      const to = from && stayPlace(from.x, (s) => s.region === over);
      if (from === undefined || to === undefined)
        throw new Error("nobody to move between regions");
      const mover = holder.get(from) as number;
      put(from, holder.get(to));
      put(to, mover);
    }
  }
  // At most one rider who stays stands beside the line in a row, where there is another place for the second.
  for (const [p, q] of acrossOf) {
    if (!stays(holder.get(p)) || !stays(holder.get(q))) continue;
    const to = stayPlace(p.x, (s) => s.region === p.region);
    if (to === undefined || wouldFace(to)) continue;
    const mover = holder.get(p) as number;
    put(p, holder.get(to));
    put(to, mover);
  }

  // ---- Each door's own stretch of the aisle, on articulated buses (5.3) ----
  const ownStretch = bus.joint !== undefined;
  /**
   * Where region `r` may be cut in two: the door before it uses rows up to `x`, and the next door those from `x + MEET`.
   * Each stretch has its door's lanes in it, and is `MEET` clear of the other door's.
   */
  const cutsIn = (r: number): number[] => {
    const lo = laneFor(r, 1);
    const hi = r + 1 < nd ? laneFor(r + 1, -1) - MEET : Infinity;
    const rows = stacks.filter((q) => q.region === r).map((q) => q.x);
    const cuts = [lo, ...rows, hi].filter((x) => x >= lo && x <= hi);
    return [...new Set(cuts.filter(Number.isFinite))].sort((a, b) => a - b);
  };
  /** Whether a row at `x` in region `r`, cut at `cut`, is the door before's (1), the next door's (-1), or neither's (0). */
  const sideOf = (r: number, cut: number, x: number): -1 | 0 | 1 =>
    x <= cut || r + 1 === nd ? 1 : x >= cut + MEET - EPS ? -1 : 0;
  /** How many riders can stop on the line in a door's stretch, a body's width clear of the next door's. */
  const stopsBy = (r: number, cut: number, side: -1 | 1): number => {
    if (side < 0 && r + 1 === nd) return 0;
    const end =
      side > 0
        ? r + 1 === nd
          ? benchFront
          : cut + MEET - BODY_WIDTH
        : cut + BODY_WIDTH;
    const at = laneFor(side > 0 ? r : r + 1, side);
    let n = 0;
    while (
      side * (end - (at + side * GAP * (n + 1))) >= 0 &&
      lineStays.every(
        (x) => Math.abs(x - at - side * GAP * (n + 1)) >= BODY_WIDTH,
      )
    )
      n++;
    return n;
  };
  /** Where each region is cut between two doors' riders getting off. */
  const offCuts: number[] = [];
  if (ownStretch) spreadOut();
  /** Stages riders getting off so each door's are all in its own stretch, moving as few as it can. */
  function spreadOut(): void {
    /** One key for three small counts. */
    const keyOf = (a: number, b: number, c: number): number =>
      (a * 1000 + b) * 1000 + c;
    interface Split {
      cost: number;
      cut: number;
      /** Riders on the line, of the door before and of the next one. */
      onLine: [number, number];
    }
    const offIn = (p: Place): boolean => {
      const i = holder.get(p);
      return i !== undefined && !stays(i);
    };
    const total = offCount.reduce((a, b) => a + b, 0);
    const staying = [...holder.values()].filter(stays).length;
    /** Riders getting off who have to be on the line, as every place beside it is taken. */
    const least = Math.max(0, total + staying - places.length);
    // The front door's boarders have only the first region, so riders who stay can't hold more of it than leaves them room.
    const lastCut = cutsIn(0).at(-1) as number;
    const beyond = places.filter(
      (p) => p.region === 0 && sideOf(0, lastCut, p.x) < 1,
    ).length;
    /** The least of the front door's own places that riders getting off have to leave, with `lined` of them on the line. */
    const neededWith = (lined: number): number =>
      frontOnly
        ? 0
        : Math.min(
            places.filter((p) => p.region === 0).length - beyond,
            (onCount[0] as number) - 1 - stopsBy(0, lastCut, 1),
          ) -
          (places.length - staying - (total - lined));
    /** The best cut of a region for `fore` riders of the door before it, `aft` of the next, and `lines` of them on the line. */
    const splits = doors.map((_, r) => {
      const cuts = cutsIn(r).map((cut) => {
        const room: [number, number] = [0, 0];
        const here: [number, number] = [0, 0];
        for (const p of places) {
          const side = p.region === r ? sideOf(r, cut, p.x) : 0;
          if (side === 0) continue;
          const k = side > 0 ? 0 : 1;
          room[k]++;
          if (offIn(p)) here[k]++;
        }
        const stops = [stopsBy(r, cut, 1), stopsBy(r, cut, -1)] as const;
        return { cut, room, here, stops };
      });
      const known = new Map<number, Split | undefined>();
      return (fore: number, aft: number, lines: number): Split | undefined => {
        const key = keyOf(fore, aft, lines);
        if (known.has(key)) return known.get(key);
        let best: Split | undefined;
        for (const { cut, room, here, stops } of cuts)
          for (let a = 0; a <= Math.min(lines, fore, stops[0]); a++) {
            const b = lines - a;
            if (b > Math.min(aft, stops[1])) continue;
            if (fore - a > room[0] || aft - b > room[1]) continue;
            const cost =
              Math.abs(fore - a - here[0]) + Math.abs(aft - b - here[1]);
            if (best === undefined || cost < best.cost)
              best = { cost, cut, onLine: [a, b] };
          }
        known.set(key, best);
        return best;
      };
    });
    // Door by door: how many of its riders come from each side, how many it lets off, and how many of all so far are on the line.
    interface State {
      cost: number;
      /** Riders of the next door in the region before it. */
      aft: number;
      /** How many riders the doors so far let off beyond their shares. */
      over: number;
      lines: number;
      /** The split up to the door before, and this door's part of it. */
      before: State | null;
      count: number;
      split: Split | null;
      fore: number;
    }
    /** The cheapest split with `lined` riders on the line. */
    const splitWith = (lined: number): State | undefined => {
      const needed = neededWith(lined);
      let states: State[] = [
        {
          cost: 0,
          aft: 0,
          over: 0,
          lines: 0,
          before: null,
          count: 0,
          split: null,
          fore: 0,
        },
      ];
      doors.forEach((_, d) => {
        const share = offCount[d] as number;
        const next = d + 1 < nd ? (offCount[d + 1] as number) + MOST_MOVED : 0;
        const best = new Map<number, State>();
        for (const s of states)
          for (let extra = -MOST_MOVED; extra <= MOST_MOVED; extra++) {
            const n = share + extra;
            const fore = n - s.aft;
            const over = s.over + extra;
            if (fore < 0 || n < 0 || n > 0 !== share > 0) continue;
            if (d + 1 === nd && over !== 0) continue;
            if (extra > 0 && (lastOff[d] as number) < n * LEAST_EVERY) continue;
            for (let aft = 0; aft <= next; aft++)
              for (let l = 0; l <= lined - s.lines; l++) {
                if (d + 1 === nd && s.lines + l !== lined) continue;
                const split = splits[d]?.(fore, aft, l);
                if (split === undefined) continue;
                const lacking =
                  d === 0
                    ? Math.max(
                        0,
                        needed -
                          (fore - split.onLine[0]) -
                          // At worst, the next door's riders are in the places past the front door's.
                          Math.max(0, aft - split.onLine[1] - beyond),
                      )
                    : 0;
                const cost =
                  s.cost + 1e5 * lacking + MOVED * Math.abs(extra) + split.cost;
                const key = keyOf(aft, over + 100, s.lines + l);
                if (cost >= (best.get(key)?.cost ?? Infinity)) continue;
                best.set(key, {
                  cost,
                  aft,
                  over,
                  lines: s.lines + l,
                  before: s,
                  count: n,
                  split,
                  fore,
                });
              }
          }
        states = [...best.values()];
      });
      return states.sort((a, b) => a.cost - b.cost)[0];
    };
    let plan = splitWith(least);
    // A few more on the line, if that keeps riders at their own doors.
    for (
      let lined = least + 1;
      lined <= Math.min(total, least + MOST_LINED) &&
      (plan?.cost ?? Infinity) >= MOVED;
      lined++
    ) {
      const other = splitWith(lined);
      if (other !== undefined && other.cost < (plan?.cost ?? Infinity))
        plan = other;
    }
    if (plan === undefined)
      throw new Error("no split of the riders getting off keeps doors apart");
    const counts: number[] = [];
    const cuts: Split[] = [];
    const arms: [number, number][] = [];
    for (let s: State | null = plan; s !== null; s = s.before) {
      if (s.split === null) break;
      counts.unshift(s.count);
      cuts.unshift(s.split);
      arms.unshift([s.fore, s.aft]);
    }
    offCuts.push(...cuts.map((c) => c.cut));

    counts.forEach((n, d) => {
      const share = offCount[d] as number;
      // The same time at the door, shared by more or fewer riders.
      if (n > 0) offEvery[d] = ((offEvery[d] as number) * share) / n;
      offCount[d] = n;
    });

    // Riders outside their stretch, or beyond its number, leave their places, and those who stay fill in behind them.
    const loose = new Map<number, number>();
    for (const [i, x] of line)
      if (!stays(i)) {
        loose.set(i, x);
        line.delete(i);
      }
    const stretches = cuts.flatMap(({ cut, onLine }, r) =>
      ([1, -1] as const).map((side, k) => ({
        r,
        side,
        lines: onLine[k] as number,
        n: (arms[r]?.[k] as number) - (onLine[k] as number),
        places: places.filter(
          (p) => p.region === r && sideOf(r, cut, p.x) === side,
        ),
      })),
    );
    const kept = new Set<number>();
    for (const s of stretches)
      s.places
        .filter(offIn)
        .sort((a, b) => s.side * (a.x - b.x))
        .slice(0, s.n)
        .forEach((p) => kept.add(holder.get(p) as number));
    for (const [p, i] of holder)
      if (!stays(i) && !kept.has(i)) {
        loose.set(i, p.x);
        holder.delete(p);
      }
    /** Takes the loose rider nearest `x`. */
    const nearest = (x: number): number => {
      const [i] = [...loose].sort(
        (a, b) => Math.abs(a[1] - x) - Math.abs(b[1] - x) || a[0] - b[0],
      )[0] as [number, number];
      loose.delete(i);
      return i;
    };
    const unseated: { i: number; x: number }[] = [];
    for (const s of stretches) {
      for (let n = s.places.filter(offIn).length; n < s.n; n++) {
        // The place free, or else held by someone who stays, that the nearest loose rider is closest to.
        const [p] = s.places
          .filter((q) => !offIn(q))
          .map(
            (q) =>
              [
                q,
                (holder.has(q) ? 100 : 0) +
                  Math.min(
                    ...[...loose.values()].map((x) => Math.abs(x - q.x)),
                  ),
              ] as const,
          )
          .sort((a, b) => a[1] - b[1])[0] as readonly [Place, number];
        const other = holder.get(p);
        if (other !== undefined) unseated.push({ i: other, x: p.x });
        holder.set(p, nearest(p.x));
      }
      const at = laneFor(
        s.side > 0 ? s.r : s.r + 1 < nd ? s.r + 1 : s.r,
        s.side,
      );
      for (let k = 1; k <= s.lines; k++) {
        const x = at + s.side * GAP * k;
        line.set(nearest(x), x);
      }
    }
    for (const { i, x } of unseated) {
      const p = places
        .filter((q) => !holder.has(q))
        .sort(
          (a, b) =>
            Number(wouldFace(a)) - Number(wouldFace(b)) ||
            Math.abs(a.x - x) - Math.abs(b.x - x),
        )[0] as Place;
      holder.set(p, i);
    }
    stacks.forEach(sortStack);
  }

  // Riders getting off go to doors in order along the bus (5.3).
  const offs = riders.map((r, i) => i).filter((i) => riders[i]?.kind === "off");
  const placeOf = new Map<number, Place>();
  for (const [p, i] of holder) placeOf.set(i, p);
  const xOf = (i: number): number =>
    placeOf.get(i)?.stack.x ?? (line.get(i) as number);
  offs.sort((a, b) => xOf(a) - xOf(b) || a - b);
  const exitDoor = new Map<number, number>();
  {
    let n = 0;
    offCount.forEach((c, d) => {
      for (const i of offs.slice(n, n + c)) exitDoor.set(i, d);
      n += c;
    });
  }
  /** Riders right beside another door's, who queue on the line if there is room, so the two don't step out together. */
  const beside = new Set(
    offs.filter((i) =>
      offs.some(
        (j) =>
          (exitDoor.get(j) as number) > (exitDoor.get(i) as number) &&
          placeOf.get(i)?.stack !== placeOf.get(j)?.stack &&
          Math.abs(xOf(i) - xOf(j)) < MEET,
      ),
    ),
  );
  // Each door's riders on the line queue up to it; riders from past another door join them, or take a free place near their door.
  const armOf = (d: number, x: number): -1 | 1 =>
    d === 0 || x >= (doors[d] as Door).x ? 1 : -1;
  const queues = new Map<string, number[]>();
  const queueOf = (d: number, side: -1 | 1): number[] => {
    const key = `${d}/${side}`;
    const q = queues.get(key) ?? [];
    queues.set(key, q);
    return q;
  };
  const queuedIn = (r: number): number =>
    queueOf(r, 1).length + (r + 1 < nd ? queueOf(r + 1, -1).length : 0);
  /** How far from the door, along the line, riders who started there may stand. */
  const homes = new Map<number, number>();
  for (const i of offs) {
    if (!line.has(i)) continue;
    const d = exitDoor.get(i) as number;
    const x = line.get(i) as number;
    const side = armOf(d, x);
    const r = side > 0 ? d : d - 1;
    if (regionOf(x) !== r) continue;
    queueOf(d, side).push(i);
    homes.set(i, side * (Math.min(x, benchFront) - laneFor(d, side)));
  }
  for (const i of offs) {
    const d = exitDoor.get(i) as number;
    const x = xOf(i);
    const side = armOf(d, x);
    const r = side > 0 ? d : d - 1;
    if (
      regionOf(x) === r &&
      (!beside.has(i) || queuedIn(r) >= (extraOff[r] as number) || line.has(i))
    )
      continue;
    const old = placeOf.get(i);
    if (queuedIn(r) < (extraOff[r] as number)) {
      if (old !== undefined) holder.delete(old);
      placeOf.delete(i);
      line.set(i, x);
      queueOf(d, side).push(i);
      continue;
    }
    // The free place nearest the door that nobody else is in front of.
    const at = laneFor(d, side);
    const open = stacks
      .filter((s) => s.region === r)
      .map((s) => {
        const first = s.places.findIndex((p) => holder.has(p));
        return s.places[(first < 0 ? s.places.length : first) - 1];
      })
      .filter((p) => p !== undefined)
      .sort((a, b) => Math.abs(a.x - at) - Math.abs(b.x - at))[0];
    if (open === undefined) {
      // Nobody else is in front of the first rider of these rows who stays: the two trade places.
      const trade = stacks
        .filter((s) => s.region === r && s !== old?.stack)
        .map((s) => s.places.find((p) => holder.has(p)))
        .filter((p) => p !== undefined && stays(holder.get(p)))
        .sort(
          (a, b) =>
            Number(wouldFace(b as Place)) - Number(wouldFace(a as Place)) ||
            Math.abs((a as Place).x - at) - Math.abs((b as Place).x - at),
        )[0];
      if (trade === undefined)
        throw new Error(`no room near door ${d} for rider ${i}`);
      const other = holder.get(trade) as number;
      if (old === undefined) {
        line.delete(i);
        line.set(other, x);
        lineStays.push(x);
      } else {
        put(old, other);
        sortStack(old.stack);
      }
      holder.set(trade, i);
      placeOf.clear();
      for (const [p, j] of holder) placeOf.set(j, p);
      continue;
    }
    if (old !== undefined) holder.delete(old);
    line.delete(i);
    holder.set(open, i);
    placeOf.set(i, open);
  }
  for (const [key, q] of queues) {
    const [d, side] = key.split("/").map(Number) as [number, -1 | 1];
    q.sort(
      (a, b) =>
        side * ((line.get(a) as number) - (line.get(b) as number)) || a - b,
    );
    const at = laneFor(d, side);
    const stops = stopsFrom(d, side, q.length);
    // Everyone stays where they started on the line, unless their stop is nearer the door,
    // or they are short of another door's rider beside them, who would step out into them, or of the rider behind.
    let behind = Infinity;
    for (let k = q.length - 1; k >= 0; k--) {
      const i = q[k] as number;
      const stop = side * ((stops[k] as number) - at);
      let away = Math.min(homes.get(i) ?? stop, stop, behind - BODY_WIDTH);
      for (const j of offs)
        if (exitDoor.get(j) !== d && placeOf.has(j)) {
          const next = side * (xOf(j) - at);
          if (Math.abs(next - away) < BODY_WIDTH)
            away = Math.min(away, next - BODY_WIDTH);
        }
      behind = away;
      line.set(i, at + side * away);
    }
  }
  const spotOf = (i: number): Spot =>
    placeOf.get(i) ?? { x: line.get(i) as number, y: aisle, stack: null };

  // Between two riders who stay on either side of the line, everyone walks sideways.
  const narrow: number[] = [];
  for (const [p, q] of acrossOf)
    if (p.y < q.y && stays(holder.get(p)) && stays(holder.get(q)))
      narrow.push(p.x);
  for (const [i, x] of line) if (stays(i)) narrow.push(x);
  const isNarrow = (p: Point): boolean =>
    Math.abs(p.y - aisle) < 0.01 &&
    narrow.some((x) => Math.abs(x - p.x) < 0.38);
  const cap = (p: Point): number => (isNarrow(p) ? SIDEWAYS : WALK);

  // ---- Where boarders go: how many each way, and which places (5.3) ----
  const emptyIn = (r: number): Place[] =>
    places.filter((p) => p.region === r && !stays(holder.get(p)));
  const roomOn = doors.map(
    (_, r) => emptyIn(r).length + (extraOn[r] as number),
  );
  /** Boarders each door sends toward the front. */
  const leftOn = doors.map(() => 0);
  if (!frontOnly)
    for (let d = 1; d < nd; d++) {
      const n = onCount[d] as number;
      const before =
        (roomOn[d - 1] as number) -
        ((onCount[d - 1] as number) - (leftOn[d - 1] as number));
      // What this door's own side must keep for the next door.
      let later = 0;
      for (let q = nd - 1; q > d; q--)
        later = Math.max(
          0,
          (onCount[q] as number) + later - (roomOn[q] as number),
        );
      const least = Math.max(0, n + later - (roomOn[d] as number));
      const emptyL = emptyIn(d - 1).length;
      const free = Math.max(
        0,
        emptyL - ((onCount[d - 1] as number) - (leftOn[d - 1] as number)),
      );
      leftOn[d] = clamp(
        Math.min(Math.round(n / 2), Math.max(least, free)),
        Math.min(least, before),
        Math.max(0, Math.min(n, before)),
      );
    }

  /** On articulated buses, where each region is cut between the two doors' boarders. */
  const boardCuts: number[] = [];
  if (ownStretch && !frontOnly) {
    interface Cut {
      cut: number;
      /** Boarders without a place, who stop in the well or on the line. */
      short: number;
      /** Those of them, of the door before and of the next, with no room there either. */
      over: [number, number];
      uneven: number;
    }
    const OVER = 1e6;
    const costOf = (c: Cut): number =>
      OVER * (c.over[0] + c.over[1]) + 100 * c.short;
    /** A cut's empty places and stops on the line, for the door before and the next. */
    interface Room {
      cut: number;
      places: [number, number];
      stops: [number, number];
    }
    /** The cut of a region leaving the fewest boarders without room, then without a place. */
    const cutFor = (room: Room[], fore: number, aft: number): Cut => {
      let best: Cut | undefined;
      let least = Infinity;
      for (const { cut, places, stops } of room) {
        const a = places[0] - fore;
        const b = places[1] - aft;
        const c: Cut = {
          cut,
          short: Math.max(0, -a) + Math.max(0, -b),
          over: [
            Math.max(0, -a - 1 - stops[0]),
            Math.max(0, -b - 1 - stops[1]),
          ],
          uneven: Math.abs(a - b),
        };
        const cost = costOf(c);
        if (
          best === undefined ||
          cost < least ||
          (cost === least && c.uneven < best.uneven)
        ) {
          best = c;
          least = cost;
        }
      }
      return best as Cut;
    };
    interface State {
      cost: number;
      /** Boarders the next door sends toward the front. */
      aft: number;
      left: number[];
      cuts: Cut[];
    }
    const split = (): State => {
      let states: State[] = [{ cost: 0, aft: 0, left: [0], cuts: [] }];
      doors.forEach((_, r) => {
        const empty = emptyIn(r);
        const room = cutsIn(r).map((cut): Room => {
          const sides = empty.map((p) => sideOf(r, cut, p.x));
          return {
            cut,
            places: [
              sides.filter((q) => q > 0).length,
              sides.filter((q) => q < 0).length,
            ],
            stops: [stopsBy(r, cut, 1), stopsBy(r, cut, -1)],
          };
        });
        const best = new Map<number, State>();
        for (const s of states) {
          const fore = (onCount[r] as number) - s.aft;
          for (let aft = 0; aft <= (onCount[r + 1] ?? 0); aft++) {
            const cut = cutFor(room, fore, aft);
            const cost =
              s.cost +
              costOf(cut) +
              (r + 1 < nd ? Math.abs(aft - (leftOn[r + 1] as number)) : 0);
            if (cost >= (best.get(aft)?.cost ?? Infinity)) continue;
            best.set(aft, {
              cost,
              aft,
              left: r + 1 < nd ? [...s.left, aft] : s.left,
              cuts: [...s.cuts, cut],
            });
          }
        }
        states = [...best.values()];
      });
      return states.sort((a, b) => a.cost - b.cost)[0] as State;
    };
    /** Moves someone who stays out of a stretch short of room, to a free place or trading with a rider getting off. */
    const makeRoom = (cuts: Cut[]): boolean => {
      const r = cuts.findIndex((c) => c.over[0] + c.over[1] > 0);
      const { cut, over } = cuts[r] as Cut;
      const side = over[0] > 0 ? 1 : -1;
      const inside = (p: Place): boolean =>
        p.region === r && sideOf(r, cut, p.x) === side;
      /** Places in no door's stretch, whose use costs no boarder room. */
      const between = (p: Place): boolean =>
        sideOf(p.region, (cuts[p.region] as Cut).cut, p.x) === 0;
      const offSide = (p: Place): string =>
        `${p.region}/${sideOf(p.region, offCuts[p.region] as number, p.x)}`;
      let best: { from: Place; to: Place; cost: number } | undefined;
      for (const from of places) {
        if (!stays(holder.get(from)) || !inside(from)) continue;
        for (const to of places) {
          if (inside(to) || stays(holder.get(to))) continue;
          if (holder.has(to) && offSide(to) !== offSide(from)) continue;
          const cost =
            (between(to) ? 0 : 1000) +
            (holder.has(to) ? 100 : 0) +
            Math.abs(to.x - from.x);
          if (best === undefined || cost < best.cost) best = { from, to, cost };
        }
      }
      if (best === undefined) return false;
      const { from, to } = best;
      const mover = holder.get(from) as number;
      const other = holder.get(to);
      put(from, other);
      put(to, mover);
      sortStack(from.stack);
      sortStack(to.stack);
      placeOf.clear();
      for (const [p, i] of holder) placeOf.set(i, p);
      return true;
    };
    let plan = split();
    // Each move takes one person who stays out of a stretch, so there are at most as many as there are of them.
    for (let n = 0; plan.cost >= OVER && n < riders.length; n++) {
      if (!makeRoom(plan.cuts)) break;
      plan = split();
    }
    if (plan.cost >= OVER)
      throw new Error("no split of the riders getting on keeps doors apart");
    plan.left.forEach((n, d) => (leftOn[d] = n));
    boardCuts.push(...plan.cuts.map((c) => c.cut));
  }

  interface Target {
    spot: Spot;
    /** 0 for a place beside the line, 1 for the second inner place of its row, 2 on the line, 3 in the well. */
    tier: 0 | 1 | 2 | 3;
    used: boolean;
  }
  /** Free places among `from` for each arm, `n` with the least `far`: seats first, and each stack from its deepest. */
  const choose = (
    from: Place[],
    arms: { n: number; far: (p: Place) => number }[],
  ): Place[] => {
    const left = new Set(from);
    const need = arms.map((a) => a.n);
    const out: Place[] = [];
    while (left.size > 0 && need.some((n) => n > 0)) {
      // The arm with the most still to place picks next.
      const k = need.indexOf(Math.max(...need));
      const far = (arms[k] as { far: (p: Place) => number }).far;
      let best: Place | undefined;
      let least = Infinity;
      for (const s of new Set([...left].map((p) => p.stack))) {
        const p = s.places.findLast((q) => left.has(q)) as Place;
        // Seats first, and the doors' ways in last.
        const inWay = doors.some((d) => Math.abs(p.x - d.x) < d.w / 2 + 0.1);
        const cost = (p.seat === null ? (inWay ? 150 : 100) : 0) + far(p);
        if (cost < least) {
          least = cost;
          best = p;
        }
      }
      if (best === undefined) break;
      left.delete(best);
      out.push(best);
      need[k] = (need[k] as number) - 1;
    }
    return out;
  };
  /** Each door arm's targets, keyed `door/side`. */
  const targets = new Map<string, Target[]>();
  const taken = new Set<Place>();
  /** Which arm's last boarder stops in each door's well; a one-channel door has room for one. */
  const wells = new Map<number, -1 | 1>();
  const asTargets = (
    d: number,
    side: -1 | 1,
    chosen: Place[],
    extra: number,
  ): void => {
    const list: Target[] = chosen.map((spot) => ({
      spot,
      tier: 0,
      used: false,
    }));
    const at = laneFor(d, side);
    let left = extra;
    const well = (lanesOf[d]?.length ?? 1) > 1 || !wells.has(d);
    if (left > 0 && well) wells.set(d, side);
    for (const x of stopsFrom(d, side, Math.max(0, well ? extra - 1 : extra))) {
      list.push({ spot: { x, y: aisle, stack: null }, tier: 2, used: false });
      left--;
    }
    if (left > 0)
      list.push({
        spot: { x: at, y: W - WELL_STOP, stack: null },
        tier: 3,
        used: false,
      });
    targets.set(`${d}/${side}`, list);
  };
  if (frontOnly) {
    const at = laneFor(0, 1);
    const chosen = choose(
      places.filter((p) => !stays(holder.get(p))),
      [
        {
          n: onCount[0] ?? 0,
          far: (p) => {
            const here =
              (ownEnd[0] as number) -
              LAST_ON -
              ((onCount[0] ?? 0) - 1) * (onEvery[0] as number) +
              (p.x - at) / WALK;
            const late = doors.some((_, d) => {
              if (d === 0) return false;
              if (p.x > laneFor(d, -1) - GAP)
                return here < (lastOff[d] as number);
              const left = offs.filter(
                (i) => exitDoor.get(i) === d && armOf(d, xOf(i)) < 0,
              );
              return (
                here < left.length * (offEvery[d] as number) &&
                left.some((i) => xOf(i) < p.x + GAP)
              );
            });
            return Math.abs(p.x - at) + (late ? 200 : 0);
          },
        },
      ],
    );
    for (const p of chosen) taken.add(p);
    asTargets(0, 1, chosen, (onCount[0] ?? 0) - chosen.length);
  } else
    for (let r = 0; r < nd; r++) {
      const fore = (onCount[r] as number) - (leftOn[r] as number);
      const aft = r + 1 < nd ? (leftOn[r + 1] as number) : 0;
      const cut = boardCuts[r];
      if (cut !== undefined) {
        // Each door's boarders have places in its own stretch only.
        for (const [side, d, n] of [
          [1, r, fore],
          [-1, r + 1, aft],
        ] as const) {
          if (d === nd) continue;
          const mine = choose(
            emptyIn(r).filter((p) => sideOf(r, cut, p.x) === side),
            [{ n, far: (p) => Math.abs(p.x - laneFor(d, side)) }],
          );
          for (const p of mine) taken.add(p);
          asTargets(d, side, mine, n - mine.length);
        }
        continue;
      }
      const chosen = choose(emptyIn(r), [
        { n: fore, far: (p) => Math.abs(p.x - laneFor(r, 1)) },
        { n: aft, far: (p) => Math.abs(p.x - laneFor(r + 1, -1)) },
      ]).sort(
        (a, b) =>
          a.stack.x - b.stack.x ||
          stacks.indexOf(a.stack) - stacks.indexOf(b.stack),
      );
      for (const p of chosen) taken.add(p);
      const extra = fore + aft - chosen.length;
      const extraFore = Math.min(
        fore,
        aft === 0 ? extra : Math.round((extra * fore) / (fore + aft)),
      );
      asTargets(r, 1, chosen.slice(0, fore - extraFore), extraFore);
      if (r + 1 < nd)
        asTargets(r + 1, -1, chosen.slice(fore - extraFore), extra - extraFore);
    }
  // The second of a row's two inner places fills last, as it narrows the way past.
  for (const list of targets.values())
    for (const t of list) {
      const p = t.spot;
      if (p.stack === null) continue;
      const q = acrossOf.get(p);
      if (
        q !== undefined &&
        (stays(holder.get(q)) || (taken.has(q) && p.y < q.y))
      )
        t.tier = 1;
    }

  // ---- Riders getting off (5.3): nearest first, evenly spaced, the last at the TCQSM's last exit ----
  const reachOf = (d: number, side: -1 | 1): number =>
    Math.max(
      -Infinity,
      ...(targets.get(`${d}/${side}`) ?? []).map((t) => side * t.spot.x),
    ) * side;
  const offArms = doors.map((_, d) => {
    const mine = offs.filter((i) => exitDoor.get(i) === d);
    const arm = (side: -1 | 1): number[] => {
      const at = laneFor(d, side);
      const key = (i: number): number =>
        // Riders on the line go before those beside it, who would step out into them.
        placeOf.has(i) ? 100 + side * (xOf(i) - at) : side * (xOf(i) - at);
      return mine
        .filter((i) => armOf(d, xOf(i)) === side)
        .sort((a, b) => {
          const k = key(a) - key(b);
          if (Math.abs(k) > EPS) return k;
          const p = placeOf.get(a);
          const q = placeOf.get(b);
          if (p === undefined || q === undefined) return a - b;
          if (p.stack !== q.stack)
            return stacks.indexOf(p.stack) - stacks.indexOf(q.stack);
          return p.stack.places.indexOf(p) - q.stack.places.indexOf(q);
        });
    };
    return { left: d === 0 ? [] : arm(-1), right: arm(1) };
  });
  /** Whether boarders from the door at one end of region `r` go where riders getting off by the other door start. */
  const sharedBy = (r: number, on: number, off: number): boolean => {
    const side: -1 | 1 = on === r ? 1 : -1;
    const arm = side > 0 ? offArms[off]?.left : offArms[off]?.right;
    const reach = reachOf(on, side);
    return (arm ?? []).some((i) => side * (reach - xOf(i)) > -GAP);
  };
  const offOrder: ArmOrder[] = doors.map((_, d) => {
    if (doors[d]?.channels === 1) return -1;
    if (frontOnly) return 0;
    if (d > 0 && sharedBy(d - 1, d - 1, d)) return -1;
    if (d + 1 < nd && sharedBy(d, d + 1, d)) return 1;
    return 0;
  });
  const onOrder: ArmOrder[] = doors.map((_, d) => {
    if (frontOnly) return 0;
    if (d + 1 < nd && sharedBy(d, d, d + 1)) return -1;
    if (d > 0 && sharedBy(d - 1, d, d - 1)) return 1;
    return 0;
  });
  const exitOrder = doors.map((_, d) => {
    const { left, right } = offArms[d] as { left: number[]; right: number[] };
    return mergeArms(left, right, offOrder[d] as ArmOrder);
  });
  const boardArms = doors.map((_, d) => {
    const n = onCount[d] as number;
    const l = leftOn[d] as number;
    const out = mergeArms<-1 | 1>(
      Array.from({ length: l }, () => -1 as const),
      Array.from({ length: n - l }, () => 1 as const),
      onOrder[d] as ArmOrder,
    );
    // A one-channel door's rider who stops in its well comes last.
    const inWell = wells.get(d);
    if (doors[d]?.channels === 1 && inWell !== undefined)
      out.push(...out.splice(out.lastIndexOf(inWell), 1));
    // The last rider off and the first one on come from different arms where they can, so each has their own channel.
    const exiting = exitOrder[d] as number[];
    const last = exiting[exiting.length - 1];
    if (last === undefined || out.length === 0) return out;
    const from = armOf(d, xOf(last));
    if (out[0] !== from) return out;
    const other = out.findIndex((s) => s !== from);
    if (onOrder[d] === 0 && other > 0) out.unshift(...out.splice(other, 1));
    else if (offOrder[d] === 0) {
      const k = exiting.findLastIndex((i) => armOf(d, xOf(i)) !== from);
      if (k >= 0) exiting.push(...exiting.splice(k, 1));
    }
    return out;
  });

  // Of a row's riders bound for different doors, the ones nearest the aisle take the turns that leave the row first.
  for (const s of stacks) {
    const mine = s.places
      .map((p) => holder.get(p))
      .filter((i) => i !== undefined)
      .filter((i) => exitDoor.has(i));
    if (new Set(mine.map((i) => exitDoor.get(i))).size < 2) continue;
    const turns = mine
      .map((i) => {
        const d = exitDoor.get(i) as number;
        const k = (exitOrder[d] as number[]).indexOf(i);
        const away = Math.abs(s.x - laneFor(d, armOf(d, s.x)));
        return {
          d,
          k,
          leaves: (k + 1) * (offEvery[d] as number) - away / WALK,
        };
      })
      .sort((a, b) => a.leaves - b.leaves);
    mine.forEach((i, n) => {
      const { d, k } = turns[n] as { d: number; k: number };
      (exitOrder[d] as number[])[k] = i;
      exitDoor.set(i, d);
    });
  }

  // Two doors' riders whose rows meet at the cut don't step out together:
  // the one who leaves first sets out sooner, and walks slower to cross at the same time.
  const early = new Map<number, number>();
  const leavesAt = (i: number): number => {
    const d = exitDoor.get(i) as number;
    const x = xOf(i);
    return (
      ((exitOrder[d] as number[]).indexOf(i) + 1) * (offEvery[d] as number) -
      Math.abs(x - laneFor(d, armOf(d, x))) / WALK -
      (early.get(i) ?? 0)
    );
  };
  for (const i of offs)
    for (const j of offs) {
      if ((exitDoor.get(i) as number) >= (exitDoor.get(j) as number)) continue;
      if (Math.abs(xOf(i) - xOf(j)) >= MEET) continue;
      const gap = leavesAt(j) - leavesAt(i);
      if (Math.abs(gap) >= CUT_APART) continue;
      const first = gap >= 0 ? i : j;
      early.set(first, (early.get(first) ?? 0) + CUT_APART - Math.abs(gap));
    }

  /** When a rider getting off, `e`, passes `x` on the aisle line. */
  const exitAt = (e: Exit, x: number): number =>
    e.start +
    timeTo(e.walk, Math.abs(e.spot.y - aisle) + Math.abs(x - e.spot.x));
  /**
   * When each door is done boarding: as soon as its own riders are through,
   * or later by as long as another door's riders getting off are in the aisle its boarders walk into, but by `D` at the latest.
   */
  const boardEnd = ownEnd.slice();
  /** When door `d`'s boarder `k` crosses the threshold. */
  const boardAt = (d: number, k: number): number =>
    (boardEnd[d] as number) -
    LAST_ON -
    ((onCount[d] as number) - 1 - k) * (onEvery[d] as number);

  /** Which channel each arm's boarders use: their own side's, unless the last rider off is still leaving through it. */
  const boardLane = (d: number, side: -1 | 1): number => {
    const exiting = exitOrder[d] as number[];
    const last = exiting[exiting.length - 1];
    const start = boardAt(d, (boardArms[d] ?? []).indexOf(side));
    const shared =
      last !== undefined &&
      armOf(d, xOf(last)) === side &&
      start < (lastOff[d] as number) + TURNAROUND;
    return laneFor(d, shared ? (side > 0 ? -1 : 1) : side);
  };

  const moves: Move[][] = riders.map(() => []);
  const exits: Exit[] = [];
  const gone = new Map<number, number>();
  doors.forEach((_, d) => {
    const order = exitOrder[d] as number[];
    const every = offEvery[d] as number;
    order.forEach((i, k) => {
      const r = riders[i] as RiderSetup;
      const spot = spotOf(i);
      const side = armOf(d, xOf(i));
      const last = k === order.length - 1;
      const slot = (k + 1) * every;
      const cross = last ? (lastOff[d] as number) : slot;
      const laneX = laneFor(d, side);
      const awayLen = 1.4 + r.away;
      const room =
        side > 0 ? bus.length + BEHIND - RIDER_REACH - laneX : awayLen;
      const curb: Point[] = [
        { x: laneX, y: W },
        { x: laneX, y: W + STEP_OUT },
        {
          x: laneX + side * awayLen * Math.min(1, room / awayLen),
          y: W + STEP_OUT,
        },
      ];
      const inside: Point[] = [
        { x: spot.x, y: spot.y },
        { x: spot.x, y: aisle },
        { x: laneX, y: aisle },
      ];
      const toLane = Math.abs(spot.y - aisle) + Math.abs(spot.x - laneX);
      const stop: Point = { x: laneX, y: W - WELL_STOP };
      const along = Math.abs(spot.x - laneX);
      // Slower only over the half nearer the door, so they are soon clear of the row.
      const slowed = along / 2;
      const slow = slowed / (slowed / WALK + (early.get(i) ?? 0));
      const capOut = (p: Point): number =>
        Math.abs(p.x - laneX) > EPS &&
        Math.abs(p.x - laneX) < slowed &&
        Math.abs(p.y - aisle) < 0.01
          ? Math.min(cap(p), slow)
          : cap(p);
      const waitIn = walkOf([...inside, stop], capOut);
      const wayOut = walkOf([stop, ...curb], cap);
      // In step with the rider ahead, they would cross at `slot`; they stop in the well instead if their turn is later.
      const arrive = slot - WELL_STOP / WALK + WALK / (2 * STRIDE);
      const leave = cross - timeTo(wayOut, WELL_STOP);
      let walk: Walk;
      let start: number;
      if (last && leave >= arrive + DT) {
        walk = waitIn;
        start = arrive - durationOf(waitIn);
        moves[i]?.push(
          { walk: waitIn, start, face: Math.PI / 2 },
          { walk: wayOut, start: leave, face: Math.PI / 2 },
        );
        gone.set(i, leave + durationOf(wayOut));
      } else {
        walk = walkOf([...inside, ...curb], capOut);
        start = cross - timeTo(walk, toLane + W - aisle);
        moves[i]?.push({ walk, start, face: Math.PI / 2 });
        gone.set(i, start + durationOf(walk));
      }
      exits.push({
        rider: i,
        off: true,
        door: d,
        cross,
        laneX,
        row: spot.x,
        from: start,
        to: start + timeTo(walk, toLane),
        spot,
        walk,
        start,
      });
    });
  });

  // ---- Riders getting on (5.3): farthest first, among places the riders getting off have cleared ----
  doors.forEach((_, d) => {
    let late = 0;
    for (const side of [-1, 1] as const) {
      // Whoever is first in an arm comes soonest, so once the way is clear for them, it is for the rest.
      const first = (boardArms[d] ?? []).indexOf(side);
      if (first < 0) continue;
      const at = boardLane(d, side);
      const reach = side * (reachOf(d, side) - at) + GAP;
      const inside = boardAt(d, first) + (W - aisle) / WALK;
      for (const e of exits) {
        if (e.door === d) continue;
        // The stretch of the arm the rider getting off uses, m from the lane.
        const row = side * (e.row - at);
        const lane = side * (e.laneX - at);
        const near = Math.max(-GAP, Math.min(row, lane));
        const far = Math.min(reach, Math.max(row, lane));
        if (near > far) continue;
        const leaves = lane > row ? far : near;
        const clear =
          exitAt(e, at + side * leaves) +
          (leaves === lane ? OFF_LINE : 0) +
          // A frame to spare, so rounding can't have the first boarder find the way still blocked.
          DT;
        late = Math.max(late, clear - inside - Math.max(0, near - GAP) / WALK);
      }
    }
    boardEnd[d] = Math.min(D, (ownEnd[d] as number) + late);
  });
  // Where one door's boarders go as far as the next door's way in, the two lines are timed to pass each other there,
  // so both doors keep that timing, and board only as much sooner than `D` as the later one can.
  const reaches = (d: number, side: -1 | 1): boolean =>
    side * (laneFor(d + side, side > 0 ? -1 : 1) - reachOf(d, side)) < MEET;
  for (const d of [...doors.keys(), ...[...doors.keys()].reverse()])
    if (d + 1 < nd && (reaches(d, 1) || reaches(d + 1, -1)))
      boardEnd[d] = boardEnd[d + 1] = Math.max(
        boardEnd[d] as number,
        boardEnd[d + 1] as number,
      );
  interface Boarding extends Trip {
    spot: Spot;
    /** When they stop at `spot`. */
    settled: number;
    tier: Target["tier"];
    /** Where on the line they wait for their row, and until when. */
    hold: { x: number; until: number } | null;
    /** Whether they waited on their way, so they are later than their time at the door says. */
    waited: boolean;
  }
  const boardings: Boarding[] = [];
  /** Arms whose boarders found no place clear, and stop on the line from then on. */
  const queueing = new Set<string>();
  const queue = doors.flatMap((_, d) =>
    (boarders[d] as number[]).map((rider, k) => ({
      rider,
      d,
      side: boardArms[d]?.[k] as -1 | 1,
      after: (boardArms[d] ?? [])
        .slice(k + 1)
        .filter((s) => s === boardArms[d]?.[k]).length,
      last: k === (onCount[d] as number) - 1,
      cross: boardAt(d, k),
    })),
  );
  queue.sort((a, b) => a.cross - b.cross || a.d - b.d);
  const traded = new Set<number>();
  /** Boarders back in their own arm's channel, clear by then, rather than waiting in the other's well. */
  const ownLane = new Set<number>();
  for (let n = 0; n < queue.length; n++) {
    const turn = queue[n] as (typeof queue)[number];
    const { rider, d, side, after, last, cross } = turn;
    const r = riders[rider] as RiderSetup;
    let laneX = ownLane.has(rider) ? laneFor(d, side) : boardLane(d, side);
    const front = r.queue[0] as Point;
    const outside: Point[] = [
      front,
      { x: front.x, y: Math.min(front.y, W + 0.55) },
      { x: laneX, y: W + 0.4 },
    ];
    const lengthTo = (pts: Point[]): number =>
      pts.reduce((n, q, j) => {
        const p = pts[j - 1] ?? q;
        return n + Math.hypot(q.x - p.x, q.y - p.y);
      }, 0.4);
    let toDoor = lengthTo(outside);
    const list = targets.get(`${d}/${side}`) ?? [];
    // Where another arm shares a row, whoever comes first takes its deepest place.
    for (const o of targets.values())
      if (o !== list)
        for (const q of o)
          for (const t of list) {
            const s = t.spot.stack;
            if (t.used || q.used || s === null || q.spot.stack !== s) continue;
            if (s.places.indexOf(q.spot) <= s.places.indexOf(t.spot)) continue;
            [t.spot, q.spot] = [q.spot, t.spot];
            [t.tier, q.tier] = [q.tier, t.tier];
          }
    /** When they would be `x` along the aisle line, at full speed or slower. */
    const at = (x: number): number =>
      cross + (W - aisle) / WALK + Math.abs(x - laneX) / WALK;
    /** The riders getting off who would still be in the way of a boarder going to `t`, straight there or after a wait. */
    const blockers = (t: Target, waits: boolean): Exit[] => {
      const { spot } = t;
      const lo = Math.min(laneX, spot.x);
      const hi = Math.max(laneX, spot.x);
      return exits.filter((e) => {
        const a = Math.max(lo - GAP, Math.min(e.laneX, e.row));
        const b = Math.min(hi + GAP, Math.max(e.laneX, e.row));
        if (a > b) return false;
        // Where the boarder comes to the stretch they share, and where the rider getting off leaves it.
        const enter = clamp(side > 0 ? a : b, lo, hi);
        const leaveX = e.laneX > e.row ? b : a;
        if (
          exitAt(e, leaveX) + (leaveX === e.laneX ? OFF_LINE : 0) <=
          at(enter)
        )
          return false;
        // Or the boarder is in their place, out of the way, before the other sets out.
        const done = at(spot.x) + Math.abs(spot.y - aisle) / WALK + 0.6;
        return !(
          !waits &&
          t.tier < 2 &&
          e.spot.stack !== spot.stack &&
          e.start - 0.3 >= done
        );
      });
    };
    /** Targets whose way is blocked where they step out of the well, so they wait in it. */
    const inWell = new Set<Target>();
    /** When a place is clear to walk to: 0 if on arriving, later if another door's boarder must settle first, or never. */
    const clearAt = (t: Target): number => {
      let wait = 0;
      const { spot } = t;
      if (spot.stack !== null) {
        const depth = spot.stack.places.indexOf(spot);
        // Deeper places of the row fill first.
        for (const q of list)
          if (
            !q.used &&
            q.spot.stack === spot.stack &&
            spot.stack.places.indexOf(q.spot) > depth
          )
            return Infinity;
        for (const b of boardings)
          if (b.spot.stack === spot.stack && b.settled > at(spot.x) + 0.3)
            wait = Math.max(wait, b.settled);
      }
      if (t.tier === 3) return wait;
      if (blockers(t, false).length > 0) return Infinity;
      // Behind riders of their own arm who are waiting for their row.
      for (const b of boardings)
        if (
          b.hold !== null &&
          b.door === d &&
          side * (b.row - b.laneX) > 0 &&
          side * (spot.x - b.hold.x) > -GAP &&
          at(side * Math.min(side * spot.x, side * b.hold.x)) <
            b.hold.until + 0.7
        )
          wait = Math.max(wait, b.hold.until + 0.8);
      // Behind a rider of their own arm who waited: not until that rider is off the line at their row.
      for (const b of boardings) {
        if (b.door !== d || !b.waited || b.hold !== null || b.tier === 3)
          continue;
        const ahead = side * (b.row - laneX);
        if (ahead < 0) continue;
        const near = Math.min(side * (spot.x - laneX), ahead - MEET);
        const off =
          b.settled - Math.max(0, Math.abs(b.spot.y - aisle) - ON_LINE) / WALK;
        // Right by the lane, they are near from when they step out of the well.
        const comes =
          near > 0 ? at(laneX + side * near) : at(laneX) - ON_LINE / WALK;
        if (comes >= off) continue;
        wait = Math.max(wait, at(laneX) + off - comes);
        inWell.add(t);
      }
      // Two arms meeting, at a row or a door's lane: not while the other door's boarder is there.
      // Whoever would be through before the other comes may not be once they wait for someone else,
      // so each longer wait is held against every rider again; waits only grow, to one rider's time after another's.
      const meet = (b: Boarding): void => {
        if (b.door === d || b.tier === 3) return;
        const from = Math.min(b.row, b.laneX) - MEET;
        const to = Math.max(b.row, b.laneX) + MEET;
        const meets = (x: number): boolean => x > from && x < to;
        if (!meets(laneX) && !meets(spot.x)) return;
        const comes = meets(laneX) ? at(laneX) - 0.4 : at(spot.x);
        const goes =
          Math.max(0, wait - at(laneX)) +
          (meets(spot.x)
            ? at(spot.x) + Math.abs(spot.y - aisle) / WALK + 0.6
            : at(laneX) + 0.6);
        const lo = Math.min(laneX, spot.x) - MEET;
        const hi = Math.max(laneX, spot.x) + MEET;
        // They are near from when they step out of the well, or only once they come to their row.
        const near =
          b.laneX > lo && b.laneX < hi
            ? b.from - 0.3
            : b.settled - Math.abs(b.spot.y - aisle) / WALK - 0.9;
        if (comes >= b.settled || goes <= near) return;
        wait = Math.max(wait, b.settled);
        if (meets(laneX)) inWell.add(t);
      };
      let before: number;
      do {
        before = wait;
        boardings.forEach(meet);
      } while (wait > before);
      return wait;
    };
    let pick: Target | undefined;
    let until = Infinity;
    const placesLeft = list.some((t) => !t.used && t.tier < 2);
    for (const t of list) {
      if (t.used || (t.tier === 3 && after > 0)) continue;
      // Nobody stops in the way while there is a place left past them (5.10).
      if (ownStretch && t.tier >= 2 && placesLeft) continue;
      const c = clearAt(t);
      if (c === Infinity) continue;
      if (
        pick === undefined ||
        c < until ||
        (c === until &&
          (t.tier < pick.tier ||
            (t.tier === pick.tier && side * (t.spot.x - pick.spot.x) > 0)))
      ) {
        pick = t;
        until = c;
      }
    }
    if (
      pick !== undefined &&
      inWell.has(pick) &&
      laneX !== laneFor(d, side) &&
      cross >= (lastOff[d] as number) + TURNAROUND
    ) {
      ownLane.add(rider);
      n--;
      continue;
    }
    // At a one-channel door, someone who would have to wait lets the next boarder go first, if that one goes the other way.
    if (
      lanesOf[d]?.length === 1 &&
      until > at(laneX) + 0.5 &&
      !traded.has(rider)
    ) {
      const next = queue.find((q, m) => m > n && q.d === d);
      if (
        next !== undefined &&
        next.side !== side &&
        !(next.last && wells.get(d) === next.side)
      ) {
        traded.add(rider);
        [turn.side, next.side] = [next.side, turn.side];
        [turn.after, next.after] = [next.after, turn.after];
        n--;
        continue;
      }
    }
    /** How far along the line they may go before their place is clear, m from the lane. */
    let limit = Infinity;
    if (pick === undefined && frontOnly) {
      // Everywhere left is past another door still letting riders off: they wait short of it for the farthest place.
      for (const t of list)
        if (
          !t.used &&
          t.tier < 2 &&
          (pick === undefined ||
            t.tier < pick.tier ||
            (t.tier === pick.tier && t.spot.x > pick.spot.x))
        )
          pick = t;
      if (pick !== undefined) {
        const inWay = blockers(pick, true);
        until = Math.max(
          0,
          ...inWay.map((e) => exitAt(e, e.laneX) + OFF_LINE + 0.3),
        );
        for (const b of boardings)
          if (b.hold !== null) until = Math.max(until, b.hold.until + 0.8);
        limit = Math.min(...inWay.map((e) => e.laneX)) - laneX - GAP;
      }
    }
    const key = `${d}/${side}`;
    if (pick === undefined || queueing.has(key)) {
      queueing.add(key);
      const x = laneFor(d, side) + side * GAP * after;
      pick = {
        spot: {
          x: after > 0 ? x : laneX,
          y: after > 0 ? aisle : W - WELL_STOP,
          stack: null,
        },
        tier: after > 0 ? 2 : 3,
        used: true,
      };
      until = clearAt(pick);
    }
    if (until === Infinity && pick.tier === 2) {
      // Their stop is right behind someone still getting off by the next door: they step up to it once that rider has left.
      const { x } = pick.spot;
      const by = Math.max(
        ...exits
          .filter((e) => side * (x + side * GAP - e.laneX) > 0)
          .map((e) => exitAt(e, e.laneX) + OFF_LINE),
      );
      if (by - at(x) < (onEvery[d] as number)) until = by + 0.3;
    }
    if (until === Infinity)
      throw new Error(
        `no place is clear for rider ${rider}, boarding at door ${d} at ${cross.toFixed(2)} s`,
      );
    pick.used = true;
    // The last one on needn't go farther than the well.
    if (pick.tier === 2 && last)
      pick = {
        spot: { x: laneX, y: W - WELL_STOP, stack: null },
        tier: 3,
        used: true,
      };
    if (pick.tier === 3 && cross >= (lastOff[d] as number) + TURNAROUND) {
      // They stop in their arm's own channel.
      laneX = laneFor(d, side);
      (outside[2] as Point).x = laneX;
      toDoor = lengthTo(outside);
    }
    if (pick.tier === 3 && laneX !== laneFor(d, side)) {
      // In through the other channel, and across to stand in their own.
      pick = {
        spot: { x: laneFor(d, side), y: W - WELL_STOP, stack: null },
        tier: 3,
        used: true,
      };
    }
    const { spot } = pick;
    const way: Point[] =
      pick.tier === 3
        ? [...outside, { x: laneX, y: W }, { x: spot.x, y: spot.y }]
        : [
            ...outside,
            { x: laneX, y: aisle },
            { x: spot.x, y: aisle },
            { x: spot.x, y: spot.y },
          ];
    let walk = walkOf(way, cap);
    let start = cross - timeTo(walk, toDoor);
    const from = start + timeTo(walk, toDoor + W - aisle);
    let hold: Boarding["hold"] = null;
    if (until > 0) {
      // Short of the row until the other door's boarder is in their place.
      const gap = side * (spot.x - laneX);
      const back = Math.min(GAP, Math.max(gap - BODY_WIDTH, MEET));
      // Behind anyone of their own arm still waiting.
      let stop = Math.min(limit, Math.max(0, gap - back));
      for (const b of boardings)
        if (b.hold !== null && b.door === d && side * (b.row - b.laneX) > 0)
          if (b.hold.until + 0.7 > at(b.hold.x))
            stop = Math.min(stop, side * (b.hold.x - laneX) - GAP);
      // In the well if the row is right by it, unless someone comes in behind them before they go.
      const next = queue.find(
        (q, m) => m > n && q.d === d && boardLane(d, q.side) === laneX,
      );
      const near =
        stop < 0 ||
        inWell.has(pick) ||
        (gap < MEET + BODY_WIDTH &&
          (next === undefined || until <= next.cross + 0.6));
      const short: Point = near
        ? { x: laneX, y: W - WELL_STOP }
        : { x: laneX + side * stop, y: aisle };
      if (!near) hold = { x: short.x, until: until - 0.3 };
      const first = walkOf(
        near
          ? [...outside, short]
          : [...outside, { x: laneX, y: aisle }, short],
        cap,
      );
      start = cross - timeTo(first, toDoor);
      moves[rider]?.push({ walk: first, start, face: side > 0 ? 0 : Math.PI });
      walk = walkOf([short, ...way.slice(near ? -3 : -2)], cap);
      start = Math.max(start + durationOf(first), until - 0.3);
    }
    const settled = start + durationOf(walk);
    moves[rider]?.push({
      walk,
      start,
      face:
        spot.stack !== null && spot.seat !== null
          ? seatHeading(spot.seat, aisle)
          : spot.stack !== null
            ? STAND_HEADING
            : pick.tier === 3
              ? -Math.PI / 2
              : side > 0
                ? 0
                : Math.PI,
    });
    boardings.push({
      rider,
      off: false,
      door: d,
      cross,
      laneX,
      row: spot.x,
      from,
      to: settled,
      spot,
      settled,
      tier: pick.tier,
      hold,
      waited: until > 0,
    });
  }

  // ---- After the last boarder (5.7): riders on the line or in a well take the places left, the nearest pair first ----
  for (const e of exits) if (e.spot.stack !== null) holder.delete(e.spot);
  const pending = new Map<number, { p: Point; from: number }>();
  for (const b of boardings)
    if (b.spot.stack !== null) holder.set(b.spot, b.rider);
    else pending.set(b.rider, { p: b.spot, from: b.settled });
  for (const [i, x] of line)
    if (stays(i)) pending.set(i, { p: { x, y: aisle }, from: 0 });
  /** Walks already planned, by the stretch of the aisle they use and when they are done with it. */
  const busy = [...boardings, ...exits].map((t) => ({
    a: t.off ? t.row : t.laneX,
    b: t.off ? t.laneX : t.row,
    from: t.from,
    until: t.to,
  }));
  /** The earliest a walk along the line from `a` to `b` can start: behind walks going its way, after the rest. */
  const startFor = (a: number, b: number, from: number): number => {
    const dir = Math.sign(b - a);
    let start = from + 0.2;
    for (const o of busy) {
      if (
        Math.min(o.a, o.b) > Math.max(a, b) + GAP ||
        Math.max(o.a, o.b) < Math.min(a, b) - GAP
      )
        continue;
      if (Math.sign(o.b - o.a) === dir && dir * (o.a - a) >= 0)
        start = Math.max(
          start,
          // A second behind them where they set out, and past their row once they are in it.
          o.from + 1 - (dir * (o.a - a)) / WALK,
          o.until - Math.max(0, dir * (o.b - a) - GAP) / WALK,
        );
      else start = Math.max(start, o.until);
    }
    return start;
  };
  let settled = Math.max(
    0,
    ...boardings.map((b) => b.settled),
    ...gone.values(),
  );
  while (pending.size > 0) {
    let best:
      | { i: number; p: Point; from: number; stack: Stack; to: Point }
      | undefined;
    let least = Infinity;
    const open = stacks
      .filter((s) => s.places.some((p) => !holder.has(p)))
      .map((stack) => ({ stack, to: stack.places[0] as Place }));
    if (open.length === 0) break;
    for (const [i, { p, from }] of pending)
      for (const { stack, to } of open) {
        const hasSeat = stack.places.some((q) => q.seat && !holder.has(q));
        const cost =
          Math.abs(to.x - p.x) + (hasSeat ? 0 : 0.5) + (onLine(p) ? 0 : 0.2);
        if (cost < least) {
          least = cost;
          best = { i, p, from, stack, to };
        }
      }
    if (best === undefined) throw new Error("nowhere left to sit or stand");
    const { i, p, from, stack } = best;
    let to: Point = best.to;
    let start = startFor(p.x, to.x, from);
    {
      // Whoever is in front of the deepest free place moves back into it, until the free place is the nearest the aisle.
      let ready = start;
      let hole = stack.places.findLastIndex((q) => !holder.has(q));
      for (let k = hole - 1; k >= 0; k--) {
        const q = stack.places[k] as Place;
        const who = holder.get(q);
        if (who === undefined) continue;
        const into = stack.places[hole] as Place;
        const shift = walkOf([q, into], cap);
        const last = moves[who]?.at(-1);
        const at = Math.max(
          ready,
          last === undefined ? ready : last.start + durationOf(last.walk),
        );
        moves[who]?.push({
          walk: shift,
          start: at,
          face: into.seat ? seatHeading(into.seat, aisle) : STAND_HEADING,
        });
        ready = at + durationOf(shift);
        holder.delete(q);
        holder.set(into, who);
        hole--;
      }
      const into = stack.places.findLast((q) => !holder.has(q)) as Place;
      holder.set(into, i);
      to = into;
      start = Math.max(
        start,
        ready - Math.max(0, Math.abs(to.x - p.x) - GAP) / WALK,
      );
    }
    const walk = walkOf(
      [p, { x: p.x, y: aisle }, { x: to.x, y: aisle }, to],
      cap,
    );
    const seat = stack.places.find((q) => q === to)?.seat;
    moves[i]?.push({
      walk,
      start,
      face: seat ? seatHeading(seat, aisle) : STAND_HEADING,
    });
    busy.push({
      a: p.x,
      b: to.x,
      from: start,
      until: start + durationOf(walk),
    });
    settled = Math.max(settled, start + durationOf(walk));
    pending.delete(i);
  }
  if (pending.size > 0) {
    // Only the standing places on the line are left: whoever is on it keeps their order, in the run of places nearest them.
    const left = [...pending].sort((a, b) => a[1].p.x - b[1].p.x);
    const xs = lineSpots.map((p) => p.x).sort((a, b) => a - b);
    if (xs.length < left.length) throw new Error("nowhere left to stand");
    const cost = (o: number): number =>
      left.reduce(
        (n, [, { p }], k) => n + Math.abs(p.x - (xs[k + o] as number)),
        0,
      );
    let o = 0;
    for (let q = 1; q + left.length <= xs.length; q++)
      if (cost(q) < cost(o)) o = q;
    const goes = left.map(([i, { p, from }], k) => ({
      i,
      p,
      from,
      x: xs[k + o] as number,
    }));
    // The leaders each way first, so nobody walks into someone still to move.
    const order = [
      ...goes.filter((g) => g.x > g.p.x).reverse(),
      ...goes.filter((g) => g.x < g.p.x),
    ];
    for (const { i, p, from, x } of order) {
      if (Math.abs(x - p.x) < 0.01) continue;
      const start = startFor(p.x, x, from);
      const walk = walkOf([p, { x: p.x, y: aisle }, { x, y: aisle }], cap);
      moves[i]?.push({ walk, start, face: STAND_HEADING });
      busy.push({ a: p.x, b: x, from: start, until: start + durationOf(walk) });
      settled = Math.max(settled, start + durationOf(walk));
    }
  }

  // ---- Tracks ----
  const t0 = -LEAD;
  const frames = Math.round(LEAD / DT) + Math.ceil(end / DT) + 1;
  // Crowds step forward a row as each rider ahead of them in their column leaves.
  const leaves = moves.map((m) => m[0]?.start ?? 0);
  const setsOut = (i: number): number => leaves[i] ?? 0;
  riders.forEach((r, i) => {
    if (r.kind !== "on") return;
    const ahead = riders
      .map((q, j) => ({ q, j }))
      .filter(
        ({ q }) =>
          q.kind === "on" && q.lane === r.lane && q.col === r.col && q.k < r.k,
      )
      .map(({ j }) => setsOut(j))
      .sort((a, b) => a - b);
    let before = setsOut(i);
    const steps = ahead.reverse().map((start, n): Move => {
      const walk = walkOf(
        [r.queue[n + 1] as Point, r.queue[n] as Point],
        () => WALK,
      );
      before = Math.min(start, before - durationOf(walk));
      return {
        walk,
        start: before,
        face: -Math.PI / 2,
      };
    });
    moves[i]?.unshift(...steps.reverse());
  });
  const trips: Trip[] = [...exits, ...boardings];
  const crossOf = new Map(trips.map((t) => [t.rider, t.cross]));
  const tracks = riders.map((r, i): Track => {
    const spot: Point = r.kind === "on" ? r.home : spotOf(i);
    const place = placeOf.get(i);
    const rest =
      r.kind === "on"
        ? -Math.PI / 2
        : place?.seat
          ? seatHeading(place.seat, aisle)
          : place !== undefined || r.kind === "stay"
            ? STAND_HEADING
            : // Sideways on the line where someone stands right beside it.
              [...placeOf.values()].some(
                  (p) => isInner(p) && Math.abs(p.x - spot.x) < BODY_WIDTH,
                )
              ? Math.PI / 2
              : armOf(exitDoor.get(i) as number, spot.x) > 0
                ? Math.PI
                : 0;
    const tr: Track = {
      kind: r.kind,
      start: crossOf.get(i) ?? 0,
      x: new Float32Array(frames),
      y: new Float32Array(frames),
      heading: new Float32Array(frames),
      opacity: new Float32Array(frames).fill(1),
    };
    const mine = moves[i] as Move[];
    const off = gone.get(i);
    let n = -1;
    /** Where they are at `t`, and which way they face; `n` is the move they are on or have done. */
    const poseAt = (t: number): { q: Point; face: number } => {
      while (n + 1 < mine.length && (mine[n + 1] as Move).start <= t) n++;
      const m = mine[n];
      if (m === undefined) return { q: spot, face: rest };
      const d = distanceAt(m.walk, t - m.start);
      const q = pointAt(m.walk, d);
      if (d >= lengthOf(m.walk) - EPS) return { q, face: m.face };
      if (isNarrow(q)) return { q, face: Math.PI / 2 };
      const nx = pointAt(m.walk, d + 0.02);
      return { q, face: Math.atan2(nx.y - q.y, nx.x - q.x) };
    };
    // Someone already walking as the bus pulls in has turned the way they go.
    let heading = poseAt(t0).face;
    for (let k = 0; k < frames; k++) {
      const t = t0 + k * DT;
      const { q, face } = poseAt(t);
      let turn = face - heading;
      while (turn > Math.PI) turn -= 2 * Math.PI;
      while (turn < -Math.PI) turn += 2 * Math.PI;
      heading += clamp(turn, -TURN * DT, TURN * DT);
      tr.x[k] = q.x;
      tr.y[k] = q.y;
      tr.heading[k] = heading;
      if (off !== undefined) tr.opacity[k] = clamp(1 - FADE * (t - off), 0, 1);
    }
    return tr;
  });
  return { tracks, trips, settled };
}

/** The tracks of `setup`'s riders from `-LEAD` to `end`. */
export function plan(setup: Setup, end: number): Track[] {
  return planned(setup, end).tracks;
}
