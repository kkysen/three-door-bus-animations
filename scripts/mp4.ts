// Renders the bus stop SVG as an MP4 for social media: 1080 by 1350, at 30 frames a second.
// Usage: bun scripts/mp4.ts [bus-stop.svg] [out.mp4]

import { CARD, ffmpegFromFrames, renderFrames } from "./frames.ts";

const FPS = 30;
const SCALE = 2;

const [svgPath = "dist/bus-stop.svg", out = "dist/bus-stop.mp4"] = process.argv.slice(2);
const ffmpeg = ffmpegFromFrames(FPS, [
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
]);
const frames = await renderFrames({
  svg: await Bun.file(svgPath).text(),
  scratch: `${out}.html`,
  fps: FPS,
  scale: SCALE,
  frame: (png) => {
    ffmpeg.stdin.write(png);
  },
});
await ffmpeg.stdin.end();
const code = await ffmpeg.exited;
if (code !== 0) throw new Error(`ffmpeg exited with ${code}`);
const size = (await Bun.file(out).size) / 1024 / 1024;
console.log(`${out}: ${frames} frames, ${CARD.width * SCALE} by ${CARD.height * SCALE}, ${size.toFixed(2)} MiB`);
