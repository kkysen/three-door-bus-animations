// A 1D planner for riders getting off a bus: each rider's whole route, timed backward from their door time,
// with the aisle leg booked in an aisle `Table` so no rider follows another too close.
// It reads only positions along the bus and across it, never bodies, and is not wired into `simulate` yet.

import {
  classify,
  endOf,
  type Booking,
  stand,
  stretchesOf,
  speedFactor,
  SQUEEZE_MIN_SPEED,
  Table,
  xAt,
  type Stretch,
} from "./aisle.ts";
import {
  BEHIND,
  DT,
  LEAD,
  RIDER_REACH,
  STRIDE,
  TURN,
  WALK,
  type Point,
  type RiderSetup,
  type Setup,
  type Track,
} from "./sim.ts";

/** A stayer this close to the aisle line, m, stands on it. */
const ON_LINE = 0.01;
/** A stayer within this far of the aisle line, m, but off it, stands in a spot beside the aisle. */
const BESIDE = 0.4;
/** Spacing of the grid the speed profile is integrated on, m. */
const GRID = 0.01;
/** How far past the door a rider steps before walking away along the curb, m. */
const STEP_OUT = 0.5;
/** How far, m, each rider waiting behind another in a lane stands from the one in front. */
const WAIT_SPACING = 0.3;

/** A rider's place in a door's well and when they hold it: from `from` (arriving earlier than the booking) to `to` (leaving), s. */
export interface WaitSpot {
  lane: number;
  slot: number;
  y: number;
  from: number;
  to: number;
}

/** How far past the aisle line, m, the nearest a rider waiting in a door's well stands. */
const WELL_FROM_AISLE = 0.3;
/** How fast a rider who has walked off fades out, per second. */
const FADE = 0.8;

/** A rider's route from home to the end of the curb walk-away, timed from rest to rest. */
interface Route {
  pts: Point[];
  /** Distance along the route at each point. */
  cum: number[];
  /** Distance along the route of the door, and of the aisle leg's start and end. */
  door: number;
  aisleFrom: number;
  aisleTo: number;
  /** Time from the start at each grid distance, and the grid itself. */
  s: Float64Array;
  tau: Float64Array;
}

function pointAt(r: Route, d: number): { p: Point; seg: number } {
  const n = r.pts.length;
  let seg = 0;
  while (seg < n - 2 && d > (r.cum[seg + 1] as number)) seg++;
  const a = r.pts[seg] as Point;
  const b = r.pts[seg + 1] as Point;
  const len = (r.cum[seg + 1] as number) - (r.cum[seg] as number);
  const u = len === 0 ? 0 : Math.min(1, Math.max(0, (d - (r.cum[seg] as number)) / len));
  return { p: { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u }, seg };
}

/** The distance reached `tau` s after the start: linear between the grid's points. */
function distanceAt(r: Route, tau: number): number {
  const last = r.tau.length - 1;
  if (tau <= 0) return 0;
  if (tau >= (r.tau[last] as number)) return r.s[last] as number;
  let lo = 0;
  let hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((r.tau[mid] as number) <= tau) lo = mid;
    else hi = mid;
  }
  const t0 = r.tau[lo] as number;
  const t1 = r.tau[hi] as number;
  const s0 = r.s[lo] as number;
  const s1 = r.s[hi] as number;
  return t1 === t0 ? s0 : s0 + ((s1 - s0) * (tau - t0)) / (t1 - t0);
}

/** The time from the start to reaching distance `d`. */
function timeTo(r: Route, d: number): number {
  const last = r.s.length - 1;
  let lo = 0;
  let hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((r.s[mid] as number) <= d) lo = mid;
    else hi = mid;
  }
  const s0 = r.s[lo] as number;
  const s1 = r.s[hi] as number;
  const t0 = r.tau[lo] as number;
  const t1 = r.tau[hi] as number;
  return s1 === s0 ? t0 : t0 + ((t1 - t0) * (d - s0)) / (s1 - s0);
}

