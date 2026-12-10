// The interactive page: both buses at the same stop on a shared clock, and the door channels figure.

import {
  type Attrs,
  busFrame,
  busScene,
  channelFrame,
  channelScene,
  type El,
  serialize,
} from "./scene.ts";
import {
  scenarioOf,
  type BusKey,
  endOf,
  type Run,
  simulate,
  VERSIONS,
  type Version,
} from "./sim.ts";

function need<T extends Element>(
  root: ParentNode,
  selector: string,
  type: { new (): T },
): T {
  const found = root.querySelector(selector);
  if (!(found instanceof type)) throw new Error(`missing ${selector}`);
  return found;
}

function mount(host: Element, svg: El): void {
  host.innerHTML = serialize(svg);
}

function byId(id: string): Element {
  const found = document.getElementById(id);
  if (found === null) throw new Error(`missing #${id}`);
  return found;
}

function apply(target: Element, attrs: Attrs): void {
  for (const [k, v] of Object.entries(attrs)) target.setAttribute(k, String(v));
}

interface Shown {
  run: Run;
  bus: Element;
  ghost: Element;
  leaves: Element[];
  riders: Element[];
  clock: HTMLElement;
  fill: HTMLElement;
  out: HTMLElement;
}

const KEYS: BusKey[] = ["xd40", "urbino"];
const isVersion = (v: string): v is Version => VERSIONS.some((w) => w === v);
const runs = new Map<Version, { end: number; runs: Run[] }>();

/** Both buses' runs in a version, simulated the first time it is shown. */
function runsOf(version: Version): { end: number; runs: Run[] } {
  const found = runs.get(version);
  if (found !== undefined) return found;
  const scenarios = KEYS.map((bus) => scenarioOf(bus, version));
  const end = endOf(scenarios);
  const made = { end, runs: scenarios.map((sc) => simulate(sc, end)) };
  runs.set(version, made);
  return made;
}

// The version shown, its last moment, and its buses, drawn anew when another version is chosen.
let END = 0;
let shown: Shown[] = [];
let longest = 0;
let ticks: { tick: HTMLElement; at: number }[] = [];

function drawVersion(version: Version): void {
  const { end, runs } = runsOf(version);
  END = end;
  shown = runs.map((run) => {
    const key = run.scenario.bus;
    const root = need(document, `#bus-${key}`, HTMLElement);
    const title = need(root, "h2", HTMLElement).textContent ?? key;
    const scene = busScene(
      run,
      `${title}: riders leaving and boarding at a stop`,
    );
    mount(need(root, ".plan", HTMLElement), scene.svg);
    return {
      run,
      bus: byId(`${key}-bus`),
      ghost: byId(`${key}-ghost`),
      leaves: scene.leaves.map((l) => byId(String(l.attrs.id))),
      riders: scene.riders.map((r) => byId(String(r.attrs.id))),
      clock: need(root, ".clock", HTMLElement),
      fill: need(document, `#fill-${key}`, HTMLElement),
      out: need(document, `#out-${key}`, HTMLElement),
    };
  });
  longest = Math.max(...shown.map((s) => s.run.dwell));

  // A tick on the slowest bus's bar at the moment each faster bus leaves, shown once that moment comes.
  for (const { tick } of ticks) tick.remove();
  const slowest = shown.find((s) => s.run.dwell === longest);
  ticks = shown
    .filter((s) => s !== slowest)
    .map((s) => {
      const tick = document.createElement("span");
      tick.className = "tick";
      tick.hidden = true;
      tick.title = `${s.run.bus.name} left at ${s.run.dwell.toFixed(1)} s`;
      tick.style.left = `${(s.run.dwell / longest) * 100}%`;
      slowest?.fill.parentElement?.append(tick);
      return { tick, at: s.run.dwell };
    });
  scrub.max = String(END);
  for (const note of document.querySelectorAll<HTMLElement>("[data-version]")) {
    note.hidden = note.dataset.version !== version;
  }
}

let speed = 3;
let t = 0;
let last: number | null = null;
let running = false;
/** Seconds the last frame holds before the stop plays again, as the SVG holds it. */
const HOLD = 3;
// Whether the stop plays again by itself once it ends: from Play or Replay until paused or dragged,
// and the wait to play it again, while the last frame holds.
let autoReplay = false;
let held: ReturnType<typeof setTimeout> | null = null;
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
const pauseButton = need(document, "#pause", HTMLButtonElement);
const scrub = need(document, "#scrub", HTMLInputElement);
const scrubOut = need(document, "#scrub-out", HTMLOutputElement);

