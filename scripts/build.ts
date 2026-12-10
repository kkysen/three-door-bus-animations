// Builds the page into `dist/index.html`, its script inlined so the file works on its own.

import { mkdir } from "node:fs/promises";

const PLACEHOLDER = "<!-- page.js -->";

const result = await Bun.build({
  entrypoints: ["src/page.ts"],
  target: "browser",
  minify: true,
});
if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}
const [output] = result.outputs;
if (output === undefined) throw new Error("the build wrote no script");
const script = await output.text();
if (script.includes("</script"))
  throw new Error("the script would end its own tag");
const html = await Bun.file("index.html").text();
if (!html.includes(PLACEHOLDER))
  throw new Error(`index.html has no ${PLACEHOLDER}`);
await mkdir("dist", { recursive: true });
await Bun.write(
  "dist/index.html",
  html.replace(PLACEHOLDER, () => `<script>${script}</script>`),
);
