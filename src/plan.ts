// A 1D planner for riders getting off a bus, by the greedy clamp of `docs/aisle-model.md`, section 5.
// Riders are planned one at a time, latest door time first, with time running backward:
// each walks the aisle as fast as its speed allows, but never closer than `GAP` behind a rider planned before it
// going the same way, and every wait is known from that order, never found by searching.
// It reads only positions along the bus and across it, never bodies, and is not wired into `simulate` yet.

import {
  BODY_WIDTH,
  classify,
  FOLLOW_GAP,
  HALF_DEPTH,
  speedFactor,
  SQUEEZE_MIN_SPEED,
  stretchesOf,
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

/** Centre to centre, m, that two riders going the same way along the aisle keep: shoulders plus the follow gap. */
export const GAP = BODY_WIDTH + FOLLOW_GAP;
/** A rider this close to the aisle line, m, is on it. */
const ON_LINE = 0.01;
/** A stayer within this far of the aisle line, m, but off it, stands in a spot beside the aisle. */
const BESIDE = 0.4;
/** Spacing of the grid the speed profiles are integrated on, m. */
const GRID = 0.01;
/** How far past the door a rider steps before walking away along the curb, m. */
const STEP_OUT = 0.5;
/** How far each side's waiting column stands from the door's centre, m: where a double door's channels are. */
const COLUMN_OFFSET = 0.3;
/** How far, m, each rider waiting in a door's well stands behind the one in front. */
const WAIT_SPACING = 0.3;
/** How far inside the door, m, the front of a door's waiting column stands. */
const DOOR_CLEAR = 0.25;
/** How fast a rider who has walked off fades out, per second. */
const FADE = 0.8;
/** Positions this close, m, count as equal. */
const EPS = 1e-9;

/** +1 and -1 are the two ways along the aisle; 0 is a leg of zero length, which counts as both. */
export type Direction = 1 | -1 | 0;

/**
 * A rider getting off's aisle leg, forward in time, on the frame grid (frame `k` is at `-LEAD + k * DT`, and may be negative):
 * up from their row onto the aisle line at frame `up`, walking, and at their lane point at frame `arrive`.
 */
export interface AisleLeg {
  rider: number;
  lane: number;
  /** Forward, from the row toward the lane point. */
  dir: Direction;
  row: number;
  laneX: number;
  up: number;
  arrive: number;
  /** Position along the bus on each frame from `up` to `arrive`. */
  x: Float64Array;
}

/**
 * Where `leg`'s rider blocks a rider getting on at frame `k` (section 5.4):
 * their row before they get up, their position while walking, and no limit (`null`) once in the well.
 */
export function forwardBlocking(leg: AisleLeg, k: number): number | null {
  if (k < leg.up) return leg.row;
  if (k > leg.arrive) return null;
  return leg.x[k - leg.up] as number;
}

/** A speed profile along a path of length `total`, from rest to rest: time from the start at each grid point. */
interface Profile {
  total: number;
  ds: number;
  s: Float64Array;
  tau: Float64Array;
}

/** The fastest walk of `total` m from rest to rest, at most `cap(s)` m/s at `s`, speeding up and slowing at `STRIDE`. */
function profileOf(total: number, cap: (s: number) => number): Profile {
  const n = Math.max(2, Math.ceil(total / GRID));
  const ds = total / n;
  const s = new Float64Array(n + 1);
  const v2 = new Float64Array(n + 1);
  for (let i = 0; i <= n; i++) {
    s[i] = i * ds;
    v2[i] = cap(i * ds) ** 2;
  }
  v2[0] = 0;
  for (let i = 1; i <= n; i++)
    v2[i] = Math.min(v2[i] as number, (v2[i - 1] as number) + 2 * STRIDE * ds);
  v2[n] = 0;
  for (let i = n - 1; i >= 0; i--)
    v2[i] = Math.min(v2[i] as number, (v2[i + 1] as number) + 2 * STRIDE * ds);
  const tau = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    const v = Math.sqrt(v2[i] as number) + Math.sqrt(v2[i + 1] as number);
    tau[i + 1] = (tau[i] as number) + (v > 0 ? (2 * ds) / v : 0);
  }
  return { total, ds, s, tau };
}

