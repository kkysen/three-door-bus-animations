// Yaldevi, the typeface the report's charts and pages are set in,
// downloaded at build time from a pinned commit of Google Fonts' repository and checked by its hash,
// never committed: the same file `eta-publish` pins.

import { mkdir, rename } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import subsetFont from "subset-font";

export const YALDEVI = {
  name: "Yaldevi",
  file: "Yaldevi[wght].ttf",
  url: "https://cdn.jsdelivr.net/gh/google/fonts@5236812944acca710a7b6db2dbc583a02671ea2f/ofl/yaldevi/Yaldevi%5Bwght%5D.ttf",
  sha256: "21d5516cd9a8831964b57503f5b7a119aafa9603bdddd0183e91a0ac8c8dc2e4",
};

/** Where downloaded fonts are kept between builds. */
export function fontDir(): string {
  const base = process.env.XDG_CACHE_HOME ?? join(homedir(), ".cache");
  return join(base, "three-door-bus-animations", "fonts");
}

const sha256 = (data: Uint8Array): string =>
  new Bun.CryptoHasher("sha256").update(data).digest("hex");

/** The variable font's bytes, downloaded once and checked against its pinned hash every time. */
export async function yaldevi(): Promise<Uint8Array> {
  const dir = fontDir();
  const path = join(dir, YALDEVI.file);
  const kept = Bun.file(path);
  if (await kept.exists()) {
    const data = await kept.bytes();
    if (sha256(data) === YALDEVI.sha256) return data;
  }
  const response = await fetch(YALDEVI.url);
  if (!response.ok) throw new Error(`${YALDEVI.url}: HTTP ${response.status}`);
  const data = new Uint8Array(await response.arrayBuffer());
  const digest = sha256(data);
  if (digest !== YALDEVI.sha256)
    throw new Error(
      `${YALDEVI.url} has SHA-256 ${digest}, not ${YALDEVI.sha256}`,
    );
  await mkdir(dir, { recursive: true });
  const partial = `${path}.partial`;
  await Bun.write(partial, data);
  await rename(partial, path);
  return data;
}

/**
 * A style rule carrying Yaldevi cut down to `text`'s characters and to the weights 400 to 600,
 * so an SVG shown by an `img`, which loads nothing, still draws in it.
 * `typst` reads no font from an SVG and sets a variable font at its default weight, Yaldevi's lightest,
 * unless told the weight as a variation, so each weight used is also given that way.
 */
export async function fontStyle(
  text: string,
  weights: number[],
): Promise<string> {
  // `subset-font` reads the format from the bytes as a `Buffer`, and fails on a bare `Uint8Array`.
  const cut = await subsetFont(
    Buffer.from(await yaldevi()),
    [...new Set(text)].sort().join(""),
    {
      targetFormat: "woff2",
      variationAxes: {
        wght: { min: Math.min(...weights), max: Math.max(...weights) },
      },
      noHinting: true,
    },
  );
  const face = `@font-face{font-family:${YALDEVI.name};src:url(data:font/woff2;base64,${Buffer.from(cut).toString("base64")})}`;
  const variations = weights
    .map(
      (w, i) =>
        `${i === 0 ? "text" : `[font-weight="${w}"]`}{font-variation-settings:'wght' ${w}}`,
    )
    .join("");
  return face + variations;
}
