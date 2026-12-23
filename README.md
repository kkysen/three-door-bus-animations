# Three-door bus animations

Animations of how a third door speeds up a bus stop:
the same stop, 20 riders off and 20 on,
at a two-door New Flyer Xcelsior 40 ft and a three-door Solaris Urbino 12,
timed by the TCQSM's rates for all-door boarding with fares paid off the bus.
Its busiest channel comes two ways:
same on/off, where one channel is the busiest both for getting off and for getting on,
and different on/off, where those are different channels.

One simulation, `src/sim.ts`, and one drawing of it, `src/scene.ts`,
make all of these, so they cannot drift apart:

- `pages/index.html`: the main page, the interactive bus stop, comparing any number of buses, each with its own riders, fares, and busiest channel,
  on one time slider, its settings in its URL;
  `bun run build` writes it, its script and the shared style `pages/common.css` inlined, to `dist/index.html`,
  served at `/`.
  On a phone, the time slider and bars stay at the top of the screen, each bus's controls open over the bottom of it from a button,
  and held sideways, the buses are side by side.
- `pages/door-channels/index.html`: the door channels animation on its own page, with the same `embed` flag and height message,
  written to `dist/door-channels/index.html`, served at `/door-channels/`.
  The main page links to it from a button by its title and wherever it mentions door channels.
- `pages/bus-stop/index.html`: redirects `/bus-stop/`, where the bus stop used to be, to the main page,
  keeping the settings in its URL, so old links and embeds still work.
- `scripts/version.ts`: the version in the corner of each page, hidden when embedded:
  `major.minor` from `package.json`, then the number of commits.
  Tapping it shows the commit and its date.
- `bus-stop.svg`, `bus-stop-split.svg`, and `door-channels.svg`: self-contained animated SVGs,
  for an `img`, GitHub's Markdown, and Squarespace,
  the bus stop's in both versions;
  `bun run svg [outdir]` writes them, to `dist/` by default.
  What draws when animation is ignored, as `typst` does, is the still frame for a PDF.
- `bus-stop.mp4` and `bus-stop-split.mp4`: the bus stop as 1080 by 1350 videos for social media,
  their text set larger than the SVG's to read on a phone;
  `bun run mp4 [outdir]` renders them with Playwright and `ffmpeg`, to `dist/` by default.
- `bus-stop.gif` and `bus-stop-split.gif`: the same frames as 810 by 1,013 GIFs, which Google Docs plays;
  `bun run gif [outdir]` renders them.

Every push and pull request builds all of them,
and a push to `main` deploys them to GitHub Pages.
None of them is committed.

## The page's settings

The page's URL sets its buses, one `b` per bus, in order,
each six fields separated by dots:

```
?b=xd40.20.20.20.off.c&b=urbino.20.20.20.off.c
```

1. The bus: `xd40`, the New Flyer Xcelsior 40 ft; `urbino`, the Solaris Urbino 12;
   or, articulated, `xd60`, the New Flyer Xcelsior 60 ft,
   and `urbino18` and `urbino18-42`, the Solaris Urbino 18 with 49 seats and with 42.
2. Riders on board as it arrives, including those getting off.
3. Riders getting off.
4. Riders getting on.
5. The fare policy: `off`, fares paid off the bus; `tap`, a reader at every door;
   or `front-` and the method riders pay by at the front door:
   `visual`, `ticket`, `cash`, `validator`, `magstripe`, or `smart`.
6. The busiest channel: `c`, same on/off, or `s`, different on/off; ignored with `front-`.

A field missing or not understood takes its default, `xd40.20.20.20.tap.s`,
and the riders are kept within the bus:
those getting off at most those on board, nobody over its capacity,
and at most 90 getting on an `xd60`.
With no `b`, the page shows `xd40` and `urbino` with their defaults.
Changing a setting on the page rewrites its URL, so it can be copied to share the comparison.

### What the buses would save

Under the buses, the page works out what replacing New York's buses would save riders in a year, in `src/savings.ts`:
its standard buses, if all were like the first standard bus shown, with each other one shown,
and its articulated buses likewise.
With one replacement of each size, it adds them up.
Today's articulated buses, when the first is an `xd60`, are 46% Nova LFS Artics,
which the page doesn't show but counts, with two channels at the front door.
Its choices are in the URL too, each left out when it is ours:

