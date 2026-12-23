// Builds the pages into `dist/`, each with its script and the shared style (both minified) inlined so the file works on its own:
// `dist/index.html`, `dist/door-channels/index.html`, and `dist/bus-stop/index.html`, which only redirects.

import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { versionHtml } from "./version.ts";

const SCRIPT = "<!-- page.js -->";
const STYLE = "<!-- common.css -->";

/** Each page's HTML in `pages/`, its script in `src/` if it has one, and where it is written. */
const PAGES = [
  { html: "pages/index.html", script: "src/page.ts", out: "dist/index.html" },
  {
    html: "pages/bus-stop/index.html",
    script: undefined,
    out: "dist/bus-stop/index.html",
  },
  {
    html: "pages/door-channels/index.html",
    script: "src/channels-page.ts",
    out: "dist/door-channels/index.html",
  },
];

/** Minifies the style file `entry`, or `source` as if it were that file. */
async function minifyStyle(entry: string, source?: string): Promise<string> {
  const result = await Bun.build({
    entrypoints: [entry],
    ...(source === undefined ? {} : { files: { [entry]: source } }),
    minify: true,
  });
  if (!result.success) {
    for (const log of result.logs) console.error(log);
    process.exit(1);
  }
  const [output] = result.outputs;
  if (output === undefined)
    throw new Error(`the build of ${entry} wrote no style`);
  return await output.text();
}

const css = await minifyStyle("pages/common.css");

async function bundle(entry: string): Promise<string> {
  const result = await Bun.build({
    entrypoints: [entry],
    target: "browser",
    minify: true,
  });
  if (!result.success) {
    for (const log of result.logs) console.error(log);
    process.exit(1);
  }
  const [output] = result.outputs;
  if (output === undefined)
    throw new Error(`the build of ${entry} wrote no script`);
  const script = await output.text();
  if (script.includes("</script"))
    throw new Error(`the script of ${entry} would end its own tag`);
  return script;
}

const version = versionHtml();
for (const page of PAGES) {
  let html = await Bun.file(page.html).text();
  if (!html.includes(STYLE)) throw new Error(`${page.html} has no ${STYLE}`);
  html = html.replace(STYLE, () => `<style>${css}</style>`);
  const own = /<style>([\s\S]*?)<\/style>/g;
  const styles = [...html.matchAll(own)];
  for (const [block, source] of styles) {
    if (source === undefined || block === `<style>${css}</style>`) continue;
    const min = await minifyStyle(`${page.html}.css`, source);
    html = html.replace(block, () => `<style>${min}</style>`);
  }
  if (page.script !== undefined) {
    if (!html.includes(SCRIPT))
      throw new Error(`${page.html} has no ${SCRIPT}`);
    const script = await bundle(page.script);
    html = html.replace(SCRIPT, () => `<script>${script}</script>`);
  }
  if (!html.includes("</body>")) throw new Error(`${page.html} has no body`);
  // The last one, as a script could hold the text too.
  const end = html.lastIndexOf("</body>");
  html = html.slice(0, end) + version + html.slice(end);
  await mkdir(dirname(page.out), { recursive: true });
  await Bun.write(page.out, html);
}
