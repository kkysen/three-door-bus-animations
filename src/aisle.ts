/**
 * A pure 1D booking table for the bus aisle.
 * The aisle is a line along the bus (x in metres).
 * Each rider's use of it is a `Booking`: a piecewise-linear path `x(t)`, a direction, and a time span.
 * The `Table` records bookings and finds conflicts by exact interval arithmetic on those paths,
 * not by sampling frames.
 *
 * Rules (see `docs/aisle-model.md`, sections 2 and 5):
 * - A rider occupies `x ± HALF_DEPTH`.
 * - Same direction (moving): the occupied intervals must stay at least `FOLLOW_GAP` apart.
 * - Two standing riders (`dir` 0) never conflict, however close: standing still, they never move toward each other.
 * - Opposite directions may pass in a `pass` or `squeeze` stretch.
 *   A `single` stretch is claimed whole by one direction while anyone is in it,
 *   so any opposed pair sharing one at the same time conflicts, however far apart they are.
 * - A standing rider blocks a mover only in a `single` stretch,
 *   where it counts as opposed to every mover there (and the follow gap applies).
 *   In a `squeeze` stretch the mover gets past without waiting, but slower (see `Table.slowZones`);
 *   in a `pass` stretch it passes at full speed, with no effect.
 * - A `Booking` of zero duration (one point) occupies nothing and never conflicts.
 * - Two bookings by the same rider never conflict, so a rider can be rebooked.
 */
import { SEATED } from "./body.ts";
import type { Bus } from "./sim.ts";


/** Half the body depth (0.28 m), in metres. */
export const HALF_DEPTH = 0.14;
/** Body width (shoulders), in metres. */
export const BODY_WIDTH = 0.48;
/** Body depth, in metres. */
export const BODY_DEPTH = 0.28;
/** Smallest free gap between two occupied intervals going the same way, in metres. */
export const FOLLOW_GAP = 0.26;
/** At or above this width two riders pass side by side at full speed. */
export const PASS_WIDTH = 2 * BODY_WIDTH;
/** Below this width nobody passes: the stretch is single-file. */
export const SQUEEZE_WIDTH = 2 * BODY_DEPTH;
/** Speed factor at `SQUEEZE_WIDTH`; it rises linearly to 1 at `PASS_WIDTH`. */
export const SQUEEZE_MIN_SPEED = 0.5;

/** Times and positions closer than this count as equal, so touching is not a conflict. */
const EPS = 1e-9;

export type StretchKind = "pass" | "squeeze" | "single";

/** A part of the aisle from `x0` to `x1` with a constant free width. */
export interface Stretch {
  x0: number;
  x1: number;
  width: number;
}

export function classify(width: number): StretchKind {
  if (width >= PASS_WIDTH) return "pass";
  if (width >= SQUEEZE_WIDTH) return "squeeze";
  return "single";
}

/**
 * How fast two riders can pass in a stretch of this free width, as a share of full speed:
 * 1 for `pass`, linear from 0.5 at `SQUEEZE_WIDTH` to 1 at `PASS_WIDTH` for `squeeze`, 0 for `single`.
 */
export function speedFactor(width: number): number {
  switch (classify(width)) {
    case "pass":
      return 1;
    case "single":
      return 0;
    case "squeeze": {
      const u = (width - SQUEEZE_WIDTH) / (PASS_WIDTH - SQUEEZE_WIDTH);
      return SQUEEZE_MIN_SPEED + (1 - SQUEEZE_MIN_SPEED) * u;
    }
  }
}

export interface AislePoint {
  t: number;
  x: number;
}

export type Direction = 1 | -1 | 0;

/** One rider's use of the aisle from the first point's time to the last's; `x` is linear between points. */
export interface Booking {
  rider: string;
  /** At least one point, with nondecreasing `t`. */
  points: readonly AislePoint[];
  /** +1 and -1 are the two ways along the aisle; 0 is standing. */
  dir: Direction;
}

/** A booking of a rider walking at constant speed from `x0` at `t0` to `x1`. */
export function walk(
  rider: string,
  t0: number,
  x0: number,
  x1: number,
  speed: number,
): Booking {
  const dx = x1 - x0;
  const t1 = t0 + Math.abs(dx) / speed;
  return {
    rider,
    points: [
      { t: t0, x: x0 },
      { t: t1, x: x1 },
    ],
    dir: dx > 0 ? 1 : dx < 0 ? -1 : 0,
  };
}