/** The tracks of `setup`'s riders, from `-LEAD` to `end`, the aisle bookings they were planned against, and how long each rider who waits in a door's well waits, s. */
export function planned(
  setup: Setup,
  end: number,
): { tracks: Track[]; table: Table; waits: number[]; spots: WaitSpot[] } {
  const bus = setup.bus;
  const W = bus.width;
  const L = bus.length;
  const aisle = W / 2;
  const t0 = -LEAD;
  const frames = Math.round(-t0 / DT) + Math.ceil(end / DT) + 1;
  const stretches = stretchesOf(bus);
  const table = new Table(stretches);

  // Stayers on the aisle line stand in the way; stayers beside it narrow the stretch they stand in.
  const narrowed = new Set<Stretch>();
  setup.riders.forEach((p, i) => {
    if (p.kind !== "stay") return;
    const dy = Math.abs(p.home.y - aisle);
    if (dy <= ON_LINE) table.book(stand(`stay${i}`, t0, end, p.home.x));
    else if (dy <= BESIDE) {
      const st = stretches.find((s) => p.home.x >= s.x0 && p.home.x <= s.x1);
      if (st) narrowed.add(st);
    }
  });
  const zones = table.slowZones();

  const stretchAt = (x: number): Stretch | undefined =>
    stretches.find((s) => x >= s.x0 && x <= s.x1);
  /** Whether a rider at `x` on the aisle line is in a squeeze stretch, or one narrowed by a stayer beside it. */
  const squeezed = (x: number): boolean => {
    const st = stretchAt(x);
    if (!st) return false;
    const kind = classify(st.width);
    if (kind === "single")
      throw new Error(`single-file stretch at ${st.x0}..${st.x1}`);
    return kind === "squeeze" || narrowed.has(st);
  };
  /** The share of `WALK` a rider on the aisle line at `x` can keep up. */
  const factorAt = (x: number): number => {
    let f = 1;
    const st = stretchAt(x);
    if (st && squeezed(x))
      f =
        classify(st.width) === "squeeze"
          ? speedFactor(st.width)
          : SQUEEZE_MIN_SPEED;
    for (const z of zones) if (x >= z.x0 && x <= z.x1) f = Math.min(f, z.factor);
    return f;
  };

  /**
   * `plain`: home to the end of the curb walk-away.
   * `toWait`: home to the waiting point in the door's well, off the aisle.
   * `fromWait`: from the waiting point to the end of the curb walk-away.
   */
  const routeOf = (
    p: RiderSetup,
    mode: "plain" | "toWait" | "fromWait",
    slot = 0,
  ): Route => {
    const lane = setup.lanes[p.lane];
    if (lane === undefined) throw new Error(`no lane ${p.lane}`);
    const lx = lane.laneX;
    const out = 1.4 + p.away;
    const room = p.side > 0 ? L + BEHIND - RIDER_REACH - lx : out;
    const reach = Math.min(1, room / out);
    const wait: Point = {
      x: lx,
      y: (aisle + WELL_FROM_AISLE + W) / 2 - WAIT_SPACING * slot,
    };
    if (wait.y < aisle + WELL_FROM_AISLE - 1e-9)
      throw new Error(`lane ${p.lane} has no place ${slot} in the well`);
    const pts: Point[] = [mode === "fromWait" ? wait : p.home];
    const mark = { aisleFrom: -1, aisleTo: -1, door: -1 };
    const go = (q: Point, name?: keyof typeof mark): void => {
      const a = pts[pts.length - 1] as Point;
      if (Math.hypot(q.x - a.x, q.y - a.y) > 1e-9) pts.push(q);
      if (name) mark[name] = pts.length - 1;
    };
    if (mode !== "fromWait") {
      go({ x: p.home.x, y: aisle }, "aisleFrom");
      go({ x: lx, y: aisle }, "aisleTo");
    }
    if (mode === "toWait") {
      go(wait);
      mark.door = pts.length - 1;
    } else {
      go({ x: lx, y: W }, "door");
      go({ x: lx, y: W + STEP_OUT });
      go({ x: lx + p.side * out * reach, y: W + STEP_OUT });
    }
    const cum = [0];
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1] as Point;
      const b = pts[i] as Point;
      cum.push((cum[i - 1] as number) + Math.hypot(b.x - a.x, b.y - a.y));
    }
    const total = cum[cum.length - 1] as number;
    // Speed along the route: `WALK`, scaled in a squeeze, and ramped at `STRIDE` from and to rest.
    const n = Math.max(2, Math.ceil(total / GRID));
    const ds = total / n;
    const s = new Float64Array(n + 1);
    const cap2 = new Float64Array(n + 1);
    const at = (i: number): number => (i < 0 ? -1 : (cum[i] as number));
    const base: Route = {
      pts,
      cum,
      door: at(mark.door),
      aisleFrom: at(mark.aisleFrom),
      aisleTo: at(mark.aisleTo),
      s,
      tau: new Float64Array(n + 1),
    };
    for (let i = 0; i <= n; i++) {
      const si = i * ds;
      s[i] = si;
      const onAisle =
        base.aisleFrom >= 0 && si >= base.aisleFrom && si <= base.aisleTo;
      const f = onAisle ? factorAt(pointAt(base, si).p.x) : 1;
      cap2[i] = (WALK * f) ** 2;
    }
    const v2 = new Float64Array(n + 1);
    v2[0] = 0;
    for (let i = 1; i <= n; i++)
      v2[i] = Math.min(cap2[i] as number, (v2[i - 1] as number) + 2 * STRIDE * ds);
    v2[n] = 0;
    for (let i = n - 1; i >= 0; i--)
      v2[i] = Math.min(v2[i] as number, (v2[i + 1] as number) + 2 * STRIDE * ds);
    for (let i = 0; i < n; i++) {
      const va = Math.sqrt(v2[i] as number);
      const vb = Math.sqrt(v2[i + 1] as number);
      base.tau[i + 1] = (base.tau[i] as number) + (2 * ds) / (va + vb);
    }
    return base;
  };

  /** `r`'s aisle leg as a booking, for a rider who starts `start` s into the stop. */
  const bookingOf = (name: string, r: Route, start: number): Booking => {
    const t1 = timeTo(r, r.aisleFrom);
    const t2 = timeTo(r, r.aisleTo);
    const points = [{ t: start + t1, x: pointAt(r, r.aisleFrom).p.x }];
    for (let t = t1 + DT; t < t2; t += DT)
      points.push({ t: start + t, x: pointAt(r, distanceAt(r, t)).p.x });
    points.push({ t: start + t2, x: pointAt(r, r.aisleTo).p.x });
    const dx = (points[points.length - 1]?.x ?? 0) - (points[0]?.x ?? 0);
    return { rider: name, points, dir: dx > 0 ? 1 : dx < 0 ? -1 : 0 };
  };

  const tracks: Track[] = setup.riders.map((p) => ({
    kind: p.kind,
    start: p.start,
    x: new Float32Array(frames).fill(p.home.x),
    y: new Float32Array(frames).fill(p.home.y),
    heading: new Float32Array(frames).fill(p.heading),
    opacity: new Float32Array(frames).fill(1),
  }));
  const waits: number[] = [];
  const spots: WaitSpot[] = [];

  const order = setup.riders
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => p.kind === "off")
    .sort((a, b) => a.p.end - b.p.end || a.i - b.i);
  for (const { p, i } of order) {
    const name = `off${i}`;
    // Timed backward from the door time.
    const plain = routeOf(p, "plain");
    const start = p.end - timeTo(plain, plain.door);
    const b = bookingOf(name, plain, start);
    const pieces: { r: Route; start: number }[] = [];
    if (table.conflicts(b).length === 0) {
      table.book(b);
      pieces.push({ r: plain, start });
    } else {
      // An earlier booking is in the way: walk in earlier, step off the aisle into the door's well,
      // wait there at rest, and go through the door at the door time.
      // Riders in one lane wait in a column: the next place back from the door
      // is the first one no earlier waiter there holds at an overlapping time.
      let slot = 0;
      let to: Route;
      let from: Route;
      let leave: number;
      let s: number;
      let bk: Booking;
      for (;; slot++) {
        to = routeOf(p, "toWait", slot);
        from = routeOf(p, "fromWait", slot);
        leave = p.end - timeTo(from, from.door);
        s = Math.min(start, leave - (to.tau[to.tau.length - 1] as number));
        for (let n = 0; ; n++) {
          bk = bookingOf(name, to, s);
          const advance = table.latestStart(bk);
          if (advance <= 1e-9) break;
          if (n > 50) throw new Error(`rider ${i} finds no clear start`);
          s -= advance;
        }
        const [mine, till] = [s, leave];
        if (
          !spots.some(
            (o) => o.lane === p.lane && o.slot === slot && o.from < till && mine < o.to,
          )
        )
          break;
      }
      table.book(bk);
      pieces.push({ r: to, start: s }, { r: from, start: leave });
      waits.push(leave - (s + (to.tau[to.tau.length - 1] as number)));
      const spot = to.pts[to.pts.length - 1] as Point;
      spots.push({ lane: p.lane, slot, y: spot.y, from: s, to: leave });
    }

    const tr = tracks[i] as Track;
    const first = pieces[0] as { r: Route; start: number };
    const last = pieces[pieces.length - 1] as { r: Route; start: number };
    const lastTotal = last.r.tau[last.r.tau.length - 1] as number;
    // Facing: along the route, or sideways to the aisle in a squeeze, turning at `TURN`.
    const faceAt = (r: Route, tau: number): number => {
      const d = distanceAt(r, tau);
      const { p: q, seg } = pointAt(r, d);
      if (r.aisleFrom >= 0 && d >= r.aisleFrom && d <= r.aisleTo && squeezed(q.x))
        return Math.PI / 2;
      const a = r.pts[seg] as Point;
      const c = r.pts[seg + 1] as Point;
      return Math.atan2(c.y - a.y, c.x - a.x);
    };
    let heading =
      first.start < t0 ? faceAt(first.r, t0 - first.start) : p.heading;
    for (let k = 0; k < frames; k++) {
      const t = t0 + k * DT;
      let piece: { r: Route; start: number } | undefined;
      for (const c of pieces) if (t >= c.start) piece = c;
      if (piece) {
        const tau = t - piece.start;
        const q = pointAt(piece.r, distanceAt(piece.r, tau)).p;
        let turn = faceAt(piece.r, tau) - heading;
        while (turn > Math.PI) turn -= 2 * Math.PI;
        while (turn < -Math.PI) turn += 2 * Math.PI;
        heading += Math.max(-TURN * DT, Math.min(TURN * DT, turn));
        tr.x[k] = q.x;
        tr.y[k] = q.y;
      } else {
        tr.x[k] = p.home.x;
        tr.y[k] = p.home.y;
      }
      tr.heading[k] = heading;
      tr.opacity[k] = Math.max(
        0,
        Math.min(1, 1 - FADE * (t - last.start - lastTotal)),
      );
    }
  }
  return { tracks, table, waits, spots };
}

export function plan(setup: Setup, end: number): Track[] {
  return planned(setup, end).tracks;
}

export { endOf, xAt };
