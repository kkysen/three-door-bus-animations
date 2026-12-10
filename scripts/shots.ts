// Screenshots of the built page at moments of its animation, on a desktop and on a phone,
// with the browser's clock driven by hand so every run shows the same frames.
// Usage: bun scripts/shots.ts <page.html[?query]> <outdir> [seconds since the page loaded...]
// A query string after the page's path, such as `?b=xd40.20.20.20.off.c`, is passed to the page.
// Fails if the page scrolls sideways on either device.

import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium, type ViewportSize } from "playwright";

const [pageArg, outdir, ...times] = process.argv.slice(2);
if (pageArg === undefined || outdir === undefined) {
  console.error(
    "usage: bun scripts/shots.ts <page.html[?query]> <outdir> [seconds...]",
  );
  process.exit(2);
}
const query = pageArg.indexOf("?");
const pagePath = query < 0 ? pageArg : pageArg.slice(0, query);
const search = query < 0 ? "" : pageArg.slice(query);
const moments = (times.length > 0 ? times : ["1", "4", "8"]).map(Number);
const devices: { name: string; viewport: ViewportSize; scale: number }[] = [
  { name: "desktop", viewport: { width: 1000, height: 1100 }, scale: 1 },
  { name: "phone", viewport: { width: 390, height: 844 }, scale: 3 },
];

await mkdir(outdir, { recursive: true });
const browser = await chromium.launch({ channel: "chromium-headless-shell" });
const errors: string[] = [];
for (const device of devices) {
  const page = await browser.newPage({
    viewport: device.viewport,
    deviceScaleFactor: device.scale,
  });
  page.on("pageerror", (e) => errors.push(`${device.name}: ${e.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`${device.name}: ${msg.text()}`);
  });
  // Installed paused, so nothing moves but by `runFor`, however long a screenshot takes.
  await page.clock.install({ time: 0 });
  await page.clock.pauseAt(1000);
  await page.goto(pathToFileURL(resolve(pagePath)).href + search);
  await page.evaluate(() => document.fonts.ready);
  let at = 0;
  for (const seconds of moments) {
    await page.clock.runFor(Math.max(0, seconds - at) * 1000);
    at = seconds;
    await page.screenshot({
      path: `${outdir}/${device.name}-${seconds}s.png`,
      fullPage: true,
    });
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth - innerWidth,
    );
    if (wide > 0)
      errors.push(
        `${device.name}: scrolls ${wide} px sideways at ${seconds} s`,
      );
  }
  await page.close();
}
await browser.close();
if (errors.length > 0) {
  console.error(errors.join("\n"));
  process.exit(1);
}
