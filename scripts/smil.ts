// Turning sampled values into SMIL animations, keeping only the keyframes a viewer could tell apart.
//
// SMIL rather than CSS keyframes: an animation's values and times are lists in two attributes,
// "12.5 40;" and "0.041;" a keyframe, where CSS repeats the property and its percentage for every one,
// "4.1%{transform:translate(12.5px,40px)}", about twice the bytes.
// Both play in an `img` in Chromium, Firefox, and Safari, which run neither scripts nor anything else.
// `typst` ignores both and draws each element's own attributes, which hold the still frame.

import { type El, el } from "../src/scene.ts";

/** One animation's timing: the moments sampled, in seconds of the animation, and how long a loop lasts. */
export interface Clock {
  /** Seconds into the animation of each sample. */
  times: number[];
  /** Seconds a loop lasts, at least the last sample, the rest a pause on the last frame. */
  dur: number;
}

/** A series of samples, each a tuple of numbers, at the clock's times. */
export type Series = number[][];

/**
 * The samples to keep so that straight lines between them stay within `tol` of every sample dropped:
 * Ramer-Douglas-Peucker, measuring each value's error at the dropped sample's own time.
 */
export function simplify(
  times: number[],
  series: Series,
  tol: number,
): number[] {
  const n = times.length;
  if (n <= 2) return Array.from({ length: n }, (_, i) => i);
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  while (stack.length > 0) {
    const [a, b] = stack.pop() as [number, number];
    const ta = times[a] as number;
    const tb = times[b] as number;
    const va = series[a] as number[];
    const vb = series[b] as number[];
    let worst = -1;
    let at = -1;
    for (let k = a + 1; k < b; k++) {
      const f = ((times[k] as number) - ta) / (tb - ta);
      const vk = series[k] as number[];
      for (let d = 0; d < vk.length; d++) {
        const err = Math.abs(
          (vk[d] as number) -
            ((va[d] as number) + ((vb[d] as number) - (va[d] as number)) * f),
        );
        if (err > worst) {
          worst = err;
          at = k;
        }
      }
    }
    if (worst > tol && at > a) {
      keep[at] = 1;
      stack.push([a, at], [at, b]);
    }
  }
  const out: number[] = [];
  keep.forEach((k, i) => {
    if (k) out.push(i);
  });
  return out;
}

/** A number as short as it can be written to `digits` decimals. */
export function num(v: number, digits = 1): string {
  // Through a number and back, which drops trailing zeros and turns -0 into 0.
  return String(+v.toFixed(digits));
}

/** Unwraps angles in degrees so a turn through ±180° interpolates the short way. */
export function unwrap(degrees: number[]): number[] {
  const out: number[] = [];
  let prev: number | undefined;
  for (const d of degrees) {
    let v = d;
    if (prev !== undefined) {
      while (v - prev > 180) v -= 360;
      while (v - prev < -180) v += 360;
    }
    out.push(v);
    prev = v;
  }
  return out;
}

export interface Track {
  /** The SMIL element: `animate` for an attribute, `animateTransform` for a transform. */
  tag: "animate" | "animateTransform";
  attributeName: string;
  type?: "translate" | "rotate";
  series: Series;
  tol: number;
  digits?: number;
}

/**
 * Adds `track` to `parent` as an animation looping every `clock.dur`,
 * unless it never changes, and holds its last value through the pause at the end of each loop.
 */
export function animate(parent: El, clock: Clock, track: Track): void {
  const first = track.series[0];
  if (first === undefined) return;
  const still = track.series.every((v) =>
    v.every((x, d) => Math.abs(x - (first[d] as number)) <= track.tol),
  );
  if (still) return;
  const kept = simplify(clock.times, track.series, track.tol);
  const keyTimes: string[] = [];
  const values: string[] = [];
  const digits = track.digits ?? 1;
  for (const i of kept) {
    // To a millionth of the loop: a thousandth is 21 ms of the bus stop's, longer than a sample,
    // so a rider turning at the still moment was drawn tens of degrees off.
    keyTimes.push(num((clock.times[i] as number) / clock.dur, 6));
    values.push(
      (track.series[i] as number[]).map((x) => num(x, digits)).join(" "),
    );
  }
  if (keyTimes[keyTimes.length - 1] !== "1") {
    keyTimes.push("1");
    values.push(values[values.length - 1] as string);
  }
  // Two samples close enough to share a key time would make the list invalid; the later wins.
  for (let i = keyTimes.length - 1; i > 0; i--) {
    if (keyTimes[i] === keyTimes[i - 1]) {
      keyTimes.splice(i - 1, 1);
      values.splice(i - 1, 1);
    }
  }
  const attrs: Record<string, string> = {
    attributeName: track.attributeName,
    dur: `${num(clock.dur, 3)}s`,
    repeatCount: "indefinite",
    values: values.join(";"),
    keyTimes: keyTimes.join(";"),
  };
  if (track.type !== undefined) attrs.type = track.type;
  el(track.tag, attrs, parent);
}
