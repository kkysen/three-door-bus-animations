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
// The bus pulls in over `PULL_IN` s, slowing evenly to a stop, then its doors open over `DOOR_OPEN` s,
// all before the stop's own clock starts at 0: a run's tracks start `LEAD` s earlier.
export const PULL_IN = 3;
export const DOOR_OPEN = DOOR_CLOSE;
export const LEAD = PULL_IN + DOOR_OPEN;
export const DT = 0.05; // simulation step, s
export const STRIDE = 2.5; // m/s², how fast a rider gets up to speed and slows to a stop
export const TURN = 10; // rad/s, how fast a rider turns
export const TAIL = 6; // s simulated after the slower bus's doors close
export const BEHIND = 0.35; // m of sidewalk drawn behind the bus's rear
export const RIDER_REACH = 0.3; // m from a rider's center to the edge of its shoulders, with a margin
// Riders getting off step aside and walk away along the curb no farther out than `W + 0.55` (see `simulate`),
// so the front row of a crowd waiting to board stands a rider's width, `2 * RIDER_REACH`, behind that:
// riders getting off pass in front of it, shoulders clear.
export const QUEUE_FRONT = 0.55 + 2 * RIDER_REACH; // m from the bus's side to a crowd's front row
export const QUEUE_ROW = 0.5; // m between rows of a crowd waiting to board
export const QUEUE_COL = 0.46; // m between columns of a crowd waiting to board, shoulder to shoulder
// A crowd waiting to board grows this many rows deep, then wider, along the curb, rather than deeper,
// as far as its share of the sidewalk lets it.
export const QUEUE_ROWS = 5;
// m between the nearest columns of neighboring doors' crowds, so they stand apart:
// each keeps this far, halved, to its side of the midpoint between the doors.
export const QUEUE_GAP = 1.2;
export const SIGN_AHEAD = 0.3; // m from the longer bus's front to the stop's sign, at the curb
// m from the sign to the nearest rider waiting to board, center to center, clear of the sign's label
export const SIGN_CLEAR = 0.5;

export interface Point {
  x: number;
  y: number;
}

/**
 * How a door's leaves open, seen from above:
 * `inward` swings each leaf into the bus (a door that glides or swings in),
 * `outward` swings each leaf out of the bus,
 * `plug` moves each leaf out a little, then slides it along the outside of the body,
 * `pocket` slides each leaf straight along into the wall (no bus here has one yet).
 */
export type DoorType = "inward" | "outward" | "plug" | "pocket";

export interface Door {
  x: number; // center, m from the front
  w: number; // clear width, m
  type: DoorType;
  leaves: 2; // each meets the other in the middle when shut
  channels: number;
  front: boolean; // alighting is slower at the front door
}

/** One way a bus's doors can be built, as orders of the same bus differ: its door types front to rear. */
export interface DoorSet {
  /** Its code in a URL. */
  id: string;
  label: string;
  types: DoorType[];
}

export interface Seat extends Point {
  side: boolean; // facing the aisle rather than forward
}

/** The heading of a rider seated in `seat`: forward, or across the aisle in a side-facing one. */
export const seatHeading = (seat: Seat, aisle: number): number =>
  seat.side ? (Math.sign(aisle - seat.y) * Math.PI) / 2 : Math.PI;

/**
 * Which way a rider standing in a spot of the 0.38 m grid faces: forward and toward the curb, at 45 degrees,
 * the one heading in which `BODY`-sized ovals on that grid touch none of their 8 neighbours.
 */
export const STAND_HEADING = (3 * Math.PI) / 4;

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
  /** The doors as the first of `doorSets` builds them. */
  doors: Door[];
  /** The door configurations the bus comes in, the first its default. */
  doorSets: DoorSet[];
  seats: Seat[];
  zones: Zone[];
  /** Standing places, from the bus's source. */
  standing: number;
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

const XD40_W = 2.585;
const URBINO_W = 2.55;
// Door width: "Standard width of doors is 1230 mm", Solaris's 2015 press release for the Urbino 12 electric.
// Door centers scaled from the curb-side elevation, Rys. 1, in Solaris's 2008 Urbino 12 driver's manual,
// a drawing without dimensions whose length, wheelbase, and overhangs match the 2023 electric's technical data
// (Solaris, UITP 2023: 12,000 mm long, 5,900 mm wheelbase, 2,700 and 3,400 mm overhangs, doors "2-2-2") within 11 mm:
// 1,416 px long, so 8.475 mm/px, with the door frames' centers 131.5, 741, and 1,220.5 px behind the front.
// Door types: borrowed from Solaris's own sheet for the same generation's Urbino 18 electric,
// "Door type 1st - IG (Inward Gliding) / 2nd - 4th PS (Plug Sliding)"
// (https://www.solarisbus.com/public/assets/content/pojazdy/2024/Solaris_Urbiono_18_electric_omnibusspiegel.pdf),
// so the front door is inward and the middle and rear are plug sliding, two leaves each.
// No Urbino 12 source states it.
// Some Urbino orders have all three doors inward (Vancouver's Trollino 12, for one), which is the second configuration.
const URBINO_DOORS: Door[] = [
  { x: 1.114, w: 1.23, type: "inward", leaves: 2, channels: 2, front: true },
  { x: 6.28, w: 1.23, type: "plug", leaves: 2, channels: 2, front: false },
  { x: 10.344, w: 1.23, type: "plug", leaves: 2, channels: 2, front: false },
];

