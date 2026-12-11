// Serves `dist/` on localhost for development: rebuilds whenever a file in `pages/` or `src/` changes,
// then reloads every open page, through a small script added to each HTML page it serves.
// Caching is off, so a plain reload also shows the latest build.
// Usage: `bun run dev [port]`, 8137 by default.

import { watch } from "node:fs";
import { join, normalize } from "node:path";

const root = join(import.meta.dir, "..", "dist");
const port = Number(process.argv[2] ?? 8137);
const RELOAD = "/__reload";
const CLIENT = `<script>new EventSource("${RELOAD}").onmessage = () => location.reload();</script>`;

const clients = new Set<ReadableStreamDefaultController<string>>();

/** Runs the build in its own process, so changed modules are read afresh, and reports whether it worked. */
async function build(): Promise<boolean> {
  const proc = Bun.spawn(["bun", "scripts/build.ts"], {
    cwd: join(import.meta.dir, ".."),
    stdout: "inherit",
    stderr: "inherit",
  });
  return (await proc.exited) === 0;
}

let timer: Timer | undefined;
let building = false;
let again = false;
async function rebuild(): Promise<void> {
  if (building) {
    again = true;
    return;
  }
  building = true;
  const ok = await build();
  console.log(
    ok
      ? "Rebuilt; reloading open pages"
      : "Build failed; pages left as they were",
  );
  if (ok) for (const c of clients) c.enqueue("data: reload\n\n");
  building = false;
  if (again) {
    again = false;
    void rebuild();
  }
}

for (const dir of ["pages", "src"])
  watch(join(import.meta.dir, "..", dir), { recursive: true }, (_, name) => {
    if (name?.endsWith(".test.ts")) return;
    clearTimeout(timer);
    timer = setTimeout(() => void rebuild(), 100);
  });

if (!(await build())) process.exit(1);

Bun.serve({
  hostname: "127.0.0.1",
  port,
  idleTimeout: 0,
  async fetch(req) {
    const path = normalize(decodeURIComponent(new URL(req.url).pathname));
    if (path === RELOAD) {
      let self: ReadableStreamDefaultController<string> | undefined;
      const stream = new ReadableStream<string>({
        start(c) {
          self = c;
          clients.add(c);
        },
        cancel() {
          if (self !== undefined) clients.delete(self);
        },
      });
      return new Response(stream, {
        headers: {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-store",
        },
      });
    }
    const file = Bun.file(
      join(root, path.endsWith("/") ? `${path}index.html` : path),
    );
    if (!(await file.exists()))
      return new Response("Not found", { status: 404 });
    const headers = { "Cache-Control": "no-store" };
    if (file.type.startsWith("text/html")) {
      const html = (await file.text()).replace("</body>", `${CLIENT}</body>`);
      return new Response(html, {
        headers: { ...headers, "Content-Type": file.type },
      });
    }
    return new Response(file, { headers });
  },
});
console.log(
  `Serving ${root} at http://127.0.0.1:${port}/, rebuilding on changes`,
);
