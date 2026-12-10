// The simulation both the page and the exporters draw from:
// riders in meters, walking between waypoints, scheduled channel by channel at the TCQSM's rates.
// It runs once, at a fixed step, into a timeline that anything can sample at any moment,
// so the page, its slider, the SVGs, and the video all show the same riders in the same places.

export const WALK = 1.3; // walking speed, m/s
export const BOARD = 1.75; // s per rider per channel, boarding with fares paid off the bus
export const ALIGHT = 1.75; // s per rider per channel, alighting at a rear door
export const ALIGHT_FRONT = 2.5; // s per rider, alighting at the front door
export const ACCEL = 1.2; // m/s², pulling away
export const PULL_DELAY = 1; // s from the doors closing to the bus moving
export const DOOR_CLOSE = 0.8; // s for a door's leaves to slide shut
export const DT = 0.05; // simulation step, s
export const STRIDE = 2.5; // m/s², how fast a rider gets up to speed and slows to a stop
export const TURN = 10; // rad/s, how fast a rider turns
export const TAIL = 6; // s simulated after the slower bus's doors close
export const BEHIND = 0.35; // m of sidewalk drawn behind the bus's rear
export const RIDER_REACH = 0.3; // m from a rider's center to the edge of its shoulders, with a margin

export interface Point {
  x: number;
  y: number;
}

export interface Door {
  x: number; // center, m from the front
  w: number; // clear width, m
  channels: number;
  front: boolean; // alighting is slower at the front door
}

export interface Seat extends Point {
  side: boolean; // facing the aisle rather than forward
}

/** A wheelchair position, along the street-side or curb-side wall. */
export interface Zone {
  x0: number;
  x1: number;
  street: boolean;
}

export interface ChannelLoad {
  off: number;
  on: number;
}

export interface Bus {
  name: string;
  detail: string;
  length: number;
  width: number;
  frontAxle: number;
  rearAxle: number;
  doors: Door[];
  seats: Seat[];
  zones: Zone[];
  seed: number;
}

export type BusKey = "xd40" | "urbino";

/**
 * Which channels riders crowd, by the TCQSM's Exhibit 6-49 (4th ed., p. 6-78),
 * where the busiest channel takes 60% of riders on and 75% off with 2 channels, and 25% of each with 6:
 * - `conservative`: the busiest channel for getting on is also the busiest for getting off,
 *   which, the TCQSM says, "produces a conservative result";
 * - `split`: they are different channels, the other riders spread evenly over the rest.
 */
export type Version = "conservative" | "split";
export const VERSIONS: Version[] = ["conservative", "split"];

const pairs = (xs: number[], ys: number[]): Seat[] =>
  xs.flatMap((x) => ys.map((y) => ({ x, y, side: false })));

/** Seats in pairs on both sides of the aisle, clear of the wheels, the doors, the driver, and the wheelchair area. */
function gridSeats(
  length: number,
  W: number,
  frontAxle: number,
  rearAxle: number,
  doors: Door[],
): Seat[] {
  const seats: Seat[] = [];
  const first = doors[0];
  const blocked = (x: number, side: "street" | "curb"): boolean => {
    if (Math.abs(x - frontAxle) < 0.75 || Math.abs(x - rearAxle) < 0.75)
      return true;
    if (
      side === "curb" &&
      doors.some((d) => Math.abs(x - d.x) < d.w / 2 + 0.45)
    )
      return true;
    if (side === "street" && x < 2.0) return true; // driver
    if (
      side === "curb" &&
      first !== undefined &&
      x < first.x + first.w / 2 + 1.6
    )
      return true; // wheelchair area
    return false;
  };
  for (let x = 1.9; x < length - 0.7; x += 0.78) {
    for (const side of ["street", "curb"] as const) {
      if (blocked(x, side)) continue;
      const ys = side === "street" ? [0.32, 0.77] : [W - 0.77, W - 0.32];
      for (const y of ys) seats.push({ x, y, side: false });
    }
  }
  return seats;
}

