// Renders the bus stop SVG as a GIF in each version, which Google Docs plays where it shows no video,
// from the same frames as the video, so it shows what the SVG and the video do.
// 810 by 1,013: a Doc draws an image at most about 624 CSS px wide, so this stays sharp there on a denser screen,
// at 15 frames a second, smooth enough for riders walking at 3× speed,
// in 64 colors chosen over the whole loop: the figure's flat colors and its text's edges need no more,
// and without dithering, the flat colors stay flat, which keeps them clean and the file small.
// Usage: bun scripts/gif.ts [outdir]

import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { VERSIONS } from "../src/sim.ts";
import { ffmpegFromFrames, renderFrames } from "./frames.ts";
import { BUS_STOP_NAME } from "./svg.ts";

const FPS = 15;
const SCALE = 1.5;
const COLORS = 64;

const [outdir = "dist"] = process.argv.slice(2);
await mkdir(outdir, { recursive: true });
for (const version of VERSIONS) {
  const out = join(outdir, `${BUS_STOP_NAME[version]}.gif`);
  const ffmpeg = ffmpegFromFrames(FPS, [
    "-vf",
    `split[a][b];[a]palettegen=max_colors=${COLORS}:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`,
    // Loop forever, as the SVG does.
    "-loop",
    "0",
    out,
  ]);
  const frames = await renderFrames({
    version,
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
  console.log(`${out}: ${frames} frames, ${size.toFixed(2)} MiB`);
}
