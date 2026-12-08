// Renders the bus stop SVG as an MP4 for social media: 1080 by 1350, the 4:5 portrait most feeds show whole,
// one loop of the animation at 30 frames a second, the last frame held as the SVG holds it.
// Each frame is the SVG seeked to its moment in Chromium, so the video shows exactly what the SVG does.
// Usage: bun scripts/mp4.ts [bus-stop.svg] [out.mp4]

import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { COLORS } from "../src/scene.ts";
import { fontDir, YALDEVI, yaldevi } from "./font.ts";

const FPS = 30;
const WIDTH = 540; // CSS px; drawn at twice this
const HEIGHT = 675;

const [svgPath = "dist/bus-stop.svg", out = "dist/bus-stop.mp4"] = process.argv.slice(2);
const svg = await Bun.file(svgPath).text();
// Every animation in it loops over the same time, the first one's.
const at = svg.indexOf(' dur="');
const seconds = at < 0 ? Number.NaN : Number.parseFloat(svg.slice(at + ' dur="'.length));
if (!(seconds > 0)) throw new Error(`${svgPath} has no animation`);

// The title, set in the whole of Yaldevi, which the page loads from where the build keeps it.
await yaldevi();
const font = pathToFileURL(join(fontDir(), YALDEVI.file)).href;
const html = `<!doctype html><meta charset="utf-8">
<style>
@font-face { font-family: ${YALDEVI.name}Title; src: url("${font}"); font-weight: 400 700; }
html, body { margin: 0; width: ${WIDTH}px; height: ${HEIGHT}px; background: #ffffff; overflow: hidden; }
body { display: flex; flex-direction: column; justify-content: center; gap: 10px; padding: 0 30px; box-sizing: border-box; }
h1 { margin: 0; font: 700 26px/1.15 ${YALDEVI.name}Title, sans-serif; color: ${COLORS.navy}; }
p { margin: 0; font: 400 15px/1.3 ${YALDEVI.name}Title, sans-serif; color: ${COLORS.muted}; }
svg { display: block; width: 100%; height: auto; }
</style>
<h1>A third door speeds up a bus stop</h1>
<p>The same stop, 20 riders off and 20 on, shown at 3× speed.</p>
${svg}`;
const page = resolve(`${out}.html`);
await mkdir(dirname(page), { recursive: true });
await Bun.write(page, html);

const browser = await chromium.launch({ channel: "chromium-headless-shell" });
const tab = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 2 });
await tab.goto(pathToFileURL(page).href);
await tab.evaluate(() => document.fonts.ready);
const ffmpeg = Bun.spawn(
  [
    "ffmpeg",
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-f",
    "image2pipe",
    "-framerate",
    String(FPS),
    "-i",
    "-",
    "-c:v",
    "libx264",
    "-preset",
    "slow",
    "-crf",
    "20",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    out,
  ],
  { stdin: "pipe", stdout: "inherit", stderr: "inherit" },
);
const frames = Math.round(seconds * FPS);
for (let i = 0; i < frames; i++) {
  await tab.evaluate((t) => {
    const figure = document.querySelector("svg");
    if (!(figure instanceof SVGSVGElement)) throw new Error("no figure");
    figure.pauseAnimations();
    figure.setCurrentTime(t);
  }, i / FPS);
  ffmpeg.stdin.write(await tab.screenshot({ type: "png" }));
}
await ffmpeg.stdin.end();
await browser.close();
const code = await ffmpeg.exited;
if (code !== 0) throw new Error(`ffmpeg exited with ${code}`);
await Bun.file(page).delete();
console.log(`${out}: ${frames} frames, ${((await Bun.file(out).size) / 1024 / 1024).toFixed(2)} MiB`);
