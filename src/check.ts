// Checks a simulated stop's rider tracks against the motion rules of `docs/aisle-model.md`, sections 1, 2, and 9.
// It only reads a `Run`; it never throws and never changes the motion.

import { BODY, type Body, overlaps, type Pose, SEATED } from "./body.ts";
import type { Bus, Door, Point, Run } from "./sim.ts";
import { DT, standingSpots } from "./sim.ts";

export type ViolationKind = "overlap" | "unplaced" | "sweep" | "head-on";

export interface Violation {
  kind: ViolationKind;
  /** The frame (time `run.t0 + frame * DT`) the rule is broken in. */
  frame: number;
  /** Indexes into `run.tracks`. */
  riders: number[];
  detail: string;
}

/** A stretch of the aisle, `x0` to `x1` m from the front, `width` m free between the seats. */
export interface Stretch {
  x0: number;
  x1: number;
  width: number;
}

/** Below this free width a stretch is single-file (section 2): twice the body depth, 0.56 m. */
export const SINGLE_FILE = 2 * BODY.depth;

/** Within this distance of a seat's center a rider counts as seated, and is held to the narrower `SEATED` body, m. */
export const SEAT_ZONE = 0.3;
/** Within this distance of a seat's center two riders are both sitting in it, and may overlap, m. */
export const IN_SEAT = 0.05;
/** How far from a place's center a rider still counts as standing at it, m. */
export const AT_PLACE = 0.1;
/** Least movement along the bus between two frames that counts as walking in a direction, m. */
export const MOVING = 0.01;

/**
 * The floor an inward door's leaf sweeps: a quarter circle of the leaf's length about its hinge,
 * inside the bus, on the opening's side of the hinge.
 */
export interface Sweep {
  hx: number;
  wall: number;
  r: number;
  /** +1 if the opening is toward the back of the bus from the hinge, -1 if toward the front. */
  toward: number;
}

/** Each inward door's two leaves' sweeps, the leaves meeting in the middle when shut. */
export function sweepsOf(doors: Door[], wall: number): Sweep[] {
  return doors
    .filter((d) => d.type === "inward")
    .flatMap((d) => [
      { hx: d.x - d.w / 2, wall, r: d.w / 2, toward: 1 },
      { hx: d.x + d.w / 2, wall, r: d.w / 2, toward: -1 },
    ]);
}

const inQuarter = (s: Sweep, x: number, y: number): boolean =>
  y <= s.wall &&
  (x - s.hx) * s.toward >= 0 &&
  Math.hypot(x - s.hx, y - s.wall) <= s.r;

/** Whether `b` at `p` reaches into sweep `s`, from points around both shapes' edges, `margin` m wider. */
export function inSweep(p: Pose, b: Body, s: Sweep, margin = 0): boolean {
  const c = Math.cos(p.h);
  const sn = Math.sin(p.h);
  const a = b.width / 2 + margin;
  const d = b.depth / 2 + margin;
  const inOval = (x: number, y: number): boolean => {
    const dx = x - p.x;
    const dy = y - p.y;
    const along = dx * c + dy * sn;
    const across = -dx * sn + dy * c;
    return (along / d) ** 2 + (across / a) ** 2 <= 1;
  };
  if (inQuarter(s, p.x, p.y)) return true;
  for (let k = 0; k < 32; k++) {
    const t = (k * Math.PI) / 16;
    const x = p.x + d * Math.cos(t) * c - a * Math.sin(t) * sn;
    const y = p.y + d * Math.cos(t) * sn + a * Math.sin(t) * c;
    if (inQuarter(s, x, y)) return true;
  }
  for (let k = 0; k <= 16; k++) {
    const t = (k * Math.PI) / 32;
    const r = s.r;
    const arcX = s.hx + s.toward * r * Math.cos(t);
    const arcY = s.wall - r * Math.sin(t);
    if (inOval(arcX, arcY)) return true;
    const f = k / 16;
    if (inOval(s.hx + s.toward * r * f, s.wall)) return true;
    if (inOval(s.hx, s.wall - r * f)) return true;
  }
  return false;
}

export interface CheckOptions {
  /** Single-file or wider stretches of the aisle; only those narrower than `SINGLE_FILE` are checked. */
  stretches?: Stretch[];
  /** Inward doors' leaf sweeps, from `sweepsOf`. */
  sweeps?: Sweep[];
  /** Standing places a rider may end at; the bus's `standingSpots` if left out. */
  spots?: Point[];
  /** The frame the doors close at; the run's `dwell` as a frame if left out. */
  closeFrame?: number;
}

const dist = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

