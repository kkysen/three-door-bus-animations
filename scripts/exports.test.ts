// End to end: the real build scripts, run into `.scratch/test-exports`, and what they write,
// loaded in Chromium's headless shell and, for the video, encoded with `ffmpeg` and read back with `ffprobe`.
// Slow next to `src/sim.test.ts`; `bun test scripts` runs these alone.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, rm, symlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { type Browser, chromium, type Page } from "playwright";
import {
  dwellOf,
  endOf,
  type Fare,
  type Scenario,
  scenarioOf,
} from "../src/sim.ts";
import { ffmpegFromFrames, loopSeconds, renderFrames } from "./frames.ts";
import { num } from "../src/smil.ts";
import { BUS_STOP_NAME, PAUSE, SPEED } from "./svg.ts";

const ROOT = resolve(import.meta.dir, "..");
const OUT = join(ROOT, ".scratch", "test-exports");
const PAGE_DIR = join(OUT, "page");
const SVG_DIR = join(OUT, "svg");
const PAGE = join(PAGE_DIR, "dist", "index.html");
/** Where the bus stop page was before it became the main page. */
const OLD_PAGE = join(PAGE_DIR, "dist", "bus-stop", "index.html");
const CHANNELS_PAGE = join(PAGE_DIR, "dist", "door-channels", "index.html");

/** Each SVG, and the moment of its animation, s, that its still frame shows. */
const SVGS = [
  // `svg.ts`: 4 s after the faster bus's doors close, at 3 times life: 21.5 s (17.5 + 4), and 20.2 s split (16.2 + 4).
  { file: `${BUS_STOP_NAME.conservative}.svg`, still: 21.5 / SPEED },
  { file: `${BUS_STOP_NAME.split}.svg`, still: 20.2 / SPEED },
  // `svg.ts`: 0.6 s into the channels figure, at 2 times life.
  // Its still frame is known not to match the animation; see the test of it below.
  { file: "door-channels.svg", still: 0.6 / 2, stillMismatch: true },
];

let browser: Browser;

/** Runs `bun` on a script, failing with its output if it fails. */
async function run(args: string[], cwd: string): Promise<void> {
  const proc = Bun.spawn(["bun", ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  const code = await proc.exited;
  if (code !== 0) {
    const out = await new Response(proc.stdout).text();
    const err = await new Response(proc.stderr).text();
    throw new Error(`bun ${args.join(" ")} exited with ${code}\n${out}${err}`);
  }
}

beforeAll(async () => {
  await rm(OUT, { recursive: true, force: true });
  await mkdir(PAGE_DIR, { recursive: true });
  // `scripts/build.ts` writes `dist/` under its working directory, from `pages/` and `src/` there.
  await symlink(join(ROOT, "pages"), join(PAGE_DIR, "pages"), "dir");
  await symlink(join(ROOT, "src"), join(PAGE_DIR, "src"), "dir");
  const [, , launched] = await Promise.all([
    run([join(ROOT, "scripts", "build.ts")], PAGE_DIR),
    run([join(ROOT, "scripts", "svg.ts"), SVG_DIR], ROOT),
    chromium.launch({ channel: "chromium-headless-shell" }),
  ]);
  browser = launched;
}, 120_000);

afterAll(async () => {
  await browser?.close();
});

/** A new tab that fails the test on any request off this machine, other than the page's web font, which it answers empty. */
async function tab(): Promise<{
  page: Page;
  errors: string[];
  external: string[];
}> {
  const page = await browser.newPage({
    viewport: { width: 1000, height: 1400 },
  });
  const errors: string[] = [];
  const external: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.protocol === "file:" || url.protocol === "data:")
      return route.continue();
    if (
      url.hostname === "fonts.googleapis.com" ||
      url.hostname === "fonts.gstatic.com"
    )
      return route.fulfill({ status: 200, contentType: "text/css", body: "" });
    external.push(url.href);
    return route.abort();
  });
  return { page, errors, external };
}

/** The tags `tag` in `html`, attributes and all, across line breaks. */
const tags = (html: string, tag: string): string[] =>
  html.match(new RegExp(`<${tag}\\b[^>]*>`, "gi")) ?? [];

