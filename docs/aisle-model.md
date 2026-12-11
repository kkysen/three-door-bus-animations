# Rider motion: a planned, deadlock-free model

Replaces the per-frame reactive motion in `simulate` (`src/sim.ts`).
The rules here were agreed in discussion; this is the design to build from.

## 1. What must always hold

1. Nobody walks through anybody: bodies, drawn as ovals with their headings, never overlap.
2. No deadlock, by construction: the plan is built in a fixed order,
   and each move waits only on moves already planned.
   Nothing is discovered by running the animation.
3. Every boarder is through their door at their TCQSM time, before the doors close.
   Finding a seat or a place to stand may go on after the close, and while the bus moves.
4. Nobody is in an inward-opening door's sweep when it closes.
5. The plan for one stop takes milliseconds, so the page can replan on every setting change.

## 2. Geometry

**The aisle is one-dimensional.**
It runs along the bus at the aisle's center, from behind the driver to the rear bench.
At each point `x` it has a free width `w(x)`:
the gap between the seats (with their knees) on either side,
or the full floor width in open standing areas and door wells,
minus anyone standing there at that moment.

**Places are pockets off the aisle,** each at a fixed `x`:
seats (window seats behind aisle seats), standing spots,
seat knee space (a temporary pocket, only while the bus is stopped),
and each door's well (the floor between the door and the aisle).

