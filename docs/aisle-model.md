# Rider motion: a planned, deadlock-free model

How `simulate` (`src/sim.ts`) moves riders, planned in `src/plan.ts`.
The rules here were agreed in discussion.
Built: the door service, the door types, and the plan of section 5.
Not built: section 6 and the squeezing in section 8; section 11 lists what is left.

## 1. What must always hold

1. Nobody walks through anybody: bodies, drawn as ovals with their headings, never overlap.
2. No deadlock, by construction: the plan is built in a fixed order,
   and each move waits only on moves already planned.
   Nothing is discovered by running the animation.
3. Each door's last rider off, and the dwell, are the TCQSM's, and every boarder is through before the doors close.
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
from the FAA's men's and women's medians (Human Factors Design Standard, App. B, items 24 and 7).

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

Xcelsior: front door slide-glide, so inward (Altoona); rear door a swing door, outward by indirect sources only.
Urbino 12: front inward, middle and rear plug, borrowed from Solaris's Urbino 18 electric sheet.
Trollino 12: all doors inward (the user).
Orders vary, so the page lets each bus's door types be chosen.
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

This gives each door's last time for getting off, and the dwell.
The plan spaces the riders between them evenly (5.2).
The dwell is the last door time plus the door closing, as now.

## 4. Where everyone starts

As now, with one change: riders who stay keep the aisle's center line clear while the numbers allow,
and fill standing room from the back first.
Riders getting off start where they would be riding: seated, or standing nearest their door.

## 5. The plan

Riders shift into position before the doors open, walk one-way arms of the aisle while they serve,
and settle after the doors close.
Every wait is on a rider earlier in a fixed order, so nothing is found by searching.

`α` and `β` are a door's seconds per rider off and on, standee time included.
`c` is its channels, `a` and `b` its riders off and on.
`E` is its last exit time, `F` when its own riders are all through, and `D` the dwell, all the TCQSM's and all unchanged.
`D` is the largest `F` of any door.
Times are from the doors being fully open.

### 5.1 Two rules it rests on

1. **A rider with nobody coming the other way walks at full speed,** 1.3 m/s, between seats too.
   The squeeze curve of section 2 is for two people passing,
   and an arm is one-way while it is in use, so nobody passes anybody.
   The walking speed's own source (section 7) is for an aircraft aisle.
   Between standers on both sides, a lone walker still goes sideways at 0.65 m/s.
2. **Riders may stop on the aisle line when nobody has to get past them:**
   the first ones out, before the doors open, and the last ones in, until the doors close.
   These stops are the spare places, so no knee space is needed.

### 5.2 Door times

- **Off:** rider `k` crosses at `k α / c`, except the last, who crosses at `E`.
- **On:** the last crosses at `F − 0.75`, and the others `β / c` apart before that,
  so a door starts boarding as soon as its own riders are off, whatever the other doors are doing.
  The 0.75 s puts the last boarder clear of an inward door's leaves as they start to close:
  0.7569 m in, against the 0.755 m needed.

**They fit at every door.**
The TCQSM's service gives `E ≥ α a / c` and `F ≥ (α a + β b) / c`, as that is the work its channels do.
So the first boarder crosses at `(α a + β) / c − 0.75` or later,
and the last exit but one at `α (a − 1) / c`.
The difference is at least `(α + β) / c − 0.75`, which is at least 1 s.
With no exits, the first boarder still crosses at 0.125 s or later, after the doors are open.

**A door waits for another door's exits only where they share the aisle.**
If riders getting off by another door are still in the stretch an arm's boarders walk into,
all the door's boarding moves later, just until the first boarder in each arm finds it clear.
Later boarders in the arm find it clear too.
Where a door's boarders go as far as the next door's way in, the two lines are timed to pass each other there,
so both doors move by the same amount: that of the one closer to `D`.
It never moves later than the last boarder crossing at `D − 0.75`, which section 5.5 shows always works.

**The last rider off** may be due out after boarding starts.
They wait 0.77 m inside the door, clear of the leaves, in the channel that boarders use later.
From there they need 0.853 s to the threshold, and the earliest exit is at 0.875 s, so nobody is in the leaves as they open.

### 5.3 Arms, places, and order

