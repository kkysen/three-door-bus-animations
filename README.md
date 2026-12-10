# Three-door bus animations

Animations of how a third door speeds up a bus stop:
the same stop, 20 riders off and 20 on,
at a two-door New Flyer Xcelsior 40 ft and a three-door Solaris Urbino 12,
timed by the TCQSM's rates for all-door boarding with fares paid off the bus.
It comes in two versions:
conservative, where one channel is the busiest both for getting off and for getting on,
and split, where those are different channels.

One simulation, `src/sim.ts`, and one drawing of it, `src/scene.ts`,
make all of these, so they cannot drift apart:

- `index.html`: the interactive page, with a switch between the versions and a time slider;
  `bun run build` writes it, its script inlined, to `dist/index.html`.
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

## Working on it

```sh
bun install
bun run typecheck
bun run fmt:check
bun run lint
bun test
bun run build && bun run shots dist/index.html .scratch/shots 1 4 8
```

`bun run fmt` formats the sources with `bun fmt`, and `bun run fmt:check` only checks them.
`bun run lint` runs `oxlint` on `src` and `scripts`.
The workflow runs all three checks before it builds.
`bun test` runs the simulation's tests, `src/sim.test.ts`,
and the end-to-end ones, `scripts/exports.test.ts`,
which build the page and the SVGs into `.scratch/test-exports` and need Chromium's headless shell and `ffmpeg`;
`bun test src` runs only the simulation's.
The workflow runs them too, before it builds.
`bun run shots` screenshots the built page on a desktop and a phone,
the given numbers of seconds after it loads.
The SVGs and the video set their text in Yaldevi,
which `scripts/font.ts` downloads, pinned and checked by its hash,
into `~/.cache/three-door-bus-animations`.