export const BUSES: Record<BusKey, Bus> = {
  // Altoona test of a New York XD40 (bus 1211): 86.0 in front overhang, 283.25 in wheelbase,
  // 120.75 in rear overhang (40 ft 10 in in all), 101.75 in wide, doors 33.7 in and 31.4 in.
  // Door centers and seats traced from New Flyer's "Standard Xcelsior 40' seating layout",
  // scaled to that length. Altoona counts 35 seats besides the driver's (p. 5),
  // "36 ( 6 fold away for 2 wheelchair positions)" on its form, so the 6 folding seats are among them:
  // we draw those down in the wheelchair positions, and drop 11 of the drawing's 40 seats to match,
  // the 5 forward-facing rows nearest ahead of the rear door, opening floor for the 45 standing,
  // and the last side-facing seat on the street side up front.
  xd40: {
    name: "New Flyer Xcelsior 40 ft",
    detail: "2 doors, 2 channels",
    length: 12.446,
    width: XD40_W,
    frontAxle: 2.184,
    rearAxle: 2.184 + 7.195,
    // Clear widths from the Altoona report's vehicle data, "33.7 x 77.6" and "31.4 x 75.8" in.
    // Front: "Vapor Slide Glide", two leaves that swing and slide into the bus.
    // Rear: a Vapor swing door ("Vapor Air Open Spring"), two leaves swinging outward.
    // The outward direction is from indirect sources only: Vapor's brochure says swing doors
    // "may protrude outside vehicle", and Mass Transit says they are "commonly applied to the rear, exit door of transit buses".
    // The second configuration has both doors slide-glide: another Xcelsior order's operator manual lists
    // "Exit Door Vapor slide glide" (https://www.longwoodcollective.org/system/files/downloads/1.1-operator_manual.pdf, Feb 2014 XD40).
    doorSets: [
      {
        id: "ny",
        label: "New York",
        types: ["inward", "outward"],
      },
      {
        id: "glide",
        label: "Both slide-glide",
        types: ["inward", "inward"],
      },
    ],
    doors: [
      {
        x: 0.79,
        w: 0.856,
        type: "inward",
        leaves: 2,
        channels: 1,
        front: true,
      },
      {
        x: 7.79,
        w: 0.798,
        type: "outward",
        leaves: 2,
        channels: 1,
        front: false,
      },
    ],
    seats: [
      ...pairs([10.96, 10.17, 9.57, 8.74, 7.96], [0.32, 0.77]),
      ...pairs([10.96, 9.57, 8.74, 6.81], [XD40_W - 0.77, XD40_W - 0.32]),
      // The rear bench, five across.
      ...[0.32, 0.77, XD40_W / 2, XD40_W - 0.77, XD40_W - 0.32].map((y) => ({
        x: 11.8,
        y,
        side: false,
      })),
      // Side-facing seats along the walls up front.
      ...[3.1, 3.6, 4.1].map((x) => ({ x, y: 0.27, side: true })),
      ...[2.99, 3.45, 3.91].map((x) => ({ x, y: XD40_W - 0.27, side: true })),
      // Three fold-down seats in each wheelchair position, drawn down, as Altoona counts them.
      ...[1.69, 2.115, 2.54].flatMap((x) => [
        { x, y: 0.27, side: true },
        { x, y: XD40_W - 0.27, side: true },
      ]),
    ],
    // Wheelchair positions, behind the front door on both sides.
    zones: [
      { x0: 1.47, x1: 2.76, street: true },
      { x0: 1.47, x1: 2.76, street: false },
    ],
    standing: 45,
    seed: 7,
  },
  urbino: {
    name: "Solaris Urbino 12 electric (2023)",
    detail: "3 doors, 6 channels",
    length: 12.0,
    width: URBINO_W,
    frontAxle: 2.7,
    rearAxle: 2.7 + 5.9,
    doors: URBINO_DOORS,
    doorSets: [
      {
        id: "plug",
        label: "Plug middle and rear",
        types: ["inward", "plug", "plug"],
      },
      {
        id: "inward",
        label: "All inward",
        types: ["inward", "inward", "inward"],
      },
    ],
    // Solaris's UITP 2023 sheet gives 21 seats and "Up to 77" passengers, without saying whether 77 counts the driver
    // or how it splits between seats and standing; the 56 standing is our subtraction, 77 - 21.
    // No source shows where the seats are, so these places are ours, in the usual Urbino 12 arrangement:
    // pairs over both wheel arches and between the doors, open floor opposite the middle door,
    // where Urbinos keep room for a wheelchair or a pram, and a bench five across at the back.
    // Going from the 2008 diesel's 29 seats to 21, we dropped 8 over the rear axle and beside the rear bench,
    // four pairs, as our guess that an electric bus carries equipment there; no source says so.
    seats: [
      ...pairs([2.45, 3.25, 7.6, 10.0], [0.32, 0.77]),
      ...pairs([2.55, 3.35, 4.15, 7.6], [URBINO_W - 0.77, URBINO_W - 0.32]),
      ...[0.32, 0.77, URBINO_W / 2, URBINO_W - 0.77, URBINO_W - 0.32].map(
        (y) => ({ x: 11.55, y, side: false }),
      ),
    ],
    zones: [],
    standing: 56,
    seed: 11,
  },
};

/** The longer bus's length, m: every plan is drawn as wide as it needs. */
export const LONGEST = Math.max(...Object.values(BUSES).map((b) => b.length));

/**
 * How riders pay on boarding with the `front` policy: every boarding row of the TCQSM's Exhibit 6-4
 * (4th ed., p. 6-10) except "no fare payment", which is the `offboard` policy.
 */
export type FareMethod =
  | "inspection"
  | "ticket"
  | "exactChange"
  | "validator"
  | "magneticCard"
  | "smartCard";

/** Each method's label for a UI and its default seconds per boarding rider, from Exhibit 6-4 (4th ed., p. 6-10). */
export const FARE_METHODS: Record<
  FareMethod,
  { label: string; seconds: number }
> = {
  inspection: { label: "Visual inspection", seconds: 2.0 },
  ticket: { label: "Single ticket or token", seconds: 3.0 },
  exactChange: { label: "Exact change", seconds: 4.5 },
  validator: { label: "Mechanical validator", seconds: 4.0 },
  magneticCard: { label: "Magnetic stripe card", seconds: 5.0 },
  smartCard: { label: "Smart card or tap", seconds: 2.75 },
};

/**
 * Where and how riders pay, which decides the doors they board by and their boarding times:
 * - `offboard`: fares paid off the bus, so every door boards, at Exhibit 6-4's "no fare payment" 1.75 s per rider
 *   and Exhibit 6-49's shares (4th ed., Step 3, p. 6-78: "all-door boarding, free or pre-paid fares");
 * - `tap`: every door boards, with a contactless reader at each, at the smart card default of 2.75 s per rider,
 *   with Exhibit 6-49's shares as `offboard`.
 *   The TCQSM does not describe readers at every door, so this is our extension;
 * - `front`: fares paid on board, so every rider boards at the front door only (Step 3, p. 6-78), at the method's time,
 *   and 25% of the riders getting off use the front door, the rest the other doors (Step 4, p. 6-78).
 *   `Version` does not apply, as Exhibit 6-49 is not used.
 */
export type Fare =
  | { policy: "offboard" }
  | { policy: "tap" }
  | { policy: "front"; method: FareMethod };

/** Seconds per boarding rider under `fare`. */
export function boardTime(fare: Fare): number {
  if (fare.policy === "offboard") return BOARD;
  if (fare.policy === "tap") return FARE_METHODS.smartCard.seconds;
  return FARE_METHODS[fare.method].seconds;
}

/**
 * One stop: a bus, how many riders are on board, get off, and get on, how they pay,
 * and which of the TCQSM's two crowding versions to draw.
 */
export interface Scenario {
  bus: BusKey;
  /** Riders on the bus as it arrives, including those getting off. */
  onBoard: number;
  /** Riders getting off. */
  alighting: number;
  /** Riders getting on. */
  boarding: number;
  /** Ignored by the `front` fare policy. */
  version: Version;
  fare: Fare;
  /** The `id` of the bus's door configuration; one the bus lacks means its first. */
  doors: string;
}

/** The doors `s`'s bus has in its chosen configuration. */
export function doorsOf(s: Scenario): Door[] {
  const bus = BUSES[s.bus];
  const set = bus.doorSets.find((d) => d.id === s.doors) ?? bus.doorSets[0];
  return bus.doors.map((d, i) => ({ ...d, type: set?.types[i] ?? d.type }));
}

/** The stop the page and the exports draw: 20 riders off and 20 on, nobody else aboard, fares paid off the bus. */
export function scenarioOf(bus: BusKey, version: Version): Scenario {
  const alighting = 20;
  return {
    bus,
    onBoard: alighting,
    alighting,
    boarding: 20,
    version,
    fare: { policy: "offboard" },
    doors: BUSES[bus].doorSets[0]?.id ?? "",
  };
}

/** Spacing of standing places, m, along the bus and across it: tight, as the sources' counts are crush loads. */
export const SPOT_SPACING = 0.38;

/** Whether `p` is in a door's way in, between the door and the aisle's far side. */
function inDoorway(bus: Bus, p: Point): boolean {
  const aisle = bus.width / 2;
  return bus.doors.some(
    (d) => Math.abs(p.x - d.x) < d.w / 2 + 0.1 && p.y > aisle - 0.25,
  );
}

/** How far a rider walks from the nearest door to `p`: in to the aisle, along it, and across. */
function fromDoors(bus: Bus, p: Point): number {
  const aisle = bus.width / 2;
  return Math.min(
    ...bus.doors.map((d) => Math.abs(p.x - d.x) + Math.abs(p.y - aisle)),
  );
}

/**
 * Every place a rider could stand: a grid over the floor behind the front door,
 * clear of the walls, the driver, and the seats and the knees of anyone in them.
 */