const XD40_W = 2.585;
// Door centers scaled from the curb-side elevation, Rys. 1, in Solaris's 2008 Urbino 12 driver's manual,
// a drawing without dimensions whose length, wheelbase, and overhangs match the technical data within 11 mm:
// 1,416 px long, so 8.475 mm/px, with the door frames' centers 131.5, 741, and 1,220.5 px behind the front.
const URBINO_DOORS: Door[] = [
  { x: 1.114, w: 1.25, channels: 2, front: true },
  { x: 6.28, w: 1.25, channels: 2, front: false },
  { x: 10.344, w: 1.25, channels: 2, front: false },
];

export const BUSES: Record<BusKey, Bus> = {
  // Altoona test of a New York XD40 (bus 1211): 86.0 in front overhang, 283.25 in wheelbase,
  // 120.75 in rear overhang (40 ft 10 in in all), 101.75 in wide, doors 33.7 in and 31.4 in.
  // Door centers and seats traced from New Flyer's "Standard Xcelsior 40' seating layout",
  // scaled to that length.
  xd40: {
    name: "New Flyer Xcelsior 40 ft",
    detail: "2 doors, 2 channels",
    length: 12.446,
    width: XD40_W,
    frontAxle: 2.184,
    rearAxle: 2.184 + 7.195,
    doors: [
      { x: 0.79, w: 0.856, channels: 1, front: true },
      { x: 7.79, w: 0.798, channels: 1, front: false },
    ],
    seats: [
      ...pairs([10.96, 10.17, 9.57, 8.74, 7.96, 7.17, 6.37, 5.6], [0.32, 0.77]),
      ...pairs(
        [10.96, 9.57, 8.74, 6.81, 6.03, 5.22],
        [XD40_W - 0.77, XD40_W - 0.32],
      ),
      // The rear bench, five across.
      ...[0.32, 0.77, XD40_W / 2, XD40_W - 0.77, XD40_W - 0.32].map((y) => ({
        x: 11.8,
        y,
        side: false,
      })),
      // Side-facing seats along the walls up front.
      ...[3.1, 3.6, 4.1, 4.6].map((x) => ({ x, y: 0.27, side: true })),
      ...[2.99, 3.45, 3.91].map((x) => ({ x, y: XD40_W - 0.27, side: true })),
    ],
    // Wheelchair positions, behind the front door on both sides.
    zones: [
      { x0: 1.47, x1: 2.76, street: true },
      { x0: 1.47, x1: 2.76, street: false },
    ],
    seed: 7,
  },
  urbino: {
    name: "Solaris Urbino 12",
    detail: "3 doors, 6 channels",
    length: 12.0,
    width: 2.55,
    frontAxle: 2.7,
    rearAxle: 2.7 + 5.9,
    doors: URBINO_DOORS,
    seats: gridSeats(12.0, 2.55, 2.7, 2.7 + 5.9, URBINO_DOORS),
    zones: [],
    seed: 11,
  },
};

/** One stop: a bus, how many riders get off and on, and which of the TCQSM's two crowding versions to draw. */
export interface Scenario {
  bus: BusKey;
  /** Riders getting off. */
  alighting: number;
  /** Riders getting on. */
  boarding: number;
  version: Version;
}

/** The stop the page and the exports draw: 20 riders off and 20 on. */
export function scenarioOf(bus: BusKey, version: Version): Scenario {
  return { bus, alighting: 20, boarding: 20, version };
}

/**
 * Hands `total` riders to `count` channels as evenly as possible,
 * the first `total % count` of them taking one more.
 */
function spread(total: number, count: number): number[] {
  const base = Math.floor(total / count);
  const extra = total % count;
  return Array.from({ length: count }, (_, i) => base + (i < extra ? 1 : 0));
}

/**
 * One direction's riders per channel, the busiest channel at index `busiest`.
 * The busiest takes its share of `total`, rounded to the nearest rider (halves up),
 * and the rest go to the other channels, in order, as evenly as possible,
 * any leftover riders going to the earliest of them (nearest the front of the bus).
 *
 * Our rule, not the TCQSM's: the busiest channel never has fewer riders than another,
 * so it is always the busiest.
 * Rounding alone can break that with few riders (1 rider in 6 channels at 25% rounds to 0 for the busiest),
 * so while another channel has more, a rider moves from the others to the busiest one,
 * which keeps the total exact and the others as even as possible.
 */
