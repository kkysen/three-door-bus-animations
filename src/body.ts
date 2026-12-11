/** A rider's body seen from above: an oval `width` across the shoulders and `depth` front to back, m. */
export interface Body {
  width: number;
  depth: number;
}

/**
 * Everyone's body, for now: the FAA's medians of men's and women's shoulder breadth and chest depth,
 * about 0.48 m and 0.28 m (Human Factors Design Standard, App. B). Stored per rider, so it can vary later.
 */
export const BODY: Body = { width: 0.48, depth: 0.28 };

/**
 * Seats are 0.425 m to 0.46 m apart, narrower than shoulders: riders sitting side by side, or getting into or out of
 * the seat beside one, overlap at the shoulders, as people do. Two riders each within `SEAT_ZONE` of a seat's center
 * keep apart only as bodies this wide.
 */
export const SEATED: Body = { width: 0.4, depth: 0.28 };

/** A body's place and heading (radians, 0 facing the back of the bus). */
export interface Pose {
  x: number;
  y: number;
  h: number;
}

/** How far `b` at heading `h` reaches along the unit direction (`nx`, `ny`). */
function support(b: Body, h: number, nx: number, ny: number): number {
  const c = Math.cos(h);
  const s = Math.sin(h);
  const across = -nx * s + ny * c;
  const along = nx * c + ny * s;
  return Math.hypot((b.width / 2) * across, (b.depth / 2) * along);
}

const AXES: [number, number][] = Array.from({ length: 24 }, (_, i) => [
  Math.cos((i * Math.PI) / 24),
  Math.sin((i * Math.PI) / 24),
]);

/**
 * Whether two ovals come within `margin` of each other, by separating axes:
 * the line between their centers, each one's own axes, and 24 more directions.
 * Missing a separating axis only ever reports a touch that isn't there, so the plan errs toward room.
 */
export function overlaps(
  a: Pose,
  ab: Body,
  b: Pose,
  bb: Body,
  margin: number,
): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const reach = (ab.width + bb.width) / 2 + margin;
  if (dx >= reach || dx <= -reach || dy >= reach || dy <= -reach) return false;
  const d = Math.hypot(dx, dy);
  if (d >= reach) return false;
  const apart = (nx: number, ny: number): boolean =>
    Math.abs(dx * nx + dy * ny) >=
    support(ab, a.h, nx, ny) + support(bb, b.h, nx, ny) + margin;
  if (d > 1e-9 && apart(dx / d, dy / d)) return false;
  for (const h of [a.h, b.h]) {
    const c = Math.cos(h);
    const s = Math.sin(h);
    if (apart(c, s) || apart(-s, c)) return false;
  }
  for (const [nx, ny] of AXES) if (apart(nx, ny)) return false;
  return true;
}