export function standingRoom(bus: Bus): Point[] {
  const aisle = bus.width / 2;
  const first = bus.doors[0];
  const x0 = first === undefined ? 1.5 : first.x + first.w / 2 + 0.25;
  const clearOfSeats = (p: Point): boolean =>
    bus.seats.every((s) =>
      s.side
        ? // Side-facing: knees toward the aisle.
          Math.abs(p.x - s.x) >= 0.4 || Math.abs(p.y - s.y) >= 0.6
        : Math.abs(p.x - s.x) >= 0.45 || Math.abs(p.y - s.y) >= 0.45,
    );
  // Rows along the bus, one on the aisle's center line and the rest out from it to the walls.
  const ys: number[] = [aisle];
  for (let k = 1; aisle - k * SPOT_SPACING >= RIDER_REACH; k++)
    ys.push(aisle - k * SPOT_SPACING, aisle + k * SPOT_SPACING);
  const room: Point[] = [];
  for (let x = x0; x < bus.length - RIDER_REACH; x += SPOT_SPACING)
    for (const y of ys) {
      const p = { x: Math.round(x * 1000) / 1000, y };
      if (clearOfSeats(p)) room.push(p);
    }
  return room;
}

/**
 * Where riders stand: as many places as the bus's source gives, out of its standing room,
 * in the order they fill, farthest from the doors first, so nobody boarding has to pass someone already standing.
 * Places off the aisle's center line come first, then the aisle, so it stays passable as long as the numbers allow,
 * and the doors' ways in last, only as the numbers need.
 * Riders getting on stand here, and so do riders who stay aboard,
 * and riders getting off when any of those stand as the bus arrives.
 */
export function standingSpots(bus: Bus): Point[] {
  const aisle = bus.width / 2;
  const room = standingRoom(bus);
  const tier = (p: Point): number =>
    inDoorway(bus, p) ? 2 : p.y === aisle ? 1 : 0;
  const spots = room
    .map((p) => ({ p, tier: tier(p), far: fromDoors(bus, p) }))
    .sort((a, b) => a.tier - b.tier || b.far - a.far)
    .slice(0, bus.standing)
    .map((o) => o.p);
  if (spots.length < bus.standing)
    throw new Error(
      `${bus.name}: room for ${room.length} standing, short of ${bus.standing}`,
    );
  return spots;
}

/** How many riders `bus` seats. */
export function seatsOf(bus: BusKey): number {
  return BUSES[bus].seats.length;
}

/** How many riders `bus` holds: one in each seat and one at each standing spot. */
export function capacityOf(bus: BusKey): number {
  return seatsOf(bus) + standingSpots(BUSES[bus]).length;
}

/**
 * Seconds added per rider to every channel's boarding and alighting times when riders stand.
 * The TCQSM's Exhibit 6-4 note (4th ed., p. 6-10) says to "Add 0.5 s/p when (a) bus passenger loads exceed 140% of a seated load",
 * p. 6-9 says when "more than 40% of a standing load" stands, and neither says how this combines with the two-way factor.
 * Our rule: add it to boarding and alighting both whenever anyone stands at any point during the stop,
 * as a standee anywhere, in the aisle included, can be in the way of riders getting on or off;
 * and add it before the two-way factor, so a channel's time per rider is (base + 0.5) * 1.2.
 */
export const STANDEE = 0.5;

/** Whether anyone stands during the stop: more riders than seats as the bus arrives, or as it leaves. */
export function standees(s: Scenario): boolean {
  const seats = BUSES[s.bus].seats.length;
  return s.onBoard > seats || s.onBoard - s.alighting + s.boarding > seats;
}