export function share(
  total: number,
  channels: number,
  busiest: number,
  percent: number,
): number[] {
  let top = Math.round((total * percent) / 100);
  let rest = spread(total - top, channels - 1);
  while (top < Math.max(...rest)) {
    top++;
    rest = spread(total - top, channels - 1);
  }
  return [...rest.slice(0, busiest), top, ...rest.slice(busiest)];
}

/**
 * The busiest channel's percent of riders off and on, by channel count: the TCQSM's Exhibit 6-49 (4th ed., p. 6-78).
 */
export const BUSIEST_PERCENT: Record<number, { off: number; on: number }> = {
  2: { off: 75, on: 60 },
  3: { off: 45, on: 45 },
  4: { off: 35, on: 35 },
  6: { off: 25, on: 25 },
};

/**
 * Riders off and on, per door and per channel, from the TCQSM's Exhibit 6-49 (4th ed., p. 6-78),
 * where the busiest channel takes 60% of riders on and 75% off with 2 channels, and 25% of each with 6.
 * The other riders spread evenly over the other channels,
 * as the note to the exhibit divides boarding riders among the remaining channels.
 * The exhibit also gives 45% with 3 channels and 35% with 4 (`BUSIEST_PERCENT`).
 * Only buses with 2, 3, 4, or 6 channels in all, the exhibit's cases, have a load; others throw.
 *
 * Which channel is busiest, counting channels from the front door back:
 * - 2 channels (Xcelsior): the rear door both ways in `conservative`;
 *   `split` keeps it the busiest for getting off and makes the front door the busiest for getting on;
 * - 3 and 4 channels (no bus here has them): the second channel from the front both ways, our choice;
 * - 6 channels (Urbino): the middle door's channel nearer the front both ways in `conservative`;
 *   `split` takes riders off at the one nearer the back and on at the one nearer the front,
 *   as riders keep to their right, stepping out toward the curb and in toward the street.
 *
 * The busiest share is rounded as in `share`, so 20 off and 20 on give 15 and 12 riders in 2 channels, and 5 and 5 in 6.
 */
export function loadsOf(s: Scenario): ChannelLoad[][] {
  const doors = BUSES[s.bus].doors;
  const channels = doors.reduce((n, d) => n + d.channels, 0);
  const p = BUSIEST_PERCENT[channels];
  if (p === undefined)
    throw new Error(
      `${s.bus}: ${channels} channels, but only 2, 3, 4, and 6 are in the TCQSM's Exhibit 6-49`,
    );
  const split = s.version === "split";
  let offAt = 1;
  let onAt = 1;
  if (channels === 2) onAt = split ? 0 : 1;
  else if (channels === 6) {
    offAt = split ? 3 : 2;
    onAt = 2;
  }
  const off = share(s.alighting, channels, offAt, p.off);
  const on = share(s.boarding, channels, onAt, p.on);
  let next = 0;
  return doors.map((d) =>
    Array.from({ length: d.channels }, () => {
      const i = next++;
      return { off: off[i] ?? 0, on: on[i] ?? 0 };
    }),
  );
}

/** A small deterministic generator, so every run places the same riders. */
function rng(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Fisher-Yates, so the order does not depend on how an engine sorts. */
function shuffle<T>(items: T[], rand: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const a = out[i] as T;
    out[i] = out[j] as T;
    out[j] = a;
  }
  return out;
}

export type RiderKind = "off" | "on";

interface Lane {
  door: Door;
  laneX: number;
  load: ChannelLoad;
  off: Point[];
}

type Phase = "wait" | "go";

interface Rider {
  kind: RiderKind;
  lane: Lane;
  k: number; // place in the boarding queue
  home: Point;
  dest: Point;
  start: number;
  away: { dx: number; dy: number };
  side: number;
  x: number;
  y: number;
  path: Point[];
  phase: Phase;
  opacity: number;
  heading: number;
  stuck: number;
  speed: number; // m/s
  face: number; // the heading the rider is turning toward
}