- `year`: the year of the National Transit Database's ridership, `2019` to `2025`, by default `2025`.
- `stops`: how riders use the doors: `range`, from different on/off to same on/off, the default;
  `own`, as each bus is set; or `report`, the two cases of ETA's report "Three Doors Open".
- `slowdown`: a flag, the report's 20% on its "same stops" times; used only with `stops=report`.
- `bothfares`: a flag, the report's span from all prepaid to all tap, in place of each bus's fares.
- `byfleet`: a flag, the report's 74% share of the savings from standard buses, by number of buses,
  in place of our 60%, by the miles each size runs and the riders it holds.
- `narrowdoors`: a flag, the report's one channel at every door of today's articulated buses, Novas too.
- `value`: what an hour of a rider's time is worth, in whole dollars, by default `39`.

`year=2019&stops=report&slowdown&bothfares&byfleet&narrowdoors` is the report's method,
which `src/savings.test.ts` checks against its published table and hours.

### Embedding

`embed` shows only the comparison, without the page's title, door channels button, savings, notes, and downloads,
and `lock` hides each bus's controls and the buttons to add and remove buses,
showing each bus's settings in words instead, for a fixed figure.
Both are flags, taking no value: `?embed&lock&b=xd40.20.20.20.off.c`.

In a frame, the page posts its height to the page around it whenever that changes,
as `{ type: "three-door-bus:height", height }`, `height` in CSS pixels.
This sizes each frame on a host page to fit, however many it has,
with the page's deployed URL in place of `index.html`
(`door-channels/index.html?embed` works the same, and takes no other flags):

```html
<iframe
  src="index.html?embed&b=xd40.20.20.20.off.c&b=urbino.20.20.20.off.c"
  title="Bus stop"
  style="width: 100%; border: 0"
></iframe>
<script>
  addEventListener("message", (e) => {
    if (e.data?.type !== "three-door-bus:height") return;
    for (const f of document.querySelectorAll("iframe"))
      if (f.contentWindow === e.source) f.style.height = `${e.data.height}px`;
  });
</script>
```

## Recording how full buses are

`scripts/record-bus-feed.ts` saves the MTA's public live bus feed once a minute, through January 17, 2027.
The feed has each bus's fleet number and, for many, its count of riders,
which will show how full New York's standard and articulated buses really run.

The file works on its own, on any computer that stays on and awake:

1. Install [Bun](https://bun.sh).
2. Put `record-bus-feed.ts` in a folder, and open a terminal there.
3. Run `bun record-bus-feed.ts`, and leave the terminal open.

It saves into a `bus-feed` folder beside it, or one named after the command.
A minute that fails is skipped, and it can be stopped with Ctrl+C and started again at any time.
Recordings from several computers can be copied into one folder.

`bun scripts/bus-loads.ts <folder> [first day] [last day]` then gives each size's average riders aboard,
and the share of the savings standard buses would give with them.
Use ordinary weeks, from `2027-01-04`: the first recordings are over the holidays.
It also says how much of the time each size gave a count,
which matters as many of the older articulated buses never do.

## Working on it

```sh
bun install
bun run typecheck
bun run fmt:check
bun run lint
bun test
bun run build && bun run shots dist/index.html .scratch/shots 1 4 8
```

`bun run dev [port]` builds the pages and serves `dist/` at `http://127.0.0.1:8137/` by default,
rebuilding whenever a file in `pages/` or `src/` changes and reloading every open page.
`bun run fmt` formats the sources with `bun fmt`, and `bun run fmt:check` only checks them.
`bun run lint` runs `oxlint` on `src` and `scripts`.
The workflow runs all three checks before it builds.
`bun test` runs the simulation's tests, `src/sim.test.ts`,
and the end-to-end ones, `scripts/exports.test.ts`,
which build the page and the SVGs into `.scratch/test-exports` and need Chromium's headless shell and `ffmpeg`;
`bun test src` runs only the simulation's.
The workflow runs them too, before it builds.
`bun run shots` screenshots the built page on a desktop and a phone,
the given numbers of seconds after it loads,
and fails if the page scrolls sideways;
a query string after the page's path, quoted, is passed to it, as in
`bun run shots 'dist/index.html?b=xd40.40.20.20.off.c' .scratch/shots 4`.
The SVGs and the video set their text in Yaldevi,
which `scripts/font.ts` downloads, pinned and checked by its hash,
into `~/.cache/three-door-bus-animations`.
