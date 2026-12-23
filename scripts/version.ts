// The version in the corner of each page, which opens to show the commit it was built from.

import { execFileSync } from "node:child_process";
import { version } from "../package.json";

const REPO = "https://github.com/kkysen/three-door-bus-animations";

function git(...args: string[]): string {
  return execFileSync("git", args, {
    cwd: import.meta.dir,
    encoding: "utf8",
  }).trim();
}

/** Shows the commit's date in the reader's own locale and time zone; without scripts, it stays as built. */
const LOCAL_DATE = `for (const t of document.querySelectorAll(".version time"))
t.textContent = new Date(t.dateTime).toLocaleString(undefined, {
year: "numeric", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" });`;

/** The version as HTML: `major.minor` from `package.json`, then the number of commits, so every push has a new one. */
export function versionHtml(): string {
  if (git("rev-parse", "--is-shallow-repository") === "true")
    throw new Error(
      "the version counts commits, so it needs the full git history, not a shallow clone",
    );
  const [major, minor] = version.split(".");
  const commits = git("rev-list", "--count", "HEAD");
  const commit = git("rev-parse", "HEAD");
  const date = git("log", "-1", "--format=%cI");
  const modified = git("status", "--porcelain") === "" ? "" : " (modified)";
  return `<details class="version page-only">
<summary>v${major}.${minor}.${commits}${modified}</summary>
<div>Commit <a href="${REPO}/commit/${commit}" target="_blank" rel="noreferrer">${commit.slice(0, 7)}</a></div>
<time datetime="${date}">${date}</time>
</details>
<script>${LOCAL_DATE}</script>
`;
}