/** One rider's whole run, sampled every `DT` seconds. */
export interface Track {
  kind: RiderKind;
  start: number;
  x: Float32Array;
  y: Float32Array;
  heading: Float32Array;
  opacity: Float32Array;
}

export interface Run {
  scenario: Scenario;
  bus: Bus;
  /** When the last rider is through and the doors close, s. */
  dwell: number;
  /** The last moment simulated, s. */
  end: number;
  tracks: Track[];
}

/**
 * How much longer a channel takes per rider when its flow runs both ways.
 * The TCQSM (4th ed., Step 5, p. 6-79): "when more than 25% of the passenger flow through a single door channel
 * is in the opposite direction of the main flow of passengers, increase both boarding and alighting service times by 20%".
 * The opposite flow is the smaller of the riders off and on, as a share of both.
 */
export const TWO_WAY = 1.2;
export function twoWayFactor(load: ChannelLoad): number {
  // `4 * min > total` is `min / total > 25%`, without rounding error at exactly 25%.
  return 4 * Math.min(load.off, load.on) > load.off + load.on ? TWO_WAY : 1;
}

/** When each bus's doors close: the busiest channel's riders, off then on, at its rates. */
export function dwellOf(scenario: Scenario): number {
  let dwell = 0;
  const loads = loadsOf(scenario);
  BUSES[scenario.bus].doors.forEach((d, di) => {
    for (const load of loads[di] ?? []) {
      dwell = Math.max(
        dwell,
        (load.off * (d.front ? ALIGHT_FRONT : ALIGHT) + load.on * BOARD) *
          twoWayFactor(load),
      );
    }
  });
  return dwell;
}

/** The moment both runs end: a few seconds after the slower bus's doors close. */
export function endOf(scenarios: Scenario[]): number {
  return Math.max(...scenarios.map(dwellOf)) + TAIL;
}

