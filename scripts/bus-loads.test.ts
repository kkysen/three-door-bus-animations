// Checks the loads by bus size against a small recording written here, its answer worked out by hand.

import { afterAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loads, meanOf, sizeOf, standardShare } from "./bus-loads.ts";

const folder = await mkdtemp(join(tmpdir(), "bus-loads-"));
afterAll(() => rm(folder, { recursive: true }));

const varint = (n: number): number[] =>
  n < 128 ? [n] : [(n % 128) + 128, ...varint(Math.floor(n / 128))];
const bytes = (field: number, value: number[]): number[] => [
  ...varint(field * 8 + 2),
  ...varint(value.length),
  ...value,
];

/** Saves one minute of the feed with `buses`, each its id and its riders; undefined where it gives no count. */
async function save(
  name: string,
  buses: [string, number | undefined][],
): Promise<void> {
  const feed = buses.flatMap(([id, riders]) => {
    const vehicle = bytes(8, bytes(1, [...new TextEncoder().encode(id)]));
    // An empty bus leaves its count out, as protobuf does with zeros.
    const count = riders === 0 ? [] : [8, ...varint(riders ?? 0)];
    const load =
      riders === undefined ? [] : bytes(1006, [...count, 16, ...varint(80)]);
    return bytes(2, bytes(4, [...vehicle, ...load]));
  });
  await Bun.write(join(folder, name), Bun.gzipSync(new Uint8Array(feed)));
}

test("loads are averaged by size, over counted buses, once a minute, on the days asked for", async () => {
  await save("2027-01-03/120000.pb.gz", [["MTA NYCT_7113", 70]]);
  await save("2027-01-04/120000.pb.gz", [
    ["MTA NYCT_7113", 20],
    ["MTA NYCT_7114", 0],
    ["MTABC_5364", 30],
    ["MTA NYCT_5800", undefined],
    ["MTABC_1700", 50],
  ]);
  // The same minute from another computer.
  await save("2027-01-04/120042.pb.gz", [["MTA NYCT_7113", 20]]);
  await Bun.write(join(folder, "2027-01-04/120100.pb.gz"), "half a file");
  await save("2027-01-04/120200.pb.gz", [["MTA NYCT_7113", 10]]);

  const all = await loads(folder, "2027-01-04", "2027-01-10");
  expect(all.files).toBe(2);
  expect(all.broken).toEqual(["2027-01-04/120100.pb.gz"]);
  const { standard, articulated } = all.sizes;
  expect(standard.minutes).toBe(3);
  expect(meanOf(standard)).toBe(10);
  expect([articulated.minutes, articulated.counted]).toEqual([2, 1]);
  expect(meanOf(articulated)).toBe(30);
  // 3 minutes at 10 riders squared, against 2 at 30 squared.
  expect(standardShare(all)).toBeCloseTo(300 / 2100, 10);
});

test("fleet numbers give each bus's size", () => {
  expect([5439, 6345, 1254, 1100].map(sizeOf)).toEqual(
    Array(4).fill("articulated"),
  );
  expect([7113, 8440, 5100, 300].map(sizeOf)).toEqual(
    Array(4).fill("standard"),
  );
  expect([1700, 2500, 3200].map(sizeOf)).toEqual(Array(3).fill("express"));
});
