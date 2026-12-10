// The bus stop SVG as a sequence of frames, for the video and the GIF:
// a 540 by 675 CSS px card, the 4:5 portrait most feeds show whole, with a title over the figure,
// and one loop of the animation, the last frame held as the SVG holds it.
// The figure is the bus stop SVG laid out for the card, its text larger to read on a phone,
// and each frame is it seeked to its moment in Chromium, so every frame shows exactly what the SVG does.

import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { COLORS } from "../src/scene.ts";
import type { Version } from "../src/sim.ts";
import { fontDir, YALDEVI, yaldevi } from "./font.ts";
import { busStopSvg, CARD as CARD_LAYOUT } from "./svg.ts";

/** The card's size, in CSS px; a frame is this times its scale. */
export const CARD = { width: 540, height: 675 };

/** The line under the card's title, saying what each version shows. */
const SUBTITLE: Record<Version, string> = {
  conservative: "The same stop, 20 riders off and 20 on, shown at 3× speed.",
  split:
    "The same stop, 20 riders off and 20 on, the busiest channel for getting off not the busiest for getting on, shown at 3× speed.",
};

export interface FrameOptions {
  version: Version;
  /** Where to write the card's page while drawing it; deleted after. */
  scratch: string;
  fps: number;
  /** Device pixels per CSS px. */
  scale: number;
  /** Called with each frame's PNG, in order, awaited before the next. */
  frame: (png: Buffer) => Promise<void> | void;
}

/** How long one loop of the bus stop SVG lasts, s: every animation in it loops over the same time, the first one's. */
export function loopSeconds(svg: string): number {
  const at = svg.indexOf(' dur="');
  const seconds =
    at < 0 ? Number.NaN : Number.parseFloat(svg.slice(at + ' dur="'.length));
  if (!(seconds > 0)) throw new Error("the bus stop SVG has no animation");
  return seconds;
}

/** Draws every frame of one loop, returning how many. */
export async function renderFrames(options: FrameOptions): Promise<number> {
  const { version, scratch, fps, scale, frame } = options;
  const svg = await busStopSvg(version, CARD_LAYOUT);
  const seconds = loopSeconds(svg);
  // The title, set in the whole of Yaldevi, which the page loads from where the build keeps it.
  await yaldevi();
  const font = pathToFileURL(join(fontDir(), YALDEVI.file)).href;
  const html = `<!doctype html><meta charset="utf-8">
<style>
@font-face { font-family: ${YALDEVI.name}Title; src: url("${font}"); font-weight: 400 700; }
html, body { margin: 0; width: ${CARD.width}px; height: ${CARD.height}px; background: #ffffff; overflow: hidden; }
body { display: flex; flex-direction: column; justify-content: center; gap: 10px; padding: 0 30px; box-sizing: border-box; }
h1 { margin: 0; font: 700 26px/1.15 ${YALDEVI.name}Title, sans-serif; color: ${COLORS.navy}; }
p { margin: 0; font: 400 16px/1.3 ${YALDEVI.name}Title, sans-serif; color: ${COLORS.muted}; }
svg { display: block; width: 100%; height: auto; }
</style>
<h1>A third door speeds up a bus stop</h1>
<p>${SUBTITLE[version]}</p>
${svg}`;
  const page = resolve(scratch);
  await mkdir(dirname(page), { recursive: true });
  await Bun.write(page, html);

  const browser = await chromium.launch({ channel: "chromium-headless-shell" });
  try {
    const tab = await browser.newPage({
      viewport: CARD,
      deviceScaleFactor: scale,
    });
    await tab.goto(pathToFileURL(page).href);
    await tab.evaluate(() => document.fonts.ready);
    const frames = Math.round(seconds * fps);
    for (let i = 0; i < frames; i++) {
      await tab.evaluate((t) => {
        const figure = document.querySelector("svg");
        if (!(figure instanceof SVGSVGElement)) throw new Error("no figure");
        figure.pauseAnimations();
        figure.setCurrentTime(t);
      }, i / fps);
      await frame(await tab.screenshot({ type: "png" }));
    }
    return frames;
  } finally {
    await browser.close();
    await Bun.file(page).delete();
  }
}

/** Starts `ffmpeg` reading PNG frames at `fps` from its standard input, with `args` after the input. */
export function ffmpegFromFrames(
  fps: number,
  args: string[],
): Bun.Subprocess<"pipe", "inherit", "inherit"> {
  return Bun.spawn(
    [
      "ffmpeg",
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-f",
      "image2pipe",
      "-framerate",
      String(fps),
      "-i",
      "-",
      ...args,
    ],
    { stdin: "pipe", stdout: "inherit", stderr: "inherit" },
  );
}