**Arms.** A door has one arm each way along the aisle, and each arm uses the channel on its side.
An arm carries one direction at a time: all its exits, then all its boarders.
A front door has only a rearward arm.

**Regions.** The aisle splits into regions between neighbouring doors, and one behind the last door.
Riders getting off are handed to doors in order along the bus, keeping each door's count.

**Places.** Each side of a row is a stack, reached from the aisle inward.
Standing places beside side-facing seats are right in front of the seats, one each, so they share the seats' rows.
On a grid of their own they would be partly in front of a seat in another row, and its rider would walk through them.
Riders who stay sit or stand behind the riders getting off, or behind the free places, in their stack.
Where a row has standing places on both sides of the line, at most one of those two holds a rider who stays.
Then a walker has full width and full speed.
With too few free places for that, the riders getting on and off use only the line and the wells in that region.
The Xcelsior doesn't need this rule, as its riders are at least 2.25 s apart when anyone stands.

**Order in an arm.**

- Off: nearest first. Everyone ahead of a rider has left, so the way is clear.
- On: farthest first, deepest in a stack first. Nobody passes anyone who has arrived.
  When the side places are full, the rest stop on the line, farthest first, and then in the well.

**The Xcelsior, boarding at the front only,** needs one exception,
since boarders bound past the rear door can't pass it until its exits are done.
Boarders go first to places in front of the riders still getting off,
then anywhere in front of the rear door, and past it once it is clear.

They wait on the line just short of the rear door until its last rider is off, then fill the rear from its far end.

**Where two arms meet,** at a row or at a door's lane, whoever crosses their door later waits until the other is in place:
in the well if nobody comes in behind them before they go, or else on the line short of the row.
At a one-channel door they let the next boarder go first instead, if that one goes the other way.

They go first only if they are through before the other comes, counting any wait of their own for someone else.
Each wait lasts until one of the riders planned before them is in place, and waits only grow, so this settles.

**Behind a rider of their own arm who waited,** a boarder stays in the well until that rider is off the line at their row,
as that rider is later than the door times alone would have them.

**Where two doors' exits meet,** in one row or in rows less than 0.355 m apart, they would step out together.
The one who leaves first sets out up to 0.7 s sooner and walks slower over the half nearer the door,
so both still cross at their times in 5.2.
A row split between two doors gives the rider nearest the aisle the turn that leaves first.

On articulated buses this never comes up (5.10).

**The last exit and the first boarder** come from different arms where they can, so each has their own channel.
Where they can't, that arm's boarders come in through the other channel.

**If no place is clear yet,** a boarder stops on the line, and the rest of their arm behind them.

### 5.4 Nobody runs into anybody

| Case                                                       | Needed | There is                                                                                            |
| ---------------------------------------------------------- | ------ | --------------------------------------------------------------------------------------------------- |
| Following at 1.3 m/s, 0.74 m apart                         | 0.57 s | 0.875 s, the least anywhere                                                                         |
| Same row, seats: the rider ahead is off the line           | 0.65 s | 0.875 s                                                                                             |
| Standing rows 0.38 m apart                                 | 0.56 s | 0.83 s                                                                                              |
| Any rows up to 0.48 m apart, someone standing              | 0.65 s | 0.75 s                                                                                              |
| Sideways between standers, Urbino (stops on the line only) | 1.14 s | 1.125 s at the front door, so use 1.14 s there: at most 0.1 s in all, and at least 0.375 s is spare |
| Sideways between standers and turning off, Xcelsior        | 1.92 s | 2.25 s                                                                                              |

Without standees at most 21 riders board the Urbino, so everyone gets a seat, or a stop on the line until one is reached.
The 0.875 s gap never meets rows 0.38 m apart.

Exits are the same walks run backward, so the same table covers them.

**No deadlock.** A rider waits only for riders earlier in their arm's order,
for exits on their arm, or, at a cut, for the arm in front.
Exits wait for no boarder. So no wait comes back to where it started.

### 5.5 Enough places, and arms clear in time

Two conditions depend on the counts:

- **Places:** in each region, the free side places, line stops, and wells hold the arms that use it.
- **Clearing:** where a boarding arm runs over places another door's exits used, those exits are done first.