**Bodies** are ovals, the same size for everyone:
shoulders about 0.48 m across and 0.28 m deep,
the FAA's men's and women's medians (Human Factors Design Standard, App. B, items 24 and 7),
weighted by the share of riders who are women (source still to find; APTA's rider surveys).
The size is stored per rider, so it can vary later.

**Passing**, from `w` where two riders meet:

- `w ≥ 2 × 0.48` (about 0.96 m): pass side by side at full speed.
- `2 × 0.28 ≤ w < 0.96` (0.56 to 0.96 m): both turn sideways and squeeze past,
  slowed in proportion to how narrow it is (our curve: full speed at 0.96 m, half at 0.56 m).
- `w < 0.56`: no passing; that stretch is single-file.

The aisle between seats is 0.61 to 0.645 m (our traced seats), so riders squeeze there.
These thresholds are ours, from body sizes; nobody publishes them.

**Doors** each get a type:

- inward (glide, slide-glide, or folding): leaves sweep into the well, so it must be clear at the close;
- outward swing or plug: riders may stand up to the door.

Known so far: Xcelsior front door slide-glide (Altoona), rear door a swing door, outward by indirect sources only;
Trollino 12 all doors inward (the user);
Urbino 12, 2023 electric, still unknown.
The animation draws each door's leaves moving their real way.

## 3. Who goes through which door, and when

Per door, not per channel: riders choose a door, never a channel.

**Shares.** Exhibit 6-49 is calibrated per channel, so it is read at the bus's channel count;
the busiest door gets the busiest channel's share for each of its channels,
and the other doors split the rest evenly
(Urbino and Trollino, 6 channels: 50%, then 25% and 25%; Xcelsior: unchanged).
The even split of the rest (12.5% a channel rather than the note's 15%) is our rule.

**Same or split.** "Same" makes the busiest door for getting off the busiest for getting on too;
"Split" makes them different doors.
Xcelsior: same at the rear door; split off at the rear and on at the front.
Urbino and Trollino: same at the middle door; split off at the middle and on at the front (our choice).

**Service at a door.** One line of riders getting off and one of riders getting on.

- Each channel takes the next rider getting off as soon as it is free.
- Once nobody is left waiting to get off, a free channel takes the next boarder,
  even while the other channel finishes its last rider getting off.
- The 20% two-way penalty applies only to riders served
  while someone goes the other way through that door (our reading of the TCQSM's count-based rule).
- Service times are the TCQSM's: alighting, boarding by fare, +0.5 s with standees.

**Front-door boarding** is the exception, following the TCQSM:
the front door is mostly for getting on, and riders getting off mostly use the rear doors.
People follow this loosely, so, as the TCQSM assumes, 25% of riders getting off use the front door's non-farebox channel
while boarding goes on at the same time through the other channel,
and boarders take both channels once riders stop getting off there.

This gives each rider a fixed door time: when they pass through the door.
The dwell is the last door time plus the door closing, as now.

## 4. Where everyone starts

As now, with one change: riders who stay keep the aisle's center line clear while the numbers allow,
and fill standing room from the back first.
Riders getting off start where they would be riding: seated, or standing nearest their door.

## 5. The plan

The plan is a list of moves.
A move is one rider going from one place to another along the aisle,
with a start time, a speed profile, and the stretch of aisle it uses over time.
Moves are planned in this priority order, each against the moves already planned:

1. **Riders getting off,** by door time.
   Each is planned backward from their door time:
   they leave their place late enough not to stand in the aisle long,
   early enough to reach the door at their time.
   Riders between two doors are split so the front ones use the front door and the rear ones the rear door,
   so riders getting off never meet head-on.
   A window rider's aisle neighbour, if staying, steps into the aisle or knee space and back.
2. **Riders getting on,** by door time, each planned forward from it:
   - to a free seat they can reach without passing anyone standing, if any;
   - otherwise to the standing place nearest their door, pushing the standing line further in (section 6).
3. **Riders who stay** move only when a planned move needs their place:
   they step aside (section 6) and back, or are pushed further in.

**Reservations.** Each planned move reserves the aisle stretch it occupies over time,
with its direction and its body width.
A later move may share a stretch only where the width allows passing (section 2);
otherwise it waits at the last place before that stretch,
which is single-track: one direction at a time, claimed whole before entering.

**Why it can't deadlock.**

- Planned moves are fixed, so a later move only ever waits for earlier ones, never the reverse.
  A waiting cycle would need an earlier move to wait for a later one, which planning never does.
- A later move can always wait where it is, unless an earlier move needs that spot.
  That case is a displacement (section 6), planned as part of the earlier move.
- A displacement always has somewhere to go, because riders aboard never exceed the bus's places (section 6).
- Riders getting off finish before boarders at the same door start, except at the single overlap of section 3,
  and riders getting off never meet head-on.

The planner asserts these as it goes, so a broken assumption is a failed test, never a stuck animation.

## 6. Making room: step aside, push in, step off

When a planned move needs to pass or reach a spot where someone is in the way:

1. The person in the way steps into a free pocket beside them:
   an empty seat or standing spot, or seat knee space while stopped; back once the mover has passed.
2. Otherwise the standing line is pushed further in:
   everyone standing between the spot and the nearest free place deeper in shifts one place along.
   Seats count as places: someone pushed may sit.
3. Otherwise, at a level-boarding stop only and only riders near a door:
   they step off onto the sidewalk and back on after.
   At a level-boarding stop this comes before pushing in (the user's order).

"Level boarding" becomes a property of the stop, off by default.

Pushing always ends at a free place, because the bus is never over capacity.

## 7. Speeds

- Walking: 1.3 m/s (`WALK`; Engelmann et al. 2020 model 1.34 m/s for an aircraft aisle).
- Following: stop at 0.26 m behind the rider ahead (same source).
- Squeezing: the curve in section 2.
- Riders getting off start early enough instead of rushing; the `WALK * 1.6` rush goes away.
- Accelerating and turning as now (`STRIDE`, `TURN`).

## 8. Display

The plan becomes the same per-frame tracks the scene, page, and SVG export already read,
so they don't change.
While squeezing, both riders turn their shoulders toward each other and shift sideways by what the width allows.
Door leaves animate by type: sliding into the well, swinging out, or plugging out and along.

## 9. Tests

End-to-end over both buses (three with the Trollino), every fare and channel setting, and loads up to full:

1. No two ovals overlap in any frame.
2. Everyone reaches their final place by the end; nobody is left mid-aisle.
3. Every boarder is through their door at their door time, before the close.
4. Nobody is in an inward door's sweep at the close.
5. The dwell matches the door times of section 3.
6. Planning one stop takes under 50 ms.
7. Nobody walks through an aisle stretch narrower than a squeeze while someone faces them.

## 10. Still open

1. Women's share of riders: a source.
2. The Xcelsior's rear door direction; the 2023 Urbino's door types.
3. The Trollino 12's seats and capacity for Vancouver's order:
   none found in TransLink's or Solaris's public pages,
   so it copies the 2023 Urbino 12's 21 seats and 56 standing, flagged on the page as borrowed.
4. Level boarding: a setting per bus on the page, or one for the stop?

## 11. Order of work

1. Door service per door (section 3), with its tests: changes dwell numbers, so first, alone.
2. Door types in the bus data, and their animation.
3. The planner (sections 4 to 7) replacing the motion in `simulate`, with the tests of section 9.
4. Squeeze display.
5. The Trollino 12 as a third bus.
6. Page notes: our rules, with sources.
