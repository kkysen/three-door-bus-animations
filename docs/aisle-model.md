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

A greedy 1D plan whose correctness follows from how it is built:
riders are planned one at a time in a fixed order, each only against riders already planned,
and every wait it needs is known from that order, never found by searching.
Nothing is checked after the fact to find conflicts.

### 5.1 Facts it rests on

1. **Opposite directions always pass.**
   No stretch on our buses is single-file:
   the narrowest are 0.645 m (Xcelsior) and 0.610 m (Urbino), against 0.56 m.
   This is a property of each bus's seats, asserted once per bus (and for any bus added later).
2. **Speed depends only on position.**
   Squeeze stretches slow everyone in them, whoever else is there,
   and riders who stay standing on the aisle line slow passers (slow zones, fixed before planning).
   A walker paused in the aisle slows nobody beyond the stretch's own squeeze speed.
3. **One rule between walkers:** the same direction keeps a constant `GAP` = 0.74 m centre to centre
   (0.26 m free between bodies however they face: 0.48 m across the shoulders + 0.26 m), and nobody overtakes.
   The gap is constant so that the bound below only ever moves forward.
4. **Each aisle leg goes one way,** from its entry point to its exit point.
   A leg of zero length (the rider's row is at their door lane) counts as going both ways.

All times are on the frame grid (`DT`); door times are rounded to it.

### 5.2 Blocking and the clamp

Each planned rider has a **blocking position** on every frame, in its direction of travel,
that only ever moves forward:
in the aisle, where it is; outside it, a fixed point or no limit, as the batch rules below say.

A new rider's **leaders** are the planned riders going the same way whose legs overlap its own within `GAP`.
Each frame the new rider moves as far as its speed allows
(speeding up and slowing down at `STRIDE`),
but never past the nearest leader's blocking position minus `GAP`.
If that bound is behind its entry point, it waits in its pocket: seat, standing spot, or door well.

**Why it can't fail.**

- **No conflicts:** of two same-direction riders with overlapping legs, the one planned second
  stays at least `GAP` behind the first on every frame; opposite directions never conflict (fact 1).
- **Always feasible:** blocking positions only move forward, so standing still never breaks the bound,
  and every leader's limit ends at a finite time.
- **No deadlock:** each rider waits only on riders planned before it.
- **Cost:** riders × frames × leaders: milliseconds.

### 5.3 Riders getting off: backward in time

Planned with time running backward.
Running a valid plan backward gives a valid plan:
the gap compares positions at the same moment, and speed limits are the same both ways.

Backward, each rider starts in their door's well, in their line (5.7), at their door time,
waits there while blocked, walks the aisle to their row, and steps into their place.
Their blocking, within this batch:
their lane point before they enter (backward), their position while walking, no limit once at their row.
Read forward: riders not yet up are passed (standers never block, section 2),
and a rider stepping out behind someone already past is at least `GAP` behind them.

**Lines.** Each door has one waiting line per side:
riders whose row is in front of the door's lane wait on the front half of the well, riders from behind on the rear half,
and a rider whose row is at the lane in the front line, counted as walking toward the rear like the rest of it.
Everyone in a line walks the same way, toward the lane, so their legs overlap and they reach the line in their aisle order.

**The order.** Under the clamp (5.2), of two same-direction riders with overlapping legs,
the one planned later is ahead in the aisle on every frame, read forward.
Two rules are required; a third picks among the riders they leave free.

1. **Required, in each line:** the later door time first;
   at equal times (two channels' turns coinciding), the rider deeper in their row first, that is, farther from the aisle line;
   then by position.
   So the rider with the earlier door time is ahead in the aisle, reaches the line first, and leaves first:
   each line is first in, first out, with no wait of its own.
2. **Required, in each row:** a rider whose place is in another's way (5.5) after them.
3. **Preferred, within each walking direction:** the larger projected time first.
   A rider's **projected time** is their door time
   plus the free walking time (at fact 2's speeds) from their door's lane on to the end of the aisle they walk toward:
   the time they would reach that end, walking on freely.
   Comparing it orders riders by when they would pass any fixed point of the aisle.
   So the rider planned later, who must stay ahead, is the one who would get there first anyway.
   Within one line it is rule 1's order.

Each step plans, among riders whose required predecessors are all planned,
the one with the largest projected time among those walking toward the front, or if none is ready, among those walking toward the rear.
Riders walking opposite ways never constrain each other's motion (fact 1), so which direction goes first is free.

**The required rules never loop.**
Along every required edge, the door time never rises:
rule 1 by definition, and rule 2 because setup gives the rider in the way a door time no later than the other's (setup rule 2 of 5.6).
At equal door times, every edge goes from the deeper rider to the shallower one, or by position:
rule 1 by its tie-breaks, and rule 2 because the rider in the way is always nearer the aisle line.
So every edge goes strictly down the ordering by door time, then depth, then position, and some rider is always ready.

**Why it can't fail.**
The clamp is feasible in any order: a blocked rider waits in their well.
The order's two waits are also met by waiting longer in the well (backward), so always possible:

- **Leaving a row in order:** a rider whose place is in another's way (section 5.5) leaves before them.
  The rider in the way is planned after them (rule 2), so its wait is one more wait, never a deadline.
- **Leaving a line in order:** holds by itself, from rule 1 and the clamp.

The preferred rule only decides how early riders get up and how long they wait in the well,
never whether the plan works.
Where two doors' walks touch, it lets whoever would naturally reach the meeting point first go first,
rather than the later door time (the old order) or the rearmost row.

Read forward: every door time is met exactly;
a rider held up arrives early and waits in the well;
one whose start falls before the first frame is already walking at frame 0.

### 5.4 Riders getting on: forward in time

Planned after every rider getting off, with time running forward, in two passes:
places first (5.5), then motion.
Each comes through the door at their door time, waits in the well while blocked or until their place is free,
then walks the aisle to their row and into their place.

How riders getting off block them (their own, forward version):
their row before they get up, their position while walking, no limit once in the well.
A boarder's blocking: their lane point before they enter the aisle, their position while walking,
no limit once seated or in their standing place.

**The order.** Under the clamp, read forward, of two same-direction riders with overlapping legs,
the one planned earlier is ahead in the aisle on every frame.
Two rules are required; a third picks among the boarders they leave free.

1. **Required, in each channel:** by door time, so boarders enter the aisle in the order they came through the door.
2. **Required, in each row:** a boarder whose place is in another boarder's way (5.5) after them.
3. **Preferred, within each walking direction:** the smaller projected time first.
   A boarder's **projected time** is their door time
   minus the free walking time (at fact 2's speeds) from the end of the aisle they walk away from to their door's lane:
   the time they would have passed that end, had they walked the whole way freely.
   As in 5.3, comparing it orders boarders by when they would pass any fixed point of the aisle,
   so the boarder planned earlier, who stays ahead, is the one who would get there first anyway.

Each step plans, among boarders whose required predecessors are all planned,
the one with the smallest projected time among those walking toward the rear, or if none is ready, among those walking toward the front.
A boarder's direction is known from the places pass, which runs before any motion is planned.

**The required rules never loop.**
Both go strictly forward in the places pass's order:
rule 1 because that pass goes by door time, and rule 2 because a boarder only takes a place in another's way
once that place is taken (5.5), so by a boarder earlier in the pass.

**Why it can't fail.**
The clamp is feasible in any order: a blocked boarder waits in the well.
Their place's free time is exact when they are planned:
every rider getting off is planned, and so is every boarder whose place theirs is in the way of (rule 2).
The preferred rule only decides how long boarders wait in the well, never whether the plan works.

### 5.5 Places

Each place has a **way set**: the places between it and the aisle, by the setup's `inWay`
(the aisle seat of a window seat; on the rear bench, the middle seat for the others).
A place on the aisle line is in no way set: a rider standing there is in the aisle, passed under the 1D rules.
A place is free from the latest of:
its holder's leaving time, the leaving time of every place in its way set,
and the time the holder of any place it is in the way of is seated.
A place whose way set holds a rider who stays, or a boarder, is never free.

**The places pass** goes through boarders by door time (ties by channel, then turn).
A place is **open** to a boarder when nobody holds it for good,
its way set holds nobody for good (else it is never free),
and every place it is in the way of is already held for good:
by a rider who stays, or by a boarder earlier in the pass.
So a row fills from its deepest place outward, and no place is ever left behind a boarder in its way.
Each boarder takes, among open places, the one setup's preference order picks
(seats first, nearest their channel, as now),
counting a place as free if it is free by the earliest time the boarder could reach it,
that time estimated from the free walk alone, and a place in a boarder's way counted free once that boarder could be seated.
The estimate only picks the place; the motion pass waits for the exact free time.
Waiting only delays them, so they never wait in the aisle for a place.
If nothing is free by then, they take the open place free soonest and wait in the well for it.

**Some place is always open.**
The bus is never over capacity, so some place is not held for good.
Of those, the deepest in its row has every place it is in the way of deeper, so held for good,
and it is open unless a rider who stays is in its way set.
So some place is open unless every place not held for good is behind a rider who stays (an empty window seat beside one);
then section 6's step-aside is needed, and the planner throws rather than guess.

### 5.6 Setup changes

1. **Boarders' places are chosen in the planner (5.5),** not in setup.
2. **Each channel takes riders getting off from its own side of the door, nearest first, by door time** (the end of each turn).
   A door's turns, their times, and their channels stay as section 3 hands them out;
   only who takes each turn changes.
   Each side's line (5.3) goes to the channel on that side,
   and once a side has nobody left to get off, its channel helps the other side, as section 3's pooling already does.
   Since each channel still takes the next rider as soon as it is free, the door times and the dwell don't change.
   So a rider only crosses to the other side's channel when nobody is left in that side's line, and crosses nobody (5.7).
   Within a row, the rider in the way gets the earlier turn (or an equal one, when two channels' turns coincide);
   a row's riders are all on one side, so this is the side's own nearest-first order.
   Ordering by the end rather than the start keeps this true when two channels serve at different speeds
   (the two-way penalty on one of them), so 5.3 rests on it by construction.
   If a row's riders getting off are split between two doors, the rider in the way takes the earlier of their two turns,
   swapping doors with the other (same places, same counts per door).
3. **A rider who stays and stands in the way of a seat of a rider getting off trades places with them:**
   the one who stays sits, and the one getting off starts standing there.

### 5.7 Waiting in the well

Waiters form first-in, first-out columns along the door's line:
for riders getting off, one per side of the door (5.3); for riders getting on, one per channel.
A waiter's place in their column is exact from the times:
the number of riders in the same column who arrived before them and are still waiting.

- Riders getting off: each column runs from the door along its own half of the well, its front at the door.
  The rider at the front of each column goes through the door at their door time, by the channel of their turn.
  That is their own side's channel, unless their side's channel is helping after the other side ran out (5.6),
  and then the half of the well they cross is empty.
  From the moment the other side's line is empty for good, a column's front is two wide, one place at each channel:
  its first two waiters stand at the door, the one with the helping channel's turn in the empty half,
  and the rest follow one place back each.
  So two channels' turns that coincide (both taking this column's riders) let two riders leave at once.
  The two may sidestep past each other in the well to reach their places; this is the only crossing left, within one line.
  The one exception is the front door's 25% (section 3), which has a single channel for getting off:
  a rider from in front of its lane crosses the boarders' channel to reach it, as the TCQSM's two-way flow does there.
- Riders getting on: the front is at the aisle end,
  and every place is clear of an inward door's sweep, reached straight from the door.
- No column is capped: past the well, it continues on the aisle line within the door's full-width stretch
  (a column of riders getting off on its own side of the lane),
  where standing blocks and slows nobody.

## 6. Making room: step aside, push in, step off

The plan of section 5 never needs these, given its setup changes (5.6).
They are the agreed rules for when it does, e.g. riders who stay pushed further in by a fuller bus.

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
- Following: stop at 0.26 m behind the rider ahead (same source), as a constant `GAP` of 0.74 m between centres (5.1).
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