export function simulate(scenario: Scenario, end: number): Run {
  const key = scenario.bus;
  const bus = BUSES[key];
  const loads = loadsOf(scenario);
  const W = bus.width;
  const L = bus.length;
  const aisle = W / 2;
  const rand = rng(bus.seed);
  const seats: Point[] = shuffle(bus.seats, rand);
  const lanes: Lane[] = [];
  bus.doors.forEach((d, di) => {
    for (let c = 0; c < d.channels; c++) {
      const load = loads[di]?.[c];
      if (load === undefined)
        throw new Error(
          `${key} ${scenario.version}: no load for door ${di} channel ${c}`,
        );
      const laneX = d.channels === 1 ? d.x : d.x + (c - 0.5) * 0.6;
      lanes.push({ door: d, laneX, load, off: [] });
    }
  });
  const offTotal = lanes.reduce((n, l) => n + l.load.off, 0);
  // Start spots for riders getting off: seats and standing spots in the aisle.
  const standing: Point[] = [];
  for (let x = 2.2; x < L - 0.8; x += 0.55) standing.push({ x, y: aisle });
  const seated = Math.ceil(offTotal * 0.6);
  const starts = [
    ...seats.slice(0, seated),
    ...shuffle(standing, rand).slice(0, offTotal),
  ].slice(0, offTotal);
  // From the front of the bus back, each lane takes as many of the riders as it lets off, in order:
  // the way riders use the door nearest them while each door still lets off its share,
  // and no rider walks past another door, and the riders queued for it, to reach one farther away.
  const pool = starts.map((p) => ({ ...p })).sort((a, b) => a.x - b.x);
  for (const lane of [...lanes].sort((a, b) => a.laneX - b.laneX))
    lane.off = pool.splice(0, lane.load.off);
  const freeSeats = seats.slice(seated);
  const freeStanding: Point[] = [];
  for (let x = 2.4; x < L - 1.0; x += 0.5) freeStanding.push({ x, y: aisle });
  const standingLeft = shuffle(freeStanding, rand);

  // The sidewalk queue for a channel: three abreast at a single-channel door,
  // and two at each channel of a double one, its first column nearest the door's middle,
  // so the two channels' queues stand four abreast, shoulder to shoulder, rather than through each other.
  // The `k`th rider in line keeps to its column, `row` rows back.
  const columns = (lane: Lane): number => (lane.door.channels === 1 ? 3 : 2);
  const queueSpot = (lane: Lane, k: number, row: number): Point => {
    const d = lane.door;
    const col = k % columns(lane);
    const y = W + 1.0 + row * 0.5;
    if (d.channels === 1) return { x: lane.laneX + (col - 1) * 0.46, y };
    const side = Math.sign(lane.laneX - d.x);
    return { x: d.x + side * (0.23 + col * 0.46), y };
  };

  const riders: Rider[] = [];
  const add = (
    kind: RiderKind,
    lane: Lane,
    k: number,
    home: Point,
    dest: Point,
    start: number,
  ): void => {
    riders.push({
      kind,
      lane,
      k,
      home,
      dest,
      start,
      away: { dx: 0, dy: 0 },
      side: 1,
      x: home.x,
      y: home.y,
      path: [],
      phase: "wait",
      opacity: 1,
      heading: kind === "off" ? Math.PI / 2 : -Math.PI / 2,
      stuck: 0,
      speed: 0,
      face: kind === "off" ? Math.PI / 2 : -Math.PI / 2,
    });
  };
  // Riders getting off go first at each channel, and leave their seats free for riders getting on,
  // a second after their turn to go comes, by when they are up and in the aisle.
  const open: { seat: Point; from: number }[] = freeSeats.map((seat) => ({
    seat,
    from: 0,
  }));
  const firstOn = new Map<Lane, number>();
  for (const lane of lanes) {
    let t = 0;
    const factor = twoWayFactor(lane.load);
    lane.off.sort(
      (a, b) => Math.abs(a.x - lane.laneX) - Math.abs(b.x - lane.laneX),
    );
    for (const p of lane.off) {
      add("off", lane, 0, { x: p.x, y: p.y }, { x: p.x, y: p.y }, t);
      if (p.y !== aisle) open.push({ seat: { x: p.x, y: p.y }, from: t + 1 });
      t += (lane.door.front ? ALIGHT_FRONT : ALIGHT) * factor;
    }
    firstOn.set(lane, t);
  }
  for (const lane of lanes) {
    let t = firstOn.get(lane) ?? 0;
    const factor = twoWayFactor(lane.load);
    // Riders getting on take the seats free by the time the first of them boards nearest their channel,
    // then the standing room nearest it, rather than walk the length of the bus through everyone else;
    // the first aboard walks farthest, so none has to pass another still finding a place.
    const dist = (p: Point): number => Math.abs(p.x - lane.laneX);
    const dests: Point[] = [];
    for (let k = 0; k < lane.load.on; k++) {
      const seats = open
        .filter((o) => o.from <= t)
        .sort((a, b) => dist(a.seat) - dist(b.seat));
      const seat = seats[0];
      if (seat !== undefined) open.splice(open.indexOf(seat), 1);
      const dest =
        seat?.seat ?? standingLeft.sort((a, b) => dist(a) - dist(b)).shift();
      if (dest === undefined)
        throw new Error(`${key}: nowhere left to sit or stand`);
      dests.unshift(dest);
    }
    dests.forEach((dest, k) => {
      add(
        "on",
        lane,
        k,
        queueSpot(lane, k, Math.floor(k / columns(lane))),
        dest,
        t,
      );
      t += BOARD * factor;
    });
  }
  for (const p of riders) {
    p.away = {
      dx: p.kind === "off" ? 0.5 + rand() * 0.6 : 0,
      dy: 1.6 + rand() * 0.5,
    };
    // Off the bus, a rider steps aside along the curb, clear of the riders waiting to board.
    p.side = p.kind === "off" && p.home.x < p.lane.laneX ? -1 : 1;
  }

  // Where each waiting rider stands: queued along the aisle or on the sidewalk, in service order.
  const waitTarget = (p: Rider): Point[] => {
    const lane = p.lane;
    if (p.kind === "off") {
      const dir = Math.sign(p.home.x - lane.laneX) || 1;
      const ahead = riders.filter(
        (q) =>
          q.lane === lane &&
          q.kind === "off" &&
          q.phase === "wait" &&
          (Math.sign(q.home.x - lane.laneX) || 1) === dir &&
          q.start < p.start,
      ).length;
      const spot = lane.laneX + dir * 0.5 * (ahead + 1);
      // Until the line in the aisle has moved up past them, riders stay where they are,
      // rather than walk away from the door to the end of it.
      if (dir * (spot - p.home.x) > 0 && p.x === p.home.x && p.y === p.home.y)
        return [];
      return [
        { x: p.x, y: aisle },
        { x: spot, y: aisle },
      ];
    }
    // Riders waiting to get on step straight forward as the line moves up, each in its own column,
    // rather than all shuffle across to fill the place of the one gone.
    const cols = columns(lane);
    const ahead = riders.filter(
      (q) =>
        q.lane === lane &&
        q.kind === "on" &&
        q.phase === "wait" &&
        q.k < p.k &&
        q.k % cols === p.k % cols,
    ).length;
    return [queueSpot(lane, p.k, ahead)];
  };

  // Whether `q`'s turn came after `p`'s, or at the same moment with `q` listed after `p`:
  // of two riders on their way, the one whose turn came later gives way.
  const after = (q: Rider, p: Rider): boolean =>
    q.start > p.start ||
    (q.start === p.start && riders.indexOf(q) > riders.indexOf(p));
  // Walk along the path at up to `top`, but wait rather than walk into someone close ahead.
  // A rider speeds up at `STRIDE` from a standstill, and slows at it to stop at the end of the path,
  // rather than starting and stopping at full speed.
  const step = (p: Rider, dt: number, top: number): void => {
    let remaining = 0;
    let from: Point = p;
    for (const q of p.path) {
      remaining += Math.hypot(q.x - from.x, q.y - from.y);
      from = q;
    }
    p.speed = Math.min(
      top,
      Math.sqrt(2 * STRIDE * remaining),
      p.speed + STRIDE * dt,
    );
    let budget = p.speed * dt;
    while (p.path.length > 0 && budget > 0) {
      const tgt = p.path[0] as Point;
      const dx = tgt.x - p.x;
      const dy = tgt.y - p.y;
      const d = Math.hypot(dx, dy);
      if (d < 1e-6) {
        p.path.shift();
        continue;
      }
      const move = Math.min(d, budget);
      const nx = p.x + (dx / d) * move;
      const ny = p.y + (dy / d) * move;
      // A rider whose turn has come squeezes past those still waiting and those whose turn came later;
      // anyone else waits for the way to clear,
      // and after a second shoulders through rather than stand deadlocked.
      const blocked =
        p.stuck < 1 &&
        riders.some(
          (q) =>
            q !== p &&
            q.opacity > 0.5 &&
            !(p.phase === "go" && q.phase === "wait") &&
            !(p.phase === "go" && q.phase === "go" && after(q, p)) &&
            Math.hypot(nx - q.x, ny - q.y) < 0.44 &&
            Math.hypot(nx - q.x, ny - q.y) < Math.hypot(p.x - q.x, p.y - q.y),
        );
      if (blocked) {
        p.stuck += (dt * top) / WALK;
        p.speed = 0;
        return;
      }
      p.face = Math.atan2(dy, dx);
      p.x = nx;
      p.y = ny;
      budget -= move;
      if (move === d) {
        p.path.shift();
        p.stuck = 0;
      }
    }
  };

  const frames = Math.ceil(end / DT) + 1;
  const tracks: Track[] = riders.map((p) => ({
    kind: p.kind,
    start: p.start,
    x: new Float32Array(frames),
    y: new Float32Array(frames),
    heading: new Float32Array(frames),
    opacity: new Float32Array(frames),
  }));
  const record = (i: number): void => {
    riders.forEach((p, j) => {
      const tr = tracks[j] as Track;
      tr.x[i] = p.x;
      tr.y[i] = p.y;
      tr.heading[i] = p.heading;
      tr.opacity[i] = p.opacity;
    });
  };
  record(0);
  for (let i = 1; i < frames; i++) {
    const t = i * DT;
    for (const p of riders) {
      if (p.phase === "wait" && t >= p.start) {
        const lx = p.lane.laneX;
        // Off the bus, a rider steps aside and walks away along the curb,
        // but no farther back than the sidewalk drawn behind the bus,
        // so one leaving by the rear door fades out in sight rather than past the drawing's edge.
        const out = 1.4 + p.away.dx;
        const room = p.side > 0 ? L + BEHIND - RIDER_REACH - lx : out;
        const reach = Math.min(1, room / out);
        p.phase = "go";
        p.path =
          p.kind === "off"
            ? [
                { x: p.x, y: aisle },
                { x: lx, y: aisle },
                { x: lx, y: W + 0.5 },
                { x: lx + p.side * (0.9 + p.away.dx) * reach, y: W + 0.55 },
                { x: lx + p.side * out * reach, y: W + p.away.dy },
              ]
            : [
                { x: lx, y: W + 0.4 },
                { x: lx, y: aisle },
                { x: p.dest.x, y: aisle },
                { x: p.dest.x, y: p.dest.y },
              ];
      }
      if (p.phase === "wait") p.path = waitTarget(p);
      // Riders move a little faster once their turn comes, so the walk fits the channel's service time.
      step(p, DT, WALK * (p.phase === "go" ? 1.6 : 1));
      // Anyone standing in line faces their door.
      if (p.phase === "wait" && p.path.length === 0) {
        p.face =
          p.kind === "on" ? -Math.PI / 2 : Math.atan2(0, p.lane.laneX - p.x);
      }
      let turn = p.face - p.heading;
      while (turn > Math.PI) turn -= 2 * Math.PI;
      while (turn < -Math.PI) turn += 2 * Math.PI;
      p.heading += Math.max(-TURN * DT, Math.min(TURN * DT, turn));
      if (p.kind === "off" && p.phase === "go" && p.path.length === 0)
        p.opacity = Math.max(0, p.opacity - DT * 0.8);
    }
    record(i);
  }
  return { scenario, bus, dwell: dwellOf(scenario), end, tracks };
}