/** A booking of a rider standing at `x` from `t0` to `t1`. */
export function stand(
  rider: string,
  t0: number,
  t1: number,
  x: number,
): Booking {
  return {
    rider,
    points: [
      { t: t0, x },
      { t: t1, x },
    ],
    dir: 0,
  };
}

export interface Conflict {
  /** The booking already in the table that `b` conflicts with. */
  with: Booking;
  kind: "follow" | "single";
  /** When the conflict first happens. */
  t: number;
}

function at<T>(xs: readonly T[], i: number): T {
  const v = xs[i];
  if (v === undefined) throw new Error(`index ${i} out of range`);
  return v;
}

export function startOf(b: Booking): number {
  return at(b.points, 0).t;
}

export function endOf(b: Booking): number {
  return at(b.points, b.points.length - 1).t;
}

/** Position at time `t`, clamped to the booking's span. */
export function xAt(b: Booking, t: number): number {
  const p = b.points;
  if (t <= at(p, 0).t) return at(p, 0).x;
  for (let i = 1; i < p.length; i++) {
    if (t <= at(p, i).t) {
      const a = at(p, i - 1);
      const c = at(p, i);
      return c.t === a.t ? c.x : a.x + ((c.x - a.x) * (t - a.t)) / (c.t - a.t);
    }
  }
  return at(p, p.length - 1).x;
}

/** `b` shifted `delay` later in time. */
export function shifted(b: Booking, delay: number): Booking {
  return { ...b, points: b.points.map((p) => ({ t: p.t + delay, x: p.x })) };
}

/** The times in [s, e] where `lo < x0 + v (t - s) < hi`, as a range of positive length, or null if empty. */
function rangeInside(
  x0: number,
  v: number,
  lo: number,
  hi: number,
  s: number,
  e: number,
): [number, number] | null {
  if (v === 0) return x0 > lo && x0 < hi ? [s, e] : null;
  const t1 = s + (lo - x0) / v;
  const t2 = s + (hi - x0) / v;
  const ta = Math.max(s, Math.min(t1, t2));
  const tb = Math.min(e, Math.max(t1, t2));
  return tb - ta > EPS ? [ta, tb] : null;
}

/** Sorted unique breakpoint times of both bookings inside [lo, hi], with `lo` and `hi`. */
function breakTimes(a: Booking, b: Booking, lo: number, hi: number): number[] {
  const ts = new Set<number>([lo, hi]);
  for (const p of a.points) if (p.t > lo && p.t < hi) ts.add(p.t);
  for (const p of b.points) if (p.t > lo && p.t < hi) ts.add(p.t);
  return [...ts].sort((m, n) => m - n);
}

/** Whether a standing rider at `x` is in (or touching) a single-file stretch. */
function inSingle(x: number, singles: readonly Stretch[]): boolean {
  return singles.some(
    (st) => x > st.x0 - HALF_DEPTH && x < st.x1 + HALF_DEPTH,
  );
}

function firstConflict(
  a: Booking,
  b: Booking,
  singles: readonly Stretch[],
): Pick<Conflict, "kind" | "t"> | null {
  // Two standers never move toward each other.
  if (a.dir === 0 && b.dir === 0) return null;
  // A stander only blocks a mover where the aisle is single-file.
  const stander = a.dir === 0 && b.dir !== 0 ? a : b.dir === 0 && a.dir !== 0 ? b : null;
  if (stander && !inSingle(at(stander.points, 0).x, singles)) return null;
  const lo = Math.max(startOf(a), startOf(b));
  const hi = Math.min(endOf(a), endOf(b));
  if (hi - lo <= EPS) return null;
  const opposed =
    a.dir !== b.dir && (a.dir === 0 || b.dir === 0 || a.dir === -b.dir);
  const reach = FOLLOW_GAP + 2 * HALF_DEPTH;
  const ts = breakTimes(a, b, lo, hi);
  let best: Pick<Conflict, "kind" | "t"> | null = null;
  const note = (kind: Conflict["kind"], t: number) => {
    if (best === null || t < best.t) best = { kind, t };
  };
  for (let i = 1; i < ts.length; i++) {
    const s = at(ts, i - 1);
    const e = at(ts, i);
    if (e - s <= EPS) continue;
    const xa = xAt(a, s);
    const xb = xAt(b, s);
    const va = (xAt(a, e) - xa) / (e - s);
    const vb = (xAt(b, e) - xb) / (e - s);
    const follow =
      a.dir * b.dir === -1
        ? null
        : rangeInside(xa - xb, va - vb, -reach, reach, s, e);
    if (follow) note("follow", follow[0]);
    if (opposed) {
      for (const st of singles) {
        const ra = rangeInside(
          xa,
          va,
          st.x0 - HALF_DEPTH,
          st.x1 + HALF_DEPTH,
          s,
          e,
        );
        const rb =
          ra &&
          rangeInside(xb, vb, st.x0 - HALF_DEPTH, st.x1 + HALF_DEPTH, s, e);
        if (ra && rb && Math.min(ra[1], rb[1]) - Math.max(ra[0], rb[0]) > EPS) {
          note("single", Math.max(ra[0], rb[0]));
        }
      }
    }
  }
  return best;
}