Both are plain sums of a stop's counts, known before anyone is planned.
For a given number off and on, more riders staying only takes places away.
So it is enough to check each pair at the fullest bus, once with standees and once without.
That covers every load the page allows.
It takes every door's boarding at its latest, ending at `D − 0.75`.
A door boards sooner than that only once the other doors' exits are out of its way (5.2).

`.scratch/opus56/check.ts` did this for both buses, both versions, and every fare: 144,210 combinations, none failing.

| Closest case                                                    | Spare     |
| --------------------------------------------------------------- | --------- |
| Urbino, all doors: 77 aboard, 57 off, 55 on                     | 5.6 s     |
| Urbino, front door only: 35 aboard, 0 off, 42 on                | 4.0 s     |
| Xcelsior, all doors with card readers: 62 aboard, 58 off, 76 on | 13.5 s    |
| Xcelsior, front door only: 80 aboard, 33 off, 33 on             | 11 places |

This is a count, not a formula, so a new bus needs the check run again.

### 5.6 Before the doors open

Setup puts riders in random places, and the planner moves them before the first frame:

1. In each stack, riders who stay move behind riders getting off.
2. Riders who stay leave the line for the nearest place, trading with a rider getting off if none is free.
3. If a region has too few free places for its riders, riders who stay move to another region:
   the split that moves the fewest.
4. No two riders who stay face each other across the line, where there is another place for one.
5. Riders getting off who start past another door join the line to their own, or take a free place near it.
6. Riders on the line keep a body's width from each other, and from another door's rider beside them.

Everyone else stays where they were.

**A trade always works.**
It takes at most four people out of their places at once:
one in the way in each row (two on the bench), and one of the two trading.
The wells and the line stops between seats hold them, and one walker can pass someone standing there, two bodies in at least 0.61 m.
On a full Urbino there are six wells and four such stops, less four riders from the line and two stops at the rows in use: four.
On a full Xcelsior there are two wells, the line at the front door, and at least two line stops, less one rider: four.

### 5.7 After the doors close

Riders on the line and in the wells go to the places left, one at a time, the one nearest each place first.
If a free place is behind someone, that person moves into it and leaves theirs.
The bus is never over capacity, so everyone has a place.

### 5.8 What it costs