/** Throws unless `s`'s riders fit: those getting off were on board, and everyone has a place on arriving and leaving. */
function checkRiders(s: Scenario): void {
  if (s.onBoard < s.alighting)
    throw new Error(
      `${s.bus}: ${s.onBoard} riders on board, fewer than the ${s.alighting} getting off`,
    );
  const capacity = capacityOf(s.bus);
  const after = s.onBoard - s.alighting + s.boarding;
  if (s.onBoard > capacity || after > capacity)
    throw new Error(
      `${s.bus}: ${Math.max(s.onBoard, after)} riders aboard at once, over the bus's capacity of ${capacity}`,
    );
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
 * Which door is busiest, by bus and `version`, counting doors from the front (0).
 * `same` is the one door busiest for getting off and for getting on in `conservative`;
 * `split` is a different door for each.
 * Xcelsior: the rear door is the busiest for both in `conservative`; in `split` it stays busiest off and the front is busiest on.
 * Urbino: the middle door for both in `conservative`; in `split` the middle door off and the front door on.
 * * The Urbino `split` doors are the user's choice, not the TCQSM's: change them here, in one line.
 */
export const BUSIEST_DOORS: Record<
  BusKey,
  { same: number; split: { off: number; on: number } }
> = {
  xd40: { same: 1, split: { off: 1, on: 0 } },
  urbino: { same: 1, split: { off: 1, on: 0 } },
};

/**
 * Riders off and on, per door and per channel.
 * Riders choose a door, never a channel; `serviceOf` gives each rider the channel that was free at their turn.
 *
 * Exhibit 6-49 (4th ed., p. 6-78) is calibrated per channel, so it is read at the bus's channel count
 * (busiest channel 60% of riders on and 75% off with 2 channels, 25% of each with 6; 45% with 3 and 35% with 4, `BUSIEST_PERCENT`).
 * The busiest door gets the busiest channel's share for each of its channels,
 * and the other doors split the rest evenly (our rule): 50% at the middle door and 25% at each other with Urbino's 6 channels,
 * 75% and 25% with Xcelsior's 2.
 * Only buses with 2, 3, 4, or 6 channels in all, the exhibit's cases, have a load; others throw.
 *
 * Which door is busiest (`BUSIEST_DOORS`):
 * - 2 doors (Xcelsior): the rear door both ways in `conservative`;
 *   `split` keeps it the busiest for getting off and makes the front door the busiest for getting on;
 * - 3 doors (Urbino): the middle door both ways in `conservative`; `split` takes riders off at the middle door
 * *   and on at the front door, as the user chose (`BUSIEST_DOORS`).
 *
 * The busiest share is rounded as in `share`, so 20 off and 20 on give 15 and 12 riders in Xcelsior's rear door, and 10 and 10 in Urbino's middle door.
 *
 * With the `front` fare policy Exhibit 6-49 is not used and `version` does not apply:
 * 25% of the riders getting off (rounded to the nearest rider) use the front door, in its last channel,
 * the rest spread evenly over the other doors, the extra riders of an uneven split nearest the rear;
 * all the riders getting on use the front door, shared between its channels as `serviceOf` describes.
 */
export function loadsOf(s: Scenario): ChannelLoad[][] {
  return serviceOf(s).loads;
}

/** The share of riders getting off who use the front door when boarding is at the front (Step 4, p. 6-78). */
export const FRONT_ALIGHT_PERCENT = 25;

/** Riders getting off per door for the `front` policy; see `serviceOf` for the front door's boarders. */
function frontOffs(s: Scenario): number[] {
  const doors = BUSES[s.bus].doors;
  const front = doors.findIndex((d) => d.front);
  if (front < 0) throw new Error(`${s.bus}: no front door`);
  const atFront = Math.round((s.alighting * FRONT_ALIGHT_PERCENT) / 100);
  // The extra riders of an uneven split go to the doors nearest the rear, our tie-break:
  // the largest counts toward the rear.
  const rest = spread(s.alighting - atFront, doors.length - 1).reverse();
  return doors.map((_, i) => (i === front ? atFront : (rest.shift() ?? 0)));
}

const loadsFrom = (service: ChannelService[][]): ChannelLoad[][] =>
  service.map((row) => row.map(({ off, on }) => ({ off, on })));

/** The riders and the times of one channel. */
interface ChannelService extends ChannelLoad {
  /** Seconds after the doors open at which each rider getting off, in order, starts. */
  offStarts: number[];
  /** Seconds after the doors open at which each boarding rider, in order, starts. */
  onStarts: number[];
  /** When each rider getting off, in order, is through: the end of their turn. */
  offEnds: number[];
  /** When each boarding rider, in order, is through. */
  onEnds: number[];
  /** When its last rider is through. */
  end: number;
}

/** `STANDEE` when riders stand during the stop, else 0. */
export const standeeSeconds = (s: Scenario): number =>
  standees(s) ? STANDEE : 0;

/** Seconds per rider getting off at `d`, before the two-way factor. */
export const alightTime = (s: Scenario, d: Door): number =>
  (d.front ? ALIGHT_FRONT : ALIGHT) + standeeSeconds(s);

/** One rider's turn in a door channel. */
interface Turn {
  off: boolean;
  start: number;
  /** Seconds before the two-way factor. */
  base: number;
  /** Whether service in the other direction overlaps this one in time, so the rider takes `TWO_WAY`. */
  slow: boolean;
}

const endOfTurn = (t: Turn): number =>
  t.start + t.base * (t.slow ? TWO_WAY : 1);

/**
 * Serves one door's riders: a line of `off` riders getting off and a line of `on` riders getting on,
 * in `channels` channels.
 * A channel that is free takes the next rider getting off, if it may (`offChannels`);
 * once nobody is left to get off, it takes the next boarder, even while another channel finishes its last rider getting off.
 * Before then only `onWhileOff` channels may board (none at a door of plain per-door service).
 * Each turn goes to the channel that is free first, the lowest-numbered on a tie.
 *
 * The 20% (`TWO_WAY`) is for a rider whose time in the door overlaps in time with a rider going the other way,
 * whichever channel they use; with one channel that never happens.
 * It is found as riders start: when one starts while someone going the other way is still being served,
 * both take it, so the earlier rider's end moves later.
 */
function serveDoor(
  channels: number,
  off: number,
  on: number,
  offRate: number,
  onRate: number,
  offChannels: number[],
  onWhileOff: number[],
): ChannelService[] {
  const turns: Turn[][] = Array.from({ length: channels }, () => []);
  const freeAt = (c: number): number => {
    const last = turns[c]?.at(-1);
    return last === undefined ? 0 : endOfTurn(last);
  };
  let offLeft = off;
  let onLeft = on;
  while (offLeft + onLeft > 0) {
    let pick = -1;
    let isOff = false;
    for (let c = 0; c < channels; c++) {
      const takesOff = offLeft > 0 && offChannels.includes(c);
      const takesOn = onLeft > 0 && (offLeft === 0 || onWhileOff.includes(c));
      if (!takesOff && !takesOn) continue;
      if (pick < 0 || freeAt(c) < freeAt(pick)) {
        pick = c;
        isOff = takesOff;
      }
    }
    if (pick < 0) throw new Error("no door channel can take the next rider");
    const start = freeAt(pick);
    const turn: Turn = {
      off: isOff,
      start,
      base: isOff ? offRate : onRate,
      slow: false,
    };
    turns.forEach((row, c) => {
      const other = row.at(-1);
      if (
        c !== pick &&
        other !== undefined &&
        other.off !== isOff &&
        endOfTurn(other) > start + 1e-9
      ) {
        other.slow = true;
        turn.slow = true;
      }
    });
    (turns[pick] as Turn[]).push(turn);
    if (isOff) offLeft--;
    else onLeft--;
  }
  return turns.map((row) => {
    const offs = row.filter((t) => t.off);
    const ons = row.filter((t) => !t.off);
    return {
      off: offs.length,
      on: ons.length,
      offStarts: offs.map((t) => t.start),
      onStarts: ons.map((t) => t.start),
      offEnds: offs.map(endOfTurn),
      onEnds: ons.map(endOfTurn),
      end: row.length === 0 ? 0 : endOfTurn(row[row.length - 1] as Turn),
    };
  });
}

/**
 * Per door and channel, who is served when.
 * Riders choose a door, never a channel: `loadsOf` says how many use each door, and `serveDoor` gives each its channel.
 * Under `front`, the front door's last channel (the non-farebox one) takes the riders getting off, and boarding goes on
 * at the same time through its other channels, as the TCQSM assumes (Step 4, p. 6-78); once they are done, all its channels board.
 */
function serviceOf(s: Scenario): {
  loads: ChannelLoad[][];
  service: ChannelService[][];
} {
  const doors = BUSES[s.bus].doors;
  const boardT = boardTime(s.fare) + standeeSeconds(s);
  const all = (n: number): number[] => Array.from({ length: n }, (_, c) => c);
  if (s.fare.policy !== "front") {
    const channels = doors.reduce((n, d) => n + d.channels, 0);
    const p = BUSIEST_PERCENT[channels];
    if (p === undefined)
      throw new Error(
        `${s.bus}: ${channels} channels, but only 2, 3, 4, and 6 are in the TCQSM's Exhibit 6-49`,
      );
    // Exhibit 6-49 is per channel, so the busiest door has the busiest channel's share in each of its channels,
    // and the rest is shared evenly by the other doors.
    const busy = BUSIEST_DOORS[s.bus];
    const offDoor = s.version === "split" ? busy.split.off : busy.same;
    const onDoor = s.version === "split" ? busy.split.on : busy.same;
    const perDoor = (total: number, busiest: number, percent: number) =>
      share(
        total,
        doors.length,
        busiest,
        percent * (doors[busiest]?.channels ?? 1),
      );
    const off = perDoor(s.alighting, offDoor, p.off);
    const on = perDoor(s.boarding, onDoor, p.on);
    const service = doors.map((d, i) =>
      serveDoor(
        d.channels,
        off[i] ?? 0,
        on[i] ?? 0,
        alightTime(s, d),
        boardT,
        all(d.channels),
        [],
      ),
    );
    return { loads: loadsFrom(service), service };
  }
  const offs = frontOffs(s);
  const service = doors.map((d, i) => {
    const off = offs[i] ?? 0;
    if (!d.front)
      return serveDoor(
        d.channels,
        off,
        0,
        alightTime(s, d),
        boardT,
        all(d.channels),
        [],
      );
    const alight = d.channels - 1;
    return serveDoor(
      d.channels,
      off,
      s.boarding,
      alightTime(s, d),
      boardT,
      [alight],
      all(alight),
    );
  });
  return { loads: loadsFrom(service), service };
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

/** Riders getting off, getting on, and staying aboard through the stop. */
export type RiderKind = "off" | "on" | "stay";

interface Lane {
  door: Door;
  laneX: number;
  load: ChannelLoad;
  off: Start[];
  /** When each rider getting off, in order, starts. */
  offStarts: number[];
  /** When each rider getting on, in order, starts. */
  onStarts: number[];
  offEnds: number[];
  onEnds: number[];
  /** Where the columns of its crowd waiting to board stand, m from the front, in the order they are served. */
  cols: number[];
}

/** Where a rider getting off starts: in a seat, at a standing spot riders getting on can take after, or neither. */
interface Start extends Point {
  seat: boolean;
  spot: boolean;
}

type Phase = "wait" | "go";

/** A door channel's lane: the door, and where along the bus its riders go through it. */
export interface LaneSetup {
  door: Door;
  laneX: number;
}

/**
 * One rider as a stop starts, with no motion: who they are, which door channel they use and when, and where they go.
 * Riders who stay have no lane (`lane` -1) and keep their `home`, which is also their `dest`.
 */
export interface RiderSetup {
  kind: RiderKind;
  /** Index into `Setup.lanes`, or -1 for a rider who stays. */
  lane: number;
  /** Place in the boarding queue, for a rider getting on; 0 otherwise. */
  k: number;
  /** Where they are as the stop starts: a seat, a standing place, or a spot in a crowd on the sidewalk. */
  home: Point;
  /** Where they end: a seat or standing place aboard, or `home` for a rider getting off or staying. */
  dest: Point;
  /** When their turn in the door channel starts, s; 0 for a rider who stays. */
  start: number;
  /** When their turn ends and they are through the door, s; 0 for a rider who stays. */
  end: number;
  /** Their heading as the stop starts. */
  heading: number;
  /** m a rider getting off walks along the curb, past the 1.4 m every one does. */
  away: number;
  /** Which way along the curb a rider getting off steps aside: -1 toward the front, 1 toward the back. */
  side: number;
  /** For a rider getting on, their column in the crowd waiting to board; 0 otherwise. */
  col: number;
  /** For a rider getting on, where they stand in the crowd with `n` riders ahead of them in their column, at index `n`. */
  queue: Point[];
}

/** A stop's riders as it starts, in the order their tracks come in a `Run`. */
export interface Setup {
  scenario: Scenario;
  bus: Bus;
  lanes: LaneSetup[];
  riders: RiderSetup[];
}

/** A rider getting on or off as `simulate` moves them, frame by frame. */
interface Rider {
  kind: RiderKind;
  lane: number;
  laneX: number;
  k: number; // place in the boarding queue
  col: number; // column in the boarding crowd
  queue: Point[];
  home: Point;
  dest: Point;
  start: number;
  away: number; // m a rider getting off walks along the curb, past the 1.4 m every one does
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
  /** The first moment simulated, s: `-LEAD`, when the bus starts to pull in. */
  t0: number;
  /** The last moment simulated, s. */
  end: number;
  /** Each sampled every `DT` s from `t0`, so frame `k` is at `t0 + k * DT`. */
  tracks: Track[];
}

/**
 * How much longer a rider takes when service in the other direction overlaps theirs in time at the same door.
 * The TCQSM (4th ed., Step 5, p. 6-79): "when more than 25% of the passenger flow through a single door channel
 * is in the opposite direction of the main flow of passengers, increase both boarding and alighting service times by 20%".
 * Our reading: a count of the flows cannot say which riders meet in the door, so we apply it to the riders who do.
 */
export const TWO_WAY = 1.2;

/** When each bus's doors close: the last rider of the slowest channel is through. */
export function dwellOf(scenario: Scenario): number {
  checkRiders(scenario);
  return Math.max(
    0,
    ...serviceOf(scenario)
      .service.flat()
      .map((c) => c.end),
  );
}

/** The moment both runs end: a few seconds after the slower bus's doors close. */
export function endOf(scenarios: Scenario[]): number {
  return Math.max(...scenarios.map(dwellOf)) + TAIL;
}

/**
 * Hands out each door's turns to get off, each channel taking riders from its own side of the door nearest first (5.6),
 * by moving riders between its lanes
 * (each lane keeps its count, and every turn keeps its times).
 * Within a row, the rider in the way gets the earlier turn, including across two doors:
 * if the rider in the way ends later, the two riders swap turns, and so doors.
 */
function handOutTurns(
  lanes: Lane[],
  aisle: number,
  inWay: (s: Point, w: Point) => boolean,
): void {
  interface Turn {
    lane: Lane;
    start: number;
    end: number;
    rider: Start;
  }
  const turns: Turn[] = [];
  for (const door of new Set(lanes.map((l) => l.door))) {
    const mine = lanes.filter((l) => l.door === door);
    const slots = mine
      .flatMap((lane) =>
        lane.off.map((_, k) => {
          const start = lane.offStarts[k] ?? 0;
          return { lane, start, end: lane.offEnds[k] ?? start };
        }),
      )
      .sort((a, b) => a.end - b.end || a.start - b.start);
    const dist = (p: Point): number => Math.abs(p.x - door.x);
    const nearestFirst = (a: Start, b: Start): number => {
      const d = dist(a) - dist(b);
      if (Math.abs(d) > 1e-9) return d;
      if (Math.abs(a.x - b.x) >= 0.05) return a.x - b.x;
      // Nearer the aisle first, so a rider in the way of another (always nearer the aisle) goes first.
      const near = Math.abs(a.y - aisle) - Math.abs(b.y - aisle);
      return near !== 0 ? near : a.y - b.y;
    };
    // Each side's line (5.3): a row at the door's lane is in the front line.
    const lines: Start[][] = [[], []];
    for (const r of mine.flatMap((l) => l.off))
      (r.x <= door.x + 1e-9 ? lines[0] : lines[1])?.push(r);
    for (const line of lines) line.sort(nearestFirst);
    // The channel on each side; a door with one channel letting off takes both sides.
    const offLanes = mine.filter((l) => l.off.length > 0);
    const sideOf = (l: Lane): 0 | 1 | null =>
      offLanes.length < 2 ? null : l.laneX < door.x ? 0 : 1;
    // Turns in order of their end, each to its own side's nearest, or the other side's once its own is empty.
    for (const slot of slots) {
      const [f, r] = lines as [Start[], Start[]];
      const own = sideOf(slot.lane);
      let from: Start[];
      if (own === null)
        from =
          f[0] === undefined ||
          (r[0] !== undefined && nearestFirst(f[0], r[0]) > 0)
            ? r
            : f;
      else {
        const mineLine = own === 0 ? f : r;
        from = mineLine.length > 0 ? mineLine : own === 0 ? r : f;
      }
      const rider = from.shift();
      if (rider !== undefined) turns.push({ ...slot, rider });
    }
  }
  // A row split between two doors: the rider in the way must not end later than the other, so swap their turns.
  for (let swapped = true; swapped;) {
    swapped = false;
    for (const a of turns)
      for (const b of turns) {
        if (a.lane.door === b.lane.door || !inWay(a.rider, b.rider)) continue;
        if (a.end <= b.end) continue;
        [a.rider, b.rider] = [b.rider, a.rider];
        swapped = true;
      }
  }
  for (const lane of lanes) {
    const mine = turns
      .filter((t) => t.lane === lane)
      .sort((a, b) => a.start - b.start || a.end - b.end);
    lane.off = mine.map((t) => t.rider);
    lane.offStarts = mine.map((t) => t.start);
    lane.offEnds = mine.map((t) => t.end);
  }
}

/**
 * Who is on the bus and at the stop as it starts, where each is, which door channel each uses and when,
 * and where each ends up: everything about a stop but the motion.
 */
export function setupOf(scenario: Scenario): Setup {
  checkRiders(scenario);
  const key = scenario.bus;
  const bus = { ...BUSES[key], doors: doorsOf(scenario) };
  const { loads, service } = serviceOf(scenario);
  const W = bus.width;
  const L = bus.length;
  const aisle = W / 2;
  const rand = rng(bus.seed);
  const seats: Seat[] = shuffle(bus.seats, rand);
  const lanes: Lane[] = [];
  bus.doors.forEach((d, di) => {
    for (let c = 0; c < d.channels; c++) {
      const load = loads[di]?.[c];
      if (load === undefined)
        throw new Error(
          `${key} ${scenario.version}: no load for door ${di} channel ${c}`,
        );
      const laneX = d.channels === 1 ? d.x : d.x + (c - 0.5) * 0.6;
      const ch = service[di]?.[c];
      const offStarts = ch?.offStarts ?? [];
      const onStarts = ch?.onStarts ?? [];
      lanes.push({
        door: d,
        laneX,
        load,
        off: [],
        offStarts,
        onStarts,
        offEnds: ch?.offEnds ?? [],
        onEnds: ch?.onEnds ?? [],
        cols: [],
      });
    }
  });
  const offTotal = lanes.reduce((n, l) => n + l.load.off, 0);
  const stayTotal = scenario.onBoard - scenario.alighting;
  // Riders getting off who stand start in the aisle 0.55 m apart, as long as they fit there and no rider who stays stands;
  // otherwise everyone standing as the bus arrives takes a standing spot, so none stand in each other.
  const aisleStarts: Point[] = [];
  for (let x = 2.2; x < L - 0.8; x += 0.55) aisleStarts.push({ x, y: aisle });
  const aisleLeft = shuffle(aisleStarts, rand);
  const ordered = standingSpots(bus);
  const spots = shuffle(ordered, rand);
  // Most riders getting off start seated, but no more than there are seats,
  // and no fewer than leave the rest a standing spot each.
  const seatedOff = Math.min(
    seats.length,
    Math.max(Math.ceil(offTotal * 0.6), offTotal - spots.length),
  );
  const standOff = offTotal - seatedOff;
  const offSeats = seats.slice(0, seatedOff);

  // `s` is in the way of `w`: in its row, between it and the aisle,
  // so a rider going to or from `w` passes through `s` (on the rear bench, the middle seat is in everyone's way).
  const inWay = (s: Point, w: Point): boolean =>
    Math.abs(s.x - w.x) < 0.05 &&
    (s.y - aisle) * (w.y - aisle) >= 0 &&
    Math.abs(s.y - aisle) < Math.abs(w.y - aisle);
  // A standing place on the aisle line is in no way set: its rider is in the aisle, which the 1D rules pass.
  // (A seat there, the middle of the rear bench, is in everyone's way.)
  const blocks = (s: Point, w: Point): boolean =>
    inWay(s, w) &&
    (Math.abs(s.y - aisle) > 0.01 ||
      bus.seats.some((q) => q.x === s.x && q.y === s.y));
  // Riders who stay sit first, in the free seats,
  // then each moves over toward the window, trading places with a rider getting off or a free seat in its row,
  // so nobody getting off or on walks through a rider who stays.
  // Each trade takes a rider who stays farther from the aisle, so this ends.
  const seatsLeft = seats.slice(seatedOff);
  const staySeats = seatsLeft.splice(0, Math.min(stayTotal, seatsLeft.length));
  const moveSeaters = (): void => {
    for (let moved = true; moved;) {
      moved = false;
      staySeats.forEach((s, i) => {
        const w = [...offSeats, ...seatsLeft].find((w) => inWay(s, w));
        if (w === undefined) return;
        staySeats[i] = w;
        const j = offSeats.indexOf(w);
        if (j >= 0) offSeats[j] = s;
        else seatsLeft[seatsLeft.indexOf(w)] = s;
        moved = true;
      });
    }
  };
  moveSeaters();
  // Then they stand, in the places that fill first, farthest from the doors and off the aisle,
  // as everyone getting off and on passes the doors and walks the aisle,
  // but in a seat's way, between it and the aisle, only once nowhere else is left.
  const blocksSeat = (p: Point): boolean => bus.seats.some((s) => inWay(p, s));
  const stayStanding = [
    ...ordered.filter((p) => !blocksSeat(p)),
    ...ordered.filter(blocksSeat),
  ].slice(0, stayTotal - staySeats.length);
  let spotsLeft = spots.filter((p) => !stayStanding.includes(p));
  // As with seats, each moves over toward the wall, trading places with a free spot beyond it across the bus,
  // so nobody getting off or on walks through one.
  for (let moved = true; moved;) {
    moved = false;
    stayStanding.forEach((s, i) => {
      const w = spotsLeft.find((w) => inWay(s, w));
      if (w === undefined) return;
      stayStanding[i] = w;
      spotsLeft[spotsLeft.indexOf(w)] = s;
      moved = true;
    });
  }
  const startOf = (p: Point, seat: boolean, spot: boolean): Start => ({
    x: p.x,
    y: p.y,
    seat,
    spot,
  });
  let standStarts: Start[];
  if (stayStanding.length === 0 && standOff <= aisleLeft.length)
    standStarts = aisleLeft
      .slice(0, standOff)
      .map((p) => startOf(p, false, false));
  else {
    standStarts = spotsLeft
      .slice(0, standOff)
      .map((p) => startOf(p, false, true));
    spotsLeft = spotsLeft.slice(standOff);
  }
  // A rider who stays and stands in the way of the seat of a rider getting off trades places with them:
  // the one who stays sits, and the one getting off starts standing there.
  // The rider now sitting may in turn be in the way of another seat, so they move over again.
  const tradedStarts: Start[] = [];
  for (let moved = true; moved;) {
    moved = false;
    for (const p of stayStanding.slice()) {
      const w = offSeats.find((w) => blocks(p, w));
      if (w === undefined) continue;
      stayStanding.splice(stayStanding.indexOf(p), 1);
      offSeats.splice(offSeats.indexOf(w), 1);
      staySeats.push(w);
      tradedStarts.push(startOf(p, false, true));
      moveSeaters();
      moved = true;
    }
  }
  const starts = [
    ...offSeats.map((p) => startOf(p, true, false)),
    ...standStarts,
    ...tradedStarts,
  ];
  // From the front of the bus back, each lane takes as many of the riders as it lets off, in order:
  // the way riders use the door nearest them while each door still lets off its share,
  // and no rider walks past another door, and the riders queued for it, to reach one farther away.
  const pool = starts.sort((a, b) => a.x - b.x);
  for (const lane of [...lanes].sort((a, b) => a.laneX - b.laneX))
    lane.off = pool.splice(0, lane.load.off);
  handOutTurns(lanes, aisle, blocks);

  // The sidewalk crowd for a channel, in columns `QUEUE_COL` apart, behind the curb where riders getting off walk away:
  // at least three abreast at a single-channel door, centered on it,
  // and two at each channel of a double one, on its own side, its first column nearest the door's middle,
  // so the two channels' crowds stand shoulder to shoulder rather than through each other.
  // Past `QUEUE_ROWS` rows deep, a crowd grows wider instead, its nearest columns first,
  // within its door's share of the sidewalk: clear of the stop's sign, the drawing's rear edge,
  // and `QUEUE_GAP / 2` short of the midpoint to the next door with riders waiting to board.
  // A channel of a double door short of room on its own side takes columns beyond the other channel's.
  const crowded = bus.doors.filter((d) =>
    lanes.some((l) => l.door === d && l.load.on > 0),
  );
  const roomOf = (d: Door): { lo: number; hi: number } => {
    const i = crowded.indexOf(d);
    const prev = crowded[i - 1];
    const next = crowded[i + 1];
    return {
      lo:
        prev === undefined
          ? L - LONGEST - SIGN_AHEAD + SIGN_CLEAR
          : (prev.x + d.x) / 2 + QUEUE_GAP / 2,
      hi:
        next === undefined
          ? L + BEHIND - RIDER_REACH
          : (d.x + next.x) / 2 - QUEUE_GAP / 2,
    };
  };
  /** Column positions from `x0` on, `dir` way, `QUEUE_COL` apart, as far as `room` goes. */
  const columnsFrom = (
    x0: number,
    dir: number,
    room: { lo: number; hi: number },
  ): number[] => {
    const xs: number[] = [];
    for (
      let x = x0;
      x >= room.lo - 1e-9 && x <= room.hi + 1e-9;
      x += dir * QUEUE_COL
    )
      xs.push(x);
    return xs;
  };
  const wants = (lane: Lane, least: number): number =>
    Math.max(least, Math.ceil(lane.load.on / QUEUE_ROWS));
  for (const d of crowded) {
    const room = roomOf(d);
    const at = lanes.filter((l) => l.door === d);
    const [only] = at;
    if (at.length === 1 && only !== undefined) {
      const xs = [
        ...columnsFrom(d.x, 1, room),
        ...columnsFrom(d.x - QUEUE_COL, -1, room),
      ];
      xs.sort((a, b) => Math.abs(a - d.x) - Math.abs(b - d.x) || a - b);
      only.cols = xs.slice(0, wants(only, 3));
      continue;
    }
    const sides = at.map((l) => {
      const s = Math.sign(l.laneX - d.x);
      return columnsFrom(d.x + s * QUEUE_COL * 0.5, s, room);
    });
    const own = at.map((l, i) => (sides[i] ?? []).slice(0, wants(l, 2)));
    at.forEach((l, i) => {
      const mine = own[i] ?? [];
      const j = at.length - 1 - i;
      const short = wants(l, 2) - mine.length;
      const used = own[j]?.length ?? 0;
      l.cols = [
        ...mine,
        ...(sides[j] ?? []).slice(used, used + Math.max(0, short)),
      ];
    });
  }
  // Each row is served nearest column first, but the last row farthest first,
  // so the last riders aboard wait nearest the door and are in before it closes,
  // rather than one walking from the far end of a wide crowd at the last moment.
  const colOf = (lane: Lane, k: number): number => {
    const n = lane.cols.length;
    const last = Math.floor((lane.load.on - 1) / n);
    if (Math.floor(k / n) < last) return k % n;
    return lane.load.on - 1 - k;
  };
  const queueSpot = (lane: Lane, k: number, row: number): Point => ({
    x: lane.cols[colOf(lane, k)] ?? lane.laneX,
    y: W + QUEUE_FRONT + row * QUEUE_ROW,
  });

  const onSpot = (p: Point): boolean =>
    ordered.some((s) => s.x === p.x && s.y === p.y);
  const riders: RiderSetup[] = [];
  const add = (
    kind: RiderKind,
    lane: Lane,
    k: number,
    home: Point,
    dest: Point,
    start: number,
    end: number,
  ): void => {
    riders.push({
      kind,
      lane: lanes.indexOf(lane),
      k,
      home,
      dest,
      start,
      end,
      heading: onSpot(home)
        ? STAND_HEADING
        : kind === "off"
          ? Math.PI / 2
          : -Math.PI / 2,
      away: 0,
      side: 1,
      col: 0,
      queue: [],
    });
  };
  // Riders getting off go first at each channel, and leave their seats free for riders getting on,
  // a second after their turn to go comes, by when they are up and in the aisle.
  // Seats and standing spots free for riders getting on, and from when.
  const open: { seat: Point; from: number }[] = seatsLeft.map((seat) => ({
    seat,
    from: 0,
  }));
  const standing: { spot: Point; from: number }[] = spotsLeft.map((spot) => ({
    spot,
    from: 0,
  }));
  for (const lane of lanes) {
    lane.off.forEach((p, k) => {
      const t = lane.offStarts[k] ?? 0;
      add(
        "off",
        lane,
        0,
        { x: p.x, y: p.y },
        { x: p.x, y: p.y },
        t,
        lane.offEnds[k] ?? t,
      );
      if (p.seat) open.push({ seat: { x: p.x, y: p.y }, from: t + 1 });
      else if (p.spot) standing.push({ spot: { x: p.x, y: p.y }, from: t + 1 });
    });
  }
  const chosen = new Map<Lane, Point[]>();
  for (const lane of lanes) {
    // Riders getting on take the seats free by the time the first of them boards nearest their channel,
    // then the standing room nearest it, rather than walk the length of the bus through everyone else;
    // the first aboard walks farthest, so none has to pass another still finding a place.
    const dist = (p: Point): number => Math.abs(p.x - lane.laneX);
    const dests: Point[] = [];
    const t = lane.onStarts[0] ?? 0;
    for (let k = 0; k < lane.load.on; k++) {
      const seats = open
        .filter((o) => o.from <= t)
        .sort((a, b) => dist(a.seat) - dist(b.seat));
      const seat = seats[0];
      if (seat !== undefined) {
        open.splice(open.indexOf(seat), 1);
        dests.unshift(seat.seat);
        continue;
      }
      // Standing, the nearest by the walk in, along the aisle and across it, so the last aboard stands nearest the aisle.
      const walk = (p: Point): number => dist(p) + Math.abs(p.y - aisle);
      standing.sort((a, b) => walk(a.spot) - walk(b.spot));
      const spot = standing.find((o) => o.from <= t);
      if (spot === undefined) break;
      standing.splice(standing.indexOf(spot), 1);
      dests.unshift(spot.spot);
    }
    chosen.set(lane, dests);
  }
  // Any left without a place once their channel's first rider boards wait for riders getting off to free one.
  // In the order they board, across channels, each takes the nearest place free by its turn, a seat before standing room,
  // or else the place freed soonest.
  const late = lanes
    .flatMap((lane) => {
      const n = chosen.get(lane)?.length ?? 0;
      return Array.from({ length: lane.load.on - n }, (_, i) => ({
        lane,
        k: n + i,
      }));
    })
    .sort((a, b) => (a.lane.onStarts[a.k] ?? 0) - (b.lane.onStarts[b.k] ?? 0));
  for (const { lane, k } of late) {
    const t = lane.onStarts[k] ?? 0;
    const places = [
      ...open.map((o) => ({
        p: o.seat,
        from: o.from,
        seat: true,
        take: () => open.splice(open.indexOf(o), 1),
      })),
      ...standing.map((o) => ({
        p: o.spot,
        from: o.from,
        seat: false,
        take: () => standing.splice(standing.indexOf(o), 1),
      })),
    ];
    const rank = (c: (typeof places)[number]): number[] => {
      const now = c.from <= t;
      return [
        now ? 0 : 1,
        now ? (c.seat ? 0 : 1) : c.from,
        Math.abs(c.p.x - lane.laneX),
      ];
    };
    const order = (a: number[], b: number[]): number => {
      for (let i = 0; i < a.length; i++) {
        const d = (a[i] as number) - (b[i] as number);
        if (d !== 0) return d;
      }
      return 0;
    };
    const best = places.sort((a, b) => order(rank(a), rank(b)))[0];
    if (best === undefined)
      throw new Error(`${key}: nowhere left to sit or stand`);
    best.take();
    chosen.get(lane)?.push(best.p);
  }
  // Nobody getting on stands while a seat is left empty: of those standing, the first to board once it is free takes it,
  // or else the last aboard, so whoever takes it has as long as there is to walk there before the bus leaves.
  const isSeat = (p: Point): boolean =>
    bus.seats.some((s) => s.x === p.x && s.y === p.y);
  for (const o of [...open].sort((a, b) => a.from - b.from)) {
    let taker: { dests: Point[]; k: number; start: number } | undefined;
    const better = (start: number, than: number): boolean =>
      start >= o.from ? than < o.from || start < than : start > than;
    for (const lane of lanes) {
      const dests = chosen.get(lane) ?? [];
      for (let k = 0; k < dests.length; k++) {
        const start = lane.onStarts[k] ?? 0;
        if (isSeat(dests[k] as Point)) continue;
        if (taker === undefined || better(start, taker.start))
          taker = { dests, k, start };
      }
    }
    if (taker === undefined) break;
    taker.dests[taker.k] = o.seat;
  }
  for (const lane of lanes) {
    const t = lane.onStarts[0] ?? 0;
    const dests = chosen.get(lane) ?? [];
    dests.forEach((dest, k) => {
      add(
        "on",
        lane,
        k,
        queueSpot(lane, k, Math.floor(k / lane.cols.length)),
        dest,
        lane.onStarts[k] ?? t,
        lane.onEnds[k] ?? lane.onStarts[k] ?? t,
      );
      const p = riders[riders.length - 1];
      if (p === undefined) return;
      p.col = colOf(lane, k);
      p.queue = Array.from(
        { length: Math.floor(k / lane.cols.length) + 1 },
        (_, row) => queueSpot(lane, k, row),
      );
    });
  }
  for (const p of riders) {
    p.away = p.kind === "off" ? 0.5 + rand() * 0.6 : 0;
    // Off the bus, a rider steps aside along the curb, in front of the riders waiting to board.
    p.side =
      p.kind === "off" && p.home.x < (lanes[p.lane]?.laneX ?? p.home.x)
        ? -1
        : 1;
  }
  // Riders who stay keep their places, facing forward, or the aisle in a side-facing seat.
  const stay = (p: Point, heading: number): RiderSetup => ({
    kind: "stay",
    lane: -1,
    k: 0,
    home: { x: p.x, y: p.y },
    dest: { x: p.x, y: p.y },
    start: 0,
    end: 0,
    heading,
    away: 0,
    side: 1,
    col: 0,
    queue: [],
  });
  return {
    scenario,
    bus,
    lanes: lanes.map((l) => ({ door: l.door, laneX: l.laneX })),
    riders: [
      ...riders,
      ...staySeats.map((s) => stay(s, seatHeading(s, aisle))),
      ...stayStanding.map((p) => stay(p, STAND_HEADING)),
    ],
  };
}

export function simulate(scenario: Scenario, end: number): Run {
  const setup = setupOf(scenario);
  const bus = setup.bus;
  const W = bus.width;
  const L = bus.length;
  const aisle = W / 2;
  const riders: Rider[] = setup.riders
    .filter((p) => p.kind !== "stay")
    .map((p) => ({
      kind: p.kind,
      lane: p.lane,
      laneX: setup.lanes[p.lane]?.laneX ?? p.home.x,
      k: p.k,
      col: p.col,
      queue: p.queue,
      home: p.home,
      dest: p.dest,
      start: p.start,
      away: p.away,
      side: p.side,
      x: p.home.x,
      y: p.home.y,
      path: [],
      phase: "wait",
      opacity: 1,
      heading: p.heading,
      stuck: 0,
      speed: 0,
      face: p.heading,
    }));

  // Where each waiting rider stands: queued along the aisle or on the sidewalk, in service order.
  const waitTarget = (p: Rider): Point[] => {
    const lane = p.lane;
    if (p.kind === "off") {
      const dir = Math.sign(p.home.x - p.laneX) || 1;
      const ahead = riders.filter(
        (q) =>
          q.lane === lane &&
          q.kind === "off" &&
          q.phase === "wait" &&
          (Math.sign(q.home.x - q.laneX) || 1) === dir &&
          q.start < p.start,
      ).length;
      const spot = p.laneX + dir * 0.5 * (ahead + 1);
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
    const ahead = riders.filter(
      (q) =>
        q.lane === lane &&
        q.kind === "on" &&
        q.phase === "wait" &&
        q.k < p.k &&
        q.col === p.col,
    ).length;
    const spot = p.queue[ahead];
    if (spot === undefined)
      throw new Error(`more riders ahead of rider ${p.k} than rows`);
    return [spot];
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

  const t0 = -LEAD;
  const lead = Math.round(-t0 / DT);
  const frames = lead + Math.ceil(end / DT) + 1;
  const tracks: Track[] = riders.map((p) => ({
    kind: p.kind,
    start: p.start,
    x: new Float32Array(frames),
    y: new Float32Array(frames),
    heading: new Float32Array(frames),
    opacity: new Float32Array(frames),
  }));
  // Riders who stay keep their places throughout, facing forward, or the aisle in a side-facing seat,
  // and nobody waits for them: riders getting off and on squeeze past any standing in the aisle.
  const still = (p: Point, heading: number): Track => ({
    kind: "stay",
    start: 0,
    x: new Float32Array(frames).fill(p.x),
    y: new Float32Array(frames).fill(p.y),
    heading: new Float32Array(frames).fill(heading),
    opacity: new Float32Array(frames).fill(1),
  });
  for (const p of setup.riders)
    if (p.kind === "stay") tracks.push(still(p.home, p.heading));
  const record = (i: number): void => {
    riders.forEach((p, j) => {
      const tr = tracks[j] as Track;
      tr.x[i] = p.x;
      tr.y[i] = p.y;
      tr.heading[i] = p.heading;
      tr.opacity[i] = p.opacity;
    });
  };
  // Through the lead, everyone holds their pose at 0.
  for (let k = 0; k <= lead; k++) record(k);
  for (let i = 1; i < frames - lead; i++) {
    const t = i * DT;
    for (const p of riders) {
      if (p.phase === "wait" && t >= p.start) {
        const lx = p.laneX;
        // Off the bus, a rider steps aside and walks away along the curb, in front of the crowds waiting to board,
        // but no farther back than the sidewalk drawn behind the bus,
        // so one leaving by the rear door fades out in sight rather than past the drawing's edge.
        // A rider getting on steps out of the crowd's front row to the curb, then walks along it to the door,
        // in front of the riders still waiting rather than through them.
        const out = 1.4 + p.away;
        const room = p.side > 0 ? L + BEHIND - RIDER_REACH - lx : out;
        const reach = Math.min(1, room / out);
        p.phase = "go";
        p.path =
          p.kind === "off"
            ? [
                { x: p.x, y: aisle },
                { x: lx, y: aisle },
                { x: lx, y: W + 0.5 },
                { x: lx + p.side * out * reach, y: W + 0.5 },
              ]
            : [
                { x: p.x, y: Math.min(p.y, W + 0.55) },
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
        p.face = p.kind === "on" ? -Math.PI / 2 : Math.atan2(0, p.laneX - p.x);
      }
      // Whoever has walked to a seat sits facing the way it does.
      if (p.kind === "on" && p.phase === "go" && p.path.length === 0) {
        const seat = bus.seats.find(
          (s) => s.x === p.dest.x && s.y === p.dest.y,
        );
        p.face = seat === undefined ? STAND_HEADING : seatHeading(seat, aisle);
      }
      let turn = p.face - p.heading;
      while (turn > Math.PI) turn -= 2 * Math.PI;
      while (turn < -Math.PI) turn += 2 * Math.PI;
      p.heading += Math.max(-TURN * DT, Math.min(TURN * DT, turn));
      if (p.kind === "off" && p.phase === "go" && p.path.length === 0)
        p.opacity = Math.max(0, p.opacity - DT * 0.8);
    }
    record(lead + i);
  }
  return { scenario, bus, dwell: dwellOf(scenario), t0, end, tracks };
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
  const f = Math.min(Math.max((t - run.t0) / DT, 0), last);
  const i0 = Math.floor(f);
  const i1 = Math.min(i0 + 1, last);
  const u = f - i0;
  const shift =
    tr.kind !== "off" && doorsClosedAt(run, t) ? driveAt(run, t) : 0;
  return {
    x: lerp(tr.x[i0] as number, tr.x[i1] as number, u) - shift,
    y: lerp(tr.y[i0] as number, tr.y[i1] as number, u),
    heading: lerpAngle(tr.heading[i0] as number, tr.heading[i1] as number, u),
    opacity: lerp(tr.opacity[i0] as number, tr.opacity[i1] as number, u),
  };
}