function show(): void {
  for (const s of shown) {
    const f = busFrame(s.run, t);
    apply(s.bus, f.bus);
    apply(s.ghost, f.ghost);
    s.leaves.forEach((l, i) => apply(l, f.leaves[i] ?? {}));
    s.riders.forEach((r, i) => apply(r, f.riders[i] ?? {}));
    const dwell = s.run.dwell;
    const upTo = Math.min(t, dwell);
    s.clock.textContent =
      t >= dwell
        ? `Doors close at ${dwell.toFixed(1)} s`
        : `${upTo.toFixed(1)} s`;
    s.clock.classList.toggle("done", t >= dwell);
    s.fill.style.width = `${(upTo / longest) * 100}%`;
    s.out.textContent = `${upTo.toFixed(1)} s`;
  }
  for (const { tick, at } of ticks) tick.hidden = t < at;
  scrub.value = String(t);
  scrubOut.textContent = `${t.toFixed(1)} s`;
  scrub.setAttribute("aria-valuetext", `${t.toFixed(1)} seconds`);
  // While the last frame holds before the stop plays again, it is still playing, so the button pauses it.
  const playing = running || held !== null;
  const action = playing ? "Pause" : "Play";
  pauseButton.dataset.playing = String(playing);
  pauseButton.setAttribute("aria-label", action);
  pauseButton.title = action;
}

function frame(now: number): void {
  if (!running) return;
  const dt = last === null ? 0 : Math.min(0.1, (now - last) / 1000) * speed;
  last = now;
  t = Math.min(END, t + dt);
  if (t >= END) {
    running = false;
    if (autoReplay) {
      held = setTimeout(() => {
        held = null;
        replay();
      }, HOLD * 1000);
    }
  }
  show();
  if (running) requestAnimationFrame(frame);
}

function resume(): void {
  if (t >= END) t = 0;
  last = null;
  if (!running) {
    running = true;
    requestAnimationFrame(frame);
  }
  show();
}

function pause(): void {
  running = false;
  show();
}

function replay(): void {
  t = 0;
  resume();
}

/** Stops the stop from playing again by itself, until Play or Replay is pressed. */
function stopAutoReplay(): void {
  autoReplay = false;
  if (held !== null) {
    clearTimeout(held);
    held = null;
  }
}

// Play and Replay play the stop again by itself each time it ends, but with reduced motion, only once.
need(document, "#play", HTMLButtonElement).addEventListener("click", () => {
  stopAutoReplay();
  autoReplay = !reduce;
  replay();
});
pauseButton.addEventListener("click", () => {
  if (running || held !== null) {
    stopAutoReplay();
    pause();
  } else {
    autoReplay = !reduce;
    resume();
  }
});

// Dragging the slider pauses playback and shows that moment; letting go resumes it if it was playing,
// but no longer plays it again by itself.
let resumeAfterScrub = false;
const startScrub = (): void => {
  stopAutoReplay();
  if (running) {
    resumeAfterScrub = true;
    pause();
  }
};
scrub.addEventListener("pointerdown", startScrub);
scrub.addEventListener("input", () => {
  startScrub();
  t = Number(scrub.value);
  show();
});
const endScrub = (): void => {
  if (resumeAfterScrub) {
    resumeAfterScrub = false;
    resume();
  }
};
for (const type of ["change", "pointerup", "pointercancel"])
  scrub.addEventListener(type, endScrub);
need(document, "#speed", HTMLButtonElement).addEventListener("click", (e) => {
  speed = speed === 3 ? 1 : speed === 1 ? 6 : 3;
  if (e.currentTarget instanceof HTMLElement)
    e.currentTarget.textContent = `${speed}× speed`;
});

// Door channels, riders stepping through each channel, shown at 2× speed.
function channels(): void {
  const scene = channelScene();
  mount(need(document, "#channels .plan", HTMLElement), scene.svg);
  const riders = scene.riders.map((lane) =>
    lane.map((r) => byId(String(r.attrs.id))),
  );
  const draw = (tc: number): void => {
    channelFrame(tc).forEach((lane, li) => {
      lane.forEach((attrs, j) => {
        const r = riders[li]?.[j];
        if (r !== undefined) apply(r, attrs);
      });
    });
  };
  draw(0.6);
  if (reduce) return;
  let start: number | null = null;
  const tick = (now: number): void => {
    start ??= now;
    draw(((now - start) / 1000) * 2);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/** Plays the stop from its start, or, with reduced motion, where nothing moves until asked to, shows it as it ends. */
function restart(): void {
  stopAutoReplay();
  if (reduce) {
    running = false;
    t = END;
    show();
  } else {
    autoReplay = true;
    replay();
  }
}

// Choosing a version draws it and plays it from its start.
const choices = [
  ...document.querySelectorAll<HTMLInputElement>('input[name="version"]'),
];
const chosen = (): Version => {
  const value = choices.find((c) => c.checked)?.value ?? "";
  return isVersion(value) ? value : "conservative";
};
for (const choice of choices) {
  choice.addEventListener("change", () => {
    drawVersion(chosen());
    restart();
  });
}

channels();
// The version checked, which a browser may keep from before a reload.
drawVersion(chosen());
restart();
