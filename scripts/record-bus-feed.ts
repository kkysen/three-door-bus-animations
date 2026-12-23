// Records the MTA's public live bus feed (where each bus is and how many riders it counts), once a minute.
// It needs only Bun (https://bun.sh) and this file, on Windows, macOS, or Linux:
//
//     bun record-bus-feed.ts [--once] [folder]
//
// Each minute is a gzipped file in `folder`, by default `bus-feed`: `2027-01-04/143000.pb.gz`, in UTC.
// It runs until stopped, or until `LAST_DAY` is over; with `--once`, it saves one file and exits.
// It can be stopped and restarted at any time, and recordings from several computers go in one folder:
// two files of the same minute hold the same buses.

import { mkdir, rename, statfs } from "node:fs/promises";
import { join } from "node:path";

const FEED = "https://gtfsrt.prod.obanyc.com/vehiclePositions";
/** The last day to record, UTC. */
export const LAST_DAY = "2027-01-17";
const MINUTE = 60_000;
/** It saves nothing with less of the disk free than this, bytes. */
const LEAST_FREE = 5 * 1024 ** 3;

/** Saves the feed as it is now under `folder`, and gives the file's path; throws, saving nothing, if it can't. */
export async function record(
  folder: string,
  now: Date,
  feed = FEED,
): Promise<string> {
  const [day = "", time = ""] = now.toISOString().split("T");
  const dir = join(folder, day);
  await mkdir(dir, { recursive: true });
  const disk = await statfs(dir);
  if (disk.bavail * disk.bsize < LEAST_FREE)
    throw new Error("less than 5 GB of disk is free");
  const response = await fetch(feed, {
    headers: { "User-Agent": "bus-feed-recorder" },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`the feed answered ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length === 0) throw new Error("the feed was empty");
  const file = join(dir, `${time.slice(0, 8).replaceAll(":", "")}.pb.gz`);
  // Renamed once whole, so a shutdown never leaves part of a file under its final name.
  await Bun.write(`${file}.part`, Bun.gzipSync(bytes));
  await rename(`${file}.part`, file);
  return file;
}

/** Records now, printing what happened; whether it worked. A minute that fails is skipped, and the next one tries again. */
async function tryRecord(folder: string): Promise<boolean> {
  const now = new Date();
  try {
    console.log(`saved ${await record(folder, now)}`);
    return true;
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    console.error(`${now.toISOString()}: nothing saved: ${why}`);
    return false;
  }
}

const over = (): boolean => new Date().toISOString().slice(0, 10) > LAST_DAY;

if (import.meta.main) {
  const args = process.argv.slice(2);
  const once = args.includes("--once");
  const folder = args.find((a) => !a.startsWith("--")) ?? "bus-feed";
  if (once) {
    if (!over() && !(await tryRecord(folder))) process.exitCode = 1;
  } else {
    console.log(
      `Recording every minute into ${folder} until ${LAST_DAY} is over. Press Ctrl+C to stop.`,
    );
    while (!over()) {
      await tryRecord(folder);
      await Bun.sleep(MINUTE - (Date.now() % MINUTE));
    }
    console.log(`${LAST_DAY} is over: finished recording.`);
  }
}