/** The time from the start to reaching `d`. */
function timeTo(r: Profile, d: number): number {
  if (r.total <= 0) return 0;
  const u = Math.min(r.s.length - 1, Math.max(0, d / r.ds));
  const i = Math.min(r.s.length - 2, Math.floor(u));
  const f = u - i;
  return (r.tau[i] as number) * (1 - f) + (r.tau[i + 1] as number) * f;
}

/** The distance reached `t` s after the start. */
function distanceAt(r: Profile, t: number): number {
  const last = r.tau.length - 1;
  if (t <= 0 || r.total <= 0) return 0;
  if (t >= (r.tau[last] as number)) return r.total;
  let lo = 0;
  let hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((r.tau[mid] as number) <= t) lo = mid;
    else hi = mid;
  }
  const t0 = r.tau[lo] as number;
  const t1 = r.tau[hi] as number;
  const s0 = r.s[lo] as number;
  const s1 = r.s[hi] as number;
  return t1 === t0 ? s0 : s0 + ((s1 - s0) * (t - t0)) / (t1 - t0);
}

/** The time of the end of a profile, s. */
const durationOf = (r: Profile): number => r.tau[r.tau.length - 1] as number;

/** A polyline route walked at full speed from rest to rest. */
interface Route {
  pts: Point[];
  cum: number[];
  prof: Profile;
}

function routeOf(points: Point[]): Route {
  const pts: Point[] = [];
  for (const q of points) {
    const a = pts[pts.length - 1];
    if (a === undefined || Math.hypot(q.x - a.x, q.y - a.y) > EPS) pts.push(q);
  }
  const cum = [0];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1] as Point;
    const b = pts[i] as Point;
    cum.push((cum[i - 1] as number) + Math.hypot(b.x - a.x, b.y - a.y));
  }
  const total = cum[cum.length - 1] as number;
  return { pts, cum, prof: profileOf(total, () => WALK) };
}

function pointAt(r: Route, d: number): Point {
  const n = r.pts.length;
  if (n === 1) return r.pts[0] as Point;
  let seg = 0;
  while (seg < n - 2 && d > (r.cum[seg + 1] as number)) seg++;
  const a = r.pts[seg] as Point;
  const b = r.pts[seg + 1] as Point;
  const len = (r.cum[seg + 1] as number) - (r.cum[seg] as number);
  const u =
    len === 0
      ? 0
      : Math.min(1, Math.max(0, (d - (r.cum[seg] as number)) / len));
  return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
}

/** A rider getting off once planned: the frames and times of each piece of their way out. */
interface Plan {
  i: number;
  p: RiderSetup;
  leg: AisleLeg;
  /** Backward, from the lane point toward the row: the opposite of `leg.dir`. */
  back: Direction;
  lo: number;
  hi: number;
  /** When they start getting up, s. */
  getUp: number;
  side: Route;
  out: Route;
  /** When they leave the front of the waiting column for the door, s, and its frame (the first on `out`). */
  leave: number;
  leaveFrame: number;
  /** Whether they wait in the empty half of a two-wide front (5.7), and from which frame it is empty for good. */
  inB: boolean;
  empty: number;
}

interface Exit {
  out: Route;
  leave: number;
  leaveFrame: number;
  inB: boolean;
  empty: number;
}