/** Times when the path of `p` is at position `x`. */
function timesAt(p: Booking, x: number): number[] {
  const out: number[] = [];
  const q = p.points;
  for (let i = 1; i < q.length; i++) {
    const a = at(q, i - 1);
    const c = at(q, i);
    if (c.t <= a.t) continue;
    if (c.x === a.x) {
      if (a.x === x) out.push(a.t, c.t);
    } else {
      const u = (x - a.x) / (c.x - a.x);
      if (u >= 0 && u <= 1) out.push(a.t + u * (c.t - a.t));
    }
  }
  return out;
}

/** While a rider walks through `[x0, x1]` during `[t0, t1]`, their speed is scaled by `factor`. */
export interface SlowZone {
  x0: number;
  x1: number;
  t0: number;
  t1: number;
  factor: number;
}

export class Table {
  private readonly bookings: Booking[] = [];
  private readonly singles: Stretch[];

  constructor(readonly stretches: readonly Stretch[]) {
    this.singles = stretches.filter((s) => classify(s.width) === "single");
  }

  book(b: Booking): void {
    this.bookings.push(b);
  }

  all(): readonly Booking[] {
    return this.bookings;
  }

  /**
   * Where a walker passing a stander in a `squeeze` stretch must slow down.
   * Each zone is the span where a walker's body overlaps the stander's (`x ± 2 * HALF_DEPTH`),
   * for as long as the stander stands, with the speed factor of that stretch's width.
   * The table cannot slow a booking itself, since a booking is a path the caller built:
   * the caller scales its walking speed by `factor` inside each zone, then books the path.
   */
  slowZones(): SlowZone[] {
    const out: SlowZone[] = [];
    for (const o of this.bookings) {
      if (o.dir !== 0) continue;
      const x = at(o.points, 0).x;
      const st = this.stretches.find((s) => x >= s.x0 && x <= s.x1);
      if (!st || classify(st.width) !== "squeeze") continue;
      out.push({
        x0: x - 2 * HALF_DEPTH,
        x1: x + 2 * HALF_DEPTH,
        t0: startOf(o),
        t1: endOf(o),
        factor: speedFactor(st.width),
      });
    }
    return out;
  }

  /** Every booked rider whose use of the aisle clashes with `b` (one conflict each). */
  conflicts(b: Booking): Conflict[] {
    const out: Conflict[] = [];
    for (const o of this.bookings) {
      if (o.rider === b.rider) continue;
      const c = firstConflict(b, o, this.singles);
      if (c) out.push({ with: o, ...c });
    }
    return out;
  }

  /**
   * Every delay (positive or negative) at which `b`, shifted in time, first lines up with another booking:
   * two breakpoints together, a breakpoint at exactly the follow gap from the other rider,
   * or the two riders together at a single-file stretch's edge.
   * A conflict-free shift is always one of these or the ends of `b`'s clear range.
   */
  private shiftCandidates(b: Booking): number[] {
    const out: number[] = [];
    const reach = FOLLOW_GAP + 2 * HALF_DEPTH;
    const edges = this.singles.flatMap((s) => [
      s.x0 - HALF_DEPTH,
      s.x1 + HALF_DEPTH,
    ]);
    for (const o of this.bookings) {
      if (o.rider === b.rider) continue;
      for (const pb of b.points) for (const po of o.points) out.push(po.t - pb.t);
      for (const po of o.points) {
        for (const sign of [-1, 1]) {
          for (const tb of timesAt(b, po.x + sign * reach)) out.push(po.t - tb);
        }
      }
      for (const pb of b.points) {
        for (const sign of [-1, 1]) {
          for (const to of timesAt(o, pb.x + sign * reach)) out.push(to - pb.t);
        }
      }
      for (const x of edges) {
        for (const tb of timesAt(b, x)) {
          for (const to of timesAt(o, x)) out.push(to - tb);
        }
      }
    }
    return out;
  }