- **On a crowded bus, trades happen before the first frame,**
  so the page opens with some riders already moved from their random places (the user's choice, over a longer lead-in).
- **A one-way arm uses one channel.** All the Urbino's front-door boarders walk in through its rear half,
  at twice the rate per channel, except one at the end who stops in the other half.
- **Settling can outlast the drawing.** On crowded stops it takes up to about 25 s after the close, and the run ends after 6 s.
  By then the bus has pulled 15 m ahead, out of the drawing.
- **A full Urbino with a few riders off** can leave someone standing on the line, whom others pass sideways.

### 5.9 What is argued, and what is checked

- 5.2 to 5.4 are arguments from the TCQSM's service and the walking speeds.
- 5.5 is arithmetic over every load.
- 5.6's trades happen before the first frame, so nobody sees whether they could be walked.
- The rules in 5.3 for waiting and meeting came from running the planner over many loads and fixing what it found.
  `src/plan.test.ts` repeats that for a smaller set: riders on the line stay 0.35 m apart, as the closest rows are 0.36 m apart.
- On articulated buses, 5.10 replaces those meeting rules with an argument.
- No 2D check was made.

### 5.10 Articulated buses: each door has its own stretch of the aisle

The pairwise rules of 5.3 for two doors' riders meeting don't hold for every load:
setting one rider out sooner can put them on the heels of the rider before them.
So on articulated buses, two doors' riders going the same way through the doors (all off, or all on) never share any of the aisle.

**The rule.** Each region between two doors is cut once for getting off, and once for getting on.
The door before it uses only rows up to the cut, and the next door only rows 0.355 m or more past it.
The rows between the two hold only people who stay, or nobody.
Every stretch includes its door's own lanes, and is 0.355 m clear of the next door's lanes too.

**Riders of two doors never meet.**
A rider getting off walks from their row to their door's lane, and one getting on from the lane to their row or stop.
Both ends are in their door's stretch, and the walk between them along the line never turns back, so all of it is in the stretch.
Two doors' stretches are at least 0.355 m apart, so at every moment the riders are too.
This uses no times, so it holds whatever the loads, fares, and speeds.

**Riders of one door never meet, getting off.**
Within an arm they go nearest first, and cross the door a fixed time apart.
Each walks the same line at the same top speed at each point, starting from rest,
so the one behind passes any point at least that time after the one ahead.
That time is 0.65 s or more, all that any row in 5.4 needs at full speed.
Nobody sets out early.
A door's two arms end at its own lanes, and take turns at the same spacing.

**Riders of one door never meet, getting on.**
These are the same walks run backward: farthest first, the same time apart (5.4).
With no other door's boarders in their stretch, they never wait for one.
Nobody stops on the line or in the well while a place beside the line is left in their arm,
so nobody later has to walk past someone standing there; they wait for the row to clear instead.

**Riders getting on and riders of another door getting off** may use the same rows, at different times.
A door's boarding waits until its first boarder in each arm finds the way clear (5.2), at the latest ending at `D − 0.75`.
That this is late enough is the arithmetic of 5.5, not a proof for any bus.
With front-door boarding, there is one line of boarders and so no second stretch;
they wait short of a door still letting riders off, as in 5.3.

**The cuts always exist.** This is a matter of counts, done before anyone is planned:

- _Getting off._ People who stay trade places with riders getting off before the first frame (5.6),
  so any split of the riders between stretches with enough places can be staged.
  The planner takes the one that changes the fewest riders' doors, then moves the fewest riders.
- On a very full bus, with nobody to trade with, a door's exact number may need part of a row.
  Then up to four riders first stand on the line in their own door's stretch, where they are the first out of their arm.
  If that isn't enough, one or two riders use the next door instead.
  That door's last rider still leaves at `E`, and its riders come evenly spaced before that, never under 0.65 s apart, so no waiting time changes.
- _Getting on._ Boarders a stretch has no place for stop on the line or in the well, as in 5.3, and find a place after the close.
  If a stretch is still short, people who stay move out of it, first into the rows between stretches.
- With more than 90 getting on the Xcelsior 60, or 104 the 49-seat Urbino 18,
  the front door's share would not fit in front of the second door, so the page doesn't allow it.

The planner throws an error if there is no cut, rather than letting two doors' riders meet.
`src/plan.test.ts` checks the stretches themselves, 0.355 m apart, on every articulated stop it plans.

The two shorter buses keep the rules of 5.3, which are checked and not proven:
on a full Xcelsior 40 where everyone gets off, a clear cut would move 8 riders to the other door.

## 6. Making room: step aside, push in, step off

The plan of section 5 needs only trades before the doors open (5.6) and moving deeper after they close (5.7).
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
- Following: stop at 0.26 m behind the rider ahead (same source), as a constant `GAP` of 0.74 m between centres.
- Squeezing past someone: the curve in section 2. Alone, full speed, or 0.65 m/s sideways between two standers (5.1).
- Riders getting off start early enough instead of rushing; the `WALK * 1.6` rush goes away.
- Accelerating and turning as now (`STRIDE`, `TURN`).

## 8. Display

The plan becomes the same per-frame tracks the scene, page, and SVG export already read,
so they don't change.
While squeezing, both riders turn their shoulders toward each other and shift sideways by what the width allows.
Door leaves animate by type: swinging into the well, swinging out, or plugging out and along.

## 9. Tests

End-to-end over both buses (three with the Trollino), every fare and channel setting, and loads up to full:

1. Riders on the aisle line keep 0.35 m apart along it, in 1D only.
2. Everyone reaches their final place once settled; nobody is left mid-aisle.
3. Every boarder is through their door at their time in 5.2, before the close.
4. Everyone aboard is clear of the door as it closes.
5. The dwell matches the door times of section 3.
6. Planning one stop takes under 50 ms.

## 10. Still open

1. A direct source for the Xcelsior's rear door direction and for the 2023 Urbino's door types.
2. The Trollino 12's seats and capacity for Vancouver's order:
   none found in TransLink's or Solaris's public pages,
   so it copies the 2023 Urbino 12's 21 seats and 56 standing, flagged on the page as borrowed.
3. Level boarding: a setting per bus on the page, or one for the stop?

## 11. What is left

1. The Trollino 12 as a third bus.
2. Level boarding (section 6).
3. Squeeze display (section 8).