/** The tracks of `setup`'s riders from `-LEAD` to `end`, how long each waits in a door's well, s (0 if not getting off), and the aisle legs of riders getting off. */
export function planned(
  setup: Setup,
  end: number,
): { tracks: Track[]; waits: number[]; legs: AisleLeg[] } {
  const bus = setup.bus;
  const W = bus.width;
  const L = bus.length;
  const aisle = W / 2;
  const t0 = -LEAD;
  const frames = Math.round(-t0 / DT) + Math.ceil(end / DT) + 1;
  const timeOf = (k: number): number => t0 + k * DT;
  const stretches = stretchesOf(bus);
  // Fact 1 of 5.1: opposite directions always pass, as no stretch is single-file.
  for (const st of stretches)
    if (classify(st.width) === "single")
      throw new Error(
        `single-file stretch at ${st.x0}..${st.x1} m, ${st.width} m wide`,
      );
  const stretchAt = (x: number): Stretch | undefined =>
    stretches.find((s) => x >= s.x0 && x <= s.x1);

  // Fact 2: speed depends only on position. A stayer on the aisle line in a squeeze stretch slows passers there;
  // a stayer beside the aisle narrows its whole stretch to a squeeze.
  const narrowed = new Set<Stretch>();
  const zones: { x0: number; x1: number; factor: number }[] = [];
  for (const p of setup.riders) {
    if (p.kind !== "stay") continue;
    const dy = Math.abs(p.home.y - aisle);
    const st = stretchAt(p.home.x);
    if (st === undefined) continue;
    if (dy <= ON_LINE) {
      if (classify(st.width) === "squeeze")
        zones.push({
          x0: p.home.x - 2 * HALF_DEPTH,
          x1: p.home.x + 2 * HALF_DEPTH,
          factor: speedFactor(st.width),
        });
    } else if (dy <= BESIDE) narrowed.add(st);
  }
  /** Whether a rider on the aisle line at `x` is squeezing past: in a squeeze stretch, or one a stayer narrows. */
  const squeezed = (x: number): boolean => {
    const st = stretchAt(x);
    return (
      st !== undefined && (classify(st.width) === "squeeze" || narrowed.has(st))
    );
  };
  /** The share of `WALK` a rider on the aisle line at `x` can keep up. */
  const factorAt = (x: number): number => {
    const st = stretchAt(x);
    let f = 1;
    if (st !== undefined && classify(st.width) === "squeeze")
      f = speedFactor(st.width);
    else if (st !== undefined && narrowed.has(st)) f = SQUEEZE_MIN_SPEED;
    for (const z of zones)
      if (x >= z.x0 && x <= z.x1) f = Math.min(f, z.factor);
    return f;
  };

  /**
   * Where each door's waiting columns run, one per side of the door (5.7): column `2 * door + line`, line 0 the front half of the well.
   * Each runs from its front by the door, down the door's line to the aisle, then along the aisle line on its own side,
   * within the door's full-width stretch.
   */
  const doors = [...new Set(setup.lanes.map((l) => l.door))];
  const columns = doors.flatMap((door) =>
    [-1, 1].map((toward) => {
      const front: Point = {
        x: door.x + toward * COLUMN_OFFSET,
        y: W - DOOR_CLEAR,
      };
      const st = stretchAt(front.x);
      const stop = st === undefined ? front.x : toward > 0 ? st.x1 : st.x0;
      return {
        front,
        toward,
        /** Distance along the column from its front to the lane point on the aisle line, and to the column's far end. */
        lanePoint: front.y - aisle,
        far: front.y - aisle + Math.max(0, toward * (stop - front.x)),
      };
    }),
  );
  /** The column of a rider getting off: their door's, on the front side if their row is at or in front of the door's centre. */
  const columnOf = (p: RiderSetup): number => {
    const door = setup.lanes[p.lane]?.door;
    if (door === undefined) throw new Error(`no lane ${p.lane}`);
    return 2 * doors.indexOf(door) + (p.home.x <= door.x + EPS ? 0 : 1);
  };
  /** The point `f` along a column, shifted `aside` toward the other side of the door in the well. */
  const columnPoint = (column: number, f: number, aside = 0): Point => {
    const c = columns[column];
    if (c === undefined) throw new Error(`no column ${column}`);
    if (f <= c.lanePoint)
      return { x: c.front.x - c.toward * aside, y: c.front.y - f };
    return { x: c.front.x + c.toward * (f - c.lanePoint), y: aisle };
  };
  /** Frames a rider in the well takes to close up one place in the column. */
  const closeUp = Math.ceil(WAIT_SPACING / (WALK * DT) - EPS);

  /** `w` is in the way of `v`: in its row, between it and the aisle, both off the aisle line (section 5.5). */
  const inWay = (w: Point, v: Point): boolean =>
    Math.abs(w.y - aisle) > ON_LINE &&
    Math.abs(v.y - aisle) > ON_LINE &&
    Math.abs(w.x - v.x) < 0.05 &&
    (w.y - aisle) * (v.y - aisle) >= 0 &&
    Math.abs(w.y - aisle) < Math.abs(v.y - aisle);

  const roundT = (t: number): number => t0 + Math.round((t - t0) / DT) * DT;
  const offs = setup.riders
    .map((p, i) => ({ p, i, door: roundT(p.end) }))
    .filter(({ p }) => p.kind === "off");
  // The row-order precondition (setup rule 2 of 5.6): the rider in the way has a door time no later than the other's.
  for (const a of offs)
    for (const b of offs)
      if (a !== b && inWay(a.p.home, b.p.home) && a.door > b.door + EPS)
        throw new Error(
          `rider ${a.i} is in the way of rider ${b.i} but goes through the door at ${a.door.toFixed(2)} s, after ${b.door.toFixed(2)} s`,
        );
  // The order of 5.3. Required: in each line the later door time first, then the deeper in the row, then the farther from the lane;
  // and a rider in the way of another's place after them. Both go down (door time, depth, distance), so some rider is always ready.
  // Preferred: the larger projected time within a walking direction, front-walkers first when both are ready.
  const depth = (p: RiderSetup): number => Math.abs(p.home.y - aisle);
  const fromLane = (o: { p: RiderSetup }): number =>
    Math.abs(o.p.home.x - (setup.lanes[o.p.lane]?.laneX ?? o.p.home.x));
  const before = (
    a: { p: RiderSetup; door: number; i: number },
    b: { p: RiderSetup; door: number; i: number },
  ): boolean =>
    a.door - b.door > EPS ||
    (Math.abs(a.door - b.door) <= EPS &&
      (depth(a.p) - depth(b.p) > EPS ||
        (Math.abs(depth(a.p) - depth(b.p)) <= EPS &&
          (fromLane(a) - fromLane(b) > EPS ||
            (Math.abs(fromLane(a) - fromLane(b)) <= EPS && a.i < b.i)))));
  const aisleEnds = [
    Math.min(...stretches.map((st) => st.x0)),
    Math.max(...stretches.map((st) => st.x1)),
  ];
  /** Whether a rider walks toward the front (-1) or the rear (1): by their leg, or by their line if their row is at their lane. */
  const walks = (p: RiderSetup): 1 | -1 => {
    const dx = (setup.lanes[p.lane]?.laneX ?? p.home.x) - p.home.x;
    if (Math.abs(dx) > EPS) return dx > 0 ? 1 : -1;
    return columnOf(p) % 2 === 0 ? 1 : -1;
  };
  /** When they would reach the end of the aisle they walk toward, walking on freely from their lane. */
  const projected = (o: { p: RiderSetup; door: number }): number => {
    const laneX = setup.lanes[o.p.lane]?.laneX ?? o.p.home.x;
    const dir = walks(o.p);
    const len = Math.max(
      0,
      dir * ((aisleEnds[dir > 0 ? 1 : 0] as number) - laneX),
    );
    const prof = profileOf(len, (u) => WALK * factorAt(laneX + dir * u));
    return o.door + durationOf(prof);
  };
  const proj = new Map(offs.map((o) => [o, projected(o)]));
  const todo = new Set(offs);
  const order: typeof offs = [];
  while (todo.size > 0) {
    const ready = [...todo].filter(
      (o) =>
        ![...todo].some(
          (q) =>
            q !== o &&
            before(q, o) &&
            (columnOf(q.p) === columnOf(o.p) || inWay(o.p.home, q.p.home)),
        ),
    );
    const front = ready.filter((o) => walks(o.p) < 0);
    const pool = front.length > 0 ? front : ready;
    let pick = pool[0];
    for (const o of pool)
      if (
        pick === undefined ||
        (proj.get(o) as number) - (proj.get(pick) as number) > EPS ||
        (Math.abs((proj.get(o) as number) - (proj.get(pick) as number)) <=
          EPS &&
          before(o, pick))
      )
        pick = o;
    if (pick === undefined) throw new Error("no rider ready to plan");
    todo.delete(pick);
    order.push(pick);
  }

  const plans: Plan[] = [];
  /** Where planned rider `o` blocks, backward, at frame `k`: their lane point while in the well, their position while walking, and no limit (`null`) once at their row. */
  const backBlock = (o: Plan, k: number): number | null => {
    if (k > o.leg.arrive) return o.leg.laneX;
    if (k < o.leg.up) return null;
    return o.leg.x[k - o.leg.up] as number;
  };

  /** A rider's way from `start` through the door and along the curb, timed to be at the door at the door time. */
  const exitFrom = (p: RiderSetup, door: number, start: Point) => {
    const laneX = setup.lanes[p.lane]?.laneX ?? p.home.x;
    const awayLen = 1.4 + p.away;
    const room = p.side > 0 ? L + BEHIND - RIDER_REACH - laneX : awayLen;
    const reach = Math.min(1, room / awayLen);
    const out = routeOf([
      start,
      { x: laneX, y: W },
      { x: laneX, y: W + STEP_OUT },
      { x: laneX + p.side * awayLen * reach, y: W + STEP_OUT },
    ]);
    const leave =
      door - timeTo(out.prof, Math.hypot(start.x - laneX, W - start.y));
    return { out, leave, leaveFrame: Math.ceil((leave - t0) / DT - EPS) };
  };
  /** Whether a rider's lane is the other side's channel of their column's door (helping, 5.6). */
  const helped = (p: RiderSetup): boolean => {
    const lane = setup.lanes[p.lane];
    const col = columns[columnOf(p)];
    return (
      lane !== undefined &&
      col !== undefined &&
      (lane.laneX - lane.door.x) * col.toward < -EPS
    );
  };
  /** Frames to sidestep from one place of a two-wide front to the other. */
  const shiftFrames = Math.ceil((2 * COLUMN_OFFSET) / (WALK * DT) - EPS);
  // Their own channel's way, from their column's front, for every rider; a helped rider's is replaced below.
  const exits = new Map<RiderSetup, Exit>();
  for (const { p, door } of offs) {
    const col = columns[columnOf(p)] as (typeof columns)[number];
    exits.set(p, {
      ...exitFrom(p, door, col.front),
      inB: false,
      empty: -Infinity,
    });
  }
  // From the moment the other side's line is empty for good (its last rider has left), a column's front is two wide (5.7):
  // a helped rider whose way from the empty place (the other side's front) starts a sidestep after that stands there.
  const lastLeave = new Map<number, number>();
  for (const { p } of offs) {
    const c = columnOf(p);
    lastLeave.set(
      c,
      Math.max(
        lastLeave.get(c) ?? -Infinity,
        (exits.get(p) as Exit).leaveFrame,
      ),
    );
  }
  for (const { p, door } of offs) {
    if (!helped(p)) continue;
    const c = columnOf(p);
    const empty = lastLeave.get(c ^ 1) ?? -Infinity;
    const col = columns[c as number] as (typeof columns)[number];
    const spot = {
      x: col.front.x - col.toward * 2 * COLUMN_OFFSET,
      y: col.front.y,
    };
    const e = exitFrom(p, door, spot);
    if (e.leaveFrame >= empty + shiftFrames)
      exits.set(p, { ...e, inB: true, empty });
  }

  for (const { p, i } of order) {
    const lane = setup.lanes[p.lane];
    const colId = columnOf(p);
    const col = columns[colId];
    if (lane === undefined || col === undefined)
      throw new Error(`no lane ${p.lane}`);
    const laneX = lane.laneX;
    const row = p.home.x;
    const dx = laneX - row;
    const dir: Direction = Math.abs(dx) <= EPS ? 0 : dx > 0 ? 1 : -1;
    const back = -dir as Direction;
    const S = Math.abs(dx);
    const lo = Math.min(row, laneX);
    const hi = Math.max(row, laneX);

    // From their place at the front of the column through the door and along the curb, timed to be at the door at the door time.
    const { out, leave, leaveFrame, inB } = exits.get(p) as Exit;

    // The latest frame they can reach their lane point: in time to walk up the column to its front before they leave,
    // no later than any later rider of their channel (arriving in order),
    // and early enough to be out of their row before anyone they are in the way of gets up (leaving a row in order).
    // The last holds without a search because a clamped walk is never shorter than the free walk (`free` frames):
    // each frame the walker gets at most as far as the free profile goes from where it is.
    const aisleProf = profileOf(S, (u) => WALK * factorAt(row + dir * (S - u)));
    // `u` is measured backward, from the lane point toward the row, where the row end is `S`.
    const G = (u: number): number =>
      Math.min(S, distanceAt(aisleProf, timeTo(aisleProf, u) + DT));
    let free = 0;
    for (let u = 0; u < S - EPS; u = G(u)) free++;
    let cap =
      leaveFrame -
      1 -
      Math.ceil(
        Math.hypot(col.lanePoint, inB ? 2 * COLUMN_OFFSET : 0) / (WALK * DT) -
          EPS,
      );
    for (const o of plans) {
      if (columnOf(o.p) === colId) cap = Math.min(cap, o.leg.arrive);
      if (inWay(p.home, o.p.home))
        cap = Math.min(cap, Math.floor((o.getUp - t0) / DT + EPS) + free);
    }

    // Leaders: planned riders going the same way, or with a leg of zero length, whose legs overlap within `GAP`.
    const leaders = plans.filter(
      (o) =>
        (dir === 0 || o.back === 0 || o.back === back) &&
        o.lo <= hi + GAP &&
        o.hi >= lo - GAP,
    );
    // Backward, a rider is behind each leader by `GAP` in the direction from its lane point toward its row,
    // so read forward it is ahead of them, as it goes through the door first.
    /** How far from the lane point toward the row, m, the rider may be at frame `k`; negative means wait in the well. */
    const boundAt = (k: number): number => {
      let b = Infinity;
      for (const o of leaders) {
        const x = backBlock(o, k);
        if (x === null) continue;
        if (dir !== 0) b = Math.min(b, back * (x - laneX) - GAP);
        else if (o.back !== 0) b = Math.min(b, o.back * (x - laneX) - GAP);
        // Two legs of zero length within `GAP` of each other: wait until the other is done.
        else b = -1;
      }
      return b;
    };

    let k = cap;
    while (boundAt(k) < 0) k--;
    const arrive = k;
    const xs: number[] = [laneX];
    let u = 0;
    let v = 0;
    while (u < S - EPS) {
      k--;
      const b = boundAt(k);
      let next = Math.min(
        G(u),
        u + (v + STRIDE * DT) * DT,
        u + DT * Math.sqrt(2 * STRIDE * Math.max(0, b - u)),
        b,
      );
      next = Math.max(u, next >= S - EPS ? S : next);
      v = (next - u) / DT;
      u = next;
      xs.push(laneX + back * u);
    }
    const up = k;
    xs.reverse();
    const side = routeOf([p.home, { x: row, y: aisle }]);
    const leg: AisleLeg = {
      rider: i,
      lane: p.lane,
      dir,
      row,
      laneX,
      up,
      arrive,
      x: Float64Array.from(xs),
    };
    plans.push({
      i,
      p,
      leg,
      back,
      lo,
      hi,
      getUp: timeOf(up) - durationOf(side.prof),
      side,
      out,
      leave,
      leaveFrame,
      inB,
      empty: (exits.get(p) as Exit).empty,
    });
  }

  // Each column's queues: a waiter's place is the number of riders in their queue who arrived before them
  // and have not yet left, which, as they arrive in door order, are those with earlier leaving times still there.
  // One queue per column (the front on its own side's channel), plus the empty half of the front once the other side is empty (5.7).
  const queueOf = (o: Plan): number => 2 * columnOf(o.p) + (o.inB ? 1 : 0);
  const byQueue = new Map<number, Plan[]>();
  for (const o of plans) {
    const list = byQueue.get(queueOf(o)) ?? [];
    list.push(o);
    byQueue.set(queueOf(o), list);
  }
  for (const list of byQueue.values()) {
    list.sort((a, b) => a.leaveFrame - b.leaveFrame);
    for (let n = 1; n < list.length; n++) {
      const a = list[n - 1] as Plan;
      const b = list[n] as Plan;
      if (b.leaveFrame - a.leaveFrame <= closeUp)
        throw new Error(
          `riders ${a.i} and ${b.i} leave column ${columnOf(a.p)} ${((b.leaveFrame - a.leaveFrame) * DT).toFixed(2)} s apart, too soon to close up`,
        );
    }
  }
  /** The riders of column `colId` who leave before frame `leaveFrame`, in the queue of a waiter at frame `k` (in the empty half if `inB` and `k >= empty`). */
  const waitingAhead = (o: Plan, k: number): number => {
    const inHalf = o.inB && k >= o.empty;
    let n = 0;
    for (const a of plans)
      if (
        columnOf(a.p) === columnOf(o.p) &&
        a.leaveFrame < o.leaveFrame &&
        a.leaveFrame > k &&
        (inHalf ? a.inB : !a.inB || k < a.empty)
      )
        n++;
    return n;
  };

  const tracks: Track[] = setup.riders.map((p) => ({
    kind: p.kind,
    start: p.start,
    x: new Float32Array(frames).fill(p.home.x),
    y: new Float32Array(frames).fill(p.home.y),
    heading: new Float32Array(frames).fill(p.heading),
    opacity: new Float32Array(frames).fill(1),
  }));
  const waits = setup.riders.map(() => 0);

  for (const o of plans) {
    const { p, leg, side, out, leave, leaveFrame } = o;
    const colId = columnOf(p);
    const col = columns[colId];
    if (col === undefined) throw new Error(`no column ${colId}`);
    // Distance along the column from its front, and sideways toward the empty half, on each frame from arriving to leaving.
    const inWell = new Float64Array(leaveFrame - leg.arrive);
    const aside = new Float64Array(leaveFrame - leg.arrive);
    const half = 2 * COLUMN_OFFSET;
    let f = col.lanePoint;
    let d = 0;
    if (inWell.length > 0) inWell[0] = f;
    for (let k = leg.arrive + 1; k < leaveFrame; k++) {
      const inHalf = o.inB && k >= o.empty;
      const slot = waitingAhead(o, k);
      const target = slot * WAIT_SPACING;
      if (target > col.far + EPS)
        throw new Error(
          `column ${colId} has no place ${slot} for rider ${o.i}`,
        );
      const goalD = inHalf ? half : 0;
      const dist = Math.hypot(target - f, goalD - d);
      const step = WALK * DT;
      if (dist <= step) {
        f = target;
        d = goalD;
      } else {
        f += ((target - f) * step) / dist;
        d += ((goalD - d) * step) / dist;
      }
      inWell[k - leg.arrive] = f;
      aside[k - leg.arrive] = d;
    }
    if (
      inWell.length > 0 &&
      ((inWell[inWell.length - 1] as number) > EPS ||
        Math.abs((aside[aside.length - 1] as number) - (o.inB ? half : 0)) >
          EPS)
    )
      throw new Error(
        `rider ${o.i} is not at the front of column ${colId} by ${leave.toFixed(2)} s`,
      );
    waits[o.i] = Math.max(0, leave - timeOf(leg.arrive) - col.lanePoint / WALK);

    const outT = durationOf(out.prof);
    const getUp = o.getUp;
    const posAt = (k: number): { q: Point; aisleX: number | null } => {
      const t = timeOf(k);
      if (k >= leaveFrame)
        return {
          q: pointAt(out, distanceAt(out.prof, t - leave)),
          aisleX: null,
        };
      if (k > leg.arrive)
        return {
          q: columnPoint(
            colId,
            inWell[k - leg.arrive] as number,
            aside[k - leg.arrive] as number,
          ),
          aisleX: null,
        };
      if (k >= leg.up) {
        const x = leg.x[k - leg.up] as number;
        return { q: { x, y: aisle }, aisleX: x };
      }
      if (t > getUp)
        return {
          q: pointAt(side, distanceAt(side.prof, t - getUp)),
          aisleX: null,
        };
      return { q: p.home, aisleX: null };
    };

    // Facing: the way they move, or sideways to the aisle while squeezing past, turning at `TURN`.
    const tr = tracks[o.i] as Track;
    const first = Math.min(0, Math.floor((getUp - t0) / DT));
    let heading = p.heading;
    let face = p.heading;
    for (let k = first; k < frames; k++) {
      const { q, aisleX } = posAt(k);
      const nx = posAt(k + 1).q;
      const mx = nx.x - q.x;
      const my = nx.y - q.y;
      if (aisleX !== null && squeezed(aisleX) && Math.abs(mx) > EPS)
        face = Math.PI / 2;
      else if (Math.hypot(mx, my) > 1e-6) face = Math.atan2(my, mx);
      let turn = face - heading;
      while (turn > Math.PI) turn -= 2 * Math.PI;
      while (turn < -Math.PI) turn += 2 * Math.PI;
      heading += Math.max(-TURN * DT, Math.min(TURN * DT, turn));
      if (k < 0) continue;
      tr.x[k] = q.x;
      tr.y[k] = q.y;
      tr.heading[k] = heading;
      tr.opacity[k] = Math.max(
        0,
        Math.min(1, 1 - FADE * (timeOf(k) - leave - outT)),
      );
    }
  }
  return { tracks, waits, legs: plans.map((o) => o.leg) };
}

export function plan(setup: Setup, end: number): Track[] {
  return planned(setup, end).tracks;
}