/** Every rule broken by `run`'s tracks, in frame order within each rule; empty if it keeps them all. */
export function checkRun(
  run: Run,
  bus: Bus,
  options: CheckOptions = {},
): Violation[] {
  const tracks = run.tracks;
  const frames = Math.max(0, ...tracks.map((t) => t.x.length));
  const out: Violation[] = [];
  const at = (i: number, f: number): Pose => {
    const t = tracks[i];
    return {
      x: t?.x[f] ?? Number.NaN,
      y: t?.y[f] ?? Number.NaN,
      h: t?.heading[f] ?? 0,
    };
  };
  const shown = (i: number, f: number): boolean =>
    (tracks[i]?.opacity[f] ?? 0) > 0.01;
  const seatedIn = (p: Pose, within: number): boolean =>
    bus.seats.some((s) => dist(s, p) <= within);

  // 1. No two ovals overlap, unless both sit in their seats.
  for (let f = 0; f < frames; f++) {
    const poses: (Pose | undefined)[] = tracks.map((_, i) =>
      shown(i, f) ? at(i, f) : undefined,
    );
    const bodies = poses.map((p) =>
      p !== undefined && seatedIn(p, SEAT_ZONE) ? SEATED : BODY,
    );
    for (let i = 0; i < poses.length; i++) {
      const a = poses[i];
      if (a === undefined) continue;
      for (let j = i + 1; j < poses.length; j++) {
        const b = poses[j];
        if (b === undefined) continue;
        if (!overlaps(a, bodies[i] ?? BODY, b, bodies[j] ?? BODY, 0)) continue;
        if (seatedIn(a, IN_SEAT) && seatedIn(b, IN_SEAT)) continue;
        out.push({
          kind: "overlap",
          frame: f,
          riders: [i, j],
          detail: `at (${a.x.toFixed(2)}, ${a.y.toFixed(2)}) and (${b.x.toFixed(2)}, ${b.y.toFixed(2)})`,
        });
      }
    }
  }

  // 2. Everyone is at a seat, a standing place, or off the bus at the last frame.
  const last = frames - 1;
  const spots = options.spots ?? standingSpots(bus);
  for (let i = 0; i < tracks.length; i++) {
    if (last < 0 || !shown(i, last)) continue;
    const p = at(i, last);
    const off = !(
      p.x >= 0 &&
      p.x <= bus.length &&
      p.y >= 0 &&
      p.y <= bus.width
    );
    const placed =
      off ||
      bus.seats.some((s) => dist(s, p) <= AT_PLACE) ||
      spots.some((s) => dist(s, p) <= AT_PLACE);
    if (!placed)
      out.push({
        kind: "unplaced",
        frame: last,
        riders: [i],
        detail: `ends at (${p.x.toFixed(2)}, ${p.y.toFixed(2)}), not at a seat or standing place`,
      });
  }

  // 3. Nobody is inside an inward door's leaf sweep when the doors close.
  const close =
    options.closeFrame ??
    Math.min(
      Math.max(0, Math.round((run.dwell - run.t0) / DT)),
      Math.max(0, last),
    );
  for (const s of options.sweeps ?? []) {
    for (let i = 0; i < tracks.length; i++) {
      if (close > last || !shown(i, close)) continue;
      const p = at(i, close);
      if (inSweep(p, BODY, s))
        out.push({
          kind: "sweep",
          frame: close,
          riders: [i],
          detail: `in the sweep of the leaf hinged at x = ${s.hx.toFixed(2)}`,
        });
    }
  }

  // 4. Nobody walks one way along a single-file stretch while someone else walks the other way in it.
  const aisle = bus.width / 2;
  for (const st of options.stretches ?? []) {
    if (st.width >= SINGLE_FILE) continue;
    const reach = st.width / 2 + BODY.width / 2;
    for (let f = 0; f + 1 < frames; f++) {
      const forward: number[] = [];
      const back: number[] = [];
      for (let i = 0; i < tracks.length; i++) {
        if (!shown(i, f) || !shown(i, f + 1)) continue;
        const p = at(i, f);
        if (p.x < st.x0 || p.x > st.x1 || Math.abs(p.y - aisle) > reach)
          continue;
        const dx = at(i, f + 1).x - p.x;
        if (dx > MOVING) back.push(i);
        else if (dx < -MOVING) forward.push(i);
      }
      for (const a of forward)
        for (const b of back)
          out.push({
            kind: "head-on",
            frame: f,
            riders: [a, b],
            detail: `walking opposite ways in the single-file stretch ${st.x0.toFixed(2)} to ${st.x1.toFixed(2)} m`,
          });
    }
  }
  return out;
}

/** How many violations there are of each kind. */
export function countByKind(vs: Violation[]): Record<ViolationKind, number> {
  const n: Record<ViolationKind, number> = {
    overlap: 0,
    unplaced: 0,
    sweep: 0,
    "head-on": 0,
  };
  for (const v of vs) n[v.kind]++;
  return n;
}
