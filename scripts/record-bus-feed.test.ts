import { afterAll, expect, test } from "bun:test";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { record } from "./record-bus-feed.ts";

const folder = await mkdtemp(join(tmpdir(), "bus-feed-"));
const server = Bun.serve({
  port: 0,
  fetch: (request) =>
    new URL(request.url).pathname === "/up"
      ? new Response("the buses")
      : new Response("down", { status: 503 }),
});
afterAll(async () => {
  await server.stop(true);
  await rm(folder, { recursive: true });
});

test("a minute is saved whole, and a failed one leaves no file", async () => {
  const at = (path: string, time: string) =>
    record(folder, new Date(time), new URL(path, server.url).href);
  const file = await at("/up", "2027-01-04T14:30:00.250Z");
  expect(file).toBe(join(folder, "2027-01-04", "143000.pb.gz"));
  const saved = Bun.gunzipSync(await Bun.file(file).bytes());
  expect(new TextDecoder().decode(saved)).toBe("the buses");
  const failure = await at("/down", "2027-01-04T14:31:00Z").catch(String);
  expect(failure).toContain("503");
  expect(await readdir(join(folder, "2027-01-04"))).toEqual(["143000.pb.gz"]);
});