  /**
   * The smallest delay >= 0 after which `b`, shifted later in time, has no conflict.
   * Exact: the answer is always a delay from `shiftCandidates`, or the end of the last booking.
   * Those are tried in order and the first conflict-free one is returned.
   */
  earliestFree(b: Booking): number {
    if (this.conflicts(b).length === 0) return 0;
    const bStart = startOf(b);
    const cands = new Set<number>(
      this.shiftCandidates(b).filter((d) => d > EPS),
    );
    for (const o of this.bookings) {
      if (o.rider !== b.rider && endOf(o) - bStart > EPS)
        cands.add(endOf(o) - bStart);
    }
    for (const d of [...cands].sort((m, n) => m - n)) {
      if (this.conflicts(shifted(b, d)).length === 0) return d;
    }
    return Math.max(0, ...this.bookings.map((o) => endOf(o))) - bStart;
  }

  /**
   * The smallest advance >= 0 such that `b`, shifted that much earlier in time, has no conflict:
   * `earliestFree` mirrored in time.
   * The answer is always an advance from `shiftCandidates`, or the one that ends `b` where the first booking starts.
   */
  latestStart(b: Booking): number {
    if (this.conflicts(b).length === 0) return 0;
    const bEnd = endOf(b);
    const cands = new Set<number>(
      this.shiftCandidates(b)
        .filter((d) => d < -EPS)
        .map((d) => -d),
    );
    for (const o of this.bookings) {
      if (o.rider !== b.rider && bEnd - startOf(o) > EPS)
        cands.add(bEnd - startOf(o));
    }
    for (const d of [...cands].sort((m, n) => m - n)) {
      if (this.conflicts(shifted(b, -d)).length === 0) return d;
    }
    return Math.max(0, bEnd - Math.min(...this.bookings.map((o) => startOf(o))));
  }
}

/** How far a seated rider's knees reach along the bus from a seat's centre: forward-facing, and side-facing. */
const KNEE_ALONG = { forward: 0.45, side: 0.4 };
/** How far toward the aisle a side-facing seat's knees reach across the bus from the seat's centre. */
const KNEE_ACROSS_SIDE = 0.6;

/**
 * The aisle of `bus` from its front door to its rear bench, front to rear, neighbours of equal width merged.
 * Between seats the free width is the gap between the riders (and knees) on either side;
 * in a door well and on open floor it is the full floor width.
 * The aisle ends at the front of the rear bench, the last seats along the bus.
 */
export function stretchesOf(bus: Bus): Stretch[] {
  const mid = bus.width / 2;
  const half = SEATED.width / 2;
  const first = bus.doors[0];
  const start = first === undefined ? 0 : first.x - first.w / 2;
  const blocks = bus.seats.map((s) => {
    const along = s.side ? KNEE_ALONG.side : KNEE_ALONG.forward;
    const across = s.side ? KNEE_ACROSS_SIDE : half;
    const street = s.y < mid;
    return {
      x0: s.x - along,
      x1: s.x + along,
      street,
      edge: street ? s.y + across : s.y - across,
    };
  });
  const end = Math.max(0, ...bus.seats.map((s) => s.x)) - KNEE_ALONG.forward;
  const cuts = new Set<number>([start, end]);
  for (const b of blocks) {
    cuts.add(b.x0);
    cuts.add(b.x1);
  }
  for (const d of bus.doors) {
    cuts.add(d.x - d.w / 2);
    cuts.add(d.x + d.w / 2);
  }
  const xs = [...cuts]
    .filter((x) => x >= start && x <= end)
    .sort((a, b) => a - b);
  const out: Stretch[] = [];
  for (let k = 0; k + 1 < xs.length; k++) {
    const x0 = xs[k] as number;
    const x1 = xs[k + 1] as number;
    if (x1 - x0 < 1e-9) continue;
    const m = (x0 + x1) / 2;
    const inWell = bus.doors.some((d) => Math.abs(m - d.x) < d.w / 2);
    let lo = 0;
    let hi = bus.width;
    if (!inWell)
      for (const b of blocks) {
        if (m < b.x0 || m > b.x1) continue;
        if (b.street) lo = Math.max(lo, b.edge);
        else hi = Math.min(hi, b.edge);
      }
    const width = Math.round((hi - lo) * 1e6) / 1e6;
    const last = out[out.length - 1];
    if (last && Math.abs(last.width - width) < 1e-9) last.x1 = x1;
    else out.push({ x0, x1, width });
  }
  return out;
}
