/**
 * The bus aisle in 1D: a line along the bus (x in metres) cut into stretches of constant free width,
 * and the body sizes and passing thresholds of `docs/aisle-model.md`, section 2.
 * Whether two riders may pass in a stretch, and how fast, depends only on its width.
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