describe("the bus stop page", () => {
  test("its script is inlined", async () => {
    const html = await Bun.file(PAGE).text();
    expect(tags(html, "script").filter((t) => /\bsrc=/i.test(t))).toEqual([]);
    expect(html).not.toContain("<!-- page.js -->");
    // The page's whole script, not an empty tag.
    expect(
      html.match(/<script>([\s\S]*?)<\/script>/)?.[1]?.length,
    ).toBeGreaterThan(10_000);
  });

  // Yaldevi's stylesheet from Google Fonts is the one allowed: the page is meant to load it from there.
  test("it links no stylesheet from elsewhere but Google Fonts", async () => {
    const html = await Bun.file(PAGE).text();
    const sheets = tags(html, "link").filter(
      (t) =>
        /\brel=["']?stylesheet/i.test(t) &&
        !/\bhref=["']?https:\/\/fonts\.googleapis\.com\//i.test(t),
    );
    expect(sheets).toEqual([]);
    expect(html).not.toContain("@import");
  });

  test("it loads with no errors, draws, and animates", async () => {
    const { page, errors, external } = await tab();
    try {
      await page.goto(pathToFileURL(PAGE).href, { waitUntil: "load" });
      // Everything drawn in the page's figures, as markup: what the animation changes.
      const drawn = (): Promise<string> =>
        page.evaluate(() =>
          [...document.querySelectorAll("svg")]
            .map((s) => s.outerHTML)
            .join("\n"),
        );
      await page.waitForTimeout(500);
      const first = await drawn();
      // Riders and buses, not only icons.
      const shapes = await page.evaluate(
        () => document.querySelectorAll("svg *").length,
      );
      expect(shapes).toBeGreaterThan(200);
      await page.waitForTimeout(1000);
      const second = await drawn();
      expect(second).not.toBe(first);
      expect(errors).toEqual([]);
      expect(external).toEqual([]);
    } finally {
      await page.close();
    }
  }, 30_000);
});

/**
 * A new tab on the built page with `search`, with reduced motion, where the page shows each stop as it ends,
 * so each bus's clock reads its dwell.
 */
async function stopPage(
  search = "",
): Promise<{ page: Page; errors: string[] }> {
  const { page, errors } = await tab();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(pathToFileURL(PAGE).href + search, { waitUntil: "load" });
  return { page, errors };
}

/** Each bus's dwell as its clock shows it, s. */
async function dwellsShown(page: Page): Promise<number[]> {
  const clocks = await page.locator(".bus .clock").allTextContents();
  return clocks.map((c) => Number(/([\d.]+) s/.exec(c)?.[1]));
}

const shown = (s: Scenario): number => Number(dwellOf(s).toFixed(1));
// The page's default buses.
const TAP: Fare = { policy: "tap" };
const XD40: Scenario = { ...scenarioOf("xd40", "split"), fare: TAP };
const URBINO: Scenario = { ...scenarioOf("urbino", "split"), fare: TAP };

test("every page shows its version, commit, and date in the reader's time zone, except embedded", async () => {
  const git = async (...args: string[]): Promise<string> =>
    (await Bun.$`git ${args}`.cwd(ROOT).text()).trim();
  const count = await git("rev-list", "--count", "HEAD");
  const commit = await git("rev-parse", "HEAD");
  const date = await git("log", "-1", "--format=%cI");
  const page = await browser.newPage({
    locale: "en-US",
    timezoneId: "Asia/Tokyo",
  });
  try {
    await page.route(/^https?:/, (route) => route.abort());
    for (const file of [PAGE, CHANNELS_PAGE]) {
      await page.goto(pathToFileURL(file).href);
      const link = page.locator(".version a");
      expect(await link.isVisible()).toBe(false);
      await page
        .locator(".version summary", { hasText: `v1.0.${count}` })
        .click();
      expect(await link.isVisible()).toBe(true);
      expect(await link.textContent()).toBe(commit.slice(0, 7));
      expect(await link.getAttribute("href")).toEndWith(`/commit/${commit}`);
      expect(await page.locator(".version time").textContent()).toBe(
        new Date(date).toLocaleString("en-US", {
          dateStyle: "medium",
          timeStyle: "medium",
          timeZone: "Asia/Tokyo",
        }),
      );
    }
    for (const file of [PAGE, CHANNELS_PAGE]) {
      await page.goto(`${pathToFileURL(file).href}?embed`);
      expect(await page.locator(".version").isVisible()).toBe(false);
    }
  } finally {
    await page.close();
  }
}, 30_000);

describe("the bus stop page's buses", () => {
  test("a bus can be added and removed, keeping at least one", async () => {
    const { page, errors } = await stopPage();
    try {
      const buses = page.locator(".bus");
      const bars = page.locator(".bar");
      expect(await buses.count()).toBe(2);
      await page.locator("#add").click();
      expect(await buses.count()).toBe(3);
      expect(await bars.count()).toBe(3);
      // The new bus copies the last one's settings.
      expect(await dwellsShown(page)).toEqual(
        [XD40, URBINO, URBINO].map(shown),
      );
      await buses.nth(0).getByRole("button", { name: "Remove" }).click();
      await buses.nth(0).getByRole("button", { name: "Remove" }).click();
      expect(await buses.count()).toBe(1);
      expect(await bars.count()).toBe(1);
      expect(
        await buses.nth(0).getByRole("button", { name: "Remove" }).isDisabled(),
      ).toBe(true);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  }, 30_000);

  test("changing a bus's setting changes its dwell and the URL", async () => {
    const { page, errors } = await stopPage();
    try {
      const first = page.locator(".bus").nth(0);
      await first.getByLabel("Fares", { exact: true }).selectOption("front");
      const front: Scenario = {
        ...XD40,
        fare: { policy: "front", method: "smartCard" },
      };
      expect(await dwellsShown(page)).toEqual([front, URBINO].map(shown));
      expect(new URL(page.url()).searchParams.getAll("b")).toEqual([
        "xd40.20.20.20.front-smart.s",
        "urbino.20.20.20.tap.s",
      ]);
      await first.getByLabel("On", { exact: true }).fill("30");
      await first.getByLabel("On", { exact: true }).press("Enter");
      const more = { ...front, boarding: 30 };
      expect(await dwellsShown(page)).toEqual([more, URBINO].map(shown));
      expect(new URL(page.url()).searchParams.getAll("b")[0]).toBe(
        "xd40.20.20.30.front-smart.s",
      );
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  }, 30_000);

  test("each bus's door types are chosen per bus, kept in the URL, and drawn", async () => {
    // How each door's two leaves are drawn when shut: a rotation if the door swings, a slide if it is a plug.
    const kinds = (page: Page): Promise<string[][]> =>
      page.evaluate(() =>
        [...document.querySelectorAll(".bus")].map((bus) => {
          const doors = new Map<string, string>();
          for (const leaf of bus.querySelectorAll("[id*='-leaf-']")) {
            const door = /-leaf-(\d+)-/.exec(leaf.id)?.[1] ?? "";
            doors.set(
              door,
              /^[a-z]+/.exec(leaf.getAttribute("transform") ?? "")?.[0] ?? "",
            );
          }
          return [...doors.values()];
        }),
      );
    // An old URL, with no door field, has each bus's default doors.
    const old = await stopPage(
      "?b=xd40.20.20.20.off.c&b=urbino.20.20.20.off.s",
    );
    try {
      expect(await kinds(old.page)).toEqual([
        ["rotate", "rotate"],
        ["rotate", "translate", "translate"],
      ]);
      const doors = old.page
        .locator(".bus")
        .nth(1)
        .getByLabel("Doors", { exact: true });
      expect(await doors.inputValue()).toBe("plug");
      expect(await doors.locator("option").allTextContents()).toEqual([
        "Plug middle and rear",
        "All inward",
      ]);
      await doors.selectOption("inward");
      expect(await kinds(old.page)).toEqual([
        ["rotate", "rotate"],
        ["rotate", "rotate", "rotate"],
      ]);
      expect(new URL(old.page.url()).searchParams.getAll("b")).toEqual([
        "xd40.20.20.20.off.c",
        "urbino.20.20.20.off.s.inward",
      ]);
      const first = old.page
        .locator(".bus")
        .nth(0)
        .getByLabel("Doors", { exact: true });
      expect(await first.locator("option").allTextContents()).toEqual([
        "New York",
        "Both slide-glide",
      ]);
      // Changing the bus gives the new bus its default doors.
      await old.page
        .locator(".bus")
        .nth(1)
        .locator(".setup select")
        .first()
        .selectOption("xd40");
      expect(new URL(old.page.url()).searchParams.getAll("b")[1]).toBe(
        "xd40.20.20.20.off.s",
      );
      expect(old.errors).toEqual([]);
    } finally {
      await old.page.close();
    }
    // The URL round-trips: opened with the setting, the page shows it and writes the same URL back.
    const given = ["xd40.20.20.20.off.c.glide", "urbino.20.20.20.off.s.inward"];
    const again = await stopPage(`?b=${given[0]}&b=${given[1]}`);
    try {
      expect(await kinds(again.page)).toEqual([
        ["rotate", "rotate"],
        ["rotate", "rotate", "rotate"],
      ]);
      await again.page
        .locator(".bus")
        .nth(0)
        .getByLabel("On", { exact: true })
        .fill("20");
      await again.page
        .locator(".bus")
        .nth(0)
        .getByLabel("On", { exact: true })
        .press("Enter");
      expect(new URL(again.page.url()).searchParams.getAll("b")).toEqual(given);
      expect(
        await again.page
          .locator(".bus")
          .nth(0)
          .getByLabel("Doors", { exact: true })
          .inputValue(),
      ).toBe("glide");
      expect(again.errors).toEqual([]);
    } finally {
      await again.page.close();
    }
    // A door configuration the bus lacks falls back to its default.
    const bad = await stopPage("?b=urbino.20.20.20.off.s.glide");
    try {
      expect(await kinds(bad.page)).toEqual([
        ["rotate", "translate", "translate"],
      ]);
    } finally {
      await bad.page.close();
    }
  }, 30_000);

  test("the download link saves the doors chosen", async () => {
    // The animations of the doors that swing, "rotate", where plug doors slide.
    const rotates = async (search: string): Promise<number> => {
      const { page } = await stopPage(search);
      try {
        const [download] = await Promise.all([
          page.waitForEvent("download"),
          page.getByRole("link", { name: /Download this animation/ }).click(),
        ]);
        const file = join(OUT, "doors-bus-stop.svg");
        await download.saveAs(file);
        const svg = await Bun.file(file).text();
        return (svg.match(/type="rotate"/g) ?? []).length;
      } finally {
        await page.close();
      }
    };
    const plug = await rotates("?b=urbino.20.20.20.off.s");
    const inward = await rotates("?b=urbino.20.20.20.off.s.inward");
    // Four leaves more swing, two at each of the middle and rear doors.
    expect(inward - plug).toBe(4);
  }, 60_000);

  test("the speed slider sets how fast the stop plays, 3\u00d7 to begin with", async () => {
    const { page, errors } = await tab();
    await page.goto(pathToFileURL(PAGE).href, { waitUntil: "load" });
    try {
      const speed = page.locator("#speed");
      expect(await speed.inputValue()).toBe("3");
      expect(await page.locator("#speed-out").textContent()).toBe("3\u00d7");
      // The time after `ms` of playing from the start at `rate`.
      const after = async (rate: string): Promise<number> => {
        await speed.fill(rate);
        await page.locator("#scrub").fill("0");
        await page.waitForTimeout(400);
        return Number(await page.locator("#scrub").inputValue());
      };
      const slow = await after("1");
      const fast = await after("10");
      expect(await page.locator("#speed-out").textContent()).toBe("10\u00d7");
      expect(slow).toBeGreaterThan(0);
      expect(fast).toBeGreaterThan(slow * 3);
      expect(new URL(page.url()).search).not.toContain("speed");
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  }, 30_000);

  // Phones as a browser's own bars leave them.
  for (const { name, width, height } of [
    { name: "upright", width: 390, height: 664 },
    { name: "sideways", width: 844, height: 340 },
  ])
    test(`on a phone held ${name}, both buses and their times are in view together`, async () => {
      const { page, errors } = await tab();
      try {
        await page.setViewportSize({ width, height });
        await page.goto(pathToFileURL(PAGE).href, { waitUntil: "load" });
        /** Where each of `selector` is on the screen. */
        const boxes = (selector: string) =>
          page.locator(selector).evaluateAll((all) =>
            all.map((e) => {
              const { left, right, top, bottom } = e.getBoundingClientRect();
              return { left, right, top, bottom };
            }),
          );
        // The buttons that pick the buses are on one line.
        const tops = (await boxes("#presets button")).map(({ top }) => top);
        expect(new Set(tops).size).toBe(1);
        await page
          .locator(".show")
          .evaluate((e) => e.scrollIntoView({ block: "start" }));
        const [first, second] = await boxes(".bus .plan");
        const [deck] = await boxes(".deck");
        if (!first || !second || !deck) throw new Error("no buses or deck");
        expect(first.top).toBeGreaterThanOrEqual(deck.bottom);
        expect(second.bottom).toBeLessThanOrEqual(height);
        if (name === "sideways") {
          expect(second.top).toBe(first.top);
          expect(second.left).toBeGreaterThanOrEqual(first.right);
        } else expect(second.top).toBeGreaterThanOrEqual(first.bottom);

        // Scrolled to the second bus, the times are still at the top of the screen.
        await page
          .locator(".bus")
          .nth(1)
          .evaluate((e) => e.scrollIntoView({ block: "start" }));
        await page.waitForTimeout(200);
        expect((await boxes(".deck"))[0]?.top).toBe(0);

        // The controls are folded away until asked for, and work as on a desktop.
        const bus = page.locator(".bus").nth(0);
        const riders = bus.getByLabel("On", { exact: true });
        expect(await riders.isVisible()).toBe(false);
        const button = bus.getByRole("button", { name: "Settings" });
        await button.scrollIntoViewIfNeeded();
        const closed = await boxes(".bus .plan");
        await button.click();
        await page.waitForTimeout(200);
        // Opening them moves neither bus, and covers under a third of the screen.
        expect(await boxes(".bus .plan")).toEqual(closed);
        const [sheet] = await boxes(".bus.open .setup");
        expect(sheet?.bottom).toBe(height);
        const controls = (
          await boxes(
            ".bus.open .setup :is(select, input, .done, .remove, .info-toggle)",
          )
        ).filter(({ left, right }) => right > left);
        const overlapping = controls.filter((a, i) =>
          controls.some(
            (b, j) =>
              i !== j &&
              a.left < b.right &&
              b.left < a.right &&
              a.top < b.bottom &&
              b.top < a.bottom,
          ),
        );
        expect(overlapping).toEqual([]);
        expect(sheet?.top).toBeGreaterThan((height * 2) / 3);
        await riders.fill("10");
        await riders.blur();
        expect(new URL(page.url()).searchParams.getAll("b")[0]).toMatch(
          /^xd40\.20\.20\.10\./,
        );
        await bus.getByRole("button", { name: "Done" }).click();
        expect(await riders.isVisible()).toBe(false);
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth - innerWidth,
          ),
        ).toBeLessThanOrEqual(0);
        expect(errors).toEqual([]);
      } finally {
        await page.close();
      }
    }, 30_000);

  test("paused, it stays paused through a setting change and a replay", async () => {
    // With motion, so the stop plays by itself on load, as it does for most readers.
    const { page, errors } = await tab();
    await page.goto(pathToFileURL(PAGE).href, { waitUntil: "load" });
    try {
      const pause = page.locator("#pause");
      const time = (): Promise<string> => page.locator("#scrub").inputValue();
      await page.waitForTimeout(300);
      await pause.click();
      expect(await pause.getAttribute("data-playing")).toBe("false");
      const at = await time();
      expect(Number(at)).toBeGreaterThan(0);
      await page
        .locator(".bus")
        .nth(0)
        .getByLabel("Fares", { exact: true })
        .selectOption("tap");
      // A setting change keeps both the pause and the time.
      expect(await pause.getAttribute("data-playing")).toBe("false");
      expect(await time()).toBe(at);
      await page.waitForTimeout(300);
      expect(await time()).toBe(at);
      await page.locator("#scrub").fill("5");
      await page.locator("#play").click();
      expect(await pause.getAttribute("data-playing")).toBe("false");
      expect(await time()).toBe("0");
      // Playing, a replay keeps it playing.
      await pause.click();
      await page.locator("#play").click();
      expect(await pause.getAttribute("data-playing")).toBe("true");
      // Playing, a setting change keeps it playing on from where it was, not from the start.
      await page.waitForTimeout(600);
      const before = Number(await time());
      await page
        .locator(".bus")
        .nth(0)
        .getByLabel("Fares", { exact: true })
        .selectOption("offboard");
      expect(await pause.getAttribute("data-playing")).toBe("true");
      expect(Number(await time())).toBeGreaterThanOrEqual(before);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  }, 30_000);

  test("the bus pulls in and opens its doors before the clock starts", async () => {
    const { page, errors } = await stopPage("?b=xd40.40.20.20.off.s");
    try {
      const bus = page.locator("svg [id$='-bus']").first();
      const shift = async (at: string): Promise<number> => {
        await page.locator("#scrub").fill(at);
        const tf = (await bus.getAttribute("transform")) ?? "";
        return Number(/translate\((-?[\d.]+)/.exec(tf)?.[1]);
      };
      const leaves = (): Promise<number> =>
        page.$$eval(
          "svg [id$='-bus'] rect[id*='-leaf-']",
          (rs) =>
            rs.filter(
              (r) =>
                !/^(rotate\(0 |translate\(0 0\))/.test(
                  r.getAttribute("transform") ?? "",
                ),
            ).length,
        );
      expect(await shift("0")).toBeGreaterThan(100);
      expect(await page.locator(".bus .clock").first().textContent()).toMatch(
        /^0\.0 of/,
      );
      const arriving = await shift("2");
      expect(arriving).toBeGreaterThan(0);
      expect(arriving).toBeLessThan(await shift("0"));
      // Doors have opened (4 s) and the clock has not moved.
      expect(await shift("4")).toBe(0);
      expect(await page.locator(".bus .clock").first().textContent()).toMatch(
        /^0\.2 of/,
      );
      expect(await leaves()).toBeGreaterThan(0);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  }, 30_000);

  test("a URL with three buses loads them with its settings", async () => {
    const { page, errors } = await stopPage(
      "?b=xd40.40.20.20.off.s&b=urbino.20.20.20.tap.c&b=urbino.70.10.25.front-cash.s",
    );
    try {
      const expected: Scenario[] = [
        { ...XD40, onBoard: 40, fare: { policy: "offboard" } },
        { ...URBINO, version: "conservative", fare: { policy: "tap" } },
        // 25 getting on would be over the Urbino's 77 places, so 17.
        {
          ...URBINO,
          onBoard: 70,
          alighting: 10,
          boarding: 17,
          fare: { policy: "front", method: "exactChange" },
        },
      ];
      const buses = page.locator(".bus");
      expect(await buses.count()).toBe(3);
      const third = buses.nth(2);
      expect(await third.getByLabel(/^Bus(?!iest)/).inputValue()).toBe(
        "urbino",
      );
      expect(await third.getByLabel("Onboard").inputValue()).toBe("70");
      expect(await third.getByLabel("Off", { exact: true }).inputValue()).toBe(
        "10",
      );
      expect(await third.getByLabel("On", { exact: true }).inputValue()).toBe(
        "17",
      );
      expect(await third.getByLabel("Paid by").inputValue()).toBe(
        "exactChange",
      );
      expect(
        await third.getByLabel("Busiest door", { exact: true }).isHidden(),
      ).toBe(true);
      expect(
        await buses
          .nth(1)
          .getByLabel("Busiest door", { exact: true })
          .inputValue(),
      ).toBe("conservative");
      expect(await dwellsShown(page)).toEqual(expected.map(shown));
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  }, 30_000);

  test("the download link saves an animated SVG of every bus shown", async () => {
    const { page, errors } = await stopPage(
      "?b=xd40.40.20.20.off.s&b=urbino.20.20.20.tap.c&b=urbino.70.10.25.front-cash.s",
    );
    try {
      const [download] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("link", { name: /Download this animation/ }).click(),
      ]);
      expect(download.suggestedFilename()).toBe("bus-stop.svg");
      const file = join(OUT, "downloaded-bus-stop.svg");
      await download.saveAs(file);
      const svg = await Bun.file(file).text();
      expect(svg.startsWith("<svg")).toBe(true);
      const view = await browser.newPage();
      try {
        await view.goto(pathToFileURL(file).href);
        const found = await view.evaluate(() => ({
          parsed: document.documentElement.localName === "svg",
          // One bus figure, with its own clip, for each bus.
          buses: document.querySelectorAll("clipPath").length,
          titles: [...document.querySelectorAll("text")]
            .map((t) => t.textContent)
            .filter((t) => / · /.test(t ?? "")).length,
          smil: document.querySelectorAll("animate, animateTransform").length,
          looping: [
            ...document.querySelectorAll("animate, animateTransform"),
          ].every((a) => a.getAttribute("repeatCount") === "indefinite"),
        }));
        expect(found.parsed).toBe(true);
        expect(found.buses).toBe(3);
        expect(found.titles).toBe(3);
        expect(found.smil).toBeGreaterThan(100);
        expect(found.looping).toBe(true);
      } finally {
        await view.close();
      }
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  }, 30_000);

  test("a URL's values not understood fall back to defaults", async () => {
    const { page, errors } = await stopPage("?b=bendy.x.999.-3.free.q");
    try {
      expect(await dwellsShown(page)).toEqual([shown(XD40)]);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  }, 30_000);

  test("each info button opens and closes its panel, by click and by Escape", async () => {
    const { page, errors } = await stopPage();
    try {
      const bus = page.locator(".bus").nth(0);
      for (const name of ["About Fares", "About Busiest door"]) {
        const button = bus.getByRole("button", { name, exact: true });
        const panel = page.locator(
          `#${await button.getAttribute("aria-controls")}`,
        );
        expect(await panel.isHidden()).toBe(true);
        await button.click();
        expect(await button.getAttribute("aria-expanded")).toBe("true");
        expect(await panel.isVisible()).toBe(true);
        expect(
          await panel
            .locator(
              'a[href^="https://www.nationalacademies.org/read/29449/chapter/7#"]',
            )
            .count(),
        ).toBe(1);
        await button.click();
        expect(await button.getAttribute("aria-expanded")).toBe("false");
        expect(await panel.isHidden()).toBe(true);
        await button.press("Enter");
        expect(await panel.isVisible()).toBe(true);
        await page.keyboard.press("Escape");
        expect(await panel.isHidden()).toBe(true);
        expect(await button.evaluate((b) => b === document.activeElement)).toBe(
          true,
        );
      }
      // Opening a panel is not a setting: the dwell stays put.
      expect(await dwellsShown(page)).toEqual([shown(XD40), shown(URBINO)]);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  }, 30_000);

  test("embed hides the notes but not the buses", async () => {
    const { page, errors } = await stopPage("?embed");
    try {
      expect(await page.locator(".notes").first().isHidden()).toBe(true);
      expect(await page.locator("h1").first().isHidden()).toBe(true);
      expect(await page.locator(".bus").first().isVisible()).toBe(true);
      expect(await page.locator(".setup").first().isVisible()).toBe(true);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  }, 30_000);

  test("lock hides the controls", async () => {
    const { page, errors } = await stopPage("?embed&lock");
    try {
      expect(await page.locator(".setup").first().isHidden()).toBe(true);
      expect(await page.locator("#add").isHidden()).toBe(true);
      expect(await page.locator(".summary").first().isVisible()).toBe(true);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  }, 30_000);

  test("in a frame, it posts its height to the page around it", async () => {
    const host = join(PAGE_DIR, "host.html");
    await Bun.write(
      host,
      `<!doctype html><body style="margin:0"><iframe src="dist/index.html?embed&b=xd40.20.20.20.off.c" style="width:600px;border:0"></iframe>
<script>
  window.heights = [];
  addEventListener("message", (e) => window.heights.push(e.data));
</script></body>`,
    );
    const { page, errors } = await tab();
    try {
      await page.goto(pathToFileURL(host).href, { waitUntil: "load" });
      await page.waitForFunction(
        () => (window as unknown as { heights: unknown[] }).heights.length > 0,
      );
      const heights = await page.evaluate(
        () => (window as unknown as { heights: unknown[] }).heights,
      );
      const last = heights.at(-1);
      expect(last).toMatchObject({ type: "three-door-bus:height" });
      const height = (last as { height: unknown }).height;
      expect(typeof height).toBe("number");
      // One bus with its controls and the time bars, at 600 px wide.
      expect(height).toBeGreaterThan(300);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  }, 30_000);
});

describe("articulated buses", () => {
  test("they can be picked, share a scale with the other buses, and have savings of their own", async () => {
    const { page, errors } = await stopPage(
      "?b=xd40.20.20.20.tap.s&b=urbino.20.20.20.tap.s",
    );
    try {
      const widths = () =>
        page
          .locator('.bus svg[role="img"]')
          .evaluateAll((all) =>
            all.map((s) => s.getAttribute("viewBox")?.split(" ")[2]),
          );
      const before = await widths();
      expect(new Set(before).size).toBe(1);
      const savings = page.locator("#savings .result");
      for (const bus of ["xd60", "urbino18", "urbino18-42"]) {
        await page
          .locator(".bus")
          .nth(1)
          .locator(".setup select")
          .first()
          .selectOption(bus);
        expect(page.url()).toContain(`&b=${bus}.`);
        const after = await widths();
        expect(new Set(after).size).toBe(1);
        expect(Number(after[0])).toBeGreaterThan(Number(before[0]) * 1.4);
        expect(await savings.textContent()).toContain("of the same length");
      }
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  }, 30_000);
});

describe("what the buses would save New York", () => {
  test("it follows the buses and the choices, which the URL keeps", async () => {
    const { page, errors } = await stopPage();
    try {
      const headline = page.locator("#savings .answers");
      // By hand: 1.4125 and 1.8375 s a rider, at 51.15 boardings an hour, of 234 million hours, 60% of it from standard buses, at $39.
      expect(await headline.textContent()).toContain(
        "2.8–3.7 millionrider hours saved a year$110–145 million",
      );
      await page.getByText("Change the assumptions").click();
      const about = page.locator("#savings .choices .info-toggle");
      expect(await about.count()).toBe(
        await page.locator("#savings .choices .field").count(),
      );
      const share = page
        .locator("#savings .field")
        .filter({ hasText: "Standard buses' share" });
      await share.getByRole("button").click();
      expect(await share.locator(".info").isVisible()).toBe(true);
      await share.getByRole("button").click();
      expect(await share.locator(".info").isVisible()).toBe(false);
      await page.getByRole("button", { name: /published report/ }).click();
      const report = await headline.textContent();
      expect(report).toContain("$160–210 million");
      const url = new URL(page.url());
      expect(url.searchParams.get("year")).toBe("2019");
      expect(url.searchParams.getAll("b").length).toBe(2);

      const again = await stopPage(url.search);
      expect(await again.page.locator("#savings .answers").textContent()).toBe(
        report,
      );
      expect(again.errors).toEqual([]);
      await again.page.close();

      await page.getByRole("button", { name: "Use ours" }).click();
      await page.getByLabel("Ridership from").selectOption("2019");
      expect(await headline.textContent()).not.toContain("$110–145");
      // The same bus twice saves nothing, and the wider doors first would cost time.
      const bus = (n: number) =>
        page.locator(".bus").nth(n).locator(".setup select").first();
      await bus(0).selectOption("urbino");
      expect(await headline.textContent()).toContain("No change");
      await bus(1).selectOption("xd40");
      expect(await headline.textContent()).toContain("rider hours lost");
      await page.getByRole("button", { name: "Remove" }).first().click();
      expect(await headline.textContent()).toContain("Add a second bus");
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  }, 30_000);
});

describe("getting between the pages", () => {
  test("every relative link leads to a page, and each page has a button to the other", async () => {
    const { page, errors } = await stopPage();
    try {
      for (const [file, other] of [
        [PAGE, CHANNELS_PAGE],
        [CHANNELS_PAGE, PAGE],
      ] as const) {
        await page.goto(pathToFileURL(file).href);
        const target = (href: string): string =>
          fileURLToPath(new URL("index.html", href));
        const button = page.locator("a.page-link");
        expect(await button.isVisible()).toBe(true);
        expect(
          target(await button.evaluate((a) => (a as HTMLAnchorElement).href)),
        ).toBe(other);
        const hrefs = await page.evaluate(() =>
          [...document.querySelectorAll("a")]
            .filter((a) => a.getAttribute("href")?.endsWith("/"))
            .map((a) => a.href)
            .filter((href) => href.startsWith("file:")),
        );
        for (const href of hrefs)
          expect(await Bun.file(target(href)).exists()).toBe(true);
      }
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  }, 30_000);

  test("the bus stop's old address goes to the main page with its settings", async () => {
    const { page, errors } = await tab();
    try {
      const search = "?embed&b=xd40.40.20.20.off.c";
      await page.goto(pathToFileURL(OLD_PAGE).href + search);
      await page.waitForURL(pathToFileURL(PAGE).href + search);
      expect(await page.locator(".bus").count()).toBe(1);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  }, 30_000);
});

describe("the door channels page", () => {
  test("it loads with no errors and its riders move", async () => {
    const { page, errors, external } = await tab();
    try {
      await page.goto(pathToFileURL(CHANNELS_PAGE).href, {
        waitUntil: "load",
      });
      const drawn = (): Promise<string> =>
        page.evaluate(
          () => document.querySelector("#channels svg")?.outerHTML ?? "",
        );
      await page.waitForTimeout(500);
      const first = await drawn();
      expect(first.length).toBeGreaterThan(1000);
      await page.waitForTimeout(1000);
      expect(await drawn()).not.toBe(first);
      expect(await page.locator("h1").isVisible()).toBe(true);
      expect(errors).toEqual([]);
      expect(external).toEqual([]);
    } finally {
      await page.close();
    }
  }, 30_000);

  test("embed hides the title, and in a frame it posts its height", async () => {
    const host = join(PAGE_DIR, "channels-host.html");
    await Bun.write(
      host,
      `<!doctype html><body style="margin:0"><iframe src="dist/door-channels/index.html?embed" style="width:600px;border:0"></iframe>
<script>
  window.heights = [];
  addEventListener("message", (e) => window.heights.push(e.data));
</script></body>`,
    );
    const { page, errors } = await tab();
    try {
      await page.goto(pathToFileURL(host).href, { waitUntil: "load" });
      await page.waitForFunction(
        () => (window as unknown as { heights: unknown[] }).heights.length > 0,
      );
      const heights = await page.evaluate(
        () =>
          (window as unknown as { heights: { type: string; height: number }[] })
            .heights,
      );
      const last = heights.at(-1);
      expect(last?.type).toBe("three-door-bus:height");
      expect(last?.height).toBeGreaterThan(100);
      const frame = page.frames().find((fr) => fr !== page.mainFrame());
      expect(await frame?.locator("h1").isHidden()).toBe(true);
      expect(await frame?.locator("#channels svg").isVisible()).toBe(true);
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  }, 30_000);
});

describe.each(SVGS)("$file", ({ file, still, stillMismatch }) => {
  const path = (): string => join(SVG_DIR, file);

  test("is well-formed SVG", async () => {
    const svg = await Bun.file(path()).text();
    const { page } = await tab();
    try {
      const parsed = await page.evaluate((s) => {
        const doc = new DOMParser().parseFromString(s, "image/svg+xml");
        return {
          error: doc.querySelector("parsererror")?.textContent ?? null,
          root: doc.documentElement.localName,
          ns: doc.documentElement.namespaceURI,
        };
      }, svg);
      expect(parsed).toEqual({
        error: null,
        root: "svg",
        ns: "http://www.w3.org/2000/svg",
      });
    } finally {
      await page.close();
    }
  });

  test("is self-contained", async () => {
    const svg = await Bun.file(path()).text();
    // Its namespace is the only address in it.
    expect(
      svg.replaceAll('xmlns="http://www.w3.org/2000/svg"', ""),
    ).not.toMatch(/https?:/);
    expect(svg).not.toMatch(/<script|<image|@import|<foreignObject/i);
    for (const ref of svg.match(/\bhref="[^"]*"/g) ?? [])
      expect(ref).toStartWith('href="#');
    for (const url of svg.match(/url\([^)]*\)/g) ?? [])
      expect(url).toMatch(/^url\(["']?(#|data:)/);
    // Its text set in Yaldevi, carried along.
    expect(svg).toContain("url(data:font/woff2;base64,");
  });

  test("loops its animations", async () => {
    const svg = await Bun.file(path()).text();
    const animations = tags(svg, "animate(?:Transform)?");
    expect(animations.length).toBeGreaterThan(20);
    const seconds = loopSeconds(svg);
    for (const a of animations) {
      expect(a).toContain('repeatCount="indefinite"');
      expect(a).toContain(` dur="${num(seconds, 3)}s"`);
    }
    if (file.startsWith("bus-stop")) {
      const version =
        file === `${BUS_STOP_NAME.split}.svg` ? "split" : "conservative";
      const end = endOf([
        scenarioOf("xd40", version),
        scenarioOf("urbino", version),
      ]);
      expect(seconds).toBeCloseTo(end / SPEED + PAUSE, 2);
    }
  });

  let measured: Promise<Measured> | undefined;
  const measurements = (): Promise<Measured> => {
    measured ??= measureSvg(path(), still);
    return measured;
  };

  test("animates, with no errors", async () => {
    const m = await measurements();
    // Something drawn changes as it plays.
    expect(m.stillShot.equals(m.startShot)).toBe(false);
    expect(m.errors).toEqual([]);
    expect(m.external).toEqual([]);
  }, 30_000);

  test("its still frame is not its first", async () => {
    const m = await measurements();
    const moved = m.base.filter((b, i) => {
      const a = m.atStart[i] ?? [];
      return (
        Math.hypot((b[0] ?? 0) - (a[0] ?? 0), (b[1] ?? 0) - (a[1] ?? 0)) > 10
      );
    });
    expect(moved.length).toBeGreaterThan(10);
  }, 30_000);

  // Short of the exact test below, which fails: all but a few riders, a few elements each.
  test("its still frame is nearly what the animation draws at that moment", async () => {
    const m = await measurements();
    expect(offAtStill(m).length).toBeLessThanOrEqual(12);
  }, 30_000);

  // Fails for `door-channels.svg`: the still moment, 0.3 s, falls between two samples a rider jumps back
  // to the start of its lane, which the animation draws as a slide between them.
  (stillMismatch ? test.failing : test)(
    "its still frame is what the animation draws at that moment",
    async () => {
      expect(offAtStill(await measurements())).toEqual([]);
    },
    30_000,
  );
});

interface Measured {
  /** Each element's box and opacity: at the start, at the still moment, and with the animation removed. */
  atStart: number[][];
  atStill: number[][];
  base: number[][];
  /** Each element's markup, to say which is off. */
  names: string[];
  startShot: Buffer;
  stillShot: Buffer;
  errors: string[];
  external: string[];
}

/**
 * The elements the still frame draws elsewhere than the animation at the still moment:
 * more than a few units off, beyond the animation's simplification, or a visibly different opacity.
 */
function offAtStill(
  m: Measured,
): { element: string | undefined; still: number[]; animated: number[] }[] {
  expect(m.base.length).toBe(m.atStill.length);
  return m.base.flatMap((b, i) => {
    const a = m.atStill[i] ?? [];
    const far = b.some(
      (v, k) => Math.abs(v - (a[k] ?? Number.NaN)) > (k === 4 ? 0.05 : 4),
    );
    return far ? [{ element: m.names[i], still: b, animated: a }] : [];
  });
}

/** Draws an SVG at its start, at `still` s, and with its animation ignored. */
async function measureSvg(file: string, still: number): Promise<Measured> {
  const svg = await Bun.file(file).text();
  const { page, errors, external } = await tab();
  try {
    await page.setContent(svg, { waitUntil: "load" });
    /** Where every element draws and how opaque it is, at `t` s of the animation, or with none if `t` is null. */
    const measure = (t: number | null): Promise<number[][]> =>
      page.evaluate((t) => {
        const root = document.querySelector("svg");
        if (!(root instanceof SVGSVGElement)) throw new Error("no svg");
        const animation = "animate, animateTransform, set, animateMotion";
        if (t === null)
          for (const a of root.querySelectorAll(animation)) a.remove();
        else {
          root.pauseAnimations();
          root.setCurrentTime(t);
        }
        return [...root.querySelectorAll("*")]
          .filter((e) => !e.matches(animation))
          .map((e) => {
            const r = e.getBoundingClientRect();
            return [
              r.x,
              r.y,
              r.width,
              r.height,
              Number(getComputedStyle(e).opacity),
            ];
          });
      }, t);
    const shot = (): Promise<Buffer> => page.screenshot({ type: "png" });
    const atStart = await measure(0);
    const startShot = await shot();
    const atStill = await measure(still);
    const stillShot = await shot();
    const base = await measure(null);
    const names = await page.evaluate(() =>
      [...document.querySelectorAll("svg *")].map((e) =>
        e.outerHTML.slice(0, 100),
      ),
    );
    return {
      atStart,
      atStill,
      base,
      names,
      startShot,
      stillShot,
      errors,
      external,
    };
  } finally {
    await page.close();
  }
}

describe("bus-stop.svg's still frame", () => {
  test("shows the three-door bus done and the two-door bus still loading", async () => {
    const svg = await Bun.file(
      join(SVG_DIR, `${BUS_STOP_NAME.conservative}.svg`),
    ).text();
    const { page } = await tab();
    try {
      await page.setContent(svg, { waitUntil: "load" });
      const opacity = (label: string): Promise<number | null> =>
        page.evaluate((label) => {
          for (const a of document.querySelectorAll(
            "animate, animateTransform",
          ))
            a.remove();
          const t = [...document.querySelectorAll("text")].find(
            (e) => e.textContent === label,
          );
          return t === undefined ? null : Number(getComputedStyle(t).opacity);
        }, label);
      // Each bus's time at the stop, shown once its doors close.
      expect(await opacity(`${num(17.5)} s`)).toBe(1);
      expect(await opacity(`${num(47.25)} s`)).toBe(0);
    } finally {
      await page.close();
    }
  }, 30_000);
});

describe("the video", () => {
  test("is 1080 by 1350, a frame a second of the loop", async () => {
    const dir = join(OUT, "video");
    await mkdir(dir, { recursive: true });
    const out = join(dir, "bus-stop.mp4");
    // As `mp4.ts` encodes it, at 2 device pixels per CSS px (its `SCALE`), but at 1 frame a second, to be quick.
    const ffmpeg = ffmpegFromFrames(1, [
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      out,
    ]);
    const frames = await renderFrames({
      version: "conservative",
      scratch: `${out}.html`,
      fps: 1,
      scale: 2,
      frame: (png) => {
        ffmpeg.stdin.write(png);
      },
    });
    await ffmpeg.stdin.end();
    expect(await ffmpeg.exited).toBe(0);
    const probe = Bun.spawnSync([
      "ffprobe",
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-count_frames",
      "-show_entries",
      "stream=width,height,nb_read_frames",
      "-of",
      "json",
      out,
    ]);
    expect(probe.exitCode).toBe(0);
    const stream = (
      JSON.parse(probe.stdout.toString()) as {
        streams: { width: number; height: number; nb_read_frames: string }[];
      }
    ).streams[0];
    expect([stream?.width, stream?.height]).toEqual([1080, 1350]);
    expect(Number(stream?.nb_read_frames)).toBe(frames);
    expect(frames).toBeGreaterThan(10);
  }, 60_000);
});

test("the comparison buttons swap the buses, keep the riders, and add up both sizes' savings", async () => {
  const { page, errors } = await stopPage("?b=xd40.40.30.10.off.c");
  try {
    const button = (name: string) =>
      page.locator("#presets").getByRole("button", { name });
    const buses = (): string[] => new URL(page.url()).searchParams.getAll("b");
    await button("Articulated").click();
    expect(buses()).toEqual(["xd60.40.30.10.off.c", "urbino18.40.30.10.off.c"]);
    expect(await button("Articulated").getAttribute("aria-pressed")).toBe(
      "true",
    );
    // From one size, the savings offer the other.
    await page.getByRole("button", { name: "Show standard and" }).click();
    expect(buses().length).toBe(4);
    expect(await button("Both").getAttribute("aria-pressed")).toBe("true");
    // The report's own choices give its published total, $195-255 million.
    await page.getByText("Change the assumptions").click();
    await page.getByRole("button", { name: /published report/ }).click();
    expect(await page.locator("#savings .answer.both").textContent()).toContain(
      "$195–255 million",
    );
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
}, 30_000);