/** How far the bus has pulled forward, m: still until a second after the doors close, then at `ACCEL`. */
export function driveAt(run: Run, t: number): number {
  const tau = Math.max(0, t - run.dwell - PULL_DELAY);
  return 0.5 * ACCEL * tau * tau;
}

export function doorsClosedAt(run: Run, t: number): boolean {
  return t >= run.dwell;
}

/** Smoothstep: starts and ends at rest. */
export const ease = (u: number): number => {
  const c = Math.min(1, Math.max(0, u));
  return c * c * (3 - 2 * c);
};

/** How far shut the doors are at `t`, from 0 open to 1 shut, sliding shut over `DOOR_CLOSE` from the dwell's end. */
export function doorsShutAt(run: Run, t: number): number {
  return ease((t - run.dwell) / DOOR_CLOSE);
}

export interface Pose {
  x: number;
  y: number;
  heading: number; // radians, 0 facing the back of the bus
  opacity: number;
}

const lerp = (a: number, b: number, f: number): number => a + (b - a) * f;

function lerpAngle(a: number, b: number, f: number): number {
  let d = b - a;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return a + d * f;
}

/** Where rider `i` is at `t`, in meters from where the front of the bus stops, riders on board moving forward with it. */
export function poseAt(run: Run, i: number, t: number): Pose {
  const tr = run.tracks[i];
  if (tr === undefined) throw new Error(`no rider ${i}`);
  const last = tr.x.length - 1;
  const f = Math.min(Math.max(t / DT, 0), last);
  const i0 = Math.floor(f);
  const i1 = Math.min(i0 + 1, last);
  const u = f - i0;
  const shift = tr.kind === "on" && doorsClosedAt(run, t) ? driveAt(run, t) : 0;
  return {
    x: lerp(tr.x[i0] as number, tr.x[i1] as number, u) - shift,
    y: lerp(tr.y[i0] as number, tr.y[i1] as number, u),
    heading: lerpAngle(tr.heading[i0] as number, tr.heading[i1] as number, u),
    opacity: lerp(tr.opacity[i0] as number, tr.opacity[i1] as number, u),
  };
}
