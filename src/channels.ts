// The door channels figure: a single-channel door and two double-channel doors side by side,
// each channel passing one rider every `ALIGHT` seconds.

import { ALIGHT, WALK } from "./sim.ts";

export const VIEW_W = 13.2;
export const VIEW_H = 4.4;
// Riders walk out of sight here, above each door's rate.
export const WALK_END = 3.6;
export const WALL = 1.5; // where the bus's side wall is, m from the top
export const POOL = 12; // riders drawn per channel
export const QUEUE_GAP = 0.5; // m between riders queued for a channel

export interface ChannelDoor {
  x: number;
  w: number;
  /** Each channel's offset from the door's center, m. */
  lanes: number[];
  /** Whether each channel lets riders on rather than off. */
  inbound: boolean[];
  title: string;
  width: string;
}

export const DOORS: ChannelDoor[] = [
  { x: 2.4, w: 0.9, lanes: [0], inbound: [false], title: "1 channel", width: "under 1 m" },
  { x: 6.6, w: 1.3, lanes: [-0.32, 0.32], inbound: [false, false], title: "2 channels", width: "1 to 1.6 m" },
  {
    x: 10.8,
    w: 1.3,
    lanes: [-0.32, 0.32],
    inbound: [false, true],
    title: "2 channels, both ways",
    width: "1 to 1.6 m",
  },
];

export interface ChannelLane {
  x: number;
  lag: number; // s, so side-by-side channels are out of step
  inbound: boolean;
  sign: number; // +1 walking out to the sidewalk, -1 walking in
  doorY: number; // where a rider passes the door, m
}

export const LANES: ChannelLane[] = DOORS.flatMap((d) =>
  d.lanes.map((lx, i) => {
    const inbound = d.inbound[i] ?? false;
    return {
      x: d.x + lx,
      lag: i * 0.6,
      inbound,
      sign: inbound ? -1 : 1,
      doorY: inbound ? WALL + 0.2 : WALL - 0.2,
    };
  }),
);

export interface ChannelPose {
  y: number;
  visible: boolean;
}

/**
 * Where the `j`th of a lane's `POOL` riders is at `t`:
 * queued `QUEUE_GAP` apart and shuffling forward until its turn at the door,
 * then walking on at `WALK` once through.
 */
export function channelPose(lane: ChannelLane, j: number, t: number): ChannelPose {
  return riderPose(lane, firstShown(lane, t) + j, t);
}

/** The first of the `POOL` riders a lane shows at `t`, four already through the door. */
function firstShown(lane: ChannelLane, t: number): number {
  return Math.floor((t - lane.lag) / ALIGHT) - 4;
}

/** Where a lane's `r`th rider is at `t`, the one due at the door at `r * ALIGHT`. */
export function riderPose(lane: ChannelLane, r: number, t: number): ChannelPose {
  const tl = t - lane.lag;
  const due = r * ALIGHT;
  const y = lane.doorY + lane.sign * (tl < due ? -(QUEUE_GAP * (due - tl)) / ALIGHT : WALK * (tl - due));
  return { y, visible: !(y < 0.75 || y > WALK_END) };
}

/**
 * Where the `j`th of a lane's riders is at `t` when each of the `POOL` drawn stands for every `POOL`th rider,
 * so each moves without a jump while in sight, and a loop of `POOL * ALIGHT` repeats exactly.
 */
export function cyclingPose(lane: ChannelLane, j: number, t: number): ChannelPose {
  const first = firstShown(lane, t);
  const r = first + ((((j - first) % POOL) + POOL) % POOL);
  return riderPose(lane, r, t);
}

/** Riders a minute through one channel, one every `ALIGHT` seconds. */
export const PER_CHANNEL = 60 / ALIGHT;

/** What a door moves in a minute: its channels' riders, off and on counted apart when it moves both ways. */
export function rateLabel(d: ChannelDoor): string {
  const on = d.inbound.filter((i) => i).length;
  const off = d.inbound.length - on;
  const n = (k: number): number => Math.round(k * PER_CHANNEL);
  return on > 0 && off > 0 ? `${n(off)} off + ${n(on)} on a minute` : `${n(off + on)} riders a minute`;
}
